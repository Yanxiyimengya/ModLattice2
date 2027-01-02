import { dictionaries } from './resources';
import { readLocation, type DiagnosticLocation } from '../diagnostics/location';

export type Locale = keyof typeof dictionaries;
export type Language = 'auto' | Locale;
export type Key = keyof typeof dictionaries['zh-CN'];
export const fallback: Locale = 'en-US';
export const isLocale = (value: unknown): value is Locale =>
  typeof value === 'string' && Object.hasOwn(dictionaries, value);
export const preference = (value: unknown): Language => isLocale(value) ? value : 'auto';

export function resolveLanguage(choice: unknown, languages: readonly string[]): Locale {
  if (isLocale(choice)) return choice;
  for (const tag of languages) {
    try {
      const locale = new Intl.Locale(tag.replaceAll('_', '-'));
      if (isLocale(locale.baseName)) return locale.baseName;
      if (locale.language === 'zh') return 'zh-CN';
      if (locale.language === 'en') return 'en-US';
    } catch { /* Skip invalid OS language tags. */ }
  }
  return fallback;
}

// A renderer installs a reactive reader once. Native dialogs supply their window's locale explicitly.
let readLocale: () => Locale = () => 'zh-CN';
export function useLocaleSource(read: () => Locale) { readLocale = read; }
export const locale = () => readLocale();

export interface Message { key: Key; params?: Params; location?: DiagnosticLocation }
export type Text = Message | string;
type Params = Record<string, Text | number | Message[]>;
type Tokens<S> = S extends `${string}{${infer P}}${infer R}` ? P | Tokens<R> : never;
export type SimpleKey = { [K in Key]: Tokens<typeof dictionaries['zh-CN'][K]> extends never ? K : never }[Key];
type Args<K extends Key> = Tokens<typeof dictionaries['zh-CN'][K]> extends never
  ? [] : [params: { [P in Tokens<typeof dictionaries['zh-CN'][K]>]: P extends 'count' ? number : Params[string] }];

const warned = new Set<string>();
function missing(id: string) {
  if (!warned.has(id)) {
    warned.add(id);
    const environment: object = globalThis;
    if ('console' in environment) {
      const logger = environment.console;
      if (logger && typeof logger === 'object' && 'warn' in logger && typeof logger.warn === 'function')
        logger.warn('[i18n] Missing ' + id);
    }
  }
}

const plurals = new Map<Locale, Intl.PluralRules>();
export function display(value: Text, lang = locale()): string {
  if (typeof value === 'string') return value;
  const { key, params } = value;
  if (!isLocale(lang)) lang=resolveLanguage(undefined,[String(lang)]);
  const dict = dictionaries[lang];
  let pattern: string | undefined = Object.hasOwn(dict, key) ? dict[key] : undefined;
  if (!pattern) {
    missing(lang + '/' + key);
    if (!Object.hasOwn(dictionaries[fallback], key)) return '[' + key + ']';
    pattern = dictionaries[fallback][key];
    lang = fallback;
  }
  if (typeof params?.count === 'number' && pattern.includes(' | ')) {
    if (!plurals.has(lang)) plurals.set(lang, new Intl.PluralRules(lang));
    const [one, other] = pattern.split(' | ');
    pattern = plurals.get(lang)!.select(params.count) === 'one' ? one : other;
  }
  return pattern.replace(/\{(\w+)\}/g, (token, name) => {
    if (!params || !Object.hasOwn(params, name)) { missing(key + '/' + name); return token; }
    const param = params[name];
    if (Array.isArray(param)) return param.map(part => display(part, lang)).join('\n');
    return typeof param === 'object' && param !== null ? display(param, lang) : String(param);
  });
}

// Keep deferred messages in state and across process boundaries. Raw strings are always opaque data.
export function msg<K extends Key>(key: K, ...args: Args<K>): Message {
  return { key, params: args[0] };
}
export function t<K extends Key>(key: K, ...args: Args<K>) {
  return display(msg(key, ...args));
}

export class EditorError extends Error {
  constructor(readonly detail: Message) { super(display(detail)); }
}
export function failure<K extends Key>(key: K, ...args: Args<K>) {
  return new EditorError(msg(key, ...args));
}

export function diagnostic(error: unknown): Text {
  if (error instanceof EditorError) return error.detail;
  const raw = error instanceof Error ? error.message : String(error ?? '');
  const message = raw.replace(/^Error invoking remote method '[^']+': (?:Error: )?/, '');
  // Electron serializes only Error.message on a rejected invoke.
  if (message.startsWith('ML2:')) {
    try {
      const detail: unknown = JSON.parse(message.slice(4));
      if (isMessage(detail)) {
        if ('location' in detail) detail.location = readLocation(detail.location);
        return detail;
      }
    } catch { /* Preserve errors from other providers as text. */ }
  }
  if (/\bENOENT\b/.test(message)) return msg('errors.pathMissing');
  if (/\bEEXIST\b/.test(message)) return msg('errors.nameTaken');
  if (/\b(EPERM|EACCES|EBUSY)\b/.test(message)) return msg('errors.access');
  return message || msg('errors.failed');
}

function isMessage(detail:unknown,depth=0):detail is Message {
  if (depth > 32 || typeof detail !== 'object' || !detail || !('key' in detail) ||
      typeof detail.key !== 'string' || !Object.hasOwn(dictionaries[fallback], detail.key)) return false;
  if (!('params' in detail)) return true;
  return !!detail.params && typeof detail.params === 'object' && !Array.isArray(detail.params) &&
    Object.values(detail.params).every((v:unknown) => typeof v === 'string' || typeof v === 'number' ||
      (Array.isArray(v) ? v.every(item=>isMessage(item,depth+1)) : isMessage(v,depth+1)));
}
