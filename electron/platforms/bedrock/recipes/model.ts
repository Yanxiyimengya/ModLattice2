import {record} from '../../../serialization/values';
import { formatAtLeast } from '../compatibility/bedrock';
import { object, versionNumber } from '../bedrock';
import { failure } from '../../../i18n';
import { recipeTypes, stations, type Preset, type RecipeType } from './presets';

export type Data = Record<string, unknown>;
export const visibleIndices = (size: number) => size === 2 ? [0,1,3,4] : [0,1,2,3,4,5,6,7,8];
export type Value = string | Data;
export interface Slot {
  id: string;
  role: 'ingredient' | 'result' | 'input' | 'template' | 'base' | 'addition' | 'reagent' | 'output';
  index: number;
  path: (string | number)[];
  value?: Value;
  symbol?: string;
  output: boolean;
  potion: boolean;
  tags: boolean;
  counts: boolean;
}
export function format(value: unknown) {
  return typeof value === 'string' && /^\d+\.\d+$/.test(value) ? value + '.0' : String(value ?? '');
}
export const reference = (v?: Value) => String(typeof v === 'string' ? v : v?.item ?? v?.tag ?? '');
export const isTag = (v?: Value) => object(v) && Object.hasOwn(v, 'tag');
export const amount = (v?: Value) => object(v) && typeof v.count==='number' && Number.isInteger(v.count) && v.count > 0 ? v.count : 1;
export const baseId = (id: string) => id.replace(/^([^:]+:[^:]+):-?\d+$/, '$1');
export const prefix = 'minecraft:recipe_';
export function rootOf(json: Data) {
  const keys = object(json) ? Object.keys(json).filter(k => k.startsWith(prefix)) : [];
  if (keys.length !== 1 || !object(json[keys[0]])) throw failure('recipe.structure');
  return keys[0];
}
export const asList = (v: unknown): unknown[] => v === undefined ? [] : Array.isArray(v) ? v : [v];
export type Recipe = ReturnType<typeof projectRecipe>;

// Grid coordinates use a fixed stride of three, even on a two-column canvas.
// The origin belongs to a Monaco revision. It is never a recipe field.
export function projectRecipe(json: Data, offset = 0) {
  const key = rootOf(json), data = record(json[key]);
  const type = key.slice(prefix.length) as RecipeType;
  if (!recipeTypes.includes(type)) throw failure('recipe.sourceOnly');
  const craft = type === 'shaped' || type === 'shapeless';
  const known = Array.isArray(data.tags) ? data.tags.filter(tag => stations.shapeless.includes(tag)) : [];
  const station = known.length === 1 ? known[0] : undefined;
  const mode: Preset = type === 'shapeless' && (station === 'stonecutter' || station === 'cartography_table') ? station : type;
  const number = versionNumber(format(json.format_version));
  const inputs: Slot[] = [], outputs: Slot[] = [];
  function slot(role: Slot['role'], path: Slot['path'], value?: unknown, symbol?: string) {
    if (value!==undefined && typeof value!=='string' && !object(value)) throw failure('recipe.structure');
    const output = role === 'result' || role === 'output';
    const list = output ? outputs : inputs;
    const index = list.length;
    list.push({ id: (output ? 'out' : 'in') + index, role, index, path, value, symbol, output,
      potion: type === 'brewing_mix' && role !== 'reagent',
      tags: !output && ((craft && formatAtLeast(format(json.format_version),'recipe.tag')) || type === 'smithing_trim' || type === 'furnace'),
      counts: craft && (output || mode === 'shapeless') });
  }
  if (type === 'shaped') {
    const pattern = data.pattern ?? [];
    if (!Array.isArray(pattern) || pattern.length > 3 || pattern.some(line => typeof line !== 'string' || line.length > 3)
      || data.key !== undefined && !object(data.key)) throw failure('recipe.pattern');
    for (let i = 0; i < 9; i++) {
      const x = i % 3 - offset % 3, y = Math.floor(i/3) - Math.floor(offset/3);
      const char = pattern[y]?.[x];
      const symbol = char && char !== ' ' ? char : undefined;
      slot('ingredient', symbol ? ['key', symbol] : ['pattern'], symbol && data.key?.[symbol], symbol);
    }
  } else if (type === 'shapeless') {
    if (data.ingredients !== undefined && !Array.isArray(data.ingredients)) throw failure('recipe.structure');
    for (const value of data.ingredients ?? []) slot('ingredient', ['ingredients',inputs.length], value);
    const limit = mode === 'stonecutter' ? 1 : mode === 'cartography_table' ? 2 : 9;
    if (inputs.reduce((n,s) => n + amount(s.value),0) < limit) slot('ingredient', ['ingredients',inputs.length]);
  } else if (type.startsWith('smithing')) {
    for (const role of ['template','base','addition'] as const) slot(role, [role], data[role]);
  } else {
    slot('input', ['input'], data.input);
    if (type.startsWith('brewing')) slot('reagent', ['reagent'], data.reagent);
  }
  if (craft) {
    if (Array.isArray(data.result)) {
      for (const value of data.result) slot('result', ['result',outputs.length], value);
      if (!outputs.length) slot('result',['result',0]);
    } else slot('result', ['result'], data.result);
  } else if (type === 'smithing_transform') slot('result', ['result'], data.result);
  else if (type !== 'smithing_trim') slot('output', ['output'], data.output);
  const used = inputs.reduce((n,s) => s.value === undefined ? n : n + amount(s.value),0);
  const small = type === 'shaped' ? !inputs.some(s => s.symbol && (s.index % 3 === 2 || s.index >= 6)) : used <= 4;
  return { json, key, type, mode, craft, data, inputs, outputs, offset, used, small, number,
    slots:[...inputs,...outputs], grid:mode === 'shaped' || mode === 'shapeless' };
}

