import path from 'node:path';
import {failure} from '../../../i18n';
import {projectFile,readBytes,metadataFolder,writeDisk,missing,digest,checkEntry} from '../../../files';
import {readStructure} from '../native/structure';
import {pngSize} from '../../../texture';
import {javaAssets} from '../blocks/javaGui';
import {sampleFolders} from '../compatibility/sampleFolders';
import {matchesKnown,traitsFor,waterAllowed} from './stateRules';
import {storageCell} from '../native/containers';
import {type Block,type StoredItems} from './types';
import {release,type Target,type TargetLike} from '../compatibility/target';
import {validateTransfer,validBlock} from './codec';
import {check} from './level';
import {readDraft,saveDraft} from './draft';
import {finite,type PreviewRequest,type PreviewResult,type SceneRequest,type SceneResponse,type Edit} from './types';

// This fixed list is independent of project files and of the block texture picker.
// An installation without the optional local reference still has a procedural sky.
export async function localSkyImages(version?:string){
  // Only the two fixed strip names are accepted. Do not pass renderer paths to the filesystem.
  const tag=version&&release(version)?.sample;
  async function strip(name:string){
    const sources=tag?[...sampleFolders(tag)].map(root=>()=>projectFile(root,
      'resource_pack/textures/blocks/'+name+(name.startsWith('water')?'_grey':'')+'.png')):[];
    sources.push(async()=>path.join(javaAssets(),'textures/block/'+name+'.png'));
    for(const file of sources)try{
      const data=await readBytes(await file(),2<<20);
      const {width,height}=pngSize(data);
      if(width>0&&width<=1024&&height>0&&height<=4096&&height%width===0)
        return 'data:image/png;base64,'+data.toString('base64');
    }catch{/* optional local asset */}
  }
  async function png(file:string,folder='environment'){
    try{
      const data=await readBytes(path.join(javaAssets(),'textures',folder,file+'.png'),2<<20);
      const {width,height}=pngSize(data);
      if(width>0&&width<=1024&&width===height)return 'data:image/png;base64,'+data.toString('base64');
    }catch{/* optional local asset */}
  }
  const [sun,moon,clouds,still,flow,lavaStill,lavaFlow,underwater]=await Promise.all([
    png('celestial/sun'),png('celestial/moon/full_moon'),png('clouds'),
    strip('water_still'),strip('water_flow'),strip('lava_still'),strip('lava_flow'),png('underwater','misc')]);
  return {sun,moon,clouds,still,flow,lavaStill,lavaFlow,underwater};
}

// Limit lookup to the release's sample directory. An identifier is never a path,
// and the internal Bedrock identifier must agree with the requested resource.
async function vanillaFog(version:string,identifier:string):Promise<PreviewResult['fog']>{
  const tag=release(version)?.sample;
  const match=typeof identifier==='string'&&/^minecraft:fog_([a-z0-9_]{1,64})$/.exec(identifier);
  if(!tag||!match)return;
  for(const root of sampleFolders(tag)){
    try{
      const file=await projectFile(root,'resource_pack/fogs/'+match[1]+'_fog_setting.json');
      const data=JSON.parse((await readBytes(file,128*1024)).toString('utf8').replace(/^\uFEFF/,''));
      const settings=data?.['minecraft:fog_settings'];
      if(settings?.description?.identifier!==identifier||!settings.distance)continue;
      const {air,water}=settings.distance;
      return {distance:{air,water}};
    }catch{/* missing or invalid local sample */}
  }
}

