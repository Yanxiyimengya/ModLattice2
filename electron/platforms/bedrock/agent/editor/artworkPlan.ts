import {applyEdits,modify,parse,type ParseError} from 'jsonc-parser';
import {iconPath} from '../../bedrock';
import {optional,type Change} from '../../../../changes';
import {projectFile} from '../../../../files';
import {canonical,check,digest,object,type Dict} from '../../../../agent/node/data';
import {pngPreview} from '../../../../agent/providers/image';
import {readDelivery,requireArt as expect,type ArtworkUpdate,type Slot} from '../../../../artwork/workspace';
import type {NativeServices,ProjectSession} from '../ports';
import type {DocumentList} from '../../../../agent/protocol';
import {projectAnimation,animationBinding,dataFile} from './animationBinding';
import {library} from './library';
import {faceAtlas} from '../../workspace/faceAtlas';
import {bakeRig,rigShape} from '../../workspace/rig';
import {ArtworkError} from '../../../../artwork/workspace';
import {folderChange,virtualDestination} from '../../assets';
import {folderPath,organize,parentOf} from '../../folders';

type Index=Awaited<ReturnType<NativeServices['agentIndex']>>;
type Delivery=Awaited<ReturnType<typeof readDelivery>>;
export type ArtContext={service:NativeServices;session:ProjectSession;documents():Promise<DocumentList>;current():void};
export type ArtAction='import'|'sync'|'bind'|'animate';
export function source(index:Index) {
  check(index.artSource&&!index.roots.world&&index.roots.rp!==undefined,'unsupported');
  return index.artSource;
}
const region=(key:string,prefix:string)=>key.startsWith(prefix)&&key.slice(prefix.length).length>0&&/^[a-zA-Z0-9_.-]{1,128}$/.test(key);
export function inspectDelivery(d:Delivery) {
  const texture=d.parts.find(p=>p.slot==='texture'),model=d.parts.find(p=>p.slot==='model'),animation=d.parts.find(p=>p.slot==='animation');
  const preview=texture&&pngPreview(texture.data);
  expect(!texture||preview?.image,'invalid_png');
  let geometry='',clips:string[]=[];
  const bones=new Set<string>();
  const mesh=model&&dataFile(model.data),motion=animation&&dataFile(animation.data);
  if(mesh){
    const models=mesh['minecraft:geometry'];
    expect(Array.isArray(models)&&models.length===1&&object(models[0]),'invalid_geometry');
    const {description,bones:list}=models[0];
    expect(object(description)&&typeof description.identifier==='string'&&region(description.identifier,'geometry.'),'invalid_geometry');
    geometry=description.identifier;
    expect(Array.isArray(list)&&list.length,'invalid_bones');
    for(const bone of list){
      expect(object(bone)&&typeof bone.name==='string'&&bone.name&&!bones.has(bone.name),'invalid_bones');
      bones.add(bone.name);
    }
  }
  if(motion){
    const tracks=motion.animations;
    expect(object(tracks),'invalid_animation');
    clips=Object.keys(tracks);
    expect(clips.length&&clips.length<=64,'invalid_clips');
    for(const [id,clip] of Object.entries(tracks)){
      expect(region(id,'animation.')&&object(clip)&&object(clip.bones??{}),'invalid_clips');
      if(model)expect(Object.keys(clip.bones??{}).every(b=>bones.has(b)),'unknown_bone');
    }
  }
  return {geometry,clips,preview,texture,mesh,motion};
}
function patch(data:Buffer|null,initial:Dict) {
  let text=data?.toString('utf8')??JSON.stringify(initial,null,2)+'\n';
  const errors:ParseError[]=[];
  const value=parse(text,errors,{allowTrailingComma:true});
  expect(!errors.length&&object(value),'invalid_document');
  function set(path:string[],next:unknown){
    text=applyEdits(text,modify(text,path,next,{formattingOptions:{tabSize:2,insertSpaces:true}}));
  }
  return {value,set,bytes:()=>Buffer.from(text)};
}
const destination=(rp:string,key:string,slot:Slot)=>rp+({
  texture:'textures/artwork/'+key+'.png',model:'models/entity/artwork/'+key+'.geo.json',
  animation:'animations/artwork/'+key+'.animation.json'
})[slot];

