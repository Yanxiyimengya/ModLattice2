import { readShared, type ResourceRecord } from '../../../kernel';
import { documentJson } from '../bedrock';
import { validLocale } from '../languages';
import { requireSource as ensure } from './conflict';
import type { Index } from './codec';
import { nativeName, type Document, type File, type Row, type Slot } from './schema';

const folder = (path: string) => path.slice(0, path.lastIndexOf('/') + 1);
const tag = (path: string) => path.slice(path.lastIndexOf('/') + 1, -5);

export function effectiveName(root: string, file: File, record: ResourceRecord) {
  const path = root + nativeName(file);
  if (record.kind !== 'translation') return path;
  const locale = readShared(record, 'translation', 'locale');
  ensure(typeof locale === 'string' && validLocale(locale) && validLocale(tag(path)) &&
    path.endsWith('.lang'), 'locale', path);
  return folder(path) + locale + '.lang';
}

export function localeEdge(record: ResourceRecord, at: (string | number)[]) {
  const role = at.join('/');
  return record.references.find(edge => edge.role === 'locale/' + role || edge.role === 'bpLocale/' + role);
}

// A language list and an optional language-name table are separate documents.
// Use their owned edges, never a project-wide search and replace. A raw token
// may predate the last semantic rename even after the .lang has been edited.
export function localeSlots(index: Index) {
  const edited = new Map<string, Row[]>();
  const catalogs: Row[] = [];
  const result = new Map<Slot, string>();
  for (const row of index.files.values()) {
    if (row.record.kind === 'translation' && tag(row.path) !== tag(row.file.path)) {
      const prefix = folder(row.path);
      edited.set(prefix, [...edited.get(prefix) ?? [], row]);
    }
    if (/^texts\/(?:languages|language_names)\.json$/i.test(row.file.path)) catalogs.push(row);
  }
  if (edited.size) {
    const occupied = new Set<string>();
    for (const path of index.files.keys()) {
      const folded = path.normalize('NFC').toLowerCase();
      ensure(!occupied.has(folded), 'localeConflict', path);
      occupied.add(folded);
    }
  }
  for (const { path, file } of catalogs) {
    const scope = folder(path);
    const moved = edited.get(scope) ?? [];
    if (file.codec !== 'json') {
      ensure(!moved.length, 'localeCatalog', path);
      continue;
    }
    const names = file.path === 'texts/language_names.json';
    const bound = new Set<string>();
    let changed = false;
    for (const slot of file.slots) {
      if (names ? slot.field !== 'key' : slot.field !== 'reference') continue;
      const owner = index.records.get(slot.owner);
      const edge = owner && localeEdge(owner, slot.at);
      const target = edge && index.owners.get(edge.target);
      if (!target || target.record.kind !== 'translation') continue;
      const locale = tag(target.path);
      const token: unknown = JSON.parse(slot.token);
      if (folder(target.path) !== scope) {
        ensure(locale === token, 'localeScope', path);
        continue;
      }
      bound.add(target.owner);
      if (token !== locale) {
        ensure(!names || owner?.key === token || owner?.key === locale, 'localeConflict', path);
        changed = true;
        result.set(slot, locale);
      }
    }
    if (!changed && !moved.length) continue;
    const list = (render: boolean) => {
      let text = file.parts[0];
      for (const [i, slot] of file.slots.entries()) {
        text += (render && result.has(slot) ? JSON.stringify(result.get(slot)) : slot.token) + file.parts[i + 1];
      }
      const data: unknown = documentJson(file.path, text);
      ensure(Array.isArray(data), 'localeCatalog', path);
      const tags: unknown[] = names ? data.map(pair => Array.isArray(pair) ? pair[0] : null) : data;
      ensure(tags.every(v => typeof v === 'string' && validLocale(v)) && new Set(tags).size === tags.length,
        'localeConflict', path);
      return tags;
    };
    const before = list(false);
    list(true);
    for (const row of moved) ensure(bound.has(row.owner) || names && !before.includes(tag(row.file.path)) &&
      !before.includes(tag(row.path)), 'localeBinding', path);
  }
  return result;
}

// An authorized native rename must include the registered tables. Moving just
// the file must not silently drop or retarget a pre-existing link.
export function checkLocaleMoves(index: Index, docs: ReadonlyMap<string, Document>,
  moves: ReadonlyMap<string, string>, touched?: ReadonlySet<string>) {
  for (const [to, from] of moves) {
    const old = index.files.get(from);
    if (old?.record.kind !== 'translation') continue;
    const current = docs.get(to);
    ensure(current?.record.kind === 'translation' && folder(from) === folder(to), 'localeScope', from);
    for (const name of ['languages.json', 'language_names.json']) {
      const path = folder(from) + name;
      const previous = index.files.get(path);
      if (!previous) continue;
      const owns = (record?: ResourceRecord) => record?.references.some(edge =>
        edge.target === old.owner && /^(bpLocale|locale)\//.test(edge.role));
      const bound = owns(previous.record) || previous.file.definitions?.some(def => owns(index.records.get(def.id)));
      if (!bound && name === 'language_names.json') continue;
      const next = docs.get(path);
      ensure(bound && touched?.has(path) && next && (owns(next.record) || next.children.some(owns)),
        'localeBinding', path);
    }
  }
}
