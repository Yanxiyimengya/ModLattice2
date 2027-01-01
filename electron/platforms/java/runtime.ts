import path from 'node:path';
import {mkdir,readdir,unlink} from 'node:fs/promises';
import {fileHash,entry,identity} from '../../hosts/node/files';
import {checkEntry,digest,readBytes,writeDisk,missing} from '../../files';
import {failure,msg} from '../../i18n';
import {applies,compatible,gameVersion,hasJava,itemProfile,loaders,loaderVersions,type Loader} from '../../application/itemTargets';
import type {NativeProject} from '../../application/nativeProject';
import type {ProjectSnapshot} from '../../kernel';
import type {BuildContext,LogSink,RuntimeAdapter} from '../../runtime/adapter';
import {dictionary} from '../../runtime/store';
import {clientHost,clientRunning,prepareClient} from './client';

const labels={fabric:'Fabric',forge:'Forge',neoforge:'NeoForge'};
type Publish=(snapshot:ProjectSnapshot,loader:Loader)=>Promise<{name:string;bytes:Uint8Array}>;
const limit=256*1024*1024;
const jar='project.jar',api='fabric-api.jar';
async function directory(parent:string,name:string){
  const dir=path.join(parent,name);
  await mkdir(dir).catch((error:NodeJS.ErrnoException)=>{if(error.code!=='EEXIST')throw error;});
  await checkEntry(dir,true);
  return dir;
}

export const instanceName=(loader:Loader,owner:string)=>loader+'-'+digest(Buffer.from(owner)).slice(0,16);

export async function removeTestMods(userData:string,loader:Loader,owner:string,receipt:unknown){
  if(!dictionary(receipt)||!dictionary(receipt.files))throw failure('errors.settingsChanged');
  const base=path.join(userData,'java'),dir=path.join(base,instanceName(loader,owner)),mods=path.join(dir,'mods');
  if(clientRunning(dir))throw failure('runtime.active');
  for(const parent of [base,dir,mods]){
    try{await checkEntry(parent,true);}catch(error){if(missing(error))return;throw error;}
  }
  const failed:string[]=[];
  for(const [name,hash] of Object.entries(receipt.files)){
    if((name!==jar&&!(loader==='fabric'&&name===api))||typeof hash!=='string'){
      failed.push(name);
      continue;
    }
    const file=path.join(mods,name);
    try{
      let id:string|undefined;
      const actual=await fileHash(file,limit,value=>{id=value;});
      if(actual===null)continue;
      if(actual!==hash||identity(await entry(file,false))!==id||clientRunning(dir))failed.push(name);
      else await unlink(file);
    }catch{failed.push(name);}
  }
  if(failed.length)throw failure('runtime.javaConflict',{name:failed.join(', ')});
}

async function deploy(ctx:BuildContext<AbortSignal>,dir:string,files:Map<string,Buffer>,receipt:unknown,verify:()=>Promise<void>){
  const mods=await directory(dir,'mods');
  const previous=dictionary(receipt)&&dictionary(receipt.files)?receipt.files:{};
  const staged=new Map<string,string>(),prior=new Map<string,Buffer>();
  for(const key of await readdir(mods)){
    if(!files.has(key))throw failure('runtime.javaConflict',{name:key});
    const file=path.join(mods,key);
    const data=await readBytes(file,limit);
    const hash=digest(data);
    if(hash!==previous[key] && hash!==digest(files.get(key)!))throw failure('runtime.javaConflict',{name:key});
    prior.set(key,data);
  }
  const check=async()=>{
    await verify();
    await checkEntry(mods,true);
    if((await readdir(mods)).length!==files.size)throw failure('errors.conflict');
    for(const [name,expected] of staged){
      if(digest(await readBytes(path.join(mods,name),limit))!==expected)throw failure('errors.conflict');
    }
  };
  await verify();
  ctx.beginCommit();
  try{
    for(const [key,bytes] of files){
      const old=prior.get(key);
      const result=await writeDisk(path.join(mods,key),bytes,old?digest(old):null);
      if(result.status!=='saved')throw failure('errors.conflict');
      staged.set(key,result.hash);
    }
    await ctx.commit({files:Object.fromEntries(staged)},{beforeSave:check,afterSave:check});
  }catch(error){
    for(const [key,hash] of staged){
      const file=path.join(mods,key),before=prior.get(key);
      if(before)await writeDisk(file,before,hash);
      else if(digest(await readBytes(file,limit))===hash)await unlink(file);
    }
    throw error;
  }
  return check;
}