export async function planArtwork(ctx:ArtContext,index:Index,d:Delivery,action:ArtAction,args:Dict){
  const root=source(index),rp=index.roots.rp!,project=ctx.session.project;
  const {geometry,clips,preview,texture,mesh,motion}=inspectDelivery(d);
  const {asset,revision,fingerprint,folder}=d;
  const previous=[...index.origins].filter(([,v])=>v.asset===asset);
  const bySlot = new Map(previous.map(([p,v])=>[v.slot,p]));
  expect(bySlot.size===previous.length,'duplicate_origin');
  const direct=action==='animate'||action==='bind'&&asset==='@project';
  const staticBinding=direct&&!clips.length;
  expect(direct||action==='import'||previous.length,'import_first');
  expect(previous.every(([,v])=>d.parts.some(p=>p.slot===v.slot)),'missing_previous_slot');
  const key=String(args.target??''),resolved=library(index)?.resolve(key);
  const targets=key?index.objects.filter(e=>['item','block','entity'].includes(e.kind)&&(e.path===resolved||e.id===key)):[];
  expect(!key||targets.length===1,'unknown_or_ambiguous_target');
  expect(action!=='bind'||key,'target_required');
  const target=targets[0],platform=(path:string)=>index.platforms?.find(e=>e.path===path);
  const targetScope=target&&platform(target.path)?.scope;
  expect(!(action==='animate'||args.controller!==undefined||args.aliases!==undefined)||target?.kind==='entity'&&clips.length>0,'entity_required');
  const scope=previous.length?platform(previous[0][0])?.scope??'bedrock':
    args.scope??targetScope??(index.platforms?project.defaultScope??'common':'bedrock');
  expect(scope==='bedrock'||scope==='java'||scope==='common','invalid_scope');
  expect((!args.scope||scope===args.scope)&&previous.every(([path])=>(platform(path)?.scope??'bedrock')===scope)
    &&(!targetScope||scope==='common'||targetScope===scope),'scope_mismatch');

  const artwork:ArtworkUpdate={files:[]},shared:string[]=[],changes:Change[]=[];
  const overwrites:string[]=[];
  const files:Dict[]=[],watched=new Map<string,string|null>();
  const links:Partial<Record<Slot,string>>={};
  async function current(path:string){
    const file=await projectFile(project.path,path,'plan');
    const data=await optional(file),hash=data&&digest(data);
    expect(!watched.has(path)||watched.get(path)===hash,'local_change_or_collision');
    watched.set(path,hash);
    return {file,hash,data};
  }
  async function put(path:string,data:Buffer,force=false){
    const {file,hash}=await current(path);
    const nextHash=digest(data);
    if(hash===nextHash&&!force)return;
    changes.push({file,hash,data});
    files.push({path,hash,nextHash,created:!hash,bytes:data.length});
  }
  for(const part of d.parts){
    const {slot,hash,data}=part;
    const existing=bySlot.get(slot),path=direct?part.name:existing??destination(rp,asset,slot);
    links[slot]=path;
    const old=index.origins.get(path),before=await current(path);
    if(direct){expect(before.hash===hash,'target_changed');continue;}
    if(slot!=='texture'){
      const names=slot==='model'?[geometry]:clips;
      expect(!index.objects.some(e=>e.path!==path&&(slot==='model'?e.geometry:e.kind==='animation'?e.animations:[])?.some(id=>names.includes(id))),'duplicate_identifier');
    }
    if(hash===before.hash&&old?.asset===asset&&old.slot===slot&&old.hash===hash)continue;
    expect(action!=='bind','sync_first');
    if(before.data)overwrites.push(path);
    if (!existing&&scope!=='bedrock')shared.push(path);
    await put(path,data,true);
    artwork.files.push({path,origin:{slot,asset,revision,hash}});
  }
  // Stage one tree update with the same hashes as the delivery. Virtual
  // paths never change physical pack paths, origins or target UUIDs.
  let placement:Dict|undefined;
  if(action==='import'||action==='sync'){
    const rows=d.parts.map(({slot})=>{
      const path=links[slot]!;
      return index.objects.find(e=>e.path===path)??{path,kind:slot,label:path};
    });
    const added=rows.filter(row=>!index.origins.has(row.path));
    const parents=new Set(rows.filter(row=>index.origins.has(row.path)).map(row=>parentOf(index.tree,row)));
    const destination=typeof args.virtualFolder==='string'?args.virtualFolder:
      added.length&&parents.size===1?folderPath(index.tree,[...parents][0]):undefined;
    if(destination!==undefined){
      const dest=virtualDestination(index,destination);
      const paths=rows.map(row=>row.path);
      const move=rows.some(row=>parentOf(index.tree,row)!==dest.parent);
      if(move){
        const objects=[...index.objects.filter(e=>!paths.includes(e.path)),...rows];
        const tree=organize({...dest.catalog,objects},{op:'placeMany',paths,parent:dest.parent},'');
        const change=await folderChange(project,index,tree,true);
        changes.push(change);
      }
      placement={virtualFolder:dest.virtualFolder,folderId:dest.parent,treeHash:index.treeHash,
        nextTreeHash:move?digest(changes[changes.length-1].data!):index.treeHash};
    }
  }
  let controller:Dict|undefined;
  if(args.controller!==undefined){
    const found=index.objects.filter(r=>r.path.startsWith(rp+'animation_controllers/')&&r.controllers?.includes(String(args.controller)));
    expect(found.length===1,'unknown_controller');
    const info=await current(found[0].path);
    expect(info.data,'missing_controller');
    const defs=dataFile(info.data).animation_controllers;
    expect(object(defs)&&object(defs[String(args.controller)]),'invalid_controller');
    controller=defs[String(args.controller)] as Dict;
  }
  const playback=animationBinding(clips,args,controller);
  if(scope!=='bedrock'&&mesh){
    const fail=(field:string):never=>{throw new ArtworkError('Java '+field);};
    if(texture){
      const packed=new WeakSet<import('../../../../kernel').JsonObject>();
      faceAtlas(mesh,texture.data,fail,packed);
      bakeRig(mesh,motion,fail,controller?{aliases:playback.aliases,controller}:playback,packed);
    }else rigShape(mesh,fail);
  }
  if(target){
    const texture=links.texture;
    expect(texture&&target.id,'texture_required');
    const relative=texture.slice(rp.length,-4);
    const java=targetScope==='java'||targetScope==='common';
    const native=targetScope!=='java';
    const original=await current(target.path);
    expect(original.data&&original.hash===target.hash,'target_changed');
    let updated=original.data;
    if(target.kind==='entity'){
      expect(links.model,'model_required');
      if(native){
        const client=index.objects.find(e=>e.entityPart?.kind==='client'&&e.entityPart.id===target.id);
        const path=client?.path??rp+'entity/artwork/'+target.id.replace(':','_')+'.entity.json';
        const prior=await current(path);
        expect(client?prior.hash===client.hash:!prior.data,'client_collision');
        const field='minecraft:client_entity';
        const doc=patch(prior.data,{format_version:'1.10.0',[field]:{description:{identifier:target.id}}});
        const body=doc.value[field],desc=object(body)&&body.description;
        expect(object(desc)&&desc.identifier===target.id,'invalid_client');
        const set=(tail:string[],v:unknown)=>doc.set([field,'description',...tail],v);
        set(['geometry','default'],geometry);
        set(['textures','default'],relative);
        const behavior=dataFile(original.data)['minecraft:entity'];
        const properties=object(behavior)&&object(behavior.description)&&behavior.description.properties;
        const material=object(properties)&&properties['modlattice:material'];
        if(object(material))set(['materials','default'],material.default==='translucent'?'entity_alphablend':
          material.default==='emissive'?'entity_emissive':'entity_alphatest');
        else if(!object(desc.materials)||!desc.materials.default)set(['materials','default'],'entity_alphatest');
        if(!Array.isArray(desc.render_controllers)||!desc.render_controllers.length)set(['render_controllers'],['controller.render.default']);
        if(!staticBinding){
          const list=object(desc.scripts)?desc.scripts.animate:undefined;
          const previousAliases=object(desc.animations)?desc.animations:{};
          expect(list===undefined||Array.isArray(list),'invalid_animate');
          const retained=(Array.isArray(list)?list:[]).filter(entry=>{
            const key=typeof entry==='string'?entry:object(entry)?Object.keys(entry)[0]:'';
            const old=previousAliases[key];
            return key!=='modlattice_art'&&!Object.hasOwn(playback.aliases,key)&&
              !(typeof old==='string'&&clips.includes(old));
        });
        for(const [alias,id] of Object.entries(playback.aliases)){
          const old=previousAliases[alias];
          expect(alias==='modlattice_art'||old===undefined||old===id,'animation_alias_collision');
          set(['animations',alias],id);
        }
        if(!playback.layers.length&&previousAliases.modlattice_art!==undefined)set(['animations','modlattice_art'],undefined);
        const animate=[...retained,...playback.layers];
        if(animate.length||list!==undefined)set(['scripts','animate'],animate.length?animate:undefined);
        }
        await put(path,doc.bytes());
      }
    }else{
      expect(!links.model&&!links.animation,'texture_only_target');
      if(java)expect(preview?.width===preview?.height,'square_texture_required');
      if(native){
        const item=target.kind==='item',type=item?'item':'terrain';
        const atlas=rp+'textures/'+type+'_texture.json',key='ml_art_'+asset;
        const map=patch((await current(atlas)).data,{resource_pack_name:'modlattice',texture_name:'atlas.'+(item?'items':'terrain'),texture_data:{}});
        const entries=map.value.texture_data;
        expect(object(entries),'invalid_atlas');
        const old=entries[key];
        expect(!old||object(old)&&old.textures===relative,'atlas_collision');
        if(!old)map.set(['texture_data',key],{textures:relative});
        await put(atlas,map.bytes());
        const doc=patch(original.data,{});
        const prefix=['minecraft:'+target.kind,'components'];
        if(item){
          const body=doc.value['minecraft:item'];
          const components=object(body)?body.components:undefined;
          const icon=object(components)?components['minecraft:icon']:undefined;
          doc.set([...prefix,'minecraft:icon',...iconPath(icon)],key);
        }
        else doc.set([...prefix,'minecraft:material_instances','*','texture'],key);
        updated=doc.bytes();
      }
    }
    const priorLinks=platform(target.path)?.links;
    const clearAnimation=!staticBinding&&target.kind==='entity'&&!links.animation&&!!priorLinks?.animation&&
      [...index.origins].some(([path,row])=>row.slot==='animation'&&index.locations?.get(path)?.owner===priorLinks.animation);
    const motionConfig=!staticBinding&&targetScope==='java'&&target.kind==='entity'?canonical(playback):undefined;
    const needsLink=java&&(clearAnimation||motionConfig!==undefined&&motionConfig!==platform(target.path)?.motionConfig||Object.entries(links).some(([slot,path])=>
      !priorLinks?.[slot as Slot]||priorLinks[slot as Slot]!==index.locations?.get(path)?.owner));
    if(needsLink)artwork.binding={path:target.path,links,clearAnimation,motionConfig};
    await put(target.path,updated,needsLink);
  }
  const baselines=new Map([...watched].map(([path,hash])=>[path.toLowerCase(),hash]));
  const writes=new Set(files.map(f=>String(f.path).toLowerCase()));
  const stamp=(open:DocumentList)=>{
    expect(!open.pending?.inspector&&!open.pending?.settings,'pending_edits');
    for(const doc of open.documents)if(baselines.has(doc.path.toLowerCase())){
      const key=doc.path.toLowerCase();
      expect(!doc.saving,'save_in_progress');
      expect(!doc.dirty,'unsaved_changes');
      expect(!doc.external&&doc.disk===baselines.get(key),'target_changed');
      // Clean binary viewers are read-only. Never use a lock exemption for a write.
      expect(!doc.locked||(!writes.has(key)&&key.endsWith('.png')),'document_locked');
    }
    ctx.current();
  };
  stamp(await ctx.documents());
  const details:Dict={asset,revision,folder,fingerprint,scope,action,files,playback,links:{...links},changed:!!changes.length,
    ...(placement?{placement}:{}),...(target?{bind:target.id!,bindKind:target.kind,targetPath:target.path}:{}),baseline:digest(canonical([previous,[...watched],targetScope??null,target?platform(target.path)?.links??{}:{},target?platform(target.path)?.motionConfig??null:null]))};
  return {image:preview?.image,controller,playback,changes,artwork,overwrites,shared,scope:scope==='bedrock'?undefined:scope as 'java'|'common',details,
    async guard(){
      const latest=direct?await projectAnimation(ctx,index,args):await readDelivery(root,folder);
      expect(latest.fingerprint===fingerprint,'delivery_changed');
      for(const [path,hash] of watched){
        const bytes=await optional(await projectFile(project.path,path,'plan'));
        expect((bytes&&digest(bytes))===hash,'target_changed');
      }
      stamp(await ctx.documents());
    }};
}
