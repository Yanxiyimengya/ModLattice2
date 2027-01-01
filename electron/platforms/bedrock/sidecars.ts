import { findNodeAtLocation, parseTree } from 'jsonc-parser';
import { patch, pretty, strictJson } from './bedrock';
import { conflict, optional } from '../../changes';
import { digest, encodeText } from '../../files';
import type { Tree } from './folders';
import { patchRecord } from '../../kernel/json';
import { isObject } from './schema';

// Folder IDs and (atlas, key) remain stable when earlier entries are removed.
// Patch each retained row against its own token range, never a neighbour's range.
export function patchRows(text: string, next: object, field: 'folders' | 'bindings', records: readonly object[]) {
  const previous: unknown = strictJson(text);
  if (!isObject(previous) || !Array.isArray(previous[field])) throw conflict();
  const updated = patchRecord(text, { ...previous, ...next, [field]: previous[field] });
  const bom = updated.startsWith('\uFEFF') ? 1 : 0;
  const tree = parseTree(updated.slice(bom));
  const array = tree && findNodeAtLocation(tree, [field]);
  if (array?.type !== 'array') throw conflict();
  const start = array.offset + bom + 1;
  const original = new Map<string, string>();
  const identity = (row: object) => field === 'folders' ? Reflect.get(row, 'id') :
    JSON.stringify([Reflect.get(row, 'atlas'), Reflect.get(row, 'key')]);
  const gaps: string[] = [];
  let offset = start;
  for (const [i, node] of (array.children ?? []).entries()) {
    const row = previous[field][i];
    if (!isObject(row)) throw conflict();
    const at = node.offset + bom;
    gaps.push(updated.slice(offset, at));
    offset = at + node.length;
    original.set(identity(row), updated.slice(at, offset));
  }
  const lines = records.map((record, i) => {
    const old = original.get(identity(record));
    const sep = gaps[i] ?? (i ? ',' : '') + (gaps[0] ?? '');
    return sep + (old ? patchRecord(old, record) : JSON.stringify(record));
  });
  return updated.slice(0, start) + lines.join('') + updated.slice(offset);
}

export async function folderBytes(file: string, expected: string | null, tree: Tree) {
  const bytes = await optional(file);
  if ((bytes ? digest(bytes) : null) !== expected) throw conflict();
  const source = bytes ? patchRows(bytes.toString('utf8'), tree, 'folders', tree.folders) : pretty(tree);
  return encodeText(file, source);
}

// Move the member name, not its parsed value. Re-encoding an import rule
// would also re-encode opaque fields and wide numbers owned by other tools.
export function moveImport(text: string, source: string, destination: string, prefix: string) {
  const value: unknown = strictJson(text);
  if (!isObject(value) || !isObject(value.files) || !Object.hasOwn(value.files, source) ||
      !destination.startsWith(prefix) || Object.hasOwn(value.files, destination)) throw conflict();
  const bom = text.startsWith('\uFEFF') ? 1 : 0;
  const json = parseTree(text.slice(bom));
  const key = json && findNodeAtLocation(json, ['files', source])?.parent?.children?.[0];
  if (!key || key.value !== source) throw conflict();
  const at = key.offset + bom;
  const renamed = text.slice(0, at) + JSON.stringify(destination) + text.slice(at + key.length);
  const folder = destination.slice(prefix.length).split('/').slice(1, -1).join('/');
  return patch(renamed, ['files', destination, 'folder'], folder);
}
