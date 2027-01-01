import { isFiniteNumber, read as readField, text } from '../../../serialization/values';
import {EditorError,failure,msg} from '../../../i18n';
import {biomeTags} from '../compatibility/biomeFilters';
import {capability} from '../compatibility/bedrock';
import {vanillaDecision,vanillaNames} from '../compatibility/vanilla';
import {context,requireAllowed,versionNumber,type TargetLike} from '../compatibility/target';
import type {Field} from '../references/graph';
import {Check,list,obj,word} from './check';
import {biomeId} from './links';

export const replacementKey='minecraft:replace_biomes';
export const replacementDimensions=['minecraft:overworld','minecraft:nether'] as const;
const [overworld,nether]=replacementDimensions;
const netherSurfaces=['minecraft:overworld','minecraft:frozen_ocean','minecraft:capped','minecraft:the_end'];
const fields=['dimension','targets','amount','noise_frequency_scale'] as const;
const root='minecraft:biome';
const component=[root,'components',replacementKey];
const rows=[...component,'replacements'];
const bare=(id:string)=>id.replace(/^minecraft:/,'');
type Dimension=typeof replacementDimensions[number];
export interface Replacement {
  dimension:Dimension; targets:string[]; amount:number; noise_frequency_scale:number;
}
export type ReplacementEdit=Partial<Replacement>&{operation:'add'|'set'|'remove';index?:number;upgrade?:boolean};

function membership(target:TargetLike,name:string) {
  const id='minecraft:'+bare(name);
  const tags=biomeTags(target);
  if (tags.get('nether')?.members?.includes(id)) return nether;
  if (tags.get('the_end')?.members?.includes(id)) return 'minecraft:the_end';
  if (tags.get('overworld')?.members?.includes(id)||tags.get('overworld_generation')?.members?.includes(id)) return overworld;
}
export function replacementTargets(target:TargetLike,dimension:string) {
  if (dimension===nether && !canReplaceNether(target)) return [];
  return [...vanillaNames(target,'biome')].filter(id=>membership(target,id)===dimension).map(bare).sort();
}
export function canReplaceNether(target:TargetLike) {
  return capability(context(target,'1.26.0'),'biome.replace_biomes.nether').allowed;
}
export function initialReplacement(target:TargetLike,name:string):Replacement {
  const dimension=membership(target,name);
  if (!dimension || dimension==='minecraft:the_end' || !vanillaNames(target,'biome').has('minecraft:'+bare(name)))
    throw failure('native.replaceBare');
  requireAllowed(capability(context(target,context(target).version),'biome.replace_biomes'));
  if (dimension===nether) requireAllowed(capability(context(target,'1.26.0'),'biome.replace_biomes.nether'));
  return {dimension,targets:[biomeId(name)],amount:0.15,noise_frequency_scale:24};
}

export function checkReplacements(c:Check,components:unknown) {
  const data=readField(components,replacementKey);
  if (data===undefined) return;
  c.gate(component,'biome.replace_biomes',true);
  const signatures=new Set<string>(),dimensions=new Set<string>();
  c.array(rows,readField(data,'replacements')).forEach((v,i)=>{
    const path=[...rows,i];
    if (!obj(v)) {c.add(path,msg('native.expected',{type:'object'}));return;}
    c.one([...path,'dimension'],v.dimension,replacementDimensions);
    if (v.dimension===nether) {
      c.gate([...path,'dimension'],'biome.replace_biomes.nether',true);
      if (!dimensions.has(nether) && !netherSurfaces.some(name=>name===readField(components,'minecraft:surface_builder','builder','type')))
        c.add([root,'components','minecraft:surface_builder','builder','type'],msg('native.replaceBuilder'));
    }
    if (typeof v.dimension==='string') dimensions.add(v.dimension);
    for (const [k,max] of [['amount',1],['noise_frequency_scale',100]] as const)
      if (!isFiniteNumber(v[k]) || v[k]<=0 || v[k]>max) c.add([...path,k],msg('native.expected',{type:'(0, '+max+']'}));
    const seen=new Set<string>();
    c.array([...path,'targets'],v.targets).forEach((name,j)=>{
      const at=[...path,'targets',j];
      if (!word(name) || !/^(?:minecraft:)?[a-z0-9_.-]+$/.test(name)) {c.add(at,msg('native.replaceBare'));return;}
      // The registry resolves replacement targets literally, unlike biome tags.
      if (name===bare(name)) c.add(at,msg('native.replaceBare'));
      if (seen.has(bare(name))) c.add(at,msg('studio.duplicate'));
      seen.add(bare(name));
      const actual=membership(c.target,name);
      if (actual && actual!==v.dimension) c.add(at,msg('native.replaceMember',{name,dimension:String(v.dimension)}),true);
    });
    const signature=JSON.stringify([v.dimension,[...seen],v.amount,v.noise_frequency_scale]);
    if (signatures.has(signature)) c.add(path,msg('native.replaceDuplicate'));
    signatures.add(signature);
  });
  if (dimensions.has(overworld) && dimensions.has(nether)) c.add(rows,msg('native.replaceMixed'),true);
}

