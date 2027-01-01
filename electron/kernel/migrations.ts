import { parseRecord } from './json';
import { limits, projectPath, uuidPattern, validatePaths, validateSize } from './paths';
import { applyEdits, stateFrom } from './schema';
import { View } from './view';
import {
  ProjectError, type FileDelta, type JsonObject, type KernelHost, type ProjectEdit, type ProjectStorage,
} from './types';

export const currentFormat = 1;
const manifestPath = 'modlattice.json';

export interface MigrationSnapshot {
  readonly version: number;
  readonly id: string;
  readonly records: ReadonlyMap<string, JsonObject>;
  readonly sources: ReadonlyMap<string, Uint8Array>;
  readonly text: ReadonlyMap<string, string>;
  readonly hashes: ReadonlyMap<string, string>;
}
export interface FormatSchema {
  readonly version: number;
  validate(snapshot: MigrationSnapshot): void;
}
export interface MigrationStep {
  readonly from: number;
  readonly to: number;
  migrate(snapshot: MigrationSnapshot): readonly ProjectEdit[];
}
export interface MigrationReview {
  readonly from: number;
  readonly to: number;
  readonly candidate: MigrationSnapshot;
  readonly changes: readonly Readonly<{ path:string; before:string|null; after:string|null }>[];
}
type Files = ReadonlyMap<string, Uint8Array>;
interface Frame {
  snapshot: MigrationSnapshot;
  files: Files;
  records: ReadonlyMap<string, JsonObject>;
}
interface Ticket {
  storage: ProjectStorage;
  before: ReadonlyMap<string,string>;
  changes: FileDelta[];
}

function version(n:unknown): n is number {
  return typeof n === 'number' && Number.isSafeInteger(n) && n >= 0;
}

// Formats and steps come from the host, never from a project. Registration
// is explicit. A normal open only understands the released v1 schema.
export class ProjectMigrations {
  readonly #host: KernelHost;
  readonly #schemas = new Map<number, FormatSchema['validate']>();
  readonly #steps = new Map<number, MigrationStep['migrate']>();
  readonly #tickets = new WeakMap<MigrationReview,Ticket>();

  constructor(host:KernelHost, schemas:readonly FormatSchema[] = [], steps:readonly MigrationStep[] = []) {
    this.#host = host;
    for (const schema of schemas) {
      if (!version(schema.version) || schema.version === currentFormat || this.#schemas.has(schema.version) ||
          typeof schema.validate !== 'function') throw new ProjectError('migration-schema');
      this.#schemas.set(schema.version,schema.validate);
    }
    for (const step of steps) {
      if (!version(step.from) || !version(step.to) || step.to !== step.from + 1 ||
          !this.#known(step.from) || !this.#known(step.to) || this.#steps.has(step.from) ||
          typeof step.migrate !== 'function') throw new ProjectError('migration-step');
      this.#steps.set(step.from,step.migrate);
    }
  }

  #known(n:number) { return n === currentFormat || this.#schemas.has(n); }

  #inspect(files:Files, previous?:Frame):Frame {
    validatePaths(files.keys());
    const raw = files.get(manifestPath);
    if (!raw) throw new ProjectError('missing-manifest');
    validateSize(manifestPath,raw.byteLength);
    const { format,formatVersion:n,id } = parseRecord(this.#host.decode(raw),manifestPath);
    if (format !== 'modlattice' || !version(n) || !this.#known(n)) throw new ProjectError('unsupported-format');
    if (typeof id !== 'string' || !uuidPattern.test(id) || previous && previous.snapshot.id !== id)
      throw new ProjectError('project-identity');
    if (previous && previous.snapshot.version + 1 !== n) throw new ProjectError('migration-step');
    if (n === currentFormat) {
      const state = stateFrom(this.#host,files);
      const { sources,text,hashes } = state.snapshot;
      const records = new View(state.records);
      return {files,records,snapshot:Object.freeze({version:n,id,records,sources,text,hashes})};
    }
    let size = 0;
    const records = new Map<string,JsonObject>(), sources = new Map<string,Uint8Array>();
    const text = new Map<string,string>(), hashes = new Map<string,string>();
    for (const [path,bytes] of files) {
      validateSize(path,bytes.byteLength);
      if ((size += bytes.byteLength) > limits.total) throw new ProjectError('project-limit');
      hashes.set(path,this.#host.digest(bytes));
      if (projectPath(path).type === 'sources') sources.set(path,bytes);
      else {
        const value = this.#host.decode(bytes);
        text.set(path,value);
        records.set(path,parseRecord(value,path));
      }
    }
    const snapshot = Object.freeze({
      version:n,id,records:new View(records),sources:new View(sources,b=>new Uint8Array(b)),
      text:new View(text),hashes:new View(hashes),
    });
    // A validator must finish synchronously. A pending promise is not approval.
    if (this.#schemas.get(n)!(snapshot) !== undefined) throw new ProjectError('migration-schema');
    return { files,records,snapshot };
  }

  async review(storage:ProjectStorage, target = currentFormat): Promise<MigrationReview> {
    if (!version(target) || !this.#known(target)) throw new ProjectError('unsupported-format');
    const base = this.#inspect(await storage.read());
    const from = base.snapshot.version;
    if (from > target) throw new ProjectError('unsupported-format');
    let next = base;
    for (let n=from;n<target;n++) {
      const step = this.#steps.get(n);
      if (!step) throw new ProjectError('migration-missing');
      next = this.#inspect(applyEdits(this.#host,step(next.snapshot),next),next);
    }
    const before = base.snapshot.hashes, after = next.snapshot.hashes;
    const paths = [...new Set([...before.keys(),...after.keys()])].filter(p=>before.get(p)!==after.get(p)).sort();
    const changes = paths.map(path=>({path,before:base.files.get(path)??null,after:next.files.get(path)??null}));
    const result = Object.freeze({from,to:target,candidate:next.snapshot,changes:Object.freeze(
      paths.map(path=>Object.freeze({path,before:before.get(path)??null,after:after.get(path)??null}))),
    });
    await storage.verify(before);
    this.#tickets.set(result,{storage,before,changes});
    return result;
  }

  async commit(review:MigrationReview):Promise<MigrationSnapshot> {
    const ticket = this.#tickets.get(review);
    this.#tickets.delete(review);
    if (!ticket) throw new ProjectError('migration-review');
    const { storage,before,changes } = ticket;
    if (!changes.length) await storage.verify(before);
    else await storage.apply(before,changes,false);
    return review.candidate;
  }
}
