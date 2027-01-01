import {join} from 'node:path';
import {lstat,open} from 'node:fs/promises';
import {digest,writeDisk,safeName} from '../files';
import {failure} from '../i18n';
import {shape,dict,list,text,integer,one,matches,optional,bool} from '../application/ipc/guard';
import type {PluginInfo,PluginJob,PluginUpdate} from '../application/extensions';

interface Manifest {
  api:1;id:string;version:string;
  imports?:Record<string,{provider:string;version:string}>;
  permissions?:string[];
  contributes:{
    libraries?:{specifier:string;entry:string}[];
    commands?:{id:string;title:string;entry:string;when:{kind:'item'}}[];
  };
}
interface Package {manifest:Manifest;files:Record<string,string>}
interface State {local:Package[];disabled:string[]}
const id=matches(/^[a-z][a-z0-9_.-]{0,63}$/);
const spec=/^@[a-z][a-z0-9_.-]{0,47}\/[a-z][a-z0-9_.-]{0,47}$/;
const version=matches(/^\d{1,5}\.\d{1,5}\.\d{1,5}$/);
const entry=matches(/^[a-zA-Z0-9_-][a-zA-Z0-9_.-]{0,79}\.js$/);
const permissions=['item.readStackSize','item.suggestStackSize'];
const schema=shape({
  api:integer(1,1),id,version,permissions:optional(list(one(...permissions),2)),
  imports:optional(dict(shape({provider:id,version}),16)),
  contributes:shape({
    commands:optional(list(shape({id,title:matches(/^[^\x00-\x1f\u202a-\u202e\u2066-\u2069]{1,60}$/),entry,when:shape({kind:one('item')})}),16)),
    libraries:optional(list(shape({specifier:matches(spec),entry}),16)),
    // Metadata for future game exports. Never load game code from a project.
    gameLibraries:optional(list(shape({id,entry,scope:one('common','bedrock','java')}),16)),
  }),
});
const stateSchema=shape({local:list(shape({manifest:schema,files:dict(text(262144,1),32)}),64),disabled:list(id,66)});
const builtins:Package[]=[
  {manifest:{api:1,id:'demo.rules',version:'1.0.0',contributes:{libraries:[{specifier:'@demo/rules',entry:'rules.js'}]}},
    files:{'rules.js':'export function stackLimit(n) { return n > 16 ? 16 : n }'}},
  {manifest:{api:1,id:'demo.stack',version:'1.0.0',imports:{'@demo/rules':{provider:'demo.rules',version:'1.0.0'}},
    permissions,contributes:{commands:[{id:'limit',title:'Stack limit',entry:'command.js',when:{kind:'item'}}]}},
    files:{'command.js':`import {stackLimit} from '@demo/rules'
export function run({maxStackSize}){
  const value=stackLimit(maxStackSize)
  return value===maxStackSize ? null : {kind:'item.setMaxStackSize',value}
}`}},
];
const invalid=()=>failure('plugins.invalid');
function entries(m:Manifest) {
  const {commands=[],libraries=[]}=m.contributes;
  if(!commands.length&&!libraries.length || commands.some(c=>!c.title.trim()) ||
    commands.length&&permissions.some(p=>!m.permissions?.includes(p)) ||
    new Set(commands.map(c=>c.id)).size!==commands.length ||
    new Set(libraries.map(l=>l.specifier)).size!==libraries.length ||
    libraries.some(l=>Object.hasOwn(m.imports??{},l.specifier)) ||
    Object.keys(m.imports??{}).some(k=>!spec.test(k)))throw invalid();
  const names=new Set([...commands,...libraries].map(c=>c.entry));
  for(const name of names)if(!safeName(name))throw invalid();
  return names;
}
async function bounded(file:string,limit:number) {
  const info=await lstat(file);
  if(!info.isFile()||info.size>limit||info.nlink!==1)throw invalid();
  const handle=await open(file,'r');
  try {
    const stat=await handle.stat();
    if(!stat.isFile()||stat.ino!==info.ino||stat.dev!==info.dev||stat.size!==info.size)throw invalid();
    const data=Buffer.alloc(stat.size);
    const {bytesRead}=await handle.read(data);
    if(bytesRead!==data.length)throw invalid();
    return data;
  } finally {await handle.close();}
}
const decode=(bytes:Buffer)=>new TextDecoder('utf-8',{fatal:true}).decode(bytes);
async function install(root:string):Promise<Package>{
  try {
    if(!(await lstat(root)).isDirectory())throw invalid();
    const manifest:Manifest=JSON.parse(decode(await bounded(join(root,'plugin.json'),32768)));
    schema(manifest,'plugin');
    const files:Record<string,string>={};
    let remaining=512*1024;
    for(const name of entries(manifest)){
      const bytes=await bounded(join(root,name),Math.min(262144,remaining));
      remaining-=bytes.length;
      files[name]=decode(bytes);
      if(!files[name].trim())throw invalid();
    }
    return {manifest,files};
  } catch {throw invalid();}
}

