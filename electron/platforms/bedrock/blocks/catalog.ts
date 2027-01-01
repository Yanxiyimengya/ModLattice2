import { read as readField, text as stringField } from '../../../serialization/values';
import {failure,msg} from '../../../i18n';
import {Check,obj,word} from '../native/check';
import {capability} from '../compatibility/bedrock';
import {sampleKeys} from '../compatibility/catalogKeys';
import {requireAllowed,type Context} from '../compatibility/target';
import type {Change,Data} from './materials';

export const blockFields=['textures','carried_textures','sound','isotropic'] as const;
export const blockFaces=['*','side','up','down','north','south','east','west'] as const;
export const soundKey='minecraft:sound';
const token=(value:unknown):value is string=>word(value) && value.length<=256 &&
  !Object.hasOwn(Object.prototype,value) && !['prototype','format_version'].includes(value) &&
  /^[a-zA-Z0-9_.-]+(?::[a-zA-Z0-9_.-]+)?$/.test(value);
const alias=(id:unknown)=>word(id) && id.length<=256 && !/[\\\s\x00-\x1f]/.test(id);
const valid=(field:typeof blockFields[number],value:unknown)=>field==='isotropic'?typeof value==='boolean':alias(value);
const owns=(row:unknown,key:string)=>obj(row)&&Object.hasOwn(row,key);
export function blockEntry(doc:Data,id:string) {
  const bare=id.replace(/^minecraft:/,'');
  const other=bare.includes(':')?bare:'minecraft:'+bare;
  const key=owns(doc,other)?other:bare;
  return {key,row:owns(doc,key)?doc[key]:undefined,duplicate:bare!==other && owns(doc,bare) && owns(doc,other)};
}

export interface CatalogEdit {
  id:string;
  operation:'set'|'clear';
  field:typeof blockFields[number];
  face?:typeof blockFaces[number];
  alias?:string;
  enabled?:boolean;
  replace?:boolean;
}
export function catalogPlan(doc:Data,edit:CatalogEdit):Change[] {
  const {id,operation,field,face,enabled,replace}=edit;
  const texture=field==='textures'||field==='carried_textures';
  if (!obj(doc)||!token(id) || !blockFields.includes(field)||face!==undefined && (!texture||!blockFaces.includes(face)) ||
    replace!==undefined && (face!==undefined||operation!=='set'||field==='sound')) throw failure('errors.fieldStructure');
  const {key,row,duplicate}=blockEntry(doc,id);
  if (duplicate) throw failure('native.blockOverrideConflict');
  if (row!==undefined&&!obj(row)) throw failure('errors.fieldStructure');
  const current=row?.[field],path=[key,field];
  if (operation==='clear') {
    if (enabled!==undefined || edit.alias!==undefined || current===undefined ||
        face!==undefined && !owns(current,face)) throw failure('errors.fieldStructure');
    if (!obj(row)) throw failure('errors.fieldStructure');
    const leaf=face!==undefined && obj(current) && Object.keys(current).length>1;
    // An empty row with no other settings carries no override. Keep every
    // unknown property, including older rendering and acoustics metadata.
    return [{keys:leaf?[...path,face!]:Object.keys(row).length===1?[key]:path,value:undefined}];
  }
  const value=field==='isotropic'?enabled:edit.alias;
  if (operation!=='set' || !valid(field,value) || (field==='isotropic'?edit.alias!==undefined:enabled!==undefined))
    throw failure('errors.fieldStructure');
  if (face!==undefined) {
    if (current===undefined||obj(current)) return [{keys:[...path,face],value}];
    if (typeof current!=='string') throw failure('errors.fieldStructure');
    // Promote a uniform alias to the documented fallback, preserving every
    // face other than the one the user explicitly changed.
    return [{keys:path,value:undefined},{keys:path,value:{'*':current,[face]:value}}];
  }
  if (obj(current)) {
    if (!replace || field==='sound') throw failure('native.blockOverrideFaces');
    return [{keys:path,value:undefined},{keys:path,value}];
  }
  if (current!==undefined && typeof current!==typeof value) throw failure('errors.fieldStructure');
  return [{keys:path,value}];
}

