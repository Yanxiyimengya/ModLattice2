import { failure, msg } from '../../i18n';
import type { Resource } from '../../api';
import { object, patch, pretty, strictJson, documentJson, type Catalog, type Entry, type Roots } from './bedrock';
import { encodeText, missing, projectFile, readDisk } from '../../files';
import { conflict, type Change } from '../../changes';

import {languageCatalog} from './native/languageFiles';
import { languageScope, emptyTable, nameKey, validLocale, validKey, validTranslation, primaryLocale, translatedName, texts, type LanguageUpdate, type LanguageTable } from './languages';
export { emptyTable, nameKey };
export type { LanguageUpdate };
// The pinned 1.26.70 language set is 27,860,111 bytes. Keep a bounded
// aggregate budget in both the reader and the transactional writer.
const tableLimit=32*1024*1024;
export const langLine = /^([^=\s#][^=]*?)=(.*?)(\s*##.*)?$/;
function lines(source: string) {
  return source.replace(/^\uFEFF/, '').split(/\r?\n/);
}
async function read(root: string, file: string) {
  try { return await readDisk(await projectFile(root, file)); }
  catch (e) { if (!missing(e)) throw e; }
}
export async function loadLanguages(root: string, roots: Roots, entries: Resource[], signal?: AbortSignal) {
  const table = emptyTable();
  if (roots.world || (roots.bp === undefined && roots.rp === undefined)) return table;
  const prefix = texts(roots);
  const manifest = await read(root, prefix + 'languages.json');
  table.hashes['languages.json'] = manifest?.hash ?? null;
  const locales = new Set<string>();
  if (manifest) {
    const list = strictJson(manifest.content);
    if (!languageCatalog(list)) throw failure('errors.languageList');
    table.declared=list;
    for (const value of list) locales.add(value);
  }
  for (const e of entries) {
    if (e.folder || !e.path.startsWith(prefix) || !e.path.endsWith('.lang')) continue;
    const locale = e.path.slice(prefix.length, -5);
    if (validLocale(locale)) locales.add(locale);
  }
  if (!locales.size) locales.add('en_US');
  table.sizes = {};
  let size = 0;
  for (const locale of locales) {
    signal?.throwIfAborted();
    const data = await read(root, prefix + locale + '.lang');
    table.hashes[locale] = data?.hash ?? null;
    if (!data) continue;
    table.sizes[locale] = data.bytes;
    size += data.bytes;
    if (size > tableLimit) throw failure('errors.tableSize');
    for (const line of lines(data.content)) {
      const match = line.match(langLine);
      if (!match) continue;
      const [, key, value] = match;
      if (!Object.hasOwn(table.strings, key)) Object.defineProperty(table.strings, key, { value: {}, enumerable: true });
      if (Object.hasOwn(table.strings[key], locale)) throw failure('errors.duplicateKey', { locale, key });
      table.strings[key][locale] = value;
    }
  }
  table.locales = [...locales];
  return table;
}
export function resolveLabel(entry: Entry, table: LanguageTable, display?: string) {
  const key = nameKey(entry);
  const explicit = display && (Object.hasOwn(table.strings, display) || display === key || /^(item|tile|entity)\..+\.name$/.test(display));
  entry.translation = explicit ? display : key;
  entry.literal = !!display && !explicit;
  return entry.literal ? display! : translatedName(table, entry.translation) || entry.id!;
}

export async function languageChanges(root: string, source: Catalog, update: LanguageUpdate, preview = false, sync=false): Promise<Change[]> {
  const catalog=languageScope(source,update.pack);
  if (!catalog) throw failure('errors.tableWrite');
  const { languages: table, roots } = catalog;
  if (table.error || roots.world || (roots.bp === undefined && roots.rp === undefined)) throw failure('errors.tableWrite');
  for (const key of new Set([...Object.keys(table.hashes), ...Object.keys(update.hashes)])) {
    if (table.hashes[key] !== update.hashes[key]) throw failure('errors.file', {
      path: texts(roots) + (key === 'languages.json' ? key : key + '.lang'), reason: msg('errors.conflict'),
    });
  }
  const removed = new Set(update.removedLocales ?? []);
  for (const locale of removed) {
    if (!validLocale(locale) || !table.locales.includes(locale) || update.locales.includes(locale)) throw failure('errors.locale');
  }
  const locales = [...new Set([...table.locales.filter(l => !removed.has(l)), ...update.locales])];
  if (!locales.length) throw failure('localization.keepOne');
  if (sync && !locales.includes('en_US')) locales.push('en_US');
  const primary = primaryLocale(locales);
  if (locales.length > 100 || locales.some(v => !validLocale(v))) throw failure('errors.locale');
  const changes: Change[] = [];
  const prefix = texts(roots);
  let total = locales.reduce((sum, lang) => sum + (table.sizes?.[lang] ?? 0), 0);
  async function change(name: string, expected: string | null, modify: (source: string) => string) {
    const path = prefix + name;
    const disk = await read(root, path);
    if ((disk?.hash ?? null) !== expected) throw conflict();
    const source = modify(disk?.content ?? '');
    if (source === disk?.content) return;
    const data = encodeText(path, source);
    if (name.endsWith('.lang')) total += data.length - (disk?.bytes ?? 0);
    changes.push({ file: await projectFile(root, path, preview ? 'plan' : true), hash: expected, data });
  }
  await change('languages.json', table.hashes['languages.json'], source => {
    if (!source) return pretty(locales);
    const existing = strictJson(source) as string[];
    for (let i = existing.length - 1; i >= 0; i--) {
      if (removed.has(existing[i]) || sync && existing.indexOf(existing[i])!==i) {
        source = patch(source, [i], undefined);
        existing.splice(i, 1);
      }
    }
    let n = existing.length;
    for (const locale of locales) if (!existing.includes(locale)) source = patch(source, [n++], locale);
    return source;
  });
  for (const locale of removed) {
    const hash = table.hashes[locale];
    if (hash) changes.push({ file: await projectFile(root, prefix + locale + '.lang'), hash, data: null });
  }
  const touched = new Set(update.cells.map(c => c.key));
  const edits = new Map<string, Map<string,string>>();
  for (const { locale, key, value } of update.cells) {
    if (!locales.includes(locale) || !validKey(key) || !validTranslation(value)) throw failure('errors.translation');
    if (!edits.has(locale)) edits.set(locale, new Map());
    edits.get(locale)!.set(key, value);
  }
  // Existing literal names become translation IDs only when their own row changes.
  for (const entry of catalog.objects) {
    if (!entry.literal || !entry.translation || !touched.has(entry.translation)) continue;
    if (!edits.has(primary)) edits.set(primary, new Map());
    const values = edits.get(primary)!;
    if (!values.has(entry.translation) && !table.strings[entry.translation]?.[primary]) {
      const literal = entry.gameName ?? entry.label;
      if (!validTranslation(literal)) throw failure('errors.translation');
      values.set(entry.translation, literal);
    }
  }
  for (const locale of locales) {
    const values = edits.get(locale) ?? new Map<string,string>();
    // Only an explicit sync may materialize a missing, already declared file.
    // Never introduce a new catalog entry without creating its .lang peer.
    if (!values.size && (table.hashes[locale] || !sync && table.declared?.includes(locale))) continue;
    await change(locale + '.lang', table.hashes[locale] ?? null, source => {
      const eol = source.includes('\r\n') ? '\r\n' : '\n';
      const result = lines(source).map(line => {
        const match = line.match(langLine);
        if (!match || !values.has(match[1])) return line;
        const value = values.get(match[1]);
        values.delete(match[1]);
        return match[1] + '=' + value + (match[3] ?? '');
      }).join(eol);
      let text = result;
      for (const [key, value] of values) {
        if (text && !text.endsWith('\n')) text += eol;
        text += key + '=' + value + eol;
      }
      return (source.startsWith('\uFEFF') ? '\uFEFF' : '') + text;
    });
  }
  if (total > tableLimit) throw failure('errors.tableSize');
  for (const entry of catalog.objects) {
    if (!entry.literal || !entry.translation || !touched.has(entry.translation)) continue;
    const disk = await read(root, entry.path);
    if (!disk || disk.hash !== entry.hash) throw conflict();
    const field = ['minecraft:' + entry.kind, 'components', 'minecraft:display_name'];
    const current = documentJson(entry.path,disk.content)[field[0]]?.components?.[field[2]];
    if (object(current)) field.push('value');
    const text = patch(disk.content, field, entry.translation);
    changes.push({ file: await projectFile(root, entry.path), hash: disk.hash, data: encodeText(entry.path, text) });
  }
  return changes;
}
