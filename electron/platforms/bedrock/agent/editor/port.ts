import { bytes, check, digest, type Dict } from '../../../../agent/node/data';
import type { Identity, Invocation } from '../../../../agent/core/protocol';

export interface Snapshot {
  resource: string;
  revision: number;
  dirty: boolean;
  text: string;
}
export interface DraftChange {
  operation: string;
  resource: string;
  revision: number;
  beforeHash: string;
  replacement: string;
}
// Implement this at the authoritative document queue. All methods are scoped
// to one actor/project/session. No filename supplied by a model reaches fs.
type Awaitable<T> = T | Promise<T>;
export type CommitGuard = Pick<Invocation, 'signal' | 'assertCurrent'> & { readonly expiresAt: number };
export interface DraftPort {
  readonly creation?: import('./platform').CreationPolicy;
  readonly profile?: import('../../compatibility/target').Target;
  readonly target: string;
  list(who: Identity): Awaitable<readonly string[]>;
  resourceId?(resource:string):string|undefined;
  // Optional search in trusted resource-index labels. Returns only candidate
  // paths. The caller intersects these with the authorized list again.
  searchLabels?(who: Identity, query: string): Awaitable<readonly string[]>;
  read(who: Identity, resource: string): Awaitable<Snapshot>;
  compareAndApply(who: Identity, change: DraftChange, guard: CommitGuard): Awaitable<Dict>;
  receipt(who: Identity, operation: string): Awaitable<Dict | undefined>;
  diagnostics?(ctx:Invocation, revision:number, resource?:string): Promise<Dict>;
}

export function resourceKind(path: string): 'item' | 'model' | undefined {
  if (typeof path !== 'string' || path.length > 220) return;
  const parts = path.split('/');
  if (parts.length < 3 || parts.length > 16 || !path.endsWith('.json')) return;
  for (const part of parts) {
    if (
      !/^[a-zA-Z0-9_][\w.-]{0,95}$/.test(part) ||
      part.endsWith('.') ||
      part.includes('..') ||
      /^(?:con|prn|aux|nul|com\d|lpt\d|node_modules|credentials?|secrets?|tokens?|auth|passwords?|private|config)(?:[._-]|$)/i.test(
        part
      )
    )
      return;
  }
  if (parts[0] === 'BP' && parts[1] === 'items') return 'item';
  if (parts[0] === 'RP' && parts[1] === 'models') return 'model';
}

export function version(s: unknown) {
  check(typeof s === 'string' && /^\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(s), 'invalid_resource');
  return s.split('.').reduce((v, n) => v * 1000 + Number(n), 0);
}

// Real edits on isolated drafts. Source text, undo and receipts are host state.
// In production the document owner implements this interface instead.
export class MemoryDrafts implements DraftPort {
  readonly #docs = new Map<string, Snapshot>();
  readonly #labels = new Map<string, string[]>();
  readonly #undo = new Map<string, Snapshot[]>();
  readonly #receipts = new Map<string, { key: string; result: Dict }>();
  readonly #identity: Identity;
  constructor(
    identity: Identity,
    readonly target: string,
    initial: readonly Snapshot[],
    labels: Readonly<Record<string, readonly string[]>> = {}
  ) {
    this.#identity = { ...identity };
    version(target);
    const seen = new Set<string>();
    let total = 0;
    check(initial.length <= 30_000, 'limit');
    for (const item of initial) {
      const key = item.resource.toLowerCase();
      check(resourceKind(item.resource) && !seen.has(key), 'denied');
      check(bytes(item.text) <= 512 * 1024 && (total += bytes(item.text)) <= 32 * 1024 * 1024, 'too_large');
      check(
        Number.isSafeInteger(item.revision) && item.revision >= 0 && typeof item.dirty === 'boolean',
        'invalid_resource'
      );
      seen.add(key);
      this.#docs.set(item.resource, { ...item });
    }
    for (const [resource, terms] of Object.entries(labels)) {
      check(
        this.#docs.has(resource) &&
          Array.isArray(terms) &&
          terms.length <= 8 &&
          terms.every((term) => typeof term === 'string' && term.length <= 96),
        'invalid_resource'
      );
      this.#labels.set(
        resource,
        terms.map((term) => term.normalize('NFKC').toLowerCase())
      );
    }
  }
  searchLabels(who: Identity, query: string) {
    this.#check(who);
    const q = query.normalize('NFKC').toLowerCase();
    return Array.from(this.#labels)
      .filter(([, labels]) => labels.some((t) => t.includes(q)))
      .map(([path]) => path);
  }
  #check(who: Identity) {
    const i = this.#identity;
    check(i.actor === who.actor && i.project === who.project && i.session === who.session, 'scope_changed');
  }
  list(who: Identity) {
    this.#check(who);
    return [...this.#docs.keys()].sort();
  }
  read(who: Identity, name: string) {
    this.#check(who);
    check(resourceKind(name), 'denied');
    const snapshot = this.#docs.get(name);
    check(snapshot, 'not_found');
    return { ...snapshot };
  }
  compareAndApply(who: Identity, c: DraftChange, guard: CommitGuard) {
    this.#check(who);
    guard.assertCurrent();
    check(resourceKind(c.resource) === 'item', 'denied');
    const key = digest(JSON.stringify(c));
    const old = this.#receipts.get(c.operation);
    if (old) {
      check(old.key === key, 'conflict');
      return structuredClone(old.result);
    }
    const before = this.read(who, c.resource);
    check(before.revision === c.revision && digest(before.text) === c.beforeHash, 'conflict');
    check(bytes(c.replacement) <= 512 * 1024, 'too_large');
    const changed = c.replacement !== before.text;
    const revision = before.revision + (changed ? 1 : 0);
    check(Number.isSafeInteger(revision), 'conflict');
    guard.assertCurrent();
    check(!guard.signal.aborted && Number.isSafeInteger(guard.expiresAt) && Date.now() < guard.expiresAt, 'denied');
    if (changed) {
      const history = this.#undo.get(c.resource) ?? [];
      history.push(before);
      this.#undo.set(c.resource, history.slice(-32));
      this.#docs.set(c.resource, { text: c.replacement, resource: c.resource, dirty: true, revision });
    }
    const result: Dict = {
      resource: c.resource,
      revision,
      hash: digest(c.replacement),
      changed,
      saved: false,
    };
    this.#receipts.set(c.operation, { key, result });
    return structuredClone(result);
  }
  receipt(who: Identity, operation: string) {
    this.#check(who);
    return structuredClone(this.#receipts.get(operation)?.result);
  }
  canUndo(who: Identity, name: string) {
    this.#check(who);
    return !!this.#undo.get(name)?.length;
  }
  undo(who: Identity, name: string, revision: number) {
    const doc = this.read(who, name);
    check(revision === doc.revision, 'conflict');
    const before = this.#undo.get(name)?.pop();
    check(before, 'not_ready');
    this.#docs.set(name, { ...before, revision: doc.revision + 1 });
  }
  // Deliberately host-only. Simulates a concurrent edit or a source reload.
  userEdit(who: Identity, name: string, text: string) {
    const doc = this.read(who, name);
    check(bytes(text) <= 512 * 1024, 'too_large');
    this.#undo.delete(name);
    this.#docs.set(name, { ...doc, text, revision: doc.revision + 1, dirty: true });
  }
}
