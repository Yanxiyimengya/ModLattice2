import {sprite} from '../items/sprite';
import {documentJson,pretty} from '../bedrock';
import {registryPaths} from './codec';
import {contentVersion,release} from '../compatibility/target';
import {formats} from '../compatibility/bedrock';
import {generatedUUID,scriptUUID} from '../identity';
import {ensure,textOf} from '../schema';
import type {Index} from './codec';
import type {ProjectInfo} from '../../../api';

type Settings=Pick<ProjectInfo,'name'|'version'>;
const version=[1,0,0];
function manifest(project:Settings,uuid:string,behavior:boolean,entry?:string,ui=false,resources?:string){
  const sdk=release(project.version);
  const dependencies=[
    ...(resources?[{uuid:resources,version}]:[]),
    ...(entry&&sdk?.server?[{module_name:'@minecraft/server',version:sdk.server}]:[]),
    ...(ui&&sdk?.ui?[{module_name:'@minecraft/server-ui',version:sdk.ui}]:[])
  ];
  return JSON.stringify({format_version:formats.manifest,
    header:{name:project.name,description:project.name,uuid,version,
      min_engine_version:contentVersion(project.version).split('.').map(Number)},
    modules:[{type:behavior?'data':'resources',uuid:generatedUUID('module',uuid),version},
      ...(entry?[{type:'script',uuid:scriptUUID(uuid),language:'javascript',version,entry}]:[])],
    ...(dependencies.length&&{dependencies})},null,2)+'\n';
}
const emitted=(path:string)=>path.replace(/\.ts$/,'.js');
const usesUI=(text:string)=>/['"]@minecraft\/server-ui['"]/.test(text);

// Compiler-only SDK selection. This preview never creates a workspace file.
export function scriptPreview(project:Settings,sources:Map<string,string>){
  const paths=[...sources.keys()].map(emitted).sort();
  return manifest(project,generatedUUID('preview',project.name),true,
    paths.includes('scripts/main.js')?'scripts/main.js':paths[0],[...sources.values()].some(usesUI));
}

export function declarations(index:Index,project:Settings,excluded:Set<string>,read:(path:string)=>Uint8Array){
  const files=new Map<string,Uint8Array>();
  if(!index.layout.generatedPacks)return files;
  const resources=index.layout.members.find(m=>m.role==='resource');
  const behavior=index.layout.members.find(m=>m.role==='behavior');
  if(resources)files.set(resources.root+'manifest.json',Buffer.from(manifest(project,resources.id,false)));
  if(behavior){
    const scripts=[...index.files.values()].filter(r=>r.file.member===behavior.id&&r.record.kind==='script'&&!excluded.has(r.path));
    const paths=scripts.map(r=>emitted(r.file.path)).sort();
    ensure(new Set(paths).size===paths.length,'duplicate','scripts');
    let entry=paths[0];
    if(paths.length>1){
      entry='scripts/modlattice_entry.js';
      ensure(!paths.includes(entry),'duplicate',entry);
      files.set(behavior.root+entry,Buffer.from(paths.map(p=>'import '+JSON.stringify('./'+p.slice(8))+';\n').join('')));
    }
    files.set(behavior.root+'manifest.json',Buffer.from(manifest(project,behavior.id,true,entry,
      scripts.some(r=>usesUI(textOf(read(r.path)))),resources?.id)));
  }
  for(const path of files.keys())ensure(!index.files.has(path),'duplicate',path);
  // Resolve the target registry after scope filtering. User bindings take
  // precedence. Only missing icons receive the same generated sprite as Java.
  for(const row of index.files.values()){
    if(!excluded.has(row.path)&&Object.values(registryPaths).includes(row.file.path))
      files.set(row.path,read(row.path));
  }
  if(resources&&behavior){
    const atlas=resources.root+registryPaths.icons;
    const original=files.get(atlas);
    const table=original?documentJson(atlas,textOf(original)):{
      resource_pack_name:project.name,texture_name:'atlas.items',texture_data:{}};
    let changed=false;
    for(const {path,record} of index.files.values()){
      if(record.kind!=='item'||record.properties.scope!=='common'||excluded.has(path)||!record.key||record.key.startsWith('minecraft:'))continue;
      const doc=documentJson(path,textOf(read(path)));
      const components=doc['minecraft:item']?.components;
      if(!components||Object.hasOwn(components,'minecraft:icon'))continue;
      const key='ml_'+record.id.replaceAll('-','');
      const texture='textures/items/'+key;
      const png=resources.root+texture+'.png';
      ensure(!index.files.has(png)&&!Object.hasOwn(table.texture_data,key),'duplicate',png);
      table.texture_data[key]={textures:texture};
      components['minecraft:icon']=key;
      files.set(png,sprite(record.key));
      files.set(path,Buffer.from(pretty(doc)));
      changed=true;
    }
    if(changed)files.set(atlas,Buffer.from(pretty(table)));
  }
  return files;
}
