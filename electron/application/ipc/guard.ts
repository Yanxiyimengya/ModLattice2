import { failure } from '../../i18n';

export type Rule = (input: unknown, field: string) => void;
export type Fields = Readonly<Record<string, Rule>>;
export const MiB = 1024 * 1024;
export const invalid = (field:string): never => { throw failure('errors.invalidRequest',{ field }); };

function object(value:unknown): value is Record<string,unknown> {
  return typeof value === 'object' && value !== null &&
    [null,Object.prototype].includes(Object.getPrototypeOf(value));
}

// Validate data descriptors before running any schema. IPC normally supplies
// structured clones. Reject non-data shapes and bound nested opaque payloads
// (language server completions, translated messages, actor state) as well.
export function envelope(args: unknown[], channel:string, byteLength:(value:string)=>number) {
  let nodes = 4_000_000, bytes = 512 * MiB;
  const seen = new Set<object>();
  function inspect(item: unknown, depth:number) {
    if (--nodes < 0 || depth > 48) invalid(channel);
    if (item === null || item === undefined || typeof item === 'boolean') return;
    if (typeof item === 'number' && Number.isFinite(item)) return;
    if (typeof item === 'string') {
      if (item.length > bytes || (bytes -= byteLength(item)) < 0) invalid(channel);
      return;
    }
    if (item instanceof Uint8Array || item instanceof Uint16Array || item instanceof Float32Array) {
      if (!(item.buffer instanceof ArrayBuffer) || (bytes -= item.byteLength) < 0) invalid(channel);
      return;
    }
    if (!item || typeof item !== 'object' || seen.has(item)) throw failure('errors.invalidRequest',{ field:channel });
    seen.add(item);
    const list = Array.isArray(item);
    if (list ? item.length > 1_000_000 : !object(item)) invalid(channel);
    const keys = Reflect.ownKeys(item);
    if (keys.length > nodes || (list && keys.length !== item.length + 1)) invalid(channel);
    for (let i=0;i<keys.length;i++) {
      const key = keys[i];
      if (list && key === 'length') continue;
      if (typeof key !== 'string' || key === '__proto__' || key === 'prototype' || key === 'constructor'
        || key.length > 32768 || (list && key !== String(i)) || (bytes -= byteLength(key)) < 0)
        invalid(channel);
      const descriptor = Object.getOwnPropertyDescriptor(item,key);
      if (!descriptor?.enumerable || !('value' in descriptor)) throw failure('errors.invalidRequest',{field:channel});
      inspect(descriptor.value,depth+1);
    }
    seen.delete(item);
  }
  inspect(args,0);
}

export const requireValue = (predicate:(input:unknown)=>boolean): Rule =>
  (input,field) => { if (!predicate(input)) invalid(field); };

export const optional = (rule:Rule):Rule => (value,field) => { if (value !== undefined) rule(value,field); };
export const nullable = (rule:Rule):Rule => (value,field) => { if (value !== null) rule(value,field); };
export const text = (limit = 32768, min = 0):Rule =>
  requireValue(value => typeof value === 'string' && value.length <= limit && value.length >= min);
export const word = text(32768,1);
export const source = text(64 * MiB);
export const bool = requireValue(v => typeof v === 'boolean');
export const num = requireValue(v => typeof v === 'number' && Number.isFinite(v));
export const integer = (lo = 0, hi = Number.MAX_SAFE_INTEGER):Rule =>
  requireValue(value => typeof value === 'number' && Number.isSafeInteger(value) && value >= lo && value <= hi);
export const one = (...values:string[]):Rule => requireValue(v => typeof v === 'string' && values.includes(v));
export const matches = (pattern:RegExp):Rule => requireValue(v => typeof v === 'string' && pattern.test(v));
export const hash = matches(/^[a-f0-9]{64}$/);
export const baseline = nullable(hash);
export const session = matches(/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/);
export const file = requireValue(v => typeof v === 'string' && v.length > 0 && v.length <= 32768 &&
  !/[\\:\x00-\x1f]/.test(v) && v.split('/').every(part => part !== '' && part !== '.' && part !== '..'));
// Only for calls going through the virtual filesystem, never OS paths.
export const resourceFile:Rule=(value,channel)=>file(typeof value==='string'&&value.startsWith('/')?value.slice(1):value,channel);
export const record = requireValue(object);

export function list(rule:Rule, max=30000, min=0): Rule {
  return (value,field) => {
    if (!Array.isArray(value) || value.length > max || value.length < min) return invalid(field);
    for (let i=0;i<value.length;i++) rule(value[i],field+'['+i+']');
  };
}
export function dict(rule:Rule, max=30000):Rule {
  return (value,field) => {
    if (!object(value) || Object.keys(value).length > max) return invalid(field);
    for (const v of Object.values(value)) rule(v,field);
  };
}
export function shape(fields:Fields):Rule {
  return (value,field) => {
    if (!object(value) || Object.keys(value).some(key=>!Object.hasOwn(fields,key))) return invalid(field);
    for (const [key,rule] of Object.entries(fields)) rule(value[key],field+'.'+key);
  };
}
export function tagged(key:string, variants:Record<string,Fields>, common:Fields = {}):Rule {
  const schemas = new Map(Object.entries(variants).map(([name,fields])=>
    [name,shape({[key]:one(name),...common,...fields})]));
  return (value,field)=>{
    if (!object(value)) return invalid(field);
    const tag = value[key];
    const rule = typeof tag === 'string' && schemas.get(tag);
    if (!rule) return invalid(field+'.'+key);
    rule(value,field);
  };
}
export function tuple(...rules:Rule[]):Rule {
  return (value,field) => {
    if (!Array.isArray(value) || value.length > rules.length) return invalid(field);
    for (let i=0;i<rules.length;i++) rules[i](value[i],field+'['+i+']');
  };
}
export const eitherText = (string:Rule, other:Rule):Rule =>
  (v,f) => (typeof v === 'string' ? string : other)(v,f);
