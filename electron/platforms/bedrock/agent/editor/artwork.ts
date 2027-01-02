import {EditorError} from '../../../../i18n';
import {ArtworkError,listDeliveries,readDelivery} from '../../../../artwork/workspace';
import {canonical,check,digest,object,codeOf,PreCommitRejection,type Dict} from '../../../../agent/node/data';
import {choice,shape,str,int} from '../../../../agent/core/schema';
import type {Invocation,Tool} from '../../../../agent/core/protocol';
import type {ArtView,Request} from '../../../../agent/protocol';
import {renderPoseStrip} from './posePreview';
import {previewReceipt,rasterPixels} from '../../../../agent/providers/image';
import {optional} from '../../../../changes';
import {projectFile} from '../../../../files';
import {projectAnimation,sampleAnimation} from './animationBinding';
import {motionQueries} from '../../workspace/motion';
import {library,virtualFolder} from './library';
import {parentOf} from '../../folders';
import type {Session} from './batch';
import {inspectDelivery,planArtwork,source,type ArtAction,type ArtContext} from './artworkPlan';

import type {TrackedAsset} from '../../../../artwork/follower';
type Index=Awaited<ReturnType<ArtContext['service']['agentIndex']>>;
const problem=(e:unknown)=>e instanceof ArtworkError?e.message:e instanceof EditorError?
  e.detail.key+(typeof e.detail.params?.field==='string'?' '+e.detail.params.field:''):codeOf(e,'invalid_resource');
function resources(index:Index,asset:string){
  const lib=library(index);
  return [...index.origins].filter(([,v])=>v.asset===asset).map(([p,v])=>({
    ...v,resourceId:index.locations!.get(p)!.owner,path:lib?.name(p)??p
  }));
}
const signature=(d:Dict)=>digest(canonical(d));
function rejectPlan(error:unknown):never{
  if(error instanceof ArtworkError){
    const reason=error.message;
    const conflict=['target_changed','delivery_changed','local_change_or_collision'].includes(reason);
    const pending=['save_in_progress','unsaved_changes','pending_edits','document_locked'].includes(reason);
    throw new PreCommitRejection(conflict?'conflict':pending?'not_ready':'invalid_resource',false,reason);
  }
  throw error;
}
async function preflight(ctx:ArtContext,plan:Awaited<ReturnType<typeof planArtwork>>){
  if(plan.changes.length)await ctx.service.agentCommit(ctx.session.id,async()=>plan,true);
  ctx.current();
}
function projectBinding(action:ArtAction,args:Dict){
  if(action!=='bind')return action==='animate';
  if(args.folder===undefined)return true;
  check(args.model===undefined&&args.texture===undefined&&args.animation===undefined,'conflict');
  return false;
}
async function execute(ctx:ArtContext,action:ArtAction,args:Dict,review:string){
  const {service,session}=ctx;
  let result:Dict|undefined;
  await service.agentCommit(session.id,async index=>{
    const d=await (projectBinding(action,args)?projectAnimation(ctx,index,args):readDelivery(source(index),String(args.folder))).catch(rejectPlan);
    const plan=await planArtwork(ctx,index,d,action,args).catch(rejectPlan);
    if(signature(plan.details)!==review||!plan.changes.length)throw new PreCommitRejection('conflict',false,'target_changed');
    result=plan.details;
    return {...plan,guard:()=>plan.guard().catch(rejectPlan)};
  });
  check(result,'verification_failed');
  return result;
}
async function confirm(ctx:ArtContext,result:Dict):Promise<Dict>{
  const index=await ctx.service.agentIndex(ctx.session.id);
  const assets=resources(index,String(result.asset));
  let verified=(result.asset==='@project'||!!assets.length)&&Array.isArray(result.files);
  if(Array.isArray(result.files))for(const f of result.files){
    if(!object(f)||typeof f.path!=='string'){verified=false;break;}
    const bytes=await optional(await projectFile(ctx.session.project.path,f.path));
    if(!bytes||digest(bytes)!==f.nextHash)verified=false;
  }
  const placement=result.placement;
  if(object(placement)){
    const rows=index.objects.filter(e=>index.origins.get(e.path)?.asset===result.asset);
    verified=verified&&rows.length===assets.length&&index.treeHash===placement.nextTreeHash&&
      rows.every(row=>parentOf(index.tree,row)===placement.folderId);
  }
  if(result.targetPath){
    const target=index.platforms?.find(t=>t.path===result.targetPath);
    if(result.asset==='@project'&&target?.scope!=='bedrock'){
      if(!target||!object(result.links))verified=false;
      else for(const [slot,path] of Object.entries(result.links))if(target.links?.[slot as 'animation'|'model'|'texture']!==index.locations?.get(String(path))?.owner)verified=false;
    }
    if(target&&target.scope!=='bedrock'&&assets.some(a=>target.links?.[a.slot]!==a.resourceId))verified=false;
  }
  ctx.current();
  return {...result,resources:assets,verified};
}

