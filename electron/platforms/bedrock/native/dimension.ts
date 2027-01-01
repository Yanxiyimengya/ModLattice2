import {terrainIssue,terrainKey,type Terrain} from '../../../worldgen/terrain';
import { finite, read as readField, text as stringValue, type Fields } from '../../../serialization/values';
import {capability} from '../compatibility/bedrock';
import {context,requireAllowed,versionNumber,type TargetLike} from '../compatibility/target';
import {vanillaDecision} from '../compatibility/vanilla';
import {EditorError,failure,msg} from '../../../i18n';
import type {Field} from '../references/graph';
import {Check,namespaced,obj} from './check';
import {dimensionHeight,voidDimensions} from './registry';

export const dimensionFormat='1.26.50';
export const dimensionRoot='minecraft:dimension';
const modern='minecraft:dimension_height',legacy='minecraft:dimension_bounds';
const clouds='minecraft:clouds',biome='minecraft:default_biome',gen='minecraft:generation';
const overworld=voidDimensions[0];
const isModern=(format:unknown)=>versionNumber(format)>=versionNumber(dimensionFormat);
export const customDimension=(id:unknown):id is string=>namespaced(id)&&!id.startsWith('minecraft:');
export const supportsDimensions=(target:TargetLike)=>capability(context(target,dimensionFormat),'dimension.custom').allowed;
export const supportsClouds=(target:TargetLike)=>capability(context(target,dimensionFormat),'dimension.clouds').allowed;
export const hasHeight=(id:unknown)=>id===overworld || customDimension(id);
function toBounds(height:unknown):[number,number]|undefined {
  const min=readField(height,'min_y'),range=readField(height,'height_range');
  if (typeof min!=='number'||typeof range!=='number'||!Number.isInteger(min)||!Number.isInteger(range)) return;
  const pair=[min,min+range];
  if (dimensionHeight(pair)) return pair;
}
export function dimensionInfo(doc:unknown) {
  const body=readField(doc,dimensionRoot),id=readField(body,'description','identifier');
  const parts=readField(body,'components');
  const current=isModern(readField(doc,'format_version'));
  const height=readField(parts,current?modern:legacy);
  const bounds=height===undefined && current && hasHeight(id)?[-64,320]:
    current?toBounds(height):[readField(height,'min'),readField(height,'max')];
  const range=dimensionHeight(bounds)?bounds:undefined;
  const custom=customDimension(id);
  return {id,custom,modern:current,adjustable:hasHeight(id),explicit:height!==undefined,
    bounds:range,blocks:range?range[1]-range[0]:undefined,highest:range?range[1]-1:undefined,
    biome:stringValue(readField(parts,biome,'biome')),clouds:finite(readField(parts,clouds,'height')),
    defaultBiome:custom?stringValue(readField(parts,biome,'biome'))??'minecraft:ocean':undefined};
}

export function dimensionTerrain(doc:unknown){
  return readField(doc,dimensionRoot,terrainKey) as Terrain|undefined;
}

export function validateTerrain(doc:unknown,scope:string,plan=dimensionTerrain(doc)){
  if(plan===undefined)return;
  const {bounds,custom}=dimensionInfo(doc);
  const field=custom&&bounds?terrainIssue(plan,bounds,scope):'dimension';
  if(field)throw failure('native.worldgenInvalid',{field});
}

export function checkDimension(c:Check,root:string,d:Fields) {
  const name=readField(d?.description,'identifier');
  const custom=customDimension(name),current=isModern(c.target.format);
  const idAt=[root,'description','identifier'];
  if (custom) {
    c.gate(idAt,'dimension.custom',true);
    if (!current) c.add(idAt,msg('native.voidId'));
  } else if (!voidDimensions.some(key=>name===key))
    c.add(idAt,msg(current?'native.dimId':'native.voidId'));
  if (versionNumber(c.target.format)<versionNumber('1.18.0'))
    c.add(['format_version'],msg('compatibility.format',{name:root,required:'1.18.0',version:c.target.format??''}),false,'format');
  const at=[root,'components'],parts=d.components;
  if (!obj(parts)) {c.require([root],'components',parts,obj);return;}
  const generator=readField(parts[gen],'generator_type');
  c.one([...at,gen,'generator_type'],generator,['void']);
  if(d[terrainKey]!==undefined){
    const field=custom?terrainIssue(d[terrainKey],toBounds(parts[modern])??[-64,320]):'dimension';
    if(field)c.add([root,terrainKey],msg('native.worldgenInvalid',{field}));
  }else if (generator==='void') c.add([...at,gen],msg(custom?'native.dimCustomHint':'native.voidHint'),true);
  if (parts[legacy]!==undefined) {
    if (current) c.add([...at,legacy],msg('native.dimOnlyOld'));
    if (name!==overworld || !dimensionHeight([readField(parts[legacy],'min'),readField(parts[legacy],'max')]))
      c.add([...at,legacy],msg('native.voidHeight'));
  }
  if (parts[modern]!==undefined) {
    const p=[...at,modern];
    c.gate(p,'dimension.dimension_height',true);
    const bounds=toBounds(parts[modern]);
    if (!hasHeight(name)) c.add(p,msg('native.dimHeightDisabled'));
    if (!bounds) c.add(p,msg('native.dimBounds'));
    else if (custom && (bounds[0]<-64 || bounds[1]>320)) c.add(p,msg('native.dimWide'),true,'unverified');
  }
  for (const key of [biome,clouds]) if (parts[key]!==undefined) {
    const p=[...at,key];
    c.gate(p,key===clouds?'dimension.clouds':'dimension.default_biome',true);
    if (!custom) c.add(p,msg('native.dimOnlyCustom',{key}));
    if (key===biome) c.require(p,'biome',readField(parts[key],'biome'),namespaced);
    else {
      c.range([...p,'height'],readField(parts[key],'height'),-512,512,true);
      if (custom && supportsClouds(c.target)) c.add(p,msg('native.dimCloudExp'),true,'unverified');
    }
  }
  const unsupported='minecraft:biome_source';
  if (Object.hasOwn(parts,unsupported)) c.add([...at,unsupported],msg('native.voidComponent',{key:unsupported}));
}