// Copy-on-write. The source writer can follow a changed or moved ingredient
// back to its original object, including when a pattern key is split in two.
export const originals = new WeakMap<Data,Data>();
export function withFields(value: Data, changes: Data) {
  const copy = { ...value };
  for (const [key,v] of Object.entries(changes)) {
    if (v === undefined) delete copy[key];
    else copy[key] = v;
  }
  originals.set(copy, originals.get(value) ?? value);
  return copy;
}
export function replaceItem(recipe: Recipe, slot: Slot, id: string, tag = false): Value {
  if (tag && !slot.tags) throw failure('recipe.tagUnsupported');
  const old = slot.value;
  if (recipe.type === 'smithing_transform') return id;
  if (recipe.type === 'smithing_trim' && !object(old)) return tag ? {tag:id} : id;
  if (old !== undefined && typeof old !== 'string' && !object(old)) throw failure('recipe.sourceOnly');
  if (!tag && (typeof old === 'string' || !recipe.craft && old === undefined)) return id;
  const fields = tag ? { tag:id, item:undefined } : { item:id, tag:undefined };
  if (tag && object(old) && old.data !== undefined) throw failure('recipe.removeData');
  return withFields(object(old) ? old : {},fields);
}

function encodeGrid(r: Recipe, cells: (Value | undefined)[]) {
  const keys: Data = { ...record(r.data.key) };
  const chars = cells.map(value => {
    if (value === undefined) return ' ';
    // Never merge objects with unrecognized fields on the basis of rounded JS numbers.
    const simple = object(value) && Object.keys(value).every(k => k === 'item' || k === 'tag');
    const same = Object.keys(keys).find(k => keys[k] === value || (simple && JSON.stringify(keys[k]) === JSON.stringify(value)));
    if (same) return same;
    const symbol = [...'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz#'].find(c => !Object.hasOwn(keys,c));
    if (!symbol) throw failure('recipe.pattern');
    keys[symbol] = value;
    return symbol;
  });
  for (const slot of r.inputs) if (slot.symbol && !chars.includes(slot.symbol)) delete keys[slot.symbol];
  const indices = chars.flatMap((c,i) => c === ' ' ? [] : [i]);
  const pattern: string[] = [];
  let offset = 0;
  if (indices.length) {
    const xs = indices.map(i => i % 3);
    const x = Math.min(...xs), width = Math.max(...xs) - x + 1;
    offset = Math.floor(indices[0]/3)*3 + x;
    for (let i = offset; i <= indices.at(-1)!; i+=3) pattern.push(chars.slice(i,i+width).join(''));
  }
  return { fields:{ pattern, key:keys }, offset };
}
export interface Change { fields: Data; offset?: number; type?: RecipeType }
export function editSlot(r: Recipe, slot: Slot, value?: Value, swap?: Slot): Change {
  if (swap && (slot.output || swap.output || slot.potion || swap.potion ||
    r.type === 'brewing_container' || r.type.startsWith('smithing'))) throw failure('recipe.incompatible');
  const role = slot.role;
  if (role === 'ingredient') {
    const cells = r.inputs.map(s => s.value);
    if (swap) cells[swap.index] = cells[slot.index];
    cells[slot.index] = value;
    if (r.type === 'shaped') {
      if (r.inputs.some(s => s.symbol && s.value === undefined && s !== slot)) throw failure('recipe.pattern');
      return encodeGrid(r,cells);
    }
    return { fields:{ ingredients:cells.filter(v => v !== undefined) } };
  }
  if (role === 'result' && r.craft && Array.isArray(r.data.result)) {
    const result = r.data.result.slice();
    if (value === undefined) result.splice(slot.index,1);
    else result[slot.index] = value;
    return { fields:{ result } };
  }
  return { fields:swap ? { [role]:value, [swap.role]:slot.value } : { [role]:value } };
}

export function fillEmptySlots(r: Recipe, value: Value, indices: readonly number[]): Change {
  if (r.type !== 'shaped') throw failure('recipe.sourceOnly');
  if (r.inputs.some(s => s.symbol && s.value === undefined)) throw failure('recipe.pattern');
  const cells = r.inputs.map(s => s.value);
  for (const index of indices) if (cells[index] === undefined) cells[index] = value;
  return encodeGrid(r,cells);
}

export function convertCraft(r: Recipe, layout: number): Change {
  if (!r.grid || r.used > layout*layout) throw failure('recipe.capacity');
  if (r.type === 'shaped') {
    if (Object.keys(r.data.key ?? {}).some(k => !r.inputs.some(s => s.symbol === k)) || r.data.ingredients !== undefined
      || r.inputs.some(s => s.symbol && s.value === undefined)) throw failure('recipe.sourceOnly');
    return { type:'shapeless', offset:0, fields:{ pattern:undefined, key:undefined, assume_symmetry:undefined,
      ingredients:r.inputs.map(s => s.value).filter(v => v !== undefined) } };
  }
  if (r.data.pattern !== undefined || r.data.key !== undefined) throw failure('recipe.sourceOnly');
  const cells: (Value | undefined)[] = Array(9).fill(undefined);
  let n = 0;
  for (const {value} of r.inputs) if (value !== undefined) {
    if (object(value) && value.count !== undefined && (typeof value.count!=='number'||!Number.isInteger(value.count) || value.count < 1)) throw failure('recipe.quantity');
    const entry = object(value) && value.count !== undefined ? withFields(value,{count:undefined}) : value;
    for (let j=0; j<amount(value); j++,n++) cells[Math.floor(n/layout)*3 + n%layout] = entry;
  }
  const grid = encodeGrid(r,cells);
  return { type:'shaped', offset:0, fields:{ ...grid.fields, ingredients:undefined } };
}
