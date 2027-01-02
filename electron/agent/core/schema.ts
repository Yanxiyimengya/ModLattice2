import {toolInputBytes} from './budget';
import { check, data, object, own, safeKey, type Dict, type Json } from './data';

// Deliberately closed subset. External JSON Schema is never compiled or evaluated.
// Model wire schemas and validation are derived from the same host-owned value.
export type Schema =
  | { type: 'string'; minLength?: number; maxLength: number; enum?: string[]; description?: string }
  | { type: 'integer'; minimum: number; maximum: number; description?: string }
  | { type: 'number'; minimum: number; maximum: number; description?: string }
  | { type: 'boolean'; description?: string }
  | { type: 'array'; items: Schema; minItems: number; maxItems?: number; description?: string }
  | Shape;
export interface Shape {
  type: 'object';
  properties: Record<string, Schema>;
  required: string[];
  additionalProperties: false;
  description?: string;
}

export const str = (maxLength = 128, description?: string): Schema => ({
  type: 'string',
  minLength: 1,
  maxLength,
  ...(description ? { description } : {}),
});
export const int = (minimum: number, maximum: number): Schema => ({ type: 'integer', minimum, maximum });
export const choice = (...values: string[]): Schema => ({
  type: 'string',
  enum: values,
  maxLength: Math.max(...values.map((v) => v.length)),
});
export const shape = (properties: Record<string, Schema> = {}, required = Object.keys(properties)): Shape => ({
  type: 'object',
  properties,
  required,
  additionalProperties: false,
});

export function validate(s: Schema, x: unknown): asserts x is Json {
  switch (s.type) {
    case 'object':
      check(object(x) && s.additionalProperties === false && s.required.every((k) => own(x, k)), 'bad_args');
      for (const k of Object.keys(x)) {
        check(safeKey(k) && own(s.properties, k), 'bad_args');
        validate(s.properties[k]!, x[k]);
      }
      break;
    case 'array':
      check(Array.isArray(x) && x.length >= s.minItems && (s.maxItems === undefined || x.length <= s.maxItems), 'bad_args');
      for (const item of x) validate(s.items, item);
      break;
    case 'integer':
      check(typeof x === 'number' && Number.isSafeInteger(x) && x >= s.minimum && x <= s.maximum, 'bad_args');
      break;
    case 'number':
      check(typeof x === 'number' && Number.isFinite(x) && x >= s.minimum && x <= s.maximum, 'bad_args');
      break;
    case 'string':
      check(
        typeof x === 'string' &&
          x.length >= (s.minLength ?? 0) &&
          x.length <= s.maxLength &&
          (!s.enum || s.enum.includes(x)) &&
          !/[\x00-\x08\x0b-\x1f\x7f\u202a-\u202e\u2066-\u2069]/u.test(x),
        'bad_args'
      );
      break;
    case 'boolean':
      check(typeof x === 'boolean', 'bad_args');
      break;
    default:
      check(false, 'bad_args');
  }
}

// Exact decimal identity without padding an attacker-controlled exponent.
// This excludes silent rounding, underflow and overflow while accepting
// representations such as 3, 3.0, and 3e0 of the same JSON number.
function decimalKey(text:string):string|undefined {
  const m=/^(-?)(0|[1-9]\d*)(?:\.(\d+))?(?:[eE]([+-]?\d+))?$/.exec(text);
  if(!m)return;
  const fraction=m[3]??'',digits=(m[2]!+fraction).replace(/^0+/,'');
  if(!digits)return '0';
  const reduced=digits.replace(/0+$/,'');
  const exponent=Number(m[4]??0)-fraction.length+digits.length-reduced.length;
  if(!Number.isSafeInteger(exponent))return;
  return m[1]+reduced+'e'+exponent;
}

