import { AsyncLocalStorage } from 'node:async_hooks';
import { isAbsolute, relative, sep } from 'node:path';
import type { Change, Projection, Relocation, SavePermit } from '../../application/projection';
import type { Input } from '../../runtime/protocol';
import type { ProjectInfo } from '../../application/contracts';
import { failure } from '../../i18n';
import { digest } from '../node/host';

type Operation = { owner: Projection; lifetime: { active:boolean }; updating?: boolean; moves?: readonly Relocation[] };
const operation = new AsyncLocalStorage<Operation>();
const permission = new AsyncLocalStorage<{permit:SavePermit; active:boolean}>();
const views = new Map<string, Projection>();

export async function approvedSave<T>(permit: SavePermit, fn: () => Promise<T>): Promise<T> {
  const grant = {permit:Object.freeze({...permit}),active:true};
  try {return await permission.run(grant,fn);}
  finally {grant.active=false;}
}

export function checkPermit(root: string, revision: number,
  edits: readonly { path: string; hash: string | null; data: Uint8Array | null }[]) {
  const grant = permission.getStore();
  if (!grant) return false;
  if (!grant.active) throw failure('errors.conflict');
  grant.active=false;
  const {permit}=grant;
  permit.signal?.throwIfAborted();
  const row = edits[0];
  if (Date.now() > permit.expires || permit.root !== root || permit.revision !== revision || edits.length !== 1 || !row.data
    || permit.path !== row.path || permit.before !== row.hash || permit.after !== digest(row.data))
    throw failure('errors.conflict');
  return permit.preview === true;
}

export function inside(root: string, file: string): boolean {
  const part = relative(root, file);
  return !isAbsolute(part) && part !== '..' && !part.startsWith('..' + sep);
}

export function register(view: Projection) {
  if (views.has(view.root)) throw failure('errors.conflict');
  views.set(view.root, view);
  return () => { if (views.get(view.root) === view) views.delete(view.root); };
}

export function sourceProjectId(view:string) { return views.get(view)?.projectId; }
export function sourceRoot(view: string): string { return views.get(view)?.source ?? view; }
export function verifyView(root: string) { return views.get(root)?.verify(); }
export function runtimeInput<T>(info: ProjectInfo, consume: (info: ProjectInfo, inputs: Input[]) => Promise<T>, inputs: Input[] = []): Promise<T> {
  const view = views.get(info.path);
  return view ? view.stage('runtime', consume, inputs) : consume(info, inputs);
}

export function requireOutsideProjects(file: string) {
  for (const view of views.values()) {
    if (inside(view.root, file) || inside(view.source, file)) throw failure('errors.outside');
  }
}

// Bind the validated platform operation to a single queue entry. Only an
// authorized projection update may consume the legacy low-level file writer.
async function scoped<T>(owner: Projection, updating:boolean, fn: () => Promise<T>): Promise<T> {
  const lifetime = { active:true };
  try { return await operation.run({ owner, updating, lifetime }, fn); }
  finally { lifetime.active = false; }
}

export function inProject<T>(owner: Projection | undefined, fn: () => Promise<T>): Promise<T> {
  return owner ? scoped(owner,false,fn) : fn();
}

// The agent re-reads approved sources while holding the same writer queue.
// Only reads in this live operation may skip queuing behind themselves.
export function ownsRead(owner: Projection): boolean {
  const current = operation.getStore();
  return current?.owner === owner && current.lifetime.active && !current.updating;
}

export function updateProjection<T>(owner: Projection, fn: () => Promise<T>): Promise<T> {
  return scoped(owner,true,fn);
}

export function withMoves<T>(moves: readonly { path: string; destination: string }[], fn: () => T): T {
  const current = operation.getStore();
  if (!current) return fn();
  return operation.run({ ...current, moves: moves.map(m => ({ from: m.path, to: m.destination })) }, fn);
}

export function projectionWrite(file: string) {
  const current = operation.getStore();
  if (current && (inside(current.owner.root,file) || inside(current.owner.source,file)) &&
      (!current.lifetime.active || views.get(current.owner.root)!==current.owner)) throw failure('errors.closed');
  for (const owner of views.values()) {
    if (inside(owner.source, file)) throw failure('errors.outside');
    if (!inside(owner.root, file)) continue;
    if (!current || current.owner !== owner || !current.lifetime.active) throw failure('errors.closed');
    if (current.updating) return;
    return (changes: readonly Change[]) => {
      if (!current.lifetime.active || operation.getStore()!==current || views.get(owner.root)!==owner)
        throw failure('errors.closed');
      if (changes.some(c => !inside(owner.root, c.file))) throw failure('errors.outside');
      return owner.submit(changes, current.moves);
    };
  }
}