export interface EventEdit {
  group:string;
  operation:'set'|'silent'|'clear'|'inherit'|'detach';
  event?:string;
  sound?:string;
  base?:string;
}
export function blockEventPlan(doc:Data,ctx:Context,edit:EventEdit):Change[] {
  const {group,event,sound,operation,base}=edit;
  const groups=doc?.block_sounds;
  if (!obj(doc)||!token(group) || groups!==undefined&&!obj(groups)) throw failure('errors.fieldStructure');
  const row=groups?.[group];
  const path=['block_sounds',group];
  if (row!==undefined&&!obj(row)) throw failure('errors.fieldStructure');
  if (operation==='inherit'||operation==='detach') {
    if (event!==undefined || sound!==undefined || !row ||
        (operation==='detach'?row.base===undefined||base!==undefined:!token(base))) throw failure('errors.fieldStructure');
    const visited=new Set([group]);
    let next=base;
    while (next && token(next)) {
      if (visited.has(next)) throw failure('native.blockSoundCycle');
      visited.add(next);
      next=stringField(readField(groups[next],'base'));
    }
    return [{keys:[...path,'base'],value:base}];
  }
  if (!token(event)||base!==undefined || row?.events!==undefined&&!obj(row.events) ||
      (operation==='set'?!alias(sound):sound!==undefined)) throw failure('errors.fieldStructure');
  const existing=row?.events?.[event],at=[...path,'events',event];
  if (operation==='clear') {
    if (existing===undefined) throw failure('errors.fieldStructure');
    return [{keys:at,value:undefined}];
  }
  if (!['silent','set'].includes(operation)) throw failure('errors.fieldStructure');
  if (existing===undefined && !sampleKeys(ctx,'blockEvent').has(event)) throw failure('native.blockEventUnknown');
  const name=operation==='silent'?'':sound;
  if (existing!==undefined && !obj(existing) && typeof existing!=='string') throw failure('errors.fieldStructure');
  return [{keys:obj(existing)?[...at,'sound']:at,value:name}];
}

export interface BlockSoundEdit {operation:'set'|'clear';group?:string;permutation?:number}
export function blockSoundPlan(body:Data,ctx:Context,edit:BlockSoundEdit):Change[] {
  const {operation,group,permutation:index}=edit;
  const prefix=index===undefined?[]:['permutations',index];
  const scope=index===undefined?body:Array.isArray(body.permutations)&&Number.isInteger(index)?body.permutations[index]:undefined;
  const component=scope?.components?.[soundKey];
  const path=[...prefix,'components',soundKey];
  if (!obj(scope) || scope.components!==undefined&&!obj(scope.components) || component!==undefined&&!obj(component))
    throw failure('errors.fieldStructure');
  if (operation==='clear') {
    if (group!==undefined || !owns(component,'sound')) throw failure('errors.fieldStructure');
    return [{keys:Object.keys(component).length===1?path:[...path,'sound'],value:undefined}];
  }
  if (operation!=='set' || !token(group)) throw failure('errors.fieldStructure');
  requireAllowed(capability(ctx,'block.sound'));
  return [{keys:[...path,'sound'],value:group}];
}

export function checkBlockEntry(c:Check,key:string,row:Data) {
  for (const field of blockFields) {
    const value=row[field];
    if (value===undefined) continue;
    if (field!=='sound' && obj(value)) {
      for (const [face,name] of Object.entries(value)) if (!valid(field,name)) c.add([key,field,face],msg('blocks.invalid'));
    } else if (!valid(field,value)) c.add([key,field],msg('blocks.invalid'));
  }
}
export function checkBlockSounds(c:Check,doc:Data) {
  const root='block_sounds';
  if (doc[root]===undefined) return;
  if (!obj(doc[root])) { c.add([root],msg('errors.jsonObject'));return }
  for (const [key,row] of Object.entries(doc[root])) {
    const path=[root,key];
    if (!word(key)||!obj(row)) {c.add(path,msg('errors.jsonObject'));continue}
    if (row.base!==undefined) c.require(path,'base',row.base);
    if (row.events===undefined && word(row.base)) continue;
    if (!obj(row.events)) {c.add([...path,'events'],msg('errors.jsonObject'));continue}
    for (const [name,v] of Object.entries(row.events)) {
      const at=[...path,'events',name];
      if (!word(name) || typeof v!=='string' && (!obj(v)||typeof v.sound!=='string')) c.add(at,msg('native.blockEventValue'));
    }
  }
}
