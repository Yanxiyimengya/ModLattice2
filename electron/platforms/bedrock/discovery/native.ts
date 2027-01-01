import raw from './native.json';
import labels from './labels.json';
import terms from './terms.json';
import {dictionaries} from '../../../i18n/resources';
import {locale,t,type Locale,type SimpleKey} from '../../../i18n';
import {versionNumber,type Context} from '../compatibility/target';

export type Family=keyof typeof raw.ids;
export const inventory:Record<Family,Record<string,number>>=raw.ids;
export const releases=raw.versions;
export const short=(key:string)=>key.replace(/^minecraft:/,'');
export const human=(id:string)=>short(id).replace(/^behavior\./,'').replace(/[._]+/g,' ').replace(/^./,s=>s.toUpperCase());
export function observed(kind:Family,key:string,version:string){
  const index=releases.indexOf(version);
  return index>=0&&!!(inventory[kind][short(key)] & 2**index);
}
export const firstSeen=(kind:Family,key:string)=>releases.find(v=>observed(kind,key,v));
export const words=(name:string)=>t(('components.discovery.'+name) as SimpleKey);
export function message(id:string,lang:Locale){
  const dictionary:Record<string,string>=dictionaries[lang];
  return Object.hasOwn(dictionary,id)?dictionary[id]:undefined;
}
export function title(kind:Family,key:string,lang=locale()){
  const id=short(key);
  const old=kind==='entity'?'mob.':kind==='particle'?'particleInspector.':kind==='item'?'components.':'';
  const original=old&&message(old+id,lang);
  if(original)return original;
  const names:Record<string,string>=labels[kind as keyof typeof labels]??{};
  const common:Record<string,string>={...labels.lootFunction,...labels.tradeFunction};
  return lang==='zh-CN'?(Object.hasOwn(names,id)?names[id]:Object.hasOwn(common,id)?common[id]:human(id)):human(id);
}
export const glossary:Record<string,string[]>=terms;
export function tokens(kind:Family,id:string){
  const name=short(id);
  return [id,name,title(kind,id,'zh-CN'),title(kind,id,'en-US'),glossary[name]?.[0],
    ...kind==='entity'?['zh-CN','en-US'].map(lang=>message('mob.search.'+name,lang as Locale)):[]].join(' ');
}
// Treat separators as boundaries, but do not join unrelated fields into a fake ID.
const fold=(text:string)=>text.normalize('NFKC').toLowerCase().replace(/[_:.\s/-]+/g,' ').trim();
export function matches(query:string,...fields:(string|undefined)[]){
  const q=fold(query);
  if(!q)return true;
  const haystack=fields.filter(Boolean).map(x=>fold(x!));
  if(query.trim().toLowerCase().startsWith('minecraft:')&&!/\s/.test(query.trim()))
    return fields.some(s=>s?.toLowerCase().includes(query.trim().toLowerCase()));
  return q.split(' ').every(word=>haystack.some(s=>s.includes(word)));
}
export interface FieldSpec{
  type:string; initial?:string|number|boolean; values?:string[]; min?:number;max?:number;gt?:number;lt?:number;
}
export interface Shape{
  fields:Record<string,FieldSpec>;complex:string[];required:string[];format?:string;deprecated?:boolean;
}
export interface TestSpec{type?:string;values?:string[];domain?:boolean}
export const tests:Record<string,TestSpec>=raw.filters;
const profiles:Record<string,Record<string,number>>=raw.profiles;
const snapshots=raw.snapshots as Record<string,number>[];
const forms=raw.forms as unknown as Shape[];
export function entityShape(ctx:Context,key:string):Shape|undefined{
  const index=profiles[ctx.version]?.[ctx.format??''];
  return forms[snapshots[index]?.[short(key)]];
}
export const minimal=new Set(raw.minimal);
export const atLeast=(ctx:Context,v:string)=>Math.min(versionNumber(ctx.format),versionNumber(ctx.version))>=versionNumber(v);
export function scalarValid(f:FieldSpec,v:unknown){
  if(f.type==='string')return typeof v==='string'&&!!f.values?.includes(v);
  if(f.type==='boolean')return typeof v==='boolean';
  return typeof v==='number'&&Number.isFinite(v)&&(f.type!=='integer'||Number.isInteger(v))
    &&v>=(f.min??-Infinity)&&v<=(f.max??Infinity)&&v>(f.gt??-Infinity)&&v<(f.lt??Infinity);
}
