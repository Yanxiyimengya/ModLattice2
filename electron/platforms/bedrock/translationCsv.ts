import { failure } from '../../i18n';
import { bedrockLocales, validKey, validTranslation, type LanguageUpdate } from './languages';

export const csvLimitMiB = 8;
export interface TranslationCsv {
  locales: string[];
  keys: string[];
  cells: LanguageUpdate['cells'];
}

// Short headers in Godot spreadsheets use the project's conventional Bedrock variant.
const aliases = new Map<string,string>([
  ['zh_hans','zh_CN'], ['zh_hant','zh_TW'], ['pt','pt_BR'],
]);
for (const locale of bedrockLocales) {
  const short = locale.slice(0, 2);
  if (!aliases.has(short)) aliases.set(short, locale);
  aliases.set(locale.toLowerCase(), locale);
}

// Native .lang values are single-line. Reject a quoted newline as one bad cell,
// without treating its continuation as another translation ID.
function* records(source: string) {
  let start = 0, line = 1;
  while (start < source.length) {
    const row: string[] = [];
    while (true) {
      if (row.length >= 128) throw failure('localization.csvLimit');
      if (source[start] === '"') {
        const begin = ++start;
        while (start < source.length && source[start] !== '\r' && source[start] !== '\n') {
          if (source[start] !== '"') start++;
          else if (source[start + 1] === '"') start += 2;
          else break;
        }
        if (source[start] !== '"') throw failure('localization.csvQuotes', { line });
        row.push(source.slice(begin, start++).replace(/""/g, '"'));
      } else {
        const begin = start;
        while (start < source.length && !/[,"\r\n]/.test(source[start])) start++;
        row.push(source.slice(begin, start));
      }
      if (source[start] !== ',') break;
      start++;
    }
    if (start < source.length && !/[\r\n]/.test(source[start])) throw failure('localization.csvQuotes', { line });
    if (row.length > 1 || row[0].trim()) yield { row, line };
    if (source[start] === '\r') start++;
    if (source[start] === '\n') start++;
    line++;
  }
}

export function parseTranslations(bytes: ArrayBuffer, projectLocales: string[] = []): TranslationCsv {
  if (bytes.byteLength > csvLimitMiB * 1024 * 1024) throw failure('errors.fileLimit', { limit: csvLimitMiB });
  let source: string;
  try { source = new TextDecoder('utf-8', { fatal: true }).decode(bytes); }
  catch { throw failure('errors.utf8'); }
  const columns = new Map<number,string>();
  const keys = new Set<string>();
  const locales = new Set<string>();
  const cells: TranslationCsv['cells'] = [];
  let width = 0;
  for (const { row, line } of records(source)) {
    if (!width) {
      if (!/^keys?$/i.test(row[0].trim())) throw failure('localization.csvHeader');
      width = row.length;
      for (let i = 1; i < width; i++) {
        const header = row[i].trim();
        if (header.startsWith('_')) continue;
        const tag = header.toLowerCase().replaceAll('-', '_');
        const locale = aliases.get(tag) ?? projectLocales.find(l => l.toLowerCase() === tag);
        if (!locale) throw failure('localization.csvLocale', { column: i + 1, code: header });
        if (locales.has(locale)) throw failure('localization.csvRepeatedLocale', { code: locale });
        columns.set(i, locale);
        locales.add(locale);
      }
      if (!columns.size) throw failure('localization.csvHeader');
      continue;
    }
    if (row.length !== width) throw failure('localization.csvWidth', { line, expected: width, actual: row.length });
    const key = row[0];
    if (!validKey(key)) throw failure('localization.csvKey', { line });
    if (keys.has(key)) throw failure('localization.csvRepeatedKey', { line, key });
    keys.add(key);
    for (const [index, locale] of columns) {
      const value = row[index];
      if (!validTranslation(value)) throw failure('localization.csvValue', { line, code: locale });
      if (value.trim()) cells.push({ key, locale, value });
    }
    if (keys.size > 50000 || cells.length > 200000) throw failure('localization.csvLimit');
  }
  if (!keys.size) throw failure('localization.csvEmpty');
  return { locales: [...locales], keys: [...keys], cells };
}