type Reply=SceneResponse&{bytes?:Uint8Array;extension?:string};
interface SceneWorker {
  on(event:'message',listener:(reply:{seq:number;result:Reply;error?:string})=>void):void;
  on(event:'error',listener:(error:Error)=>void):void;
  on(event:'exit',listener:()=>void):void;
  postMessage(input:{seq:number;r:SceneRequest;file:string;version?:string}):void;
  terminate():void;
}
interface SceneOutput {
  extension:string;
  bytes:Uint8Array;
  name:string;
  root:string;
  verify():Promise<void>;
}
export interface SceneHost {
  current():{id:string;project:Target&{path:string}}|undefined;
  worker():SceneWorker;
  choose(input:{folder:boolean;filters:{name:string;extensions:string[]}[]}):Promise<string|undefined>;
  verify(root:string):Promise<void>|undefined;
  save(output:SceneOutput,guard:()=>void):Promise<string|null>;
}
function validateStorage(block:Block,items:StoredItems,target:TargetLike){
  storageCell(block,items);
  const defs=traitsFor({target},block.name);check(defs&&matchesKnown(block,defs),'invalid storage state');
}
function validate(edits:unknown,target:TargetLike):asserts edits is Edit[]{
  check(Array.isArray(edits)&&edits.length<=131072,'edit size');
  for(const row of edits){
    check(Array.isArray(row)&&row.length>=5&&row.length<=8,'scene edit');
    const [dim,x,y,z,b,liquid,items,edit]=row;
    if(items!==undefined&&items!==null)validateStorage(b,items,target);
    if(edit!==undefined){
      check(edit&&typeof edit==='object'&&!Array.isArray(edit),'scene actor');
      if(edit.record!==undefined)check(edit.record&&Number.isInteger(edit.record.index)&&typeof edit.record.id==='string','scene record');
      if(edit.partner!==undefined)check(Array.isArray(edit.partner)&&edit.partner.length===3&&edit.partner.every(finite),'partner');
    }
    if(liquid)check(waterAllowed({target},b),'wet host');
    if(liquid!==undefined&&liquid!==null)validBlock(liquid);
    check([dim,x,y,z].every(finite),'coordinates');validateTransfer(b);
  }
}
export class SceneService {
  private worker?:SceneWorker;
  private generation=0;
  private root='';
  private session='';
  private seq=0;
  private pending=new Map<number,{preview:boolean;resolve:(reply:Reply)=>void;reject:(reason:Error)=>void}>();
  private preview?:{key:string;value:Promise<Reply>};
  constructor(private readonly host:SceneHost){}
  release=()=>{
    this.generation++;
    const worker=this.worker;
    this.worker=undefined;
    worker?.terminate();
    this.preview=undefined;
    // A detached or closing document no longer needs outstanding preview images.
    for(const task of this.pending.values()){
      if(task.preview)task.resolve({});
      else task.reject(failure('errors.closed'));
    }
    this.pending.clear();
  };
  private send(r:SceneRequest,file:string){
    if(!this.worker){
      const w=this.worker=this.host.worker();
      w.on('message',({seq,result,error})=>{
        if(this.worker!==w)return;
        const p=this.pending.get(seq);
        this.pending.delete(seq);
        if(error)p?.reject(Error(error));else p?.resolve(result);
      });
      w.on('error',e=>{
        if(this.worker!==w)return;
        for(const task of this.pending.values())task.reject(e);
        this.release();
      });
      w.on('exit',()=>{if(this.worker===w)this.release();});
    }
    const seq=++this.seq,worker=this.worker;
    return new Promise<Reply>((resolve,reject)=>{
      this.pending.set(seq,{preview:r.type==='atlas'||r.type==='hotbar',resolve,reject});
      try{worker.postMessage({seq,r,file,version:this.host.current()?.project.version});}
      catch(error){this.pending.delete(seq);reject(error);}
    });
  }
  // One short-lived worker per import. Never share an editable World, its
  // texture directory, or its release path with a document preview.
  async readPreview(id:string,r:PreviewRequest):Promise<PreviewResult>{
    try{
      if(r.type==='sky'||r.type==='vanillaFog'){
        const session=this.host.current();
        if(!session||session.id!==id)return {};
        const {path:root,version}=session.project;
        const generation=this.generation;
        const result=r.type==='sky'?{sky:await localSkyImages(version)}:
          {fog:await vanillaFog(version,r.identifier)};
        const live=this.host.current();
        return generation===this.generation&&live?.id===id&&live.project.path===root&&live.project.version===version?result:{};
      }
      if(r.type==='atlas'){
        const {atlas}=await this.handle(id,{type:'atlas',names:r.names});
        return {atlas};
      }
      check(r.type==='archive'||r.type==='folder','read-only preview');
      const {map}=await this.handle(id,{type:r.type});
      if(!map)return {};
      map.writable=false;
      return {map};
    }finally{this.release();}
  }
  async handle(id:string,r:SceneRequest):Promise<SceneResponse>{
    const session=this.host.current();
    if(!session||session.id!==id){
      if(r.type==='atlas'||r.type==='hotbar'||r.type==='release')return {};
      throw failure('errors.closed');
    }
    const root=session.project.path;
    if(this.session!==id||this.root!==root){
      this.release();
      this.session=id;
      this.root=root;
    }
    const generation=this.generation;
    const current=()=>{
      const s=this.host.current();
      return generation===this.generation&&s?.id===id&&s.project.path===root;
    };
    const guard=()=>{if(!current())throw failure('errors.closed');};
    if(r.type==='release'){this.release();return {};}
    if(r.type==='atlas'){
      check(Array.isArray(r.names)&&r.names.length<=512&&r.names.every(n=>typeof n==='string'&&n.length<=255),'palette');
      const key=JSON.stringify(r.names);
      if(this.preview?.key!==key){
        const value=this.send(r,root);
        this.preview={key,value};
        void value.catch(()=>{if(this.preview?.value===value)this.preview=undefined;});
      }
      const reply=await this.preview.value;
      return current()?reply:{};
    }
    const target=session.project;
    if(r.type==='copy')validate(r.edits,target);
    if(r.type==='structure'&&r.volume.storage)for(const [key,items] of Object.entries(r.volume.storage)){
      validateStorage(r.volume.palette[r.volume.cells[+key]-1],items,target);
    }
    if(r.type==='draft'){
      check(/^[a-f0-9]{64}$/.test(r.id),'snapshot');
      const file=path.join(await metadataFolder(root,r.edits!==undefined).catch(error=>{
        if(!missing(error)||r.edits!==undefined)throw error;
        return path.join(root,'lattice');
      }),'scene-'+r.id+'.json');
      guard();
      const buf=await readBytes(file,16<<20).catch(e=>{if(!missing(e))throw e;});
      guard();
      const hash=buf?digest(buf):null;
      if(r.edits!==undefined&&(r.hash??null)!==hash)throw failure('errors.changed');
      const draft=buf?readDraft(new TextDecoder('utf-8',{fatal:true,ignoreBOM:true}).decode(buf)):undefined;
      const prior=draft?.edits??[];
      validate(prior,target);
      if(r.edits===undefined)return {hash,edits:structuredClone(prior)};
      validate(r.edits,target);
      const data=Buffer.from(saveDraft(draft,r.edits));
      check(data.length<=16<<20,'draft size');
      guard();
      const saved=await writeDisk(file,data,hash);
      if(saved.status!=='saved')throw failure('errors.changed');
      return {hash:saved.hash};
    }
    let file=root;
    if(['archive','folder','textures','import'].includes(r.type)){
      const folder=r.type==='folder'||r.type==='textures';
      const pick=await this.host.choose({folder,
        filters:folder?[]:[{name:'Minecraft',extensions:r.type==='import'?['mcstructure']:['mcworld','mctemplate']}],
      });
      if(!pick)return {};
      guard();
      file=pick;
      await checkEntry(file,folder);
      guard();
      if(r.type==='textures')this.preview=undefined;
      if(r.type==='import'){
        const bytes=await readBytes(file,16<<20);
        guard();
        return {structure:readStructure(bytes,true).view};
      }
    }
    const reply=await this.send(r,file);
    if(r.type==='hotbar'&&!current())return {};
    guard();
    if(reply.bytes||reply.extension){
      const valid=r.type==='structure'?reply.extension==='mcstructure':
        r.type==='copy'&&(reply.extension==='mcworld'||reply.extension==='mctemplate');
      check(valid&&reply.bytes&&reply.extension,'scene output');
      const saved=await this.host.save({extension:reply.extension,bytes:reply.bytes,
        name:r.type==='structure'?'Selection':'World-edited',root,
        verify:async()=>{guard();await this.host.verify(root);guard();}},guard);
      return {path:saved??undefined};
    }
    return r.type==='textures'?{path:file}:reply;
  }
}
