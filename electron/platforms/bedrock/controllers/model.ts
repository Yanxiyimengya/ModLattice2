import {read, record} from '../../../serialization/values';
import { findNodeAtLocation, parseTree } from 'jsonc-parser';
import { object, patch, resourceJson, validControllerId } from '../bedrock';
import { failure } from '../../../i18n';

export type Side = 'rp' | 'bp';
export type Data = Record<string, unknown>;
export type Path = (string | number)[];
export interface Controller { initial_state?: string; states: Record<string, Data> }
export const root = 'animation_controllers';
export const stateName = (name: string) => /^[A-Za-z_][\w.-]*$/.test(name);
export const list = (value: unknown): unknown[] => Array.isArray(value) ? value : [];
export const initial = (controller?: Controller) => controller?.initial_state ?? 'default';
export function entries(value: unknown) {
  return list(value).flatMap((row, index) => {
    const pairs = typeof row === 'string' ? [[row, undefined] as const] : object(row) ? Object.entries(row) : [];
    return pairs.map(([name, expression]) => ({ name, expression, index, simple: pairs.length === 1 }));
  });
}
export function aliases(controller?: unknown) {
  return [...new Set(Object.values(record(read(controller,'states'))).flatMap(s => entries(read(s,'animations')).map(e => e.name)))];
}

// JSON object keys are addresses here. Rename just the property token, preserving
// the order of transitions, the spelling of numbers and untouched extensions.
export function renameKey(text: string, keys: Path, next: string) {
  const tree = parseTree(text.replace(/^\uFEFF/, ' '));
  const node = tree && findNodeAtLocation(tree, keys)?.parent?.children?.[0];
  if (!node || node.type !== 'string' || findNodeAtLocation(tree!, [...keys.slice(0,-1), next]))
    throw failure('ac.name');
  return text.slice(0, node.offset) + JSON.stringify(next) + text.slice(node.offset + node.length);
}

export function editState(text: string, id: string, name: string, next: string | null) {
  const base = [root, id], keys = [...base, 'states'];
  const controller: Controller = resourceJson(text)[root][id], states = controller.states;
  if (next === name) return text;
  if (!Object.hasOwn(states, name) || (next !== null && (!stateName(next) || Object.hasOwn(states, next)))) throw failure('ac.name');
  const other = Object.keys(states).find(k => k !== name);
  if (!next && !other) throw failure('ac.last');
  if (initial(controller) === name) text = patch(text, [...base, 'initial_state'], next ?? other);
  for (const [key, state] of Object.entries(states)) {
    if (!next && key === name) continue;
    // Descending indices so deleting an edge cannot shift the next edit.
    for (const { name: target, index, simple } of entries(state?.transitions).reverse()) {
      if (target !== name) continue;
      const at = [...keys, key, 'transitions', index];
      if (typeof read(state,'transitions',index) === 'string') text = patch(text, at, next ?? undefined);
      else if (next) text = renameKey(text, [...at, name], next);
      else text = patch(text, simple ? at : [...at, name], undefined);
    }
  }
  const result = next ? renameKey(text, [...keys, name], next) : patch(text, [...keys, name], undefined);
  resourceJson(result);
  return result;
}

export function editController(text: string, id: string | undefined, next: string) {
  if (id === next) return text;
  if (!validControllerId(next) || Object.hasOwn(resourceJson(text)[root], next)) throw failure('ac.invalidId');
  return id ? renameKey(text, [root, id], next) : patch(text, [root, next], { initial_state:'default', states:{ default:{} } });
}

export type ListField = 'animations'|'transitions'|'on_entry'|'on_exit'|'sound_effects'|'particle_effects';
export type ListEdit = { add: unknown } | { index: number; value?: unknown } | { index: number; move: -1|1 };
export function editList(text: string, id: string, name: string, field: ListField, edit: ListEdit) {
  const at = [root,id,'states',name,field];
  const rows = resourceJson(text)[root][id].states[name][field];
  if (rows !== undefined && !Array.isArray(rows)) throw failure('errors.fieldStructure');
  if ('add' in edit) return rows ? patch(text,[...at,rows.length],edit.add) : patch(text,at,[edit.add]);
  const i = edit.index;
  if (!rows || !Object.hasOwn(rows,i)) throw failure('errors.fieldStructure');
  if (!('move' in edit) && edit.value === undefined) return patch(text,rows.length === 1 ? at : [...at,i],undefined);
  const tree = parseTree(text.replace(/^\uFEFF/, ' '))!;
  const node = findNodeAtLocation(tree, [...at, i])!;
  // A native row can change between a short string and a one-key object.
  if (!('move' in edit)) return text.slice(0,node.offset) + JSON.stringify(edit.value) + text.slice(node.offset+node.length);
  const other = findNodeAtLocation(tree,[...at,i+edit.move]);
  if (!other) return text;
  const [a,b] = node.offset < other.offset ? [node,other] : [other,node];
  return text.slice(0,a.offset) + text.slice(b.offset,b.offset+b.length) + text.slice(a.offset+a.length,b.offset)
    + text.slice(a.offset,a.offset+a.length) + text.slice(b.offset+b.length);
}