export function registry(state:State){
  stateSchema(state,'plugins');
  const packages=new Map<string,Package>();
  for(const item of [...builtins,...state.local]){
    const {manifest:m,files}=item;
    if(packages.has(m.id))throw failure('plugins.duplicate');
    for(const key of entries(m))if(!Object.hasOwn(files,key))throw invalid();
    packages.set(m.id,item);
  }
  const disabled=new Set(state.disabled);
  const modules=new Map<string,PluginJob['modules'][number]>();
  const blocked=new Map<string,string>();
  const active=new Set<string>();
  const resolving=new Set<string>();
  function resolve(m:Manifest):string|undefined {
    if(active.has(m.id))return;
    if(blocked.has(m.id))return blocked.get(m.id);
    if(resolving.has(m.id))return m.id+'@'+m.version;
    const imports:[string,string][]=[];
    for(const lib of m.contributes.libraries??[]){
      const name=m.id+'/'+lib.entry;
      imports.push([lib.specifier,name],['./'+lib.entry,name]);
    }
    for(const [alias,pin] of Object.entries(m.imports??{})){
      const dep=packages.get(pin.provider)?.manifest;
      const lib=dep?.contributes.libraries?.find(l=>l.specifier===alias);
      if(!dep||!lib||dep.version!==pin.version||disabled.has(dep.id))return pin.provider+'@'+pin.version;
      resolving.add(m.id);
      const reason=resolve(dep);
      resolving.delete(m.id);
      if(reason)return reason;
      imports.push([alias,dep.id+'/'+lib.entry]);
    }
    active.add(m.id);
    for(const file of entries(m)){
      const name=m.id+'/'+file;
      modules.set(name,{name,source:packages.get(m.id)!.files[file],imports});
    }
  }
  const commands=new Map<string,string>();
  const info:PluginInfo[]=[];
  for(const pkg of packages.values()){
    const m=pkg.manifest;
    const reason=resolve(m);
    if(reason)blocked.set(m.id,reason);
    const enabled=!disabled.has(m.id);
    info.push({id:m.id,version:m.version,builtin:builtins.includes(pkg),enabled,blocked:reason,
      imports:Object.keys(m.imports??{}),libraries:(m.contributes.libraries??[]).map(l=>l.specifier),
      commands:(m.contributes.commands??[]).map(c=>{
        const id='ext:'+m.id+'/'+c.id;
        if(enabled&&!reason)commands.set(id,m.id+'/'+c.entry);
        return {id,title:c.title};
      })});
  }
  return {info,job(command:string,maxStackSize:number):PluginJob {
    const entry=commands.get(command);
    if(!entry)throw failure('plugins.unavailable');
    const selected=new Map<string,PluginJob['modules'][number]>();
    function include(name:string){
      if(selected.has(name))return;
      const row=modules.get(name)!;
      selected.set(name,row);
      for(const [,dep] of row.imports)include(dep);
    }
    include(entry);
    return {entry,modules:[...selected.values()],maxStackSize};
  }};
}

export function pluginManager(folder:string){
  const file=join(folder,'editor-plugins.json'),limit=8*1024*1024;
  let hash:string|null=null;
  let state:State={local:[],disabled:[]};
  let catalog=registry(state);
  let busy=false;
  const ready=(async()=>{
    const raw=await bounded(file,limit).catch(e=>{if(e.code!=='ENOENT')throw e;});
    if(raw){
      state=JSON.parse(decode(raw));
      catalog=registry(state);
      hash=digest(raw);
    }
    return true;
  })().catch(()=>false);
  return {
    async current(){
      if(!await ready)throw invalid();
      return catalog;
    },
    async update(request:PluginUpdate,pick:()=>Promise<string|undefined>){
      if(!await ready)throw invalid();
      if(request.type==='list')return catalog.info;
      if(busy)throw failure('errors.conflict');
      busy=true;
      try {
        const next=structuredClone(state);
        const disabled=new Set(next.disabled);
        if(request.type==='install'){
          const root=await pick();
          if(!root)return catalog.info;
          const item=await install(root);
          next.local.push(item);
          disabled.add(item.manifest.id);
        }else if(request.type==='remove'||request.type==='enable'){
          const row=catalog.info.find(p=>p.id===request.id);
          if(!row)throw invalid();
          if(request.type==='remove'){
            if(row.builtin)throw invalid();
            next.local=next.local.filter(p=>p.manifest.id!==request.id);
            disabled.delete(request.id);
          }else if(request.enabled)disabled.delete(row.id);
          else disabled.add(row.id);
        }
        next.disabled=[...disabled];
        const updated=registry(next);
        const bytes=Buffer.from(JSON.stringify(next));
        if(bytes.length>limit)throw invalid();
        const saved=await writeDisk(file,bytes,hash);
        if(saved.status!=='saved')throw failure('errors.conflict');
        hash=saved.hash;
        state=next;
        catalog=updated;
        return catalog.info;
      }finally{busy=false;}
    },
  };
}
