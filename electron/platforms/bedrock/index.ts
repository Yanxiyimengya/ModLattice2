import { digest } from '../../hosts/node';
import { ProjectError, type ProjectSnapshot, type ProjectStore } from '../../kernel';
import { plan, type Request } from './edits';
import type { Files } from './projection';
import { bedrockWorkspace } from './workspace';
import { ensure } from './schema';

export { createBedrockProject, importBedrockProject } from './creation';
export { importBedrockDirectory, bedrockWorkspace, type BedrockChange, type CommitOptions } from './workspace';
export { bedrockAdapter } from './workspace';
export type { Request };
export type { Settings, NewAddon } from './schema';

type DigestChange = Readonly<{ path: string; before: string | null; after: string | null }>;
export interface Review {
  readonly id: string;
  readonly revision: number;
  readonly profile: string;
  readonly changes: readonly DigestChange[];
  readonly sources: readonly DigestChange[];
}
type Approval = {
  action: Request; base: ProjectSnapshot; profile: string;
  expected: Files; hashes: ReadonlyMap<string, string>;
};

function differences(base: ReadonlyMap<string, string>, next: ReadonlyMap<string, string>) {
  const changed: DigestChange[] = [];
  for (const path of new Set([...base.keys(), ...next.keys()])) {
    const before = base.get(path) ?? null;
    const after = next.get(path) ?? null;
    if (before !== after) changed.push(Object.freeze({ path, before, after }));
  }
  return Object.freeze(changed);
}

function hashes(files: Files) {
  const result = new Map<string, string>();
  for (const [path, bytes] of files) result.set(path, digest(bytes));
  return result;
}

function capture(request: Request) {
  const copy = structuredClone(request);
  const keys = copy.type === 'native' ? ['field', 'text'] : copy.type === 'item' ? ['field', 'value'] :
    copy.type === 'translation' ? ['key', 'value'] : copy.type === 'move' ? ['path'] : [];
  const allow = new Set(['type', 'id', ...keys]);
  ensure(keys.length && typeof copy.id === 'string' && Object.keys(copy).length === allow.size &&
    Object.keys(copy).every(key => allow.has(key)), 'action');
  return copy;
}

// The caller supplies a trusted host data directory. Project data never selects an
// executable, physical export destination, cache root, session identity, or approval.
export function bedrockService(store: ProjectStore, userData: string) {
  const view = bedrockWorkspace(store, userData);
  const approvals = new WeakMap<Review, Approval>();

  return {
    build(profile = store.snapshot.manifest.defaultProfile, options: { fresh?: boolean } = {}) {
      return view.build(profile, { fresh: !!options.fresh, engineOnly: true });
    },

    async package(profile = store.snapshot.manifest.defaultProfile, options: { fresh?: boolean } = {}) {
      try {
        return await view.package(profile, { fresh: !!options.fresh, engineOnly: true });
      } catch (error) {
        if (error instanceof ProjectError && error.code === 'bedrock.changedView') {
          throw new ProjectError('bedrock.bytes', error.path, { cause: error });
        }
        throw error;
      }
    },

    async review(request: Request, profile = store.snapshot.manifest.defaultProfile): Promise<Review> {
      const base = store.snapshot;
      const action = capture(request);
      await store.verify(base);
      const { changes, options, original, expected, verify } = plan(base, profile, action);
      const candidate = view.preview(changes, base, options);
      verify?.(candidate);
      const ticket = Object.freeze({
        id: action.id, profile, revision: base.revision, changes: differences(hashes(original), hashes(expected)),
        sources: differences(base.hashes, candidate.hashes)
      });
      approvals.set(ticket, { base, action, profile, expected, hashes: candidate.hashes });
      return ticket;
    },

    async commit(ticket: Review) {
      const approval = approvals.get(ticket);
      ensure(approval, 'approval');
      approvals.delete(ticket);
      const { base, profile, action } = approval;
      ensure(base === store.snapshot, 'stale');
      const { changes, options } = plan(base, profile, action);
      return view.commit('bedrock.' + action.type, changes, base, options, approval);
    }
  };
}
