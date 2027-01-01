import { ResourceGraph, changedObjects } from './graph';
import { prepare, stateFrom, type State } from './schema';
import { limits } from './paths';
import {
  ProjectError, type ProjectSnapshot, type ProjectEdit, type ProjectEvent, type ProjectStorage,
  type FileDelta, type KernelHost,
} from './types';

interface History {
  label: string;
  changes: readonly FileDelta[];
  size: number;
}

function diff(before: State | undefined, after: State): FileDelta[] {
  const result: FileDelta[] = [];
  for (const [path, bytes] of after.files) {
    if (before?.snapshot.hashes.get(path) !== after.snapshot.hashes.get(path))
      result.push({ path, before: before?.files.get(path) ?? null, after: bytes });
  }
  if (before) for (const [path, bytes] of before.files) {
    if (!after.files.has(path)) result.push({ path, before: bytes, after: null });
  }
  return result;
}

export class ProjectStore {
  readonly #host: KernelHost;
  readonly #storage: ProjectStorage;
  #state: State;
  #graph: ResourceGraph;
  #pending = Promise.resolve();
  #undo: History[] = [];
  #redo: History[] = [];
  #listeners = new Set<(event: ProjectEvent) => void>();

  private constructor(host: KernelHost, storage: ProjectStorage, state: State) {
    this.#host = host;
    this.#storage = storage;
    this.#state = state;
    this.#graph = new ResourceGraph(state.snapshot);
  }

  static async create(host: KernelHost, storage: ProjectStorage, edits: readonly ProjectEdit[]) {
    const state = prepare(host, edits);
    await storage.apply(new Map(), diff(undefined, state), true);
    return new ProjectStore(host, storage, state);
  }

  static async open(host: KernelHost, storage: ProjectStorage) {
    const state = stateFrom(host, await storage.read());
    await storage.verify(state.snapshot.hashes);
    return new ProjectStore(host, storage, state);
  }

  get snapshot() { return this.#state.snapshot; }
  get graph() { return this.#graph; }
  get canUndo() { return !!this.#undo.length; }
  get canRedo() { return !!this.#redo.length; }

  subscribe(listener: (event: ProjectEvent) => void) {
    this.#listeners.add(listener);
    return () => { this.#listeners.delete(listener); };
  }

  #enqueue<T>(operation: () => Promise<T>): Promise<T> {
    const result = this.#pending.then(operation);
    this.#pending = result.then(() => {}, () => {});
    return result;
  }

  #assertBase(base: ProjectSnapshot) {
    if (base !== this.snapshot) throw new ProjectError('stale-snapshot');
  }

  verify(base = this.snapshot): Promise<void> {
    return this.#enqueue(async () => {
      this.#assertBase(base);
      await this.#storage.verify(base.hashes);
    });
  }

  preview(edits: readonly ProjectEdit[], base = this.snapshot): ProjectSnapshot {
    this.#assertBase(base);
    return prepare(this.#host, edits, this.#state).snapshot;
  }

  async commit(label: string, edits: readonly ProjectEdit[], base = this.snapshot): Promise<ProjectSnapshot> {
    this.#assertBase(base);
    const next = prepare(this.#host, edits, this.#state);
    return this.#enqueue(async () => {
      this.#assertBase(base);
      const changes = diff(this.#state, next);
      if (!changes.length) {
        await this.#storage.verify(base.hashes);
        return base;
      }
      await this.#storage.apply(base.hashes, changes, false);
      const size = changes.reduce((n, c) => n + (c.before?.length ?? 0) + (c.after?.length ?? 0), 0);
      this.#undo.push({ label, changes, size });
      this.#redo = [];
      let total = this.#undo.reduce((n, step) => n + step.size, 0);
      while (this.#undo.length > 1 && (this.#undo.length > limits.history || total > limits.historyBytes))
        total -= this.#undo.shift()!.size;
      return this.#publish('commit', label, next, changes);
    });
  }

  undo() { return this.#replay('undo'); }
  redo() { return this.#replay('redo'); }

  #replay(type: 'undo' | 'redo') {
    const base = this.snapshot;
    return this.#enqueue(async () => {
      this.#assertBase(base);
      const undo = type === 'undo';
      const from = undo ? this.#undo : this.#redo;
      const step = from.at(-1);
      if (!step) throw new ProjectError('empty-history');
      const changes = undo ? step.changes.map(({ path, before, after }) =>
        ({ path, before: after, after: before })) : step.changes;
      const files = new Map(this.#state.files);
      for (const file of changes) {
        if (file.after) files.set(file.path, file.after);
        else files.delete(file.path);
      }
      const next = stateFrom(this.#host, files, this.#state);
      await this.#storage.apply(base.hashes, changes, false);
      from.pop();
      (undo ? this.#redo : this.#undo).push(step);
      return this.#publish(type, step.label, next, changes);
    });
  }

  refresh() {
    return this.#enqueue(async () => {
      const next = stateFrom(this.#host, await this.#storage.read(), this.#state);
      await this.#storage.verify(next.snapshot.hashes);
      const changes = diff(this.#state, next);
      if (!changes.length) return this.snapshot;
      this.#undo = [];
      this.#redo = [];
      return this.#publish('refresh', '', next, changes);
    });
  }

  #publish(type: ProjectEvent['type'], label: string, next: State, changes: readonly FileDelta[]): ProjectSnapshot {
    const paths = changes.map(c => c.path);
    const dirty = changedObjects(paths);
    const graph = new ResourceGraph(next.snapshot, this.#graph, dirty);
    const affected = new Set([...this.#graph.affected(dirty), ...graph.affected(dirty)]);
    this.#state = next;
    this.#graph = graph;
    const event = Object.freeze({
      type, label, revision: this.snapshot.revision,
      paths: Object.freeze(paths), affected: Object.freeze([...affected].sort()),
    });
    for (const listener of [...this.#listeners]) {
      // A failed observer cannot turn a successful durable write into a retry.
      try { listener(event); } catch { /* independent subscriber */ }
    }
    return this.snapshot;
  }
}

function copyFiles(files: ReadonlyMap<string, Uint8Array>): Map<string, Uint8Array> {
  const copy = new Map<string, Uint8Array>();
  for (const [path, data] of files) copy.set(path, new Uint8Array(data));
  return copy;
}

export class MemoryStorage implements ProjectStorage {
  readonly #host: KernelHost;
  #files: Map<string, Uint8Array>;

  constructor(host: KernelHost, files: ReadonlyMap<string, Uint8Array> = new Map()) {
    this.#host = host;
    this.#files = copyFiles(files);
  }

  async read() { return copyFiles(this.#files); }
  #check(expected: ReadonlyMap<string, string>) {
    if (expected.size !== this.#files.size) throw new ProjectError('conflict');
    for (const [path, bytes] of this.#files) {
      if (this.#host.digest(bytes) !== expected.get(path)) throw new ProjectError('conflict', path);
    }
  }
  async verify(expected: ReadonlyMap<string, string>) { this.#check(expected); }
  async apply(expected: ReadonlyMap<string, string>, changes: readonly FileDelta[]) {
    this.#check(expected);
    const next = new Map(this.#files);
    for (const change of changes) {
      if (change.after) next.set(change.path, new Uint8Array(change.after));
      else next.delete(change.path);
    }
    this.#files = next;
  }
}