function baseline(index:Index,asset:string){
  const rows=resources(index,asset).sort((a,b)=>a.slot.localeCompare(b.slot));
  return digest(canonical(rows.map(({resourceId,slot,hash,revision})=>[resourceId,slot,hash,revision])));
}

export async function artworkPanel(ctx:ArtContext,request:Extract<Request,{type:'artwork'}>,follow?:TrackedAsset):Promise<ArtView>{
  const index=await ctx.service.agentIndex(ctx.session.id);
  const root=source(index),{folders,total}=await listDeliveries(root);
  const targets=index.objects.filter(e=>e.id&&['item','entity','block'].includes(e.kind)&&index.locations?.has(e.path))
    .map(e=>({id:index.locations!.get(e.path)!.owner,name:e.id!+' ('+e.kind+')'}));
  ctx.current();
  const view:ArtView={folders,total,targets};
  if(request.action==='list')return view;
  try{
    const folder=String(request.folder),d=await readDelivery(root,folder);
    const args:Dict={folder,...(request.virtualFolder?{virtualFolder:request.virtualFolder}:{}),...(request.target?{target:request.target}:{})};
    const action=resources(index,d.asset).length?'sync':'import';
    const plan=await planArtwork(ctx,index,d,action,args);
    if(follow){
      check(action==='sync'&&!request.target&&d.asset===follow.asset&&d.revision>follow.revision&&
        folder===d.asset+'-v'+d.revision&&d.format!=='folder'&&baseline(index,d.asset)===follow.baseline&&
        d.parts.length===resources(index,d.asset).length&&plan.changes.every(c=>c.hash!==null),'conflict');
    }
    await preflight(ctx,plan);
    const review=signature(plan.details);
    if(request.action==='apply'&&(!follow||plan.changes.length)){
      check(follow||request.review===review,'conflict');
      const result=await confirm(ctx,await execute(ctx,action,args,review));
      check(result.verified,'verification_failed');
      if(!follow)return view;
    }
    const latest=follow?await ctx.service.agentIndex(ctx.session.id):index;
    view.selection={asset:d.asset,revision:d.revision,baseline:baseline(latest,d.asset),action,files:plan.changes.length,overwrites:plan.overwrites,review,
      image:plan.image,slots:d.parts.map(p=>p.slot)};
  }catch(e){view.issue=problem(e);}
  return view;
}

const tags=['artwork','建模','模型','贴图','美术','动画','绑定','绘画','model','texture','preview','sync'];
const folder=str(127,'One folder name inside deliveries, never a path.');
const controllerFields={
  controller:str(256,'Optional controller.animation.* identifier from an existing RP controller.'),
  aliases:str(16384,'JSON object of controller alias to clip ID. Defaults to unique suffixes. Without a controller, explicit aliases play as layers.')
};
const fields={...controllerFields,folder,virtualFolder,target:str(256,'Existing item, block or entity resourceId or unique identifier.'),
  scope:choice('common','java','bedrock')};