export function replacementFloor(target:TargetLike,dimension:string) {
  return dimension===nether?'1.26.0':versionNumber(context(target).version)>=versionNumber('1.21.110')?'1.21.110':'1.21.80';
}
export function replacementList(doc:unknown):unknown[] {
  return list(readField(doc,root,'components',replacementKey,'replacements'));
}

// Keep existing positions stable. Patch individual fields so extensions
// and unrelated target spelling survive an edit.
export function replacementPlan(doc:unknown,target:TargetLike,edit:ReplacementEdit) {
  const components=readField(doc,root,'components'),part=readField(components,replacementKey);
  const current=replacementList(doc);
  const appending=edit.operation==='add';
  const index=appending?current.length:edit.index;
  if (!obj(components) || part!==undefined && (!obj(part)||!Array.isArray(part.replacements)) ||
      !['add','set','remove'].includes(edit.operation) || appending && edit.index!==undefined ||
      index===undefined || !Number.isSafeInteger(index) || !appending && (index<0 || index>=current.length))
    throw failure('native.replaceWrong');
  const changes:{keys:Field;value:unknown}[]=[];
  const keys=fields.filter(k=>edit[k]!==undefined);
  if (edit.operation==='remove') {
    if (keys.length || edit.upgrade) throw failure('native.replaceWrong');
    if (current.length===1 && part && Object.keys(part).some(k=>k!=='replacements')) throw failure('native.replaceSiblings');
    return [{keys:current.length===1?component:[...rows,index],value:undefined}];
  }
  const row=appending?{}:current[index];
  if (!obj(row) || !keys.length || edit.targets!==undefined && (!Array.isArray(edit.targets)||!edit.targets.every(word)))
    throw failure('native.replaceWrong');
  const updated={...row};
  for (const k of keys) updated[k]=k==='targets'?edit.targets!.map(biomeId):edit[k];
  const dimension=text(updated.dimension)??'';
  const min=replacementFloor(target,dimension);
  const upgrade=versionNumber(readField(doc,'format_version'))<versionNumber(min);
  if (upgrade && edit.upgrade && versionNumber(readField(doc,'format_version'))>0) changes.push({keys:['format_version'],value:min});
  const ctx=context(target,changes.length?min:text(readField(doc,'format_version')));
  requireAllowed(capability(ctx,'biome.replace_biomes'));
  if (updated.dimension===nether) requireAllowed(capability(ctx,'biome.replace_biomes.nether'));
  const next=[...current];
  next[index]=updated;
  const check=new Check(ctx);
  checkReplacements(check,{...components,[replacementKey]:{replacements:next}});
  // A legacy document can contain several unqualified rows. Let each be
  // repaired separately, without mutating unrelated rows or permitting export.
  const error=check.findings.find(f=>f.level==='error' && !(edit.targets && !appending &&
    f.message.key==='native.replaceBare' && f.path[rows.length]!==index));
  if (error) throw new EditorError(error.message);
  for (const name of list(updated.targets).filter(word)) {
    const verdict=vanillaDecision(target,name,'biome');
    if (verdict.status!=='unknown') requireAllowed(verdict);
    if (edit.targets || edit.dimension) {
      const actual=membership(target,name);
      if (actual && actual!==updated.dimension) throw failure('native.replaceMember',{name,dimension});
    }
  }
  if (appending) changes.push(part===undefined?{keys:component,value:{replacements:[updated]}}:{keys:[...rows,index],value:updated});
  else for (const k of keys) if (JSON.stringify(updated[k])!==JSON.stringify(row[k]))
    changes.push({keys:[...rows,index,k],value:updated[k]});
  return changes;
}
