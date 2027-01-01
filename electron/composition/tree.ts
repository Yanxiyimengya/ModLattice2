// Plain data only. Definitions and codecs are supplied by the host and never read from a document.
export type Value = string | number | boolean | null | Value[] | { [key: string]: Value };
export type Params = Record<string, Value>;

export function isValue(input:unknown): input is Value {
  const pending:unknown[] = [input];
  const visited = new Set<object>();
  while (pending.length) {
    const next = pending.pop();
    if (next===null || typeof next==='string' || typeof next==='boolean' || typeof next==='number') continue;
    if (typeof next!=='object' || visited.has(next)) return false;
    visited.add(next);
    for (const child of Object.values(next)) pending.push(child);
  }
  return true;
}
export interface Block {
  id: string;
  /** Source of untouched tokens on a newly duplicated subtree. Never serialized by codecs. */
  copiedFrom?: string;
  type: string;
  params: Params;
  slots: Record<string, Block[]>;
}
export interface Slot {
  accepts: string[];
  /** Optional prompt in a vacant socket. Other empty sockets open on drag. */
  emptyLabel?: string;
  /** Opt in to splitting this list between adjacent copies of its owner. */
  splitLabel?: string;
  min?: number;
  max?: number;
  /** At most one populated slot in a named set. */
  exclusive?: string;
  /** Types of increasing rank. Types omitted from the list have equal, last rank. */
  order?: string[];
}
export interface Parameter {
  key: string;
  label: string;
  control: string;
  initial?: Value;
  optional?: boolean;
  min?: number;
  max?: number;
  step?: number;
}
export interface Definition {
  type: string;
  label: string;
  group: string;
  icon: string; // SVG path, viewBox 0 0 24 24
  tone: string;
  shape?: 'stack' | 'predicate';
  hidden?: boolean;
  parameters?: Parameter[];
  slots?: Record<string, Slot>;
  validate?: (block: Block) => string[];
}
export interface Location { parent: string; slot: string; index: number }
export interface Row extends Location { block: Block; depth: number }
export interface Codec<T> { read(value: T): Block; write(tree: Block): T }
export interface Rules {
  root: string;
  allow?: (block: Block, destination: Location, tree: Block) => boolean;
}
export interface Issue { id: string; reason: string }
export type Change = 'set' | 'insert' | 'remove' | 'move' | 'split' | 'update' | 'undo' | 'redo';
export type Listener = (tree: Block, change: Change) => void;

function check(value: unknown, stack = new Set<unknown>()) {
  if (value === null || typeof value === 'string' || typeof value === 'boolean' || Number.isFinite(value)) return;
  if (typeof value !== 'object' || stack.has(value) ||
    (!Array.isArray(value) && ![null, Object.prototype].includes(Object.getPrototypeOf(value)))) throw Error('Non-JSON value');
  stack.add(value);
  for (const child of Object.values(value)) check(child, stack);
  stack.delete(value);
}
function freeze<T>(value: T): T {
  if (value && typeof value === 'object') {
    for (const part of Object.values(value)) freeze(part);
    Object.freeze(value);
  }
  return value;
}
let sequence = 0;
const fresh = () => 'b' + (++sequence).toString(36) + '-' + crypto.randomUUID().slice(0, 8);

export class Registry {
  private types = new Map<string, Definition>();
  constructor(...definitions: Definition[]) { this.register(...definitions); }
  register(...definitions: Definition[]) {
    for (const d of definitions) {
      if (!d.type || this.types.has(d.type)) throw Error('Duplicate or missing type: ' + d.type);
      this.types.set(d.type, d);
    }
    return this;
  }
  get(type: string) {
    const d = this.types.get(type);
    if (!d) throw Error('Unregistered type: ' + type);
    return d;
  }
  list() { return [...this.types.values()]; }
  create(type: string, params?: Params): Block {
    const d = this.get(type);
    const defaults = (d.parameters ?? []).filter(p => p.initial !== undefined).map(p => [p.key, p.initial]);
    return { id: fresh(), type, params: structuredClone(params ?? Object.fromEntries(defaults)), slots: {} };
  }
}

