import {read,isObject} from '../../../serialization/values';
import data from '../compatibility/itemOverrides.json';
import {context,versionNumber,targetContext,experimental,supported,denied,type TargetLike} from '../compatibility/target';
import {msg,failure} from '../../../i18n';
import type {Finding} from '../compatibility/inspect';

export interface StockItem {
  preview?:{key:string;file:string;sha256:string;declared:boolean};
  name:string; format:string; canonical:string; icons:string[]; sha256:string; shape:Record<string,number>; observed:string[];
}
const profiles=data.profiles as Record<string,number[]>,sources:StockItem[]=data.sources.map(row=>({...row,
  shape:Object.fromEntries(Object.entries(row.shape).filter((pair):pair is [string,number]=>typeof pair[1]==='number'))}));
const tables=new Map<string,Map<string,StockItem>>();
function stock(input:TargetLike) {
  const {version,known}=targetContext(input);
  if (!known || !Object.hasOwn(profiles,version)) return new Map<string,StockItem>();
  if (!tables.has(version)) tables.set(version,new Map(profiles[version].map(i=>[sources[i].name,sources[i]])));
  return tables.get(version)!;
}
export const stockItems=(input:TargetLike)=>[...stock(input).values()];
export const stockItem=(input:TargetLike,id:string)=>typeof id==='string' && id.startsWith('minecraft:') ? stock(input).get(id):undefined;
export const stockPath=(spec:StockItem)=>'items/'+spec.name.slice(10)+'.json';
export const oldItem=(spec:StockItem)=>Number(spec.format.split('.')[1])<20;
export const stockFormat=(spec:StockItem|undefined,format:unknown)=>spec && format===spec.format?spec:undefined;
export const stockIcon=(spec:StockItem|undefined,key:string|undefined)=>!!spec && (!key || spec.icons.includes(key));

export function overrideDecision(input:TargetLike,id:string) {
  const ctx=context(input),spec=stockItem(input,id);
  if (!spec) return denied(msg('native.overrideMissing',{id,version:ctx.version}),'samples');
  if (Object.hasOwn(spec.shape,'minecraft:storage_item') && versionNumber(ctx.version)<versionNumber('1.21.110'))
    return experimental(ctx,'minecraft:storage_item','upcomingCreatorFeatures','storage');
  return supported('samples');
}
export function overrideSource(input:TargetLike,id:string,source:string,doc:unknown) {
  const spec=stockItem(input,id);
  if (!spec || read(doc,'minecraft:item','description','identifier')!==id || read(doc,'format_version')!==spec.format)
    throw failure('native.overrideMismatch',{id});
  return {path:stockPath(spec),text:source};
}

// Match the structure, not the literal values. An observed exception for a
// vanilla component never grants new fields to custom item definitions.
function conforms(value:unknown,shape:unknown):boolean {
  if (typeof shape==='string') return shape==='null'?value===null:typeof value===shape && (shape!=='number'||Number.isFinite(value));
  if (Array.isArray(shape)) return Array.isArray(value) && value.length===shape.length && value.every((v,i)=>conforms(v,shape[i]));
  if (!isObject(value) || !isObject(shape)) return false;
  const keys=Object.keys(shape);
  return Object.keys(value).length===keys.length && keys.every(k=>Object.hasOwn(value,k) && conforms(Reflect.get(value,k),shape[k]));
}
export function stockComponent(spec:StockItem,key:string,value:unknown) {
  return Object.hasOwn(spec.shape,key) && conforms(value,(data.shapes as unknown[])[spec.shape[key]]);
}

type Scalar='boolean'|'integer'|'number'|'saturation';
export interface StockField {
  component:string; field?:string; type:Scalar; min?:number; max?:number;
}
export const saturation=['poor','low','normal','good','supernatural'];
const field=(component:string,type:Scalar,name?:string,min?:number,max?:number):StockField=>
  ({component:'minecraft:'+component,field:name,type,min,max});
const fields:StockField[]=[
  field('max_stack_size','integer',undefined,1,64),
  field('use_duration','integer',undefined,0),field('max_damage','integer',undefined,0),
  field('hand_equipped','boolean'),field('stacked_by_data','boolean'),field('foil','boolean'),
  field('food','integer','nutrition',0),field('food','saturation','saturation_modifier'),
  field('food','boolean','can_always_eat'),field('food','boolean','is_meat'),
  field('food','number','cooldown_time',0),
  field('storage_item','integer','max_slots',1),field('storage_item','boolean','allow_nested_storage_items'),
  field('storage_weight_limit','integer','max_weight_limit',1),
  field('use_modifiers','boolean','emit_vibrations'),field('swing_duration','number','value',0),
];
export function stockFields(spec:StockItem) {
  return fields.filter(({component,field,type})=>{
    if (!Object.hasOwn(spec.shape,component)) return false;
    const shape:unknown=data.shapes[spec.shape[component]];
    const sample=field?read(shape,field):shape;
    return sample===(type==='integer'?'number':type==='saturation'?'string':type);
  });
}
export const stockValue=(components:unknown,row:StockField)=>row.field?read(components,row.component,row.field):read(components,row.component);
export const stockKeys=(row:StockField)=>['minecraft:item','components',row.component,...row.field?[row.field]:[]];
export function correctValue(field:StockField,value:unknown) {
  if (field.type==='saturation') return typeof value==='string'&&saturation.includes(value);
  if (field.type==='boolean') return typeof value==='boolean';
  return typeof value==='number' && Number.isFinite(value) && (field.type!=='integer'||Number.isSafeInteger(value)) &&
    (field.min===undefined||value>=field.min) && (field.max===undefined||value<=field.max);
}
export function stockFindings(spec:StockItem,components:Record<string,unknown>,input:TargetLike):Finding[] {
  const decision=overrideDecision(input,spec.name),issues:Finding[]=[];
  if (!decision.allowed && decision.reason) issues.push({level:'error',path:['minecraft:item','components','minecraft:storage_item'],
    code:'experiment',message:decision.reason});
  issues.push({level:'warning',path:['minecraft:item','description','identifier'],code:'native',
    message:msg('native.overrideNotice',{id:spec.name,format:spec.format})});
  if (oldItem(spec)) for (const [key,value] of Object.entries(components)) {
    if (key.startsWith('minecraft:') && !stockComponent(spec,key,value))
      issues.push({level:'error',path:['minecraft:item','components',key],code:'format',message:msg('native.overrideShape',{key})});
  }
  for (const row of stockFields(spec)) {
    const value=stockValue(components,row);
    if (value!==undefined && !correctValue(row,value)) issues.push({level:'error',path:stockKeys(row),code:'format',
      message:msg('native.overrideField',{field:row.field??row.component})});
  }
  return issues;
}
