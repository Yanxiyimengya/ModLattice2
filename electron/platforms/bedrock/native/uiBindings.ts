import { isFiniteNumber } from '../../../serialization/values';
import {obj,word} from './check';

export type Values=Record<string,unknown>;
export interface PreviewData {
  values:Values;
  collections:Record<string,Values[]>;
  factories:Record<string,string>;
}
export const emptyValues=():Values=>Object.create(null);
export const own=<T>(map:Record<string,T>,key:string)=>Object.hasOwn(map,key)?map[key]:undefined;
export const list=(v:unknown):unknown[]=>Array.isArray(v)?v:[];
const token=/\s*(?:([#$][\w.:-]+)|(\d+(?:\.\d+)?)|('(?:[^'\\]|\\.)*'|"(?:[^"\\]|\\.)*")|(and|or|not|true|false)|(!=|<=|>=|==|[=<>+\-*/()%]))/y;
const precedence:Record<string,number>={or:1,and:2,'=':3,'==':3,'!=':3,'<':4,'>':4,'<=':4,'>=':4,'+':5,'-':5,'*':6,'/':6,'%':6};
function combine(op:string,a:unknown,b:unknown):unknown{
  if(op==='and'&&(a===false||b===false))return false;
  if(op==='or'&&(a===true||b===true))return true;
  if(a==null||b==null||typeof a==='object'||typeof b==='object')return;
  switch(op){
    case 'or':return !!(a||b);
    case 'and':return !!(a&&b);
    case '=':case '==':return a===b;
    case '!=':return a!==b;
    case '>':return a>b;
    case '<':return a<b;
    case '>=':return a>=b;
    case '<=':return a<=b;
    case '+':return (typeof a==='string'||typeof b==='string')?(String(a)+String(b)).slice(0,4096):Number(a)+Number(b);
    case '-':return typeof a==='string'&&typeof b==='string'?a.replace(b,''):Number(a)-Number(b);
    case '*':return Number(a)*Number(b);
    case '/':return b===0?undefined:Number(a)/Number(b);
    case '%':return b===0?undefined:Number(a)%Number(b);
  }
}

// Only a finite grammar. No executable source, object traversal or implicit lookup of JS names.
export function expression(source:string,lookup:(id:string)=>unknown){
  const text=source.trim();
  if(text.length>2048)return;
  const tokens:string[]=[];
  for(let pos=0;pos<text.length;){
    token.lastIndex=pos;
    const next=token.exec(text);
    if(!next||tokens.length>=160)return;
    tokens.push(next[0].trim());pos=token.lastIndex;
  }
  let i=0,invalid=false;
  function read(min=0,depth=0):unknown{
    if(depth>28){invalid=true;return}
    const t=tokens[i++];
    let a:unknown;
    if(t==='('){a=read(0,depth+1);if(tokens[i++]!==')')invalid=true}
    else if(t==='not'||t==='-'){
      const b=read(7,depth+1);
      a=b==null?undefined:t==='not'?!b:-b;
    }else if(!t){invalid=true;return}
    else if(t[0]==='#'||t[0]==='$')a=lookup(t);
    else if(t==='true'||t==='false')a=t==='true';
    else if(t[0]==="'"||t[0]==='"')a=t.slice(1,-1).replace(/\\(['"\\])/g,'$1');
    else if(/^\d/.test(t))a=Number(t);
    else {invalid=true;return}
    while(!invalid&&i<tokens.length&&(precedence[tokens[i]]??-1)>=min){
      const op=tokens[i++];
      a=combine(op,a,read(precedence[op]+1,depth+1));
    }
    return a;
  }
  const result=read();
  if(!invalid&&i===tokens.length&&(typeof result!=='number'||isFiniteNumber(result)))return result;
}
export function resolver(scope:Values,values:Values){
  let fuel=2048;
  function get(value:unknown,depth=0):unknown{
    if(depth>16||--fuel<0)return;
    if(Array.isArray(value))return value.slice(0,64).map(x=>get(x,depth+1)??x);
    if(typeof value!=='string')return value;
    if(value[0]==='$'){
      const result=scope[value];
      return value===result?undefined:get(result,depth+1);
    }
    if(value[0]==='#')return values[value];
    if(value[0]==='('&&value.endsWith(')'))return expression(value,k=>get(k,depth+1));
    return value;
  }
  return get;
}
export function resolveName(scope:Values,value:unknown){
  for(let n=0;n<16&&typeof value==='string'&&value.startsWith('$');n++)value=scope[value];
  return value;
}
// A nested default may shadow another default, never a supplied parameter.
const defaults=new WeakMap<Values,Set<string>>();
function inheritedDefault(scope:Values,name:string){
  for(let p=scope;p;p=Object.getPrototypeOf(p))
    if(Object.hasOwn(p,name))return defaults.get(p)?.has(name)===true;
  return false;
}
export function scopeFor(data:Values,outer:Values,values:Values){
  const scope=Object.create(outer);
  const fallback=new Set<string>();
  defaults.set(scope,fallback);
  const resolve=resolver(scope,values);
  function apply(row:Values){
    for(const [key,v] of Object.entries(row))if(key.startsWith('$')){
      const name=key.split('|')[0];
      if(key.endsWith('|default')){
        if(name in scope&&!inheritedDefault(scope,name))continue;
        fallback.add(name);
      }else fallback.delete(name);
      scope[name]=v===name?outer[name]:v;
    }
  }
  apply(data);
  for(const rule of list(data.variables).slice(0,128))
    if(obj(rule)&&(!Object.hasOwn(rule,'requires')||resolve(rule.requires)))apply(rule);
  return scope;
}

const properties:Record<string,string>={
  '#visible':'visible','#enabled':'enabled','#text':'text','#texture':'texture','#alpha':'alpha',
  '#color':'color','#size':'size','#offset':'offset','#uv':'uv','#uv_size':'uv_size',
  '#clip_ratio':'clip_ratio','#collection_length':'collection_length','#grid_dimensions':'grid_dimensions',
  '#toggle_state':'toggle_state','#propagateAlpha':'propagate_alpha'
};
export interface ViewBinding {target:string;formula:string;source:string;sibling:boolean}
export function bind(data:Values,scope:Values,values:Values,runtime:PreviewData,preview:boolean){
  const fields=emptyValues(),delayed:ViewBinding[]=[];
  const targets=new Set<string>();
  const resolve=resolver(scope,values);
  const variable=(v:unknown)=>resolveName(scope,v);
  const bindings=list(variable(data.bindings)).slice(0,128);
  for(const b of bindings){
    if(!obj(b)||resolve(b.ignored)===true)continue;
    const type=variable(b.binding_type);
    const collection=variable(b.binding_collection_name);
    const index=resolve(b.binding_collection_index??data.collection_index??'#collection_index');
    const row=(type==='collection'||type==='collection_details')&&word(collection)&&typeof index==='number'&&Number.isInteger(index)?
      own(runtime.collections,collection)?.[index]:undefined;
    if(type==='collection_details'&&obj(row)){
      for(const [k,v] of Object.entries(row))if(k.startsWith('#'))values[k]=v;
    }
    const target=variable(b.binding_name_override??b.target_property_name??b.binding_name);
    if(!word(target)||!target.startsWith('#'))continue;
    if(Object.hasOwn(properties,target))targets.add(properties[target]);
    const formula=variable(b.source_property_name??b.binding_name);
    const source=variable(b.source_control_name);
    // A later local expression may consume an earlier cross-control alias.
    // Keep these in authored order until every source control has been built.
    if(type==='view'&&word(formula)&&(word(source)||delayed.length)){
      delayed.push({target,formula,source:word(source)?source:'',sibling:resolve(b.resolve_sibling_scope)===true});
      continue;
    }
    const result=obj(row)&&word(formula)&&Object.hasOwn(row,formula)?row[formula]:resolve(formula);
    if(type==='view'&&result===undefined&&word(formula)&&Object.keys(properties).some(k=>
      formula.includes(k)&&data[properties[k]]!==undefined)){
      delayed.push({target,formula,source:'',sibling:false});
      continue;
    }
    if(result!==undefined)values[target]=result;
    else if(preview&&target==='#visible'&&word(formula)&&formula.startsWith('#')&&formula!=='#visible')values[target]=false;
    if(Object.hasOwn(properties,target)&&Object.hasOwn(values,target))fields[properties[target]]=values[target];
  }
  for(const [k,v] of Object.entries(data)){
    if(k.startsWith('$')||k==='controls'||k==='variables'||k==='bindings'||k==='button_mappings'||k==='anims'||k in fields)continue;
    if(k==='grid_dimension_binding'){
      const dims=resolve(v);if(Array.isArray(dims))fields.grid_dimensions=dims;
    }
    if(k==='collection_name'){
      const name=resolve(v);
      if(typeof name==='string'&&Array.isArray(own(runtime.collections,name)))fields.collection_length??=runtime.collections[name].length;
    }
    fields[k]=resolve(v)??v;
  }
  // View expressions may refer to resolved control properties (e.g. #texture).
  for(const [key,prop] of Object.entries(properties))if(fields[prop]!==undefined)values[key]=fields[prop];
  return {fields,delayed,targets:[...targets]};
}
export function applyView(binding:ViewBinding,scope:Values,source:Values,fields:Values,values:Values){
  const key=properties[binding.target];
  const result=resolver(scope,source)(binding.formula);
  if(result===undefined)return;
  values[binding.target]=result;
  if(key)fields[key]=result;
}