export interface DimensionEdit {
  worldgen?:Terrain|null;
  bounds?:[number,number];resetHeight?:boolean;
  biome?:string;resetBiome?:boolean;
  clouds?:number;removeClouds?:boolean;
  upgrade?:boolean;
}
export function dimensionPlan(doc:unknown,target:TargetLike,edit:DimensionEdit,scope?:string) {
  const info=dimensionInfo(doc);
  const d=readField(doc,dimensionRoot),input=readField(d,'components');
  const {custom,adjustable}=info,convert=edit.upgrade===true && !info.modern;
  if (!obj(d) || !obj(input) || !versionNumber(readField(doc,'format_version')) || !custom && !voidDimensions.some(k=>k===info.id) ||
      edit.bounds!==undefined && edit.resetHeight || edit.biome!==undefined && edit.resetBiome ||
      edit.clouds!==undefined && edit.removeClouds) throw failure('native.dimBad');
  if (!adjustable && (edit.bounds!==undefined || edit.resetHeight)) throw failure('native.dimHeightDisabled');
  if (!custom && (edit.biome!==undefined || edit.clouds!==undefined)) throw failure('native.dimOnlyCustom',
    {key:edit.biome!==undefined?biome:clouds});
  if (edit.bounds!==undefined && !dimensionHeight(edit.bounds)) throw failure('native.dimBounds');
  const ctx=context(target,convert?dimensionFormat:stringValue(readField(doc,'format_version')));
  if (convert) requireAllowed(capability(ctx,'dimension.dimension_height'));
  if (custom) requireAllowed(capability(ctx,'dimension.custom'));
  const changes:{keys:Field;value:unknown}[]=[];
  const parts=input;
  const next={...parts};
  const parent=[dimensionRoot,'components'];
  function set(key:string,fields:Record<string,unknown>) {
    const old=parts[key];
    if (old===undefined) changes.push({keys:[...parent,key],value:fields});
    else {
      if (!obj(old)) throw failure('native.dimBad');
      for (const [k,value] of Object.entries(fields)) if (old[k]!==value) changes.push({keys:[...parent,key,k],value});
    }
    next[key]={...old,...fields};
  }
  function clear(key:string,known:string[]) {
    if (parts[key]===undefined) return;
    if (!obj(parts[key]) || Object.keys(parts[key]).some(k=>!known.includes(k))) throw failure('native.dimUnknown');
    delete next[key];
    changes.push({keys:[...parent,key],value:undefined});
  }
  if (convert) {
    if (parts[modern]!==undefined || parts[legacy]!==undefined && (!info.bounds || !adjustable)) throw failure('native.dimBad');
    changes.push({keys:['format_version'],value:dimensionFormat});
    clear(legacy,['min','max']);
  }
  const limits=edit.bounds??(convert?info.bounds:undefined);
  if (edit.resetHeight) {
    if (!convert) clear(info.modern?modern:legacy,info.modern?['min_y','height_range']:['min','max']);
  } else if (limits) {
    const [min,max]=limits;
    if (info.modern || convert) set(modern,{min_y:min,height_range:max-min});
    else set(legacy,{min,max});
  }
  if (edit.resetBiome) clear(biome,['biome']);
  else if (edit.biome!==undefined) {
    if (!namespaced(edit.biome)) throw failure('errors.identifier');
    if (edit.biome.startsWith('minecraft:')) {
      const verdict=vanillaDecision(target,edit.biome,'biome');
      if (verdict.status!=='unknown') requireAllowed(verdict);
    }
    set(biome,{biome:edit.biome});
  }
  if (edit.removeClouds) clear(clouds,['height']);
  else if (edit.clouds!==undefined) {
    requireAllowed(capability(ctx,'dimension.clouds'));
    set(clouds,{height:edit.clouds});
  }
  const check=new Check(ctx);
  const body={...d,components:next};
  if(edit.worldgen!==undefined){
    const value=edit.worldgen??undefined;
    changes.push({keys:[dimensionRoot,terrainKey],value});
    Object.assign(body,{[terrainKey]:value});
  }
  if(scope)validateTerrain({format_version:ctx.format,[dimensionRoot]:body},scope);
  checkDimension(check,dimensionRoot,body);
  const error=check.findings.find(f=>f.level==='error');
  if (error) throw new EditorError(error.message);
  if (!changes.length) throw failure('native.dimBad');
  return changes;
}
