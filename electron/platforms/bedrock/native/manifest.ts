import { array as list, read as readField } from '../../../serialization/values';
import {msg,type Message} from '../../../i18n';
import type {Finding} from '../compatibility/inspect';
import {subpackFindings} from './subpacks';

type Field=(string|number)[];
type Json=Record<string,unknown>;
export interface PackIdentity {
  path:string;
  id?:string;
  version?:string;
  modules:{index:number;id:string}[];
  dependencies:{index:number;id:string;version?:string}[];
}

export const validUUID=(value:unknown):value is string=>typeof value==='string' && /^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i.test(value);
const vector=(value:unknown):value is number[]=>Array.isArray(value) && value.length===3 && value.every(n=>Number.isSafeInteger(n) && n>=0);

// Pack releases are independent of Minecraft's engine version. Keep the exact
// prerelease and build identifiers when comparing an explicit dependency.
export function packVersion(value:unknown):string|undefined {
  if (vector(value)) return value.join('.');
  if (typeof value!=='string') return;
  const match=/^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-([0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*))?(?:\+[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*)?$/.exec(value);
  if (!match || match[4]?.split('.').some(part=>/^0\d+$/.test(part))) return;
  return value;
}
export function releaseVector(value:unknown) {
  const version=packVersion(value);
  if (!version || /[-+]/.test(version)) return;
  const parts=version.split('.').map(Number);
  if (vector(parts)) return parts;
}
const text=(v:unknown):v is string=>typeof v==='string' && !!v.trim();
export function packIdentity(path:string,doc:Json):PackIdentity {
  const refs=(rows:unknown)=>list(rows).flatMap((entry,index)=>{
    const uuid=readField(entry,'uuid');
    return validUUID(uuid)?[{index,id:uuid.toLowerCase(),version:packVersion(readField(entry,'version'))}]:[];
  });
  const uuid=readField(doc,'header','uuid');
  return {path,id:validUUID(uuid)?uuid.toLowerCase():undefined,version:packVersion(readField(doc,'header','version')),
    modules:refs(doc?.modules),dependencies:refs(doc?.dependencies)};
}

// The editor may ask for a script-version decision using only dependencies
// and an engine. Identity checks apply to actual manifests, not that fragment.
export function manifestFindings(doc:Json):Finding[] {
  const findings:Finding[]=[];
  if (doc?.format_version===undefined && doc?.modules===undefined && readField(doc?.header,'uuid')===undefined) return findings;
  const add=(path:Field,message:Message,warning=false)=>findings.push({path,message,code:'native',level:warning?'warning':'error'});
  const ids=new Map<string,string>();
  function identity(value:unknown,path:Field) {
    const uuid=[...path,'uuid'], raw=readField(value,'uuid');
    if (!validUUID(raw)) add(uuid,msg('native.packUuid'));
    else {
      const id=raw.toLowerCase(),first=ids.get(id);
      if (first) add(uuid,msg('native.packRepeated',{first}));
      else ids.set(id,uuid.join('.'));
    }
  }
  function version(value:unknown,path:Field) {
    if (!packVersion(readField(value,'version'))) add([...path,'version'],msg('native.packVersionShape'));
  }
  const {header,modules,dependencies}=doc;
  for (const key of ['name','description']) if (!text(readField(header,key)))
    add(['header',key],msg('native.packText',{name:'header.'+key}),key==='description');
  const scope=readField(header,'pack_scope');
  if (scope!==undefined && (typeof scope!=='string' || !['global','world','any'].includes(scope)))
    add(['header','pack_scope'],msg('native.packScope'));
  identity(header,['header']);
  version(header,['header']);
  if (!list(modules).length) add(['modules'],msg('native.packMissingModule'));
  let templates=0;
  const role=list(modules).map(m=>readField(m,'type')).find(t=>t==='data'||t==='world_template'||t==='resources');
  if (readField(header,'allow_random_seed')!==undefined && (role!=='world_template'||typeof readField(header,'allow_random_seed')!=='boolean'))
    add(['header','allow_random_seed'],msg('native.worldSeedField'));
  findings.push(...subpackFindings(doc,role==='resources'));
  list(modules).forEach((module,i)=>{
    const path=['modules',i];
    identity(module,path);
    version(module,path);
    const kind=readField(module,'type');
    if (kind==='script') {
      if (role && role!=='data') add([...path,'type'],msg('native.packModule'));
      if (readField(module,'language')!=='javascript') add([...path,'language'],msg('native.packScript'));
      const entry=readField(module,'entry');
      if (!text(entry) || !/\.js$/.test(entry) || /[\\:]/.test(entry) ||
          entry.split('/').some((s:string)=>!s || s==='.' || s==='..')) add([...path,'entry'],msg('native.packScript'));
    } else if (typeof kind!=='string' || !['data','resources','world_template'].includes(kind) ||
        kind==='world_template' && ++templates>1 || kind!==role) {
      // Older official examples use client_data. Keep it visible as legacy.
      add([...path,'type'],msg('native.packModule'),kind==='client_data');
    }
  });
  if (dependencies!==undefined && !Array.isArray(dependencies)) add(['dependencies'],msg('native.packRequires'));
  list(dependencies).forEach((dep,i)=>{
    const path=['dependencies',i];
    if (!dep || (readField(dep,'uuid')!==undefined)===(readField(dep,'module_name')!==undefined)) add(path,msg('native.packRequires'));
    else if (readField(dep,'uuid')!==undefined) identity(dep,path);
    else if (!text(readField(dep,'module_name'))) add([...path,'module_name'],msg('native.packRequires'));
    version(dep,path);
  });
  return findings;
}

export function packLinks(packs:PackIdentity[]) {
  const results:{path:string;field:Field;message:Message;code:string;level:'warning'|'error'}[]=[];
  const names=new Map<string,{pack:PackIdentity;module:boolean}>();
  for (const pack of packs) {
    const declare=(id:string,field:Field,module:boolean)=>{
      const first=names.get(id);
      if (first && first.pack!==pack) results.push({path:pack.path,field,level:'error',code:'uuid',message:msg('native.packRepeated',{first:first.pack.path})});
      else if (!first) names.set(id,{pack,module});
    };
    if (pack.id) declare(pack.id,['header','uuid'],false);
    for (const m of pack.modules) declare(m.id,['modules',m.index,'uuid'],true);
  }
  for (const pack of packs) for (const dep of pack.dependencies) {
    const record=names.get(dep.id);
    const add=(key:string,message:Message,warning=false)=>results.push({path:pack.path,field:['dependencies',dep.index,key],
      code:'pack',level:warning?'warning':'error',message});
    if (!record) add('uuid',msg('native.packExternal',{id:dep.id,version:dep.version??'—'}),true);
    else if (record.pack!==pack) {
      const {path,version}=record.pack;
      if (record.module) add('uuid',msg('native.packLocalModule',{path}));
      else if (version && dep.version && dep.version!==version)
        add('version',msg('native.packLocalVersion',{actual:dep.version,path,expected:version}));
    }
  }
  return results;
}
