import { isFiniteNumber, read as readField, record, text } from '../../../serialization/values';
import {capability} from '../compatibility/bedrock';
import {context,requireAllowed,versionNumber,type TargetLike} from '../compatibility/target';
import {EditorError,failure} from '../../../i18n';
import type {Field} from '../references/graph';
import {Check,namespaced,obj} from './check';
import {profile} from './registry';
import {checkRendering,uniformColor} from './renderChecks';
import {frameTime,hasDirectOrbit,modernOrbit,orbitFields,renderFields,renderValue,sortedFrames,
  type RenderField,type RenderKind} from './renderFields';

export type RenderOperation='value'|'frame'|'removeFrame'|'clear';
export interface RenderEdit {
  field:string;operation:RenderOperation;time?:string;
  number?:number;color?:string;enabled?:boolean;
  upgrade?:boolean;replaceFrames?:boolean;
}
type Change={keys:Field;value:unknown};
export function renderFormat(spec:RenderField,operation:RenderOperation) {
  return operation==='frame'?spec.frameFormat??spec.format:operation==='value'?spec.format:undefined;
}
export function colorHex(value:unknown) {
  if (typeof value==='string' && (uniformColor(value)||uniformColor(value,4))) return value.toUpperCase();
  if (Array.isArray(value) && (uniformColor(value)||uniformColor(value,4)))
    return '#'+value.map(n=>n.toString(16).padStart(2,'0')).join('').toUpperCase();
}
const bytes=(hex:string)=>hex.slice(1).match(/../g)!.map(c=>parseInt(c,16));
function colorValue(hex:unknown,old:unknown,size:number) {
  if (typeof hex!=='string'||!uniformColor(hex,size)) throw failure('native.colorShape',{count:size});
  if (colorHex(old)===hex.toUpperCase()) return old;
  return Array.isArray(old)?bytes(hex):hex;
}

// Only interpolate between authored keys. No assumption about the value
// before the first or after the last key if the document omits the endpoints.
export function sampleTrack(value:unknown,time:number) {
  if (!isFiniteNumber(time) || time<0 || time>1) return;
  const scalar=(v:unknown)=>typeof v==='number' && isFiniteNumber(v)?v:colorHex(v);
  if (!obj(value)) return scalar(value);
  const frames=sortedFrames(value);
  if (frames.some(({time:t},i)=>!isFiniteNumber(t)||i>0&&frames[i-1].time===t)) return;
  const i=frames.findIndex(f=>f.time>=time);
  if (i<0) return;
  const b=frames[i],second=scalar(b.value);
  if (b.time===time) return second;
  if (!i || second===undefined) return;
  const a=frames[i-1],first=scalar(a.value);
  const delta=(time-a.time)/(b.time-a.time);
  const mix=(x:number,y:number)=>x*(1-delta)+y*delta;
  if (typeof first==='number' && typeof second==='number') return mix(first,second);
  if (typeof first==='string' && typeof second==='string' && first.length===second.length) {
    const end=bytes(second);
    return colorHex(bytes(first).map((v,j)=>Math.round(mix(v,end[j]))));
  }
}

function checkNext(kind:RenderKind|'localLights',body:Record<string,unknown>,format:string,target:TargetLike) {
  const ctx=context(target,format);
  requireAllowed(capability(ctx,'resource.'+kind));
  const c=new Check(ctx);
  checkRendering(c,kind,profile(kind).root!,body);
  const error=c.findings.find(f=>f.level==='error');
  if (error) throw new EditorError(error.message);
}
function validValue(spec:RenderField,value:unknown) {
  if (spec.type==='rgb'||spec.type==='rgba') return uniformColor(value,spec.type==='rgba'?4:3);
  return spec.type==='boolean'?typeof value==='boolean':isFiniteNumber(value);
}
function fromEdit(spec:RenderField,edit:RenderEdit,old:unknown) {
  if ([edit.number,edit.enabled,edit.color].filter(v=>v!==undefined).length!==1) throw failure('native.renderEdit');
  if (spec.type==='rgb'||spec.type==='rgba') return colorValue(edit.color,old,spec.type==='rgba'?4:3);
  const value=spec.type==='boolean'?edit.enabled:edit.number;
  if (!validValue(spec,value)) throw failure('native.renderEdit');
  return value;
}
function narrowColor(value:unknown):unknown {
  if (obj(value)) return Object.fromEntries(Object.entries(value).map(([k,v])=>[k,narrowColor(v)]));
  // Never discard authored opacity when converting pre-1.21.60 celestial colours.
  if (!uniformColor(value,4) || colorHex(value)?.slice(-2)!=='FF') throw failure('native.orbitAlpha');
  if (typeof value==='string') return value.slice(0,7);
  if (Array.isArray(value)) return value.slice(0,3);
  throw failure('native.orbitAlpha');
}
function migrateOrbit(body:Record<string,unknown>,doc:unknown,changes:Change[],root:string) {
  const d=readField(body,'directional_lights');
  if (!hasDirectOrbit(d)) return;
  if (!obj(d) || d.orbital!==undefined) throw failure('native.renderEdit');
  const parent=[root,'directional_lights'];
  const copy={...d},orbital:Record<string,unknown>={};
  for (const key of orbitFields) if (d[key]!==undefined) {
    const row=d[key];
    orbital[key]=versionNumber(readField(doc,'format_version'))<versionNumber('1.21.60') && key!=='orbital_offset_degrees'
      && obj(row) && row.color!==undefined?{...row,color:narrowColor(row.color)}:row;
    delete copy[key];
    changes.push({keys:[...parent,key],value:undefined});
  }
  changes.push({keys:[...parent,'orbital'],value:orbital});
  body.directional_lights={...copy,orbital};
}

