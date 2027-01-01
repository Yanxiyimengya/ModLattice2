import { isDeepStrictEqual } from 'node:util';
import type { ProjectSnapshot } from '../../kernel';
import { ensure } from './schema';
import { KeyReference } from './workspace/conflict';
import { renderer, rows, type Index } from './workspace/codec';
import type { Row } from './workspace/schema';
import { roleTargets } from './workspace/graph';

function references(row: Row) {
  if (row.file.codec !== 'json') return [];
  return row.file.slots.flatMap(slot => slot.field === 'reference'
    ? [{ owner: slot.owner, role: slot.role, form: slot.form, at: slot.at, position: slot.position }] : []);
}

// Binding runs again on the proposed bytes. In particular, a previously missing
// reference may acquire the new name without any edit to its own file.
function verify(before: Index, candidate: ProjectSnapshot, entry: Row, key: string) {
  const after = rows(candidate);
  ensure(after.records.get(entry.owner)?.key === key, 'value', entry.path);
  for (const [id, row] of before.owners) {
    const next = after.owners.get(id);
    if (next?.file.id !== row.file.id || !isDeepStrictEqual(
      before.records.get(id)?.references, after.records.get(id)?.references)) {
      throw new KeyReference(row.path);
    }
    if (row.owner !== id) continue;
    const original = references(row), proposed = references(next);
    if (!isDeepStrictEqual(original, proposed)) {
      const changed = proposed.find((slot, i) => !isDeepStrictEqual(slot, original[i]));
      throw new KeyReference(row.path, changed?.at);
    }
  }
}

// Only the semantic action can request more than the declaration. Resolve
// incoming edges by ID and re-render their typed slots using the same codec
// as a build. Commands and scripts have tracked edges, but no writable slots.
export function planItemKey(base: ProjectSnapshot, index: Index, entry: Row, key: string,
  native: boolean, expected: Map<string, Uint8Array>) {
  const targets = new Set([entry]);
  for (const [id, row] of index.owners) {
    const { file } = row;
    const record = index.records.get(id);
    ensure(record, 'owner', row.path);
    if (file.member === entry.file.member && file.subpack === entry.file.subpack) {
      ensure(record.kind !== 'item' || id === entry.owner || record.key !== key, 'value', row.path);
    }
    for (const { role, target } of record.references) {
      if (target !== entry.owner) continue;
      const declared = file.links?.some(link => link.id === id && link.role === role);
      if (!declared && !roleTargets(role, 'item')) continue;
      const slots = file.codec === 'json' ? file.slots.filter(slot => slot.owner === id &&
        slot.field === 'reference' && slot.role === role && slot.form === 'key') : [];
      if (!declared || native || slots.length !== 1) throw new KeyReference(row.path, slots[0]?.at);
      targets.add(row);
    }
  }
  if (!native) {
    const records = new Map(index.records);
    records.set(entry.owner, { ...entry.record, key });
    const render = renderer(base, { ...index, records });
    for (const row of targets) expected.set(row.path, render(row));
  }
  return (candidate: ProjectSnapshot) => verify(index, candidate, entry, key);
}
