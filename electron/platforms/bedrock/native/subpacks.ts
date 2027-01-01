import { array, isObject, read as readField } from '../../../serialization/values';
import {msg,type Message} from '../../../i18n';
import type {Finding} from '../compatibility/inspect';
import type {Kind,Roots} from '../compatibility/resources';
import {classifyNative} from './registry';

export interface SubpackFile {
  folder:string;
  relative:string;
  base:string;
  replaces:boolean;
  kind?:Kind;
  ids?:string[];
}
export function folderName(name:unknown):name is string {
  return typeof name==='string' && !!name.trim() && name.length<=255 && !name.startsWith('.') &&
    !/[\\/:*?"<>|\x00-\x1f]/.test(name) && !/[. ]$/.test(name) &&
    !/^(?:con|prn|aux|nul|lpt[1-9¹²³]|com[1-9¹²³])(?:\.|$)/i.test(name);
}
export function subpackLocation(path:string,roots:Roots) {
  if (roots.world || roots.rp===undefined || !path.startsWith(roots.rp+'subpacks/')) return;
  const rest=path.slice(roots.rp.length+'subpacks/'.length),split=rest.indexOf('/');
  if (split<=0) return;
  const folder=rest.slice(0,split),relative=rest.slice(split+1);
  if (!folderName(folder) || !relative || relative.split('/').some(p=>!p || p==='.' || p==='..')) return;
  const prefix=roots.rp+'subpacks/'+folder+'/';
  const unsafe=/^(?:manifest\.json$|subpacks\/)/i.test(relative);
  return {prefix,folder,relative,base:roots.rp+relative,unsafe};
}
export const variantRoot=(rp:string,folder:string)=>rp+'subpacks/'+folder+'/';
export function overrideSource(relative:string) {
  if (!relative || !relative.split('/').every(folderName)) return false;
  if (/^textures\/.+\.(png|tga)$/i.test(relative)) return true;
  return relative.endsWith('.json') && (!!classifyNative(relative,'rp') ||
    /^(entity|attachables|render_controllers|models|particles|animation_controllers|animations)\/.+\.json$/.test(relative) ||
    /^textures\/(item|terrain)_texture\.json$/.test(relative));
}
export type SubpackRow={name:string;folder_name:string;memory_tier:number};
export function declarations(doc:unknown):SubpackRow[] {
  return array(readField(doc,'subpacks')).flatMap(entry=>{
    if (!isObject(entry) || !folderName(entry.folder_name)) return [];
    // Every declared folder remains discoverable even when its label or
    // memory tier needs repair. Validation below checks the original row.
    return [{...entry,folder_name:entry.folder_name,name:typeof entry.name==='string'?entry.name:'',
      memory_tier:typeof entry.memory_tier==='number'?entry.memory_tier:NaN}];
  });
}
export function subpackFindings(doc:unknown,rp:boolean):Finding[] {
  const findings:Finding[]=[];
  if (readField(doc,'subpacks')===undefined) return findings;
  const add=(path:(string|number)[],message:Message,warn=false)=>findings.push({path,message,level:warn?'warning':'error',code:'native'});
  if (!rp) {add(['subpacks'],msg('native.subpackScope'),true);return findings;}
  const declared=readField(doc,'subpacks');
  if (!Array.isArray(declared)) {
    add(['subpacks'],msg('native.subpackShape'));
    return findings;
  }
  const names=new Set<string>(),folders=new Set<string>();
  declared.forEach((row:unknown,index:number)=>{
    const field=['subpacks',index];
    const folderValue=readField(row,'folder_name'), name=readField(row,'name'), memory=readField(row,'memory_tier');
    if (!folderName(folderValue)) add([...field,'folder_name'],msg('native.subpackShape'));
    else {
      const folder=folderValue.toLowerCase();
      if (folders.has(folder)) add([...field,'folder_name'],msg('native.subpackDuplicate',{key:'folder_name'}));
      folders.add(folder);
    }
    if (typeof name!=='string' || !name.trim()) add([...field,'name'],msg('native.subpackShape'));
    else {
      if (names.has(name)) add([...field,'name'],msg('native.subpackDuplicate',{key:'name'}));
      names.add(name);
    }
    if (readField(row,'memory_performance_tier')!==undefined) add([...field,'memory_performance_tier'],msg('native.subpackFuture'),true);
    if (typeof memory!=='number'||!Number.isSafeInteger(memory) || memory<0) add([...field,'memory_tier'],msg('native.subpackMemory'));
  });
  return findings;
}

// Keep empty declarations: the documented base-only option need not have any
// files. Never synthesize missing directories or reorder equal tiers.
export function subpackInventory(doc:unknown,rp:string,paths:Iterable<string>) {
  const folders=new Map<string,{folder:string;declared:boolean;files:number;overrides:number;sample?:string}>();
  const all=new Set(paths);
  for (const row of declarations(doc)) folders.set(row.folder_name,{folder:row.folder_name,declared:true,files:0,overrides:0});
  for (const path of all) {
    const loc=subpackLocation(path,{rp});
    if (!loc || loc.unsafe) continue;
    const {folder,base}=loc;
    if (!folders.has(folder)) folders.set(folder,{folder,declared:false,files:0,overrides:0});
    const row=folders.get(folder)!;
    row.files++;
    if (all.has(base)) row.overrides++;
    row.sample??=path;
  }
  return [...folders.values()];
}
