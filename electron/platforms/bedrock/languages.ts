import type { Catalog, Entry, Roots } from './bedrock';

export interface LanguageTable {
  locales: string[];
  declared?: string[];
  strings: Record<string, Record<string, string>>;
  hashes: Record<string, string | null>;
  sizes?: Record<string, number>;
  error?: import('../../i18n').Text;
}
export type LanguagePack='rp'|'bp';
export type LanguageAction='sync'|'undoSync'|'redoSync';
export interface LanguageReview {
  action:LanguageAction;
  available?:'undoSync'|'redoSync';
  pack:LanguagePack;
  stamp:string;
  files:{path:string;operation:'create'|'remove'|'update'}[];
  locales:string[];
}
export function languageSide(roots:Roots):LanguagePack {return roots.rp!==undefined?'rp':'bp';}
export function languageScope(catalog:Catalog,pack:LanguagePack=languageSide(catalog.roots)) {
  if (pack!=='rp' && pack!=='bp' || catalog.roots.world || catalog.roots[pack]===undefined) return;
  if (pack===languageSide(catalog.roots)) return catalog;
  // In a paired add-on the RP owns item and entity display names. An edit in
  // the other table must never convert an item's name to a translation key.
  if (!catalog.behaviorLanguages) return;
  return {...catalog,roots:{bp:catalog.roots.bp},objects:[],languages:catalog.behaviorLanguages};
}
export interface LanguageUpdate {
  pack?:LanguagePack;
  hashes: LanguageTable['hashes'];
  // Other callers send only additions. Absence from locales never requests a deletion.
  locales: string[];
  removedLocales?: string[];
  cells: { key: string; locale: string; value: string }[];
}
export function emptyTable(): LanguageTable { return { locales: ['en_US'], strings: {}, hashes: {} }; }
export const bedrockLocales = [
  'en_US', 'zh_CN', 'zh_TW', 'ja_JP', 'ko_KR', 'en_GB', 'de_DE', 'es_ES',
  'es_MX', 'fr_FR', 'fr_CA', 'it_IT', 'pt_BR', 'pt_PT', 'ru_RU', 'nl_NL',
  'bg_BG', 'cs_CZ', 'da_DK', 'el_GR', 'fi_FI', 'hu_HU', 'id_ID', 'nb_NO',
  'pl_PL', 'sk_SK', 'sv_SE', 'tr_TR', 'uk_UA',
] as const;
export const validLocale = (value: string) => typeof value === 'string' && /^[a-z]{2,3}_[A-Z]{2}$/.test(value);
export const validKey = (key: string) => typeof key === 'string' && /^[^\s=#\0]+$/.test(key);
export const validTranslation = (text: string) => typeof text === 'string' && !/[\r\n\0]|##/.test(text);
export const primaryLocale = (locales: string[]) => locales.includes('en_US') ? 'en_US' : locales[0] ?? 'en_US';
export function translatedName(table: LanguageTable, key: string) {
  if (!Object.hasOwn(table.strings, key)) return;
  const row = table.strings[key];
  return row[primaryLocale(table.locales)] || row.zh_CN || Object.values(row).find(Boolean);
}
export const texts = (roots: Roots) => (roots.rp ?? roots.bp ?? '') + 'texts/';
export function nameKey(entry: Pick<Entry,'kind'|'id'>) {
  const type = entry.kind === 'block' ? 'tile' : entry.kind;
  return type + '.' + entry.id + '.name';
}