// Normalize only representations that encode an already explicit scalar value.
// Unknown fields, invalid ranges, ambiguous values, document/code strings and
// opaque reference objects are left untouched for strict validation. Never
// replace absent required values, clamp numbers or guess a resource identifier.
export function normalizeArgs(schema: Shape, input: Dict): Dict {
  function visit(s: Schema, x: Json): Json {
    if (s.type === 'object' && object(x)) {
      return Object.fromEntries(Object.entries(x).map(([k,v])=>
        [k, own(s.properties,k) && safeKey(k) ? visit(s.properties[k]!,v) : v]));
    }
    if (s.type === 'array') {
      if(Array.isArray(x))return x.map(v=>visit(s.items,v));
      // One explicitly supplied entry can stand for a list of one entry. Never
      // expand a fixed-length vector or split free-form text into several values.
      if(s.minItems<=1&&(s.maxItems??1)>=1&&s.items.type==='object'&&object(x)&&!own(x,'$ref'))return [visit(s.items,x)];
    }
    if (typeof x !== 'string' || x.length > 256 || /[\x00-\x1f\x7f\u202a-\u202e\u2066-\u2069]/u.test(x)) return x;
    const literal=x.replace(/^ +| +$/g,'');
    if (s.type==='boolean' && /^(true|false)$/i.test(literal)) return literal.toLowerCase()==='true';
    if ((s.type==='integer'||s.type==='number') && literal.length<=64) {
      const key=decimalKey(literal),n=Number(literal);
      if(key!==undefined && Number.isFinite(n) && key===decimalKey(String(n)) &&
        (s.type==='number'||Number.isSafeInteger(n)) && n>=s.minimum && n<=s.maximum)return n;
    }
    if (s.type==='string' && s.enum && !s.enum.includes(x)) {
      // A closed action/preset name is not an index path or a namespaced ID.
      const members=s.enum.filter(v=>/^[a-z0-9][a-z0-9_.-]*$/i.test(v)&&v.toLowerCase()===literal.toLowerCase());
      if(members.length===1)return members[0]!;
    }
    return x;
  }
  return visit(schema,input) as Dict;
}

// Return only schema-owned paths and constraints. Never echo argument values.
export function argumentIssue(s:Schema,x:unknown,path='input'):string|undefined {
  try{validate(s,x);return;}catch{}
  if(s.type==='object'&&object(x)){
    const issues=s.required.filter(k=>!own(x,k)).map(k=>path+'.'+k+' is required.');
    for(const k of Object.keys(x)){
      if(issues.length>=4)break;
      if(!own(s.properties,k)){
        issues.push(path+' has unexpected fields. Allowed: '+Object.keys(s.properties).join(', ')+'.');
        break;
      }
      const issue=argumentIssue(s.properties[k]!,x[k],path+'.'+k);
      if(issue)issues.push(issue);
    }
    if(issues.length)return issues.join(' ').slice(0,350);
  }
  if(s.type==='array'&&Array.isArray(x)){
    if(x.length<s.minItems||s.maxItems!==undefined&&x.length>s.maxItems)return path+' requires '+s.minItems+'..'+(s.maxItems??'many')+' items.';
    for(let i=0;i<x.length;i++){
      const issue=argumentIssue(s.items,x[i],path+'['+i+']');
      if(issue)return issue;
    }
  }
  if(s.type==='integer'||s.type==='number')return path+' expects '+s.type+' in ['+s.minimum+', '+s.maximum+'].';
  if(s.type==='string'&&typeof x==='string'&&/[\x00-\x08\x0b-\x1f\x7f\u202a-\u202e\u2066-\u2069]/u.test(x))
    return path+' contains a disallowed control character. Use LF for line breaks.';
  if(s.type==='string')return path+(s.enum?' expects one of: '+s.enum.slice(0,12).join(', ')+(s.enum.length>12?', …':'')+'.':' expects a string of length '+(s.minLength??0)+'..'+s.maxLength+'.');
  return path+' expects '+s.type+'.';
}
export function args(s: Shape, x: unknown): Dict {
  const input = data(x, toolInputBytes);
  validate(s, input);
  check(object(input), 'bad_args');
  return input;
}
