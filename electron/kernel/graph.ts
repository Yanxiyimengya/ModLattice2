import type { ProjectSnapshot } from './types';
import { projectPath } from './paths';

export interface ResourceEdge { readonly owner: string; readonly target: string; readonly role: string }
type Edges = ReadonlyMap<string, readonly ResourceEdge[]>;
const none: readonly ResourceEdge[] = Object.freeze([]);

export function changedObjects(paths: readonly string[]): Set<string> {
  const ids = new Set<string>();
  for (const path of paths) {
    const entry = projectPath(path);
    if (entry.type !== 'manifest' && entry.type !== 'profiles' && entry.id !== 'project') ids.add(entry.id);
  }
  return ids;
}

export class ResourceGraph {
  readonly #outgoing: Edges;
  readonly #incoming: Edges;

  constructor(snapshot: ProjectSnapshot, previous?: ResourceGraph, changed?: ReadonlySet<string>) {
    const outgoing = new Map(previous ? previous.#outgoing : undefined);
    const incoming = new Map(previous ? previous.#incoming : undefined);
    const dirty = changed ?? new Set([...snapshot.content.keys(), ...snapshot.assets.keys()]);
    const buckets = new Map<string, ResourceEdge[]>();
    const bucket = (id: string) => {
      let rows = buckets.get(id);
      if (!rows) {
        rows = (incoming.get(id) ?? none).filter(edge => !dirty.has(edge.owner));
        buckets.set(id, rows);
      }
      return rows;
    };
    for (const id of dirty) {
      for (const edge of outgoing.get(id) ?? none) bucket(edge.target);
      const record = snapshot.content.get(id) ?? snapshot.assets.get(id);
      if (!record) { outgoing.delete(id); continue; }
      const edges = record.references.map(({ role, target }) => Object.freeze({ owner: id, role, target }));
      for (const edge of edges) bucket(edge.target).push(edge);
      outgoing.set(id, Object.freeze(edges));
    }
    for (const [id, rows] of buckets) {
      if (rows.length) incoming.set(id, Object.freeze(rows));
      else incoming.delete(id);
    }
    this.#outgoing = outgoing;
    this.#incoming = incoming;
    Object.freeze(this);
  }

  references(id: string) { return this.#outgoing.get(id) ?? none; }
  users(id: string) { return this.#incoming.get(id) ?? none; }
  dependencies(ids: Iterable<string>) { return this.#closure(ids, false); }
  affected(ids: Iterable<string>) { return this.#closure(ids, true); }

  #closure(ids: Iterable<string>, reverse: boolean): ReadonlySet<string> {
    const found = new Set(ids);
    for (const id of found) {
      if (reverse) for (const edge of this.users(id)) found.add(edge.owner);
      else for (const edge of this.references(id)) found.add(edge.target);
    }
    return found;
  }
}
