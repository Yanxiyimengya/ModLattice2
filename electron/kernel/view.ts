// ReadonlyMap alone only enforces compile-time immutability. Never expose the
// backing map to callbacks, including the third argument of forEach.
export class View<T> implements ReadonlyMap<string, T> {
  readonly #data: ReadonlyMap<string, T>;
  readonly #copy: (value: T) => T;

  constructor(data: ReadonlyMap<string, T>, copy: (value: T) => T = value => value) {
    this.#data = data;
    this.#copy = copy;
    Object.freeze(this);
  }

  get size() { return this.#data.size; }
  has(key: string) { return this.#data.has(key); }
  get(key: string) {
    const value = this.#data.get(key);
    return value === undefined ? undefined : this.#copy(value);
  }
  keys() { return this.#data.keys(); }
  *values(): MapIterator<T> {
    for (const value of this.#data.values()) yield this.#copy(value);
  }
  *entries(): MapIterator<[string, T]> {
    for (const [key, value] of this.#data) yield [key, this.#copy(value)];
  }
  [Symbol.iterator]() { return this.entries(); }
  forEach(fn: (value: T, key: string, map: ReadonlyMap<string, T>) => void, thisArg?: unknown) {
    for (const [key, value] of this) fn.call(thisArg, value, key, this);
  }
}