export function rows(root: Block) {
  const result = new Map<string, Row>();
  function walk(block: Block, parent: string, slot: string, index: number, depth: number) {
    if (!block || typeof block.id !== 'string' || !block.id || result.has(block.id) ||
        !block.params || !block.slots || [block.params, block.slots].some(v => Array.isArray(v) || typeof v !== 'object'))
      throw Error('Malformed block or duplicate ID');
    result.set(block.id, { block, parent, slot, index, depth });
    for (const [name, items] of Object.entries(block.slots)) {
      if (!Array.isArray(items)) throw Error('Expected a child list');
      items.forEach((child, i) => walk(child, block.id, name, i, depth + 1));
    }
  }
  walk(root, '', '', 0, 0);
  return result;
}

function compatible(slots: Record<string,Slot>, parent: Block, key: string) {
  const group = slots[key].exclusive;
  return !group || !Object.keys(slots).some(k => k !== key && slots[k].exclusive === group && parent.slots[k]?.length);
}

function ordered(slot: Slot, children: Block[]) {
  const rank = (b: Block) => {
    const i = slot.order?.indexOf(b.type) ?? -1;
    return i < 0 ? Infinity : i;
  };
  return children.every((child, i) => slot.accepts.includes(child.type) && (!i || rank(children[i-1]) <= rank(child)));
}