export function javaRuntime(userData:string,active:()=>NativeProject|undefined,publish:Publish):RuntimeAdapter<AbortSignal>{
  return {id:'java',name:'Java',async discover(project,signal){
    const owner=active();
    if(!owner)return [];
    const snapshot=owner.store.snapshot;
    const candidates=[...snapshot.content.values(),...snapshot.assets.values()].filter(hasJava);
    const projectTargets=project.defaultScope==='common'||project.defaultScope==='java';
    if(!projectTargets&&!candidates.length)return [];
    const ready=await clientHost().then(()=>true,()=>false);
    signal.throwIfAborted();
    return loaders.filter(loader=>projectTargets||candidates.some(row=>applies(row,loader))).map(loader=>{
      const hasContent=candidates.some(row=>applies(row,loader));
      const copy:{label:string;value:string}[]=[];
      for(const [kind,command] of [['item','give'],['block','give'],['entity','summon'],['particle','particle']] as const){
        const key=candidates.find(r=>r.kind===kind&&applies(r,loader))?.key;
        if(key&&/^[a-z0-9_.-]+:[a-z0-9_./-]+$/.test(key)){
          const label='/'+command+' '+key;
          copy.push({label,value:command==='give'?'/give @s '+key:label+' ~ ~1 ~'});
        }
      }
      const profile=itemProfile(loader),saved=snapshot.profiles.get(profile.id);
      const valid=saved?compatible(saved,loader):!hasContent;
      const name=labels[loader];
      return {
        key:loader,runProfile:{id:profile.id,version:gameVersion},
        describe:()=>({
          name,version:gameVersion,instance:loaderVersions[loader],configured:true,fields:[],
          issue:!valid?msg('studio.sharedInvalid',{id:profile.id,field:'profile'}):!ready?msg('runtime.javaSetup'):undefined,
          capabilities:{deploy:true,launch:'direct',monitor:true,latest:false,terminate:true,
            copy},
        }),
        configure:async()=>({}),
        async build(ctx,_,receipt){
          const verify=async()=>{
            ctx.signal.throwIfAborted();
            if(active()!==owner||owner.store.snapshot!==snapshot)throw failure('project.runtimeStale');
            await owner.verify(snapshot);
          };
          await verify();
          if(!hasContent)throw failure('studio.sharedNone');
          for(const {path,hash} of ctx.inputs)if(owner.hash(path)!==hash)
            throw failure('errors.file',{path,reason:msg('documents.changed')});
          const result=await publish(snapshot,loader);
          const data=Buffer.from(result.bytes);
          ctx.report(msg('runtime.buildInfo',{role:name,name:result.name,version:gameVersion,hash:digest(data).slice(0,12)}));
          await verify();
          if(ctx.action==='build')return {};
          const client=await prepareClient(loader,ctx.signal);
          const base=await directory(userData,'java');
          const dir=await directory(base,instanceName(loader,ctx.owner));
          if(clientRunning(dir))throw failure('runtime.active');
          const files=new Map<string,Buffer>([[jar,data]]);
          if(client.api)files.set(api,client.api);
          let check:(()=>Promise<void>)|undefined;
          let sink:LogSink|undefined;
          return {
            async deploy(){
              check=await deploy(ctx,dir,files,receipt,verify);
              ctx.report(msg('studio.written',{path:path.join(dir,'mods',jar)}));
            },
            cleanup: receipt=>removeTestMods(userData,loader,ctx.owner,receipt),
            monitorRequiresLaunch:true,
            monitor(output){
              return {async start(){sink=output;},stop(){sink=undefined;}};
            },
            async launch(){
              if(!check)throw failure('errors.conflict');
              await check();
              return client.launch(dir,()=>sink);
            }
          };
        }
      };
    });
  }};
}
