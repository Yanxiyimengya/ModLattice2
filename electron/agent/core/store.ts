import { check } from './data';

// Each record is a single versioned task plus its audit metadata. The compare-and-swap
// reservation is committed before side effects. Store implementations are trusted.
export interface Entry {
  version: number;
  payload: string;
}
export interface Store {
  read(id: string): Entry | undefined;
  save(id: string, version: number, payload: string): void;
  ids?(): Iterable<string>;
  remove?(id: string, expectedVersion: number): void;
}
export class MemoryStore implements Store {
  readonly #entries = new Map<string, Entry>();
  ids() {
    return this.#entries.keys();
  }
  remove(id: string, expectedVersion: number) {
    check(this.#entries.get(id)?.version === expectedVersion, 'concurrent');
    this.#entries.delete(id);
  }
  read(id: string) {
    const entry = this.#entries.get(id);
    return entry && { ...entry };
  }
  save(id: string, version: number, payload: string) {
    check((this.#entries.get(id)?.version ?? 0) === version, 'concurrent');
    this.#entries.set(id, { version: version + 1, payload });
  }
}
