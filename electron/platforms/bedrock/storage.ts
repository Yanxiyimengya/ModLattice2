import {posix} from 'node:path';
import {createHash} from 'node:crypto';
import {storageKey,machineKey,storageMinimum,storageOf,type StorageConfig} from '../../application/blockComponents';
import {failure,t} from '../../i18n';
import {record} from '../../serialization/values';
import {versionNumber,release} from './compatibility/target';
import {patch,strictJson} from './bedrock';
import {storageRuntime} from './storageRuntime';

export type StoragePack=Map<string,StorageConfig>;
type Files=Record<string,Uint8Array>;
const runtimePath='scripts/__ml_storage.js';
const error=(path:string,reason:string):never=>{throw failure('errors.file',{path,reason})};

// Only the reserved extension is consumed. Keep native states, traits, custom
// components, comments and formatting untouched in the author's workspace.
export function projectStorage(pack:StoragePack,doc:unknown,text:string,path:string){
  const body=record(record(doc)['minecraft:block']),components=record(body.components);
  for(const key of [storageKey,machineKey])if(Array.isArray(body.permutations)&&body.permutations.some(p=>Object.hasOwn(record(record(p).components),key)))
    return error(path,key+' · '+t('components.storageLimit'));
  const config=storageOf(components,key=>error(path,key));
  if(!config)return;
  const id=record(body.description).identifier;
  if(typeof id!=='string'||pack.has(id))return error(path,storageKey+' · identifier');
  pack.set(id,config);
  const base=['minecraft:block','components'];
  let output=patch(text,[...base,config.machine?machineKey:storageKey],undefined);
  // The backing inventory belongs to a position. Preserve authored behavior,
  // but keep new storage stationary when the target format permits it.
  if(versionNumber(record(doc).format_version)>=versionNumber('1.21.100')&&!components['minecraft:movable'])
    output=patch(output,[...base,'minecraft:movable'],{movement_type:'immovable'});
  return Buffer.from(output);
}

function entity(id:string,rows:number){
  return {format_version:'1.21.90','minecraft:entity':{
    description:{identifier:id,is_spawnable:false,is_summonable:true,is_experimental:false},
    components:{
      'minecraft:persistent':{},'minecraft:collision_box':{width:0,height:0},
      'minecraft:physics':{has_gravity:false,has_collision:false},
      'minecraft:pushable':{is_pushable:false,is_pushable_by_piston:false},
      'minecraft:damage_sensor':{triggers:[{cause:'all',deals_damage:'no'}]},
      'minecraft:inventory':{container_type:'inventory',inventory_size:rows*9,private:true,restrict_to_owner:true},
      'minecraft:scale':{value:0.001}
    }
  }};
}

const relative=(name:string)=>{
  const path=posix.relative(posix.dirname(name),runtimePath);
  return path.startsWith('.')?path:'./'+path;
};
export async function installStorage(pack:StoragePack,files:Files,entry:string,version:string,manifest:string){
  const imports=new Map<string,string>();
  for(const [name,bytes] of Object.entries(files)){
    if(!/^scripts\/.*\.js$/i.test(name))continue;
    const text=Buffer.from(bytes).toString();
    if(!text.includes('@modlattice/core'))continue;
    const ts=await import('typescript');
    const file=ts.createSourceFile(name,text,ts.ScriptTarget.Latest,true,ts.ScriptKind.JS);
    let output=text;
    for(const stmt of [...file.statements].reverse()){
      if(!ts.isImportDeclaration(stmt)&&!ts.isExportDeclaration(stmt))continue;
      const ref=stmt.moduleSpecifier;
      if(!ref||!ts.isStringLiteralLike(ref)||ref.text!=='@modlattice/core')continue;
      output=output.slice(0,ref.getStart(file))+JSON.stringify(relative(name))+output.slice(ref.end);
    }
    if(output!==text)imports.set(name,output);
  }
  if(!pack.size&&!imports.size)return;
  const sdk=release(version);
  const m=strictJson(manifest);
  const unsupported=()=>error('manifest.json',t('components.storageLimit'));
  if(!sdk?.server||!sdk.ui||versionNumber(version)<versionNumber(storageMinimum))return unsupported();
  if(!m.dependencies)m.dependencies=[];
  const ui=[...pack.values()].some(c=>c.open);
  for(const [name,pin] of [['@minecraft/server',sdk.server],...ui?[['@minecraft/server-ui',sdk.ui]]:[]]){
    const old=m.dependencies.find((d:{module_name:string})=>d.module_name===name);
    if(old){if(!/^2\./.test(old.version))return unsupported();}
    else m.dependencies.push({module_name:name,version:pin});
  }
  const ns='ml_'+createHash('sha256').update(m.header.uuid).digest('hex').slice(0,16);
  const add=(path:string,source:string)=>{
    if(Object.keys(files).some(k=>k.toLowerCase()===path.toLowerCase()))return error(path,'ModLattice · '+storageKey);
    files[path]=Buffer.from(source);
  };
  const types:Record<string,string>={};
  for(const rows of new Set([...pack.values()].map(c=>c.rows))){
    const type=ns+':box_'+rows;
    types[rows]=type;
    add('entities/__ml_box_'+rows+'.json',JSON.stringify(entity(type,rows)));
  }
  for(const [name,source] of imports)files[name]=Buffer.from(source);
  add(runtimePath,storageRuntime(Object.fromEntries(pack),types,ui));
  if(entry===runtimePath||!entry.startsWith('scripts/')||!entry.endsWith('.js'))return error(entry,storageKey);
  if(!files[entry]&&m.modules.some((item:{type:string})=>item.type==='script'))return error(entry,storageKey);
  files[entry]=Buffer.from('import '+JSON.stringify(relative(entry))+';\n'+Buffer.from(files[entry]??[]).toString().replace(/^\uFEFF/,''));
  return JSON.stringify(m);
}