export function renderPlan(kind:RenderKind,doc:unknown,target:TargetLike,edit:RenderEdit) {
  const root=profile(kind).root!;
  const spec=renderFields(kind,doc).find(f=>f.key===edit.field);
  const {operation,time}=edit;
  const frame=operation==='frame'||operation==='removeFrame';
  const remove=operation==='clear'||operation==='removeFrame';
  if (!spec || !versionNumber(readField(doc,'format_version')) || !['value','frame','removeFrame','clear'].includes(operation)
      || frame&&!spec.frames || !frame&&time!==undefined || edit.replaceFrames && operation!=='value'
      || remove && [edit.number,edit.enabled,edit.color].some(v=>v!==undefined)) throw failure('native.renderEdit');
  const old=renderValue(kind,doc,spec),keys=spec.key.split('.');
  const values=sortedFrames(old);
  const track=obj(old);
  if (track && (!spec.frames || values.some((f,i)=>!isFiniteNumber(f.time)||i>0&&values[i-1].time===f.time||
      !validValue(spec,f.value))) || !track&&old!==undefined&&!validValue(spec,old)) throw failure('native.renderEdit');
  if (track && operation==='value' && !edit.replaceFrames) throw failure('native.replaceTrack');
  const changes:Change[]=[],body={...record(readField(doc,root))};
  const required=renderFormat(spec,operation);
  let format=text(readField(doc,'format_version'))??'';
  if (required && versionNumber(format)<versionNumber(required)) {
    if (!edit.upgrade) throw failure('native.renderUpgrade',{format:required});
    format=required;
    changes.push({keys:['format_version'],value:format});
    if (kind==='lighting' && modernOrbit({format_version:format})) migrateOrbit(body,doc,changes,root);
  }
  let parent=body;
  for (const k of keys.slice(0,-1)) {
    if (parent[k]!==undefined&&!obj(parent[k])) throw failure('errors.fieldStructure');
    parent=parent[k]={...parent[k]};
  }
  const leaf=keys.at(-1)!,path=[root,...keys];
  function replace(value:unknown) {
    if (JSON.stringify(old)===JSON.stringify(value)) return;
    if (value!==undefined && old!==undefined && typeof value!==typeof old)
      changes.push({keys:path,value:undefined});
    changes.push({keys:path,value});
    if (value===undefined) delete parent[leaf];
    else parent[leaf]=value;
  }
  if (frame) {
    if (time===undefined || !isFiniteNumber(frameTime(time))) throw failure('native.timeKey');
    const n=frameTime(time);
    const entry=values.find(f=>f.time===n);
    if (remove) {
      if (!entry || !track || values.length<2) throw failure('native.lastFrame');
      const next={...old};
      delete next[entry.key];
      parent[leaf]=next;
      changes.push({keys:[...path,entry.key],value:undefined});
    } else {
      const v=fromEdit(spec,edit,track?entry?.value??values[0]?.value:old);
      if (track) {
        const key=entry?.key??time;
        if (JSON.stringify(v)!==JSON.stringify(entry?.value)) {
          parent[leaf]={...old,[key]:v};
          changes.push({keys:[...path,key],value:v});
        }
      } else {
        const next:Record<string,unknown>={};
        if (old!==undefined && n!==0) next['0.0']=old;
        next[time]=v;
        if (old!==undefined && n!==1) next['1.0']=old;
        replace(next);
      }
    }
  } else if (remove) replace(undefined);
  else replace(fromEdit(spec,edit,track?values[0]?.value:old));
  if (!changes.length) throw failure('native.noChange');
  checkNext(kind,body,format,target);
  return changes;
}

export interface LocalLightEdit {
  block:string;
  operation:'set'|'remove';
  type?:'point_light'|'static_light';
  color?:string;
}
export function localLightPlan(doc:unknown,target:TargetLike,edit:LocalLightEdit) {
  const root=profile('localLights').root!;
  const {block,operation,type,color}=edit;
  if (!namespaced(block) || !obj(readField(doc,root)) || !versionNumber(readField(doc,'format_version')))
    throw failure('native.renderEdit');
  const body={...record(readField(doc,root))},old=body[block],keys=[root,block],changes:Change[]=[];
  if (old!==undefined && !obj(old)) throw failure('errors.fieldStructure');
  if (operation==='remove') {
    if (!old || type!==undefined || color!==undefined || Object.keys(old).some(k=>!['light_type','light_color'].includes(k)))
      throw failure('native.lightMigration');
    delete body[block];
    changes.push({keys,value:undefined});
  } else if (operation==='set') {
    if (!old && (!type || !color) || type!==undefined && !['point_light','static_light'].includes(type))
      throw failure('native.renderEdit');
    const next={...old};
    if (type!==undefined) next.light_type=type;
    if (color!==undefined) next.light_color=colorValue(color,old?.light_color,3);
    if (!old) changes.push({keys,value:next});
    else for (const key of ['light_type','light_color']) if (next[key]!==old[key])
      changes.push({keys:[...keys,key],value:next[key]});
    body[block]=next;
  } else throw failure('native.renderEdit');
  if (!changes.length) throw failure('native.noChange');
  checkNext('localLights',body,text(readField(doc,'format_version'))??'',target);
  return changes;
}
