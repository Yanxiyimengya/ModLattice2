import { ProjectError, type JsonObject, type JsonValue } from './types';
import { limits } from './paths';

export function object(value: unknown): value is JsonObject {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function stringEnd(text: string, start: number): number {
  for (let i = start + 1; i < text.length; ++i) {
    if (text[i] === '"') return i + 1;
    if (text[i] === '\\') ++i;
  }
  throw new ProjectError('invalid-json');
}

// Count members lexically before decoding, then compare against decoded own
// keys. JSON.parse accepts duplicate keys and drops earlier values, so even
// escaped or deeply nested duplicates reduce the second count. This needs no
// AST and bounds structure before allocating a large tree of tiny values.
export function parseRecord(text: string, path?: string): JsonObject {
  let count = 0, depth = 0, tokens = 0;
  for (let i = 0; i < text.length; ++i) {
    switch (text[i]) {
      case '"': i = stringEnd(text, i) - 1; break;
      case '[': case '{':
        if (++depth > limits.depth) throw new ProjectError('json-depth', path);
        ++tokens;
        break;
      case ']': case '}': --depth; break;
      case ':': ++count; break;
      case ',': ++tokens; break;
    }
    if (tokens > limits.tokens) throw new ProjectError('json-complexity', path);
  }
  let value: unknown;
  try { value = JSON.parse(text.startsWith('\uFEFF') ? text.slice(1) : text); }
  catch (cause) { throw new ProjectError('invalid-json', path, { cause }); }
  if (!object(value)) throw new ProjectError('record-object', path);
  const freeze = (child: JsonValue): void => {
    if (Array.isArray(child)) {
      for (const field of child) freeze(field);
    } else if (object(child)) {
      for (const key of Object.keys(child)) {
        --count;
        freeze(child[key]);
      }
    } else return;
    Object.freeze(child);
  };
  freeze(value);
  if (count) throw new ProjectError('duplicate-key', path);
  return value;
}

function skip(text: string, at: number): number {
  while (text[at] === ' ' || text[at] === '\r' || text[at] === '\n' || text[at] === '\t') ++at;
  return at;
}

// Only used on already validated strict JSON. Descend into changed values
// only. A 256 MiB opaque string still takes one span, not a parser tree.
function endOf(text: string, at: number): number {
  let depth = 0;
  for (let i = at; i < text.length; ++i) {
    const c = text[i];
    if (c === '"') {
      i = stringEnd(text, i) - 1;
      if (!depth) return i + 1;
    } else if (c === '[' || c === '{') ++depth;
    else if (c === ']' || c === '}') {
      if (!depth) return i;
      if (!--depth) return i + 1;
    } else if (!depth && (c === ',' || c <= ' ')) return i;
  }
  return text.length;
}

function literal(value: unknown, depth = 0): string {
  if (depth > limits.depth) throw new ProjectError('json-depth');
  if (value === null || typeof value === 'string' || typeof value === 'boolean') return JSON.stringify(value);
  if (typeof value === 'number' && Number.isFinite(value)) return Object.is(value, -0) ? '-0' : String(value);
  if (Array.isArray(value)) return '[' + Array.from(value, v => literal(v, depth + 1)).join(',') + ']';
  if (object(value)) {
    const keys = Object.keys(value).filter(k => value[k] !== undefined);
    return '{' + keys.map(k => JSON.stringify(k) + ':' + literal(value[k], depth + 1)).join(',') + '}';
  }
  throw new ProjectError('invalid-json-value');
}

interface Span { start: number; value: number; end: number; separator: string }
const negativeZero = Symbol('negative zero');
const matchKey = (value: JsonValue) => Object.is(value, -0) ? negativeZero : value;
function patch(text: string, start: number, end: number, old: JsonValue, next: JsonValue): string {
  if (Object.is(old, next)) return text.slice(start, end);
  const array = Array.isArray(old) && Array.isArray(next);
  if (!array && !(object(old) && object(next))) return literal(next);

  // Preserve the token range of each retained member, including its escaped
  // name. Removing an entry removes a comma and leaves its neighbours intact.
  const spans = new Map<string, Span>();
  let at = skip(text, start + 1), previousEnd = start + 1;
  const prefix = text.slice(start, at);
  while (at < end - 1) {
    let value = at, key = String(spans.size);
    if (!array) {
      const close = stringEnd(text, at);
      key = JSON.parse(text.slice(at, close));
      value = skip(text, skip(text, close) + 1);
    }
    const tail = endOf(text, value);
    const separator = (spans.size ? '' : ',') + text.slice(previousEnd, at);
    spans.set(key, { start: at, value, end: tail, separator });
    previousEnd = tail;
    at = skip(text, tail);
    if (text[at] === ',') at = skip(text, at + 1);
  }
  const suffix = text.slice(spans.size ? previousEnd : at, end);
  const output: string[] = [];
  const append = (key: string, before: JsonValue, after: JsonValue) => {
    const span = spans.get(key);
    if (!span) throw new ProjectError('invalid-json-span');
    output.push((output.length ? span.separator : '') + text.slice(span.start, span.value)
      + patch(text, span.value, span.end, before, after));
  };

  if (Array.isArray(old) && Array.isArray(next)) {
    // Stable object identity preserves lexical form when moving a retained
    // array element. Primitive duplicates are matched in original order.
    const positions = new Map<JsonValue | symbol, number[]>();
    for (let i = old.length - 1; i >= 0; --i) {
      const identity = matchKey(old[i]);
      const rows = positions.get(identity) ?? [];
      rows.push(i);
      positions.set(identity, rows);
    }
    const matches = next.map(value => positions.get(matchKey(value))?.pop());
    const used = new Set(matches);
    for (let i = 0; i < next.length; ++i) {
      const index = matches[i] ?? (!used.has(i) && i < old.length ? i : undefined);
      if (index === undefined) output.push((i ? ',' : '') + literal(next[i]));
      else append(String(index), old[index], next[i]);
    }
  } else if (object(old) && object(next)) {
    for (const key of spans.keys()) {
      if (Object.hasOwn(next, key) && next[key] !== undefined) append(key, old[key], next[key]);
    }
    for (const key of Object.keys(next)) {
      if (next[key] !== undefined && !spans.has(key)) {
        output.push((output.length ? ',' : '') + JSON.stringify(key) + ':' + literal(next[key]));
      }
    }
  }
  return prefix + output.join('') + suffix;
}

export function patchRecord(text: string | undefined, value: object, old?: JsonObject): string {
  if (!object(value)) throw new ProjectError('record-object');
  if (text === undefined) return literal(value) + '\n';
  const previous = old ?? parseRecord(text);
  const start = skip(text, text.startsWith('\uFEFF') ? 1 : 0);
  const end = text.trimEnd().length;
  return text.slice(0, start) + patch(text, start, end, previous, value) + text.slice(end);
}

// A semantic edit addresses one existing scalar in already validated JSON.
// Keep the exact token boundaries, including duplicate primitive values at
// different array indices and unusual number lexemes in untouched siblings.
export function patchScalar(text:string,path:readonly (string|number)[],before:JsonValue,next:JsonValue):string {
  let start=skip(text,text.startsWith('\uFEFF')?1:0);
  for (const part of path) {
    const array=typeof part==='number';
    if (text[start] !== (array?'[':'{')) throw new ProjectError('invalid-json-span');
    let at=skip(text,start+1), index=0;
    while (at<text.length && text[at]!==']' && text[at]!=='}') {
      let key:unknown=index++;
      if (!array) {
        const end=stringEnd(text,at);
        key=JSON.parse(text.slice(at,end));
        at=skip(text,skip(text,end)+1);
      }
      if (key===part) break;
      at=skip(text,endOf(text,at));
      if (text[at]===',') at=skip(text,at+1);
    }
    if (at>=text.length || text[at]===']' || text[at]==='}') throw new ProjectError('invalid-json-span');
    start=at;
  }
  const end=endOf(text,start);
  if(!Object.is(JSON.parse(text.slice(start,end)),before))throw new ProjectError('invalid-json-span');
  return Object.is(before,next)?text:text.slice(0,start)+literal(next)+text.slice(end);
}