/** Destination indices are gaps in the original list, before a moved child is taken out. */
export class BlockTree {
  private past: Block[] = [];
  private future: Block[] = [];
  private listeners = new Set<Listener>();
  private root!: Block;
  private index!: Map<string, Row>;
  constructor(readonly registry: Registry, readonly rules: Rules, initial: Block, private limit = 80) {
    this.set(initial, false);
  }
  get tree() { return this.root; } // immutable snapshot
  getTree() { return structuredClone(this.root); }
  row(id: string) { return this.index.get(id); }
  onChange(listener: Listener) {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }
  import<T>(source: T, adapter: Codec<T>) { this.set(adapter.read(source)); }
  export<T>(adapter: Codec<T>): T { return adapter.write(this.getTree()); }
  validate(tree = this.root): Issue[] {
    this.inspect(tree);
    return [...rows(tree).values()].flatMap(({ block }) =>
      (this.registry.get(block.type).validate?.(block) ?? []).map(reason => ({ id: block.id, reason })));
  }
  private inspect(tree: Block) {
    check(tree);
    if (tree.type !== this.rules.root) throw Error('Wrong root');
    const index = rows(tree);
    for (const { block } of index.values()) {
      const spec = this.registry.get(block.type).slots ?? {};
      if (Object.keys(block.slots).some(key => !Object.hasOwn(spec, key))) throw Error('Unknown slot');
      for (const [key, slot] of Object.entries(spec)) {
        const children = Object.hasOwn(block.slots, key) ? block.slots[key] : [];
        if ((children.length && !compatible(spec,block,key)) || children.length < (slot.min ?? 0) || children.length > (slot.max ?? Infinity) || !ordered(slot, children))
          throw Error('Invalid children: ' + key);
      }
    }
    return index;
  }
  private publish(tree: Block, change: Change, record = true) {
    const index = this.inspect(tree);
    if (record) {
      if (this.limit > 0) {
        this.past.push(this.root);
        if (this.past.length > this.limit) this.past.shift();
      }
      this.future = [];
    }
    this.root = freeze(tree);
    this.index = index;
    for (const listener of this.listeners) listener(tree, change);
  }
  set(tree: Block, record = true) {
    this.publish(structuredClone(tree), 'set', record);
    if (!record) { this.past = []; this.future = []; }
  }
  get canUndo() { return !!this.past.length; }
  get canRedo() { return !!this.future.length; }
  undo() {
    if (!this.canUndo) return;
    this.future.push(this.root);
    this.publish(this.past.pop()!, 'undo', false);
  }
  redo() {
    if (!this.canRedo) return;
    this.past.push(this.root);
    this.publish(this.future.pop()!, 'redo', false);
  }
  private slot(parent: Block, key: string) {
    const slots = this.registry.get(parent.type).slots;
    return slots && Object.hasOwn(slots, key) ? slots[key] : undefined;
  }
  canRemove(id: string) {
    const row = this.row(id);
    const owner = row && this.row(row.parent)?.block;
    return !!row && !!owner && owner.slots[row.slot].length > (this.slot(owner, row.slot)?.min ?? 0);
  }
  canPlace(block: Block, to: Location) {
    let target = this.row(to.parent);
    if (!target || !Number.isInteger(to.index)) return false;
    const slot = this.slot(target.block, to.slot);
    if (!slot?.accepts.includes(block.type) || !compatible(this.registry.get(target.block.type).slots!,target.block,to.slot)) return false;
    const list = Object.hasOwn(target.block.slots, to.slot) ? [...target.block.slots[to.slot]] : [];
    if (to.index < 0 || to.index > list.length) return false;
    const old = this.row(block.id);
    let index = to.index;
    if (old) {
      if (old.block.type !== block.type) return false;
      if (old.parent === to.parent && old.slot === to.slot) {
        list.splice(old.index, 1);
        if (index > old.index) index--;
        if (index === old.index) return false;
      } else if (!this.canRemove(block.id)) return false;
      while (target) {
        if (target.block.id === block.id) return false;
        target = this.row(target.parent);
      }
    }
    list.splice(index, 0, block);
    return list.length <= (slot.max ?? Infinity) && ordered(slot, list) && (this.rules.allow?.(block, to, this.root) ?? true);
  }
  insert(block: Block, to: Location) {
    if (this.row(block.id) || !this.canPlace(block, to)) throw Error('Invalid insertion');
    const tree = this.getTree();
    const parent = rows(tree).get(to.parent)!.block;
    if (!Object.hasOwn(parent.slots, to.slot)) Object.defineProperty(parent.slots, to.slot,
      { value: [], writable: true, enumerable: true, configurable: true });
    parent.slots[to.slot].splice(to.index, 0, structuredClone(block));
    this.publish(tree, 'insert');
  }
  update(id: string, params: Params) {
    const tree = this.getTree();
    rows(tree).get(id)!.block.params = structuredClone(params);
    this.publish(tree, 'update');
  }
  copy(id: string) {
    const block = structuredClone(this.row(id)!.block);
    for (const row of rows(block).values()) {
      row.block.copiedFrom = row.block.id;
      row.block.id = fresh();
    }
    return block;
  }
  // Keep the moved suffix's IDs. Only the owner and its other slots are copied.
  // A split is one publication so a host document also gets exactly one undo step.
  private splitPlan(id: string) {
    const first = this.row(id);
    const owner = first && this.row(first.parent);
    if (!first || !owner?.depth || !first.index) return;
    const spec = this.slot(owner.block, first.slot);
    if (!spec?.splitLabel || first.index < (spec.min ?? 0)) return;
    const tail = owner.block.slots[first.slot].slice(first.index);
    if (tail.length < (spec.min ?? 0)) return;
    const right = structuredClone({ ...owner.block, slots: { ...owner.block.slots, [first.slot]: [] } });
    for (const row of rows(right).values()) row.block.id = fresh();
    right.slots[first.slot] = tail;
    const to = { parent: owner.parent, slot: owner.slot, index: owner.index + 1 };
    if (!this.canPlace(right, to)) return;
    const tree = this.getTree(), index = rows(tree);
    index.get(first.parent)!.block.slots[first.slot].splice(first.index);
    index.get(to.parent)!.block.slots[to.slot].splice(to.index, 0, right);
    if (this.rules.allow) {
      for (const row of rows(right).values()) {
        if (row.depth && !this.rules.allow(row.block, row, tree)) return;
      }
    }
    return tree;
  }
  canSplit(id: string) { return !!this.splitPlan(id); }
  split(id: string) {
    const plan = this.splitPlan(id);
    if (!plan) throw Error('Invalid split');
    this.publish(plan, 'split');
  }
  move(id: string, to: Location) {
    if (!this.canPlace(this.row(id)!.block, to)) throw Error('Invalid move');
    this.relocate(id, to);
  }
  remove(id: string) {
    if (!this.canRemove(id)) throw Error('Invalid removal');
    this.relocate(id);
  }
  private relocate(id: string, to?: Location) {
    const tree = this.getTree(), index = rows(tree);
    const from = index.get(id)!;
    const list = index.get(from.parent)!.block.slots[from.slot];
    const [block] = list.splice(from.index, 1);
    if (to) {
      const owner = index.get(to.parent)!.block;
      if (!Object.hasOwn(owner.slots, to.slot)) Object.defineProperty(owner.slots, to.slot,
        { value: [], writable: true, enumerable: true, configurable: true });
      const dest = owner.slots[to.slot];
      dest.splice(to.index - Number(dest === list && from.index < to.index), 0, block);
    }
    this.publish(tree, to ? 'move' : 'remove');
  }
}