const animationFields={
  target:fields.target,animation:str(256,'Existing animation collection UUID or virtual path.'),
  model:str(256,'Existing geometry UUID or virtual path, required unless bound.'),
  texture:str(256,'Existing PNG UUID or virtual path, required unless bound.'),
  ...controllerFields
};
export function artworkTools(s:Session):Tool[]{
  const context=(ctx:Invocation):ArtContext=>{
    check(ctx.identity.actor==='editor','denied');
    return {session:s.session,service:s.service,documents:()=>s.files.open(),current:()=>ctx.assertCurrent()};
  };
  const catalog=async(ctx:Invocation)=>{
    const c=context(ctx),index=await c.service.agentIndex(c.session.id);
    c.current();return index;
  };
  async function prepare(ctx:Invocation,args:Dict,action:ArtAction){
    const index=await catalog(ctx),d=projectBinding(action,args)?await projectAnimation(context(ctx),index,args):await readDelivery(source(index),String(args.folder));
    return planArtwork(context(ctx),index,d,action,args);
  }
  function effect(action:ArtAction,description:string):Tool{
    return {name:'artwork_'+action,description,version:'2',tags,access:'batch',evidence:{verified:true},
      input:action==='animate'?shape(animationFields,['target','animation']):action==='bind'?shape({folder,...animationFields},['target']):shape(fields,['folder']),
      async preview(args,ctx){
        const plan=await prepare(ctx,args,action).catch(rejectPlan);
        await preflight(context(ctx),plan).catch(rejectPlan);
        const {details,changes}=plan;
        if(!changes.length){
          await plan.guard().catch(rejectPlan);
          return {target:'artwork',details,unchanged:{...details,verified:true}};
        }
        return {target:'artwork',details};
      },
      async run(args,ctx){
        check(ctx.reviewed?.target==='artwork'&&object(ctx.reviewed.details)&&!s.port.receipt(ctx.identity,ctx.operation),'conflict');
        const c=context(ctx),details=await execute(c,action,args,signature(ctx.reviewed.details));
        return confirm(c,s.port.recordBatch(ctx,{...details,resource:'artwork',saved:true}));
      },
      async receipt(operation,who,_,ctx){
        const result=s.port.receipt(who,operation);
        return result&&confirm(context(ctx),result);
      }};
  }
  return [
    {name:'artwork_animation_preview',version:'1',tags,access:'read',
      description:'Sample combined layers. Pass framesMs:[0,150,300] for a textured PNG strip of up to four poses. Pass clip to isolate one animation. Use artwork_import or an original user attachment for animation and controller resources. Pass the same binding fields to artwork_animate.',
      input:shape({...animationFields,framesMs:{type:'array',minItems:1,maxItems:4,items:int(0,600000)},
        yaw:int(-180,180),pitch:int(-90,90),clip:str(256),state:str(256,'Evaluate one ordered transition from this state or the initial state at timeMs.'),timeMs:int(0,600000),queries:str(4096,'JSON object of numeric Molang query inputs')},['target','animation']),
      async run(args,ctx):Promise<Dict>{
        const index=await catalog(ctx),c=context(ctx);
        const d=await projectAnimation(c,index,args);
        const plan=await planArtwork(c,index,d,'animate',args);
        await preflight(c,plan);
        const part=d.parts.find(p=>p.slot==='animation')!;
        const {clips,mesh,texture}=inspectDelivery(d);
        const sample=sampleAnimation(part.data,args,plan.playback.aliases,plan.controller);
        const result:Dict={...plan.details,clips,queries:motionQueries,sample,verified:true};
        if(mesh&&texture&&Array.isArray(args.framesMs)){
          const frames=args.framesMs;
          const poses=frames.map(timeMs=>{
            const frame=sampleAnimation(part.data,{...args,timeMs},plan.playback.aliases,plan.controller,128);
            const state=frame.transition;
            return (object(state)?state.pose:frame.pose) as Dict;
          });
          try{
            const png=renderPoseStrip(mesh,texture.data,poses,Number(args.yaw??28),Number(args.pitch??16));
            const preview=rasterPixels(png.width,png.height,png.data);
            Object.assign(result,{framesMs:frames},previewReceipt(s.visual,preview,digest(png.data),s.images));
          }catch{result.previewStatus='unsupported_geometry_or_budget';}
        }
        ctx.assertCurrent();
        return result;
      }},
    effect('animate','Bind existing project model, PNG, animation collection and optional custom controller to an entity. Write client aliases and scripts.animate and update Java links. Preview with artwork_animation_preview.'),
    {name:'artwork_workspace',description:'Get this project’s external art workspace and delivery folders. Use authorized art MCP tools to create, edit, render and export to a NEW deliveries/<asset>-v<revision> directory. Keep original sources in workspace. Never write into game packs.',
      version:'1',tags,access:'read',input:shape({offset:int(0,1000000)},[]),async run(args,ctx){
        const index=await catalog(ctx),paths=await listDeliveries(source(index));
        ctx.assertCurrent();
        const offset=Number(args.offset??0),end=offset+32;
        const assets=[...new Set([...index.origins.values()].map(v=>v.asset))].sort();
        return {...paths,folders:paths.folders.slice(offset,end),assets:assets.slice(offset,end),
          ...(end<Math.max(paths.total,assets.length)?{next:end}:{}),formats:['modellattice-delivery/1','modlattice-artwork/1','<asset>-v<number> with one .png, .geo.json and/or .animation.json']};
      }},
    {name:'artwork_inspect',description:'Verify delivery checksums and geometry, preview pixels, find imported UUIDs and previous revisions. Other files remain external.',
      version:'1',tags,access:'read',input:shape({folder}),async run(args,ctx):Promise<Dict>{
        const index=await catalog(ctx);
        try{
          const d=await readDelivery(source(index),String(args.folder));
          const {geometry,clips,texture,preview}=inspectDelivery(d);
          ctx.assertCurrent();
          return {asset:d.asset,revision:d.revision,fingerprint:d.fingerprint,geometry,clips,ignored:d.ignored.slice(0,16),ignoredCount:d.ignored.length,
            files:d.parts.map(p=>({slot:p.slot,hash:p.hash,name:p.name})),resources:resources(index,d.asset),
            ...(texture&&preview?previewReceipt(s.visual,preview,texture.hash,s.images):{})};
        }catch(e){ctx.assertCurrent();return {verified:false,issue:problem(e)};}
      }},
    {name:'artwork_validate',description:'Use resourceId alone to verify an imported file against its saved delivery checksum. Or use folder for a dry run of import or sync with optional target. Skip writes if changed=false.',
      version:'2',tags,access:'read',input:shape({...fields,resourceId:str(64,'Imported artwork UUID.')},[]),async run(args,ctx):Promise<Dict>{
        const index=await catalog(ctx);
        try{
          if(args.resourceId!==undefined){
            if(Object.keys(args).length!==1)return {verified:false,issue:'use_resourceId_alone'};
            const rows=[...index.origins].filter(([p])=>index.locations?.get(p)?.owner===args.resourceId);
            if(rows.length!==1)return {verified:false,issue:'unknown_or_ambiguous_artwork'};
            const [path,origin]=rows[0]!;
            const bytes=await optional(await projectFile(s.session.project.path,path));
            ctx.assertCurrent();
            const hash=bytes?digest(bytes):null;
            const verified=hash===origin.hash;
            return {resourceId:args.resourceId,asset:origin.asset,revision:origin.revision,slot:origin.slot,
              surface:'disk',hash,verified,...(verified?{}:{issue:bytes?'checksum_mismatch':'missing_file'})};
          }
          if(!args.folder)return {verified:false,issue:'provide_folder_or_resourceId'};
          const d=await readDelivery(source(index),String(args.folder));
          const plan=await planArtwork(context(ctx),index,d,resources(index,d.asset).length?'sync':'import',args);
          await preflight(context(ctx),plan);
          return {...plan.details,verified:true};
        }catch(e){ctx.assertCurrent();return {verified:false,issue:problem(e)};}
      }},
    effect('import','Import a delivery into virtualFolder, optionally bind target. Replaces matching assets including local edits.'),
    effect('sync','Sync a delivery including local overwrites. Preserve UUIDs and folders unless virtualFolder explicitly moves the group.'),
    effect('bind','Bind existing project model + texture UUIDs to an entity (target, model, texture). Or pass target and folder for an imported delivery.')
  ];
}
