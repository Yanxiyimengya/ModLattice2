import {terrainKey,modes,terrainSchema,type Terrain} from '../../../../worldgen/terrain';
import {dimensionRoot,validateTerrain} from '../../native/dimension';
import {zh} from '../../../../i18n/agent';
import {replaceScene,writableScene} from '../../native/dialogue';
import {blockInput,editBlock} from './block';
import {editParticle} from './particleEdit';
import {editTerrain,terrainInput} from './terrain';
import {setTimeout as delay} from 'node:timers/promises';
import {editPlacement,type PlacementEdit} from '../../native/placement';
import {attachmentFaces,placementActions} from '../../native/placementRules';
import {editOre,oreActions,type OreEdit} from '../../native/ore';
import {editScatter,scatterActions,type ScatterEdit} from '../../native/scatter';
import {flattenRecipe} from '../../recipes/variants';
import {patch,documentJson} from '../../bedrock';
import {projectPath} from '../../../../agent/content';
import { languageDocumentFault, languageTarget } from './translationRoute';
import { projectFile } from '../../../../files';
import { structureChange } from '../../editor/disk';
import {structurePath,structureText,structureCellLimit} from '../../native/structureView';
import {changeLayout,layoutActions,type LayoutAction} from '../../native/structureLayout';
import {patchRendering,renderingChange} from '../../native/renderManifest';
import {manifestRole,patchPack,packChange,type PackEdit} from '../../native/packEdits';
import {visualKinds,visualPlan,type VisualEdit,musicModes,musicPlan,type MusicEdit} from '../../native/clientBiome';
import {classifyNative} from '../../native/registry';
import {editUI,isUI,uiActions,uiTypes,type UIEdit} from '../../native/uiEdit';
import {subpackChange,patchSubpack,type SubpackEdit} from '../../native/subpackEdits';
import {subpackLocation} from '../../native/subpacks';
import {validateDocument} from '../../compatibility/write';
import {bytes,canonical,check,codeOf,digest,fail,Fault,object,type Dict,type Json} from '../../../../agent/node/data';
import type {EffectTool,Invocation,Tool} from '../../../../agent/core/protocol';
import {choice,int,shape,str,type Schema} from '../../../../agent/core/schema';
import {diagnosticWaitMs,type LiveDocument} from '../../../../agent/protocol';
import {view,type Session} from './batch';
import {logical} from './domains';
import {library} from './library';
import {checkedText,diff} from '../../../../agent/local/text';
import {validateSource} from './validation';
import {requireVerified} from './diagnostics';

const tags=(zh['agent.editTags']+' '+zh['agent.nativeTags']).split(' ');
const pathField=str(256,'Resource ID or virtual path from the project index.');
const hash=str(64);
const point:Schema={type:'array',items:int(0,structureCellLimit-1),minItems:3,maxItems:3};
const editing=shape({path:pathField,hash,source:str(524288),
  particleEdit:str(32768,'JSON from particle_compare or particle_tune.'),
  terrainEdit:terrainInput,
  sceneEdit:shape({scene:int(0,65535),when:choice('open','close'),command:int(0,65535),target:str(128)}),
  uiEdit:shape({action:choice(...uiActions),node:str(2048,'ui_preview pointer.'),
    parent:str(2048),kind:choice(...uiTypes),template:str(255,'namespace.control for add or template. Detach with clear:true and kind.'),index:int(0,10000),name:str(255,'Control, $variable, reset field or ui/file.json.'),
    valueJson:str(4096,'Binding row, field value or override.'),clear:{type:'boolean'}},['action']),
  placementEdit:shape({action:choice(...placementActions),index:int(0,65535),
    name:str(255,'Block ID to set/add.'),state:str(128),face:choice(...attachmentFaces),
    valueJson:str(4096,'Weight, typed state, block IDs, minimum sides (1..4) or boolean.'),
    clear:{type:'boolean'},
    raiseFormat:{type:'boolean',description:'Upgrade format to 1.21.40 if required.'}},['action']),
  oreEdit:shape({action:choice(...oreActions),count:int(1,65535),index:int(0,65535),to:int(0,65535),
    places:str(255),
    replace:{type:'array',items:str(255),minItems:1,maxItems:256},any:{type:'boolean'},
    chance:str(32,'For exposure, 0 to 1 or default.')},['action']),
  scatterEdit:shape({action:choice(...scatterActions),valueJson:str(4096,'Omit for initialize/upgrade.'),clear:{type:'boolean'}},['action']),
  recipeVariant:str(80,'document_inspect.recipeVariants key or * for all verified variants.'),
  structureEdit:shape({action:choice(...layoutActions),from:point,to:point,layer:int(0,1),palette:int(-1,65535),
    block:str(255,'Stateless block ID.'),facing:choice('north','south','west','east'),
    name:str(255),target:str(255),targetPool:str(255),finalState:str(255),joint:choice('aligned','rollable'),
    size:point,origin:{type:'array',items:int(-2147483648,2147483647),minItems:3,maxItems:3},confirmCrop:{type:'boolean'},state:str(150),valueJson:str(1024),enabled:{type:'boolean'}},['action']),
  packEdit:shape({action:choice('setVersion','syncDependency'),version:str(80,'setVersion SemVer.')},['action']),
  subpackEdit:shape({action:choice('add','update','unlink'),folder:str(100,'Unlink keeps files.'),
    name:str(160,'For add/update.'),memoryTier:int(0,2147483647)},['action','folder']),
  biomeMusic:shape({mode:choice(...musicModes,'upgradeFormat'),key:str(255,'music_definitions key.'),
    volume:str(32,'0..1 or inherit.'),
    raiseFormat:{type:'boolean',description:'Upgrade 1.21.40 audio to 1.21.50.'}},['mode']),
  biomeVisual:shape({kind:choice(...visualKinds),identifier:str(255,'RP settings ID.'),
    clear:{type:'boolean'},raiseFormat:{type:'boolean',description:'Allow format upgrade.'},
    legacyChance:str(24,'0..1 for legacy addition sound.')},['kind']),
  renderPbr:shape({enable:{type:'boolean',description:'RP pbr only.'},
    raiseEngine:{type:'boolean',description:'Allow raising engine to 1.21.120.'}},['enable']),
  save:{type:'boolean'},edits:{type:'array',minItems:1,maxItems:24,
  items:shape({find:str(524288,'Unique literal in JS/TS or MCFunction.'),
    replace:{type:'string',maxLength:524288},append:str(524288,'Append source to JS/TS or a function.')},[])
}},['path']);
const saving=shape({path:pathField,hash},['path']);

function transform(path:string,text:string,edits:Dict[]) {
  check(/\.(?:[jt]s|mcfunction)$/i.test(path),'wrong_resource');
  const eol=text.includes('\r\n')?'\r\n':'\n';
  const native=(str:string)=>str.replace(/\r\n?/g,'\n').replace(/\n/g,eol);
  for (const edit of edits) {
    if (typeof edit.append==='string' && Object.keys(edit).length===1)
      text+=(text && !text.endsWith('\n')?eol:'')+native(edit.append);
    else {
      check(typeof edit.find==='string' && typeof edit.replace==='string' && Object.keys(edit).length===2,'bad_args');
      const find=native(edit.find);
      const at=text.indexOf(find);
      check(at>=0 && text.lastIndexOf(find)===at,'bad_args');
      text=text.slice(0,at)+native(edit.replace)+text.slice(at+find.length);
    }
    check(bytes(text)<=524288,'too_large');
  }
  return text;
}
export function documentTools(s:Session):Tool[] {
  async function prepare(input:Dict,ctx:Invocation,save:boolean) {
    if(!save)check(['worldgen','block','sceneEdit','edits','source','structureEdit','recipeVariant','scatterEdit','oreEdit','placementEdit','packEdit','uiEdit','terrainEdit',
      'subpackEdit','renderPbr','biomeVisual','biomeMusic','particleEdit'].filter(k=>input[k]!==undefined).length===1,'bad_args');
    const v=await view(s,ctx);
    const {catalog,open}=v;
    const path=String(input.path);
    check(projectPath(path),'denied');
    const manifest=manifestRole(path,catalog.roots);
    const peer=manifest?catalog.packIdentities?.find(p=>p.path!==path):undefined;
    const target=manifest?manifest.toUpperCase()+'/manifest.json':logical(path,catalog.roots);
    const language=languageTarget(path,catalog);
    if(!target && language && catalog.entries.some(e=>!e.folder&&e.path===path)) {
      const source=await v.files.source(path,ctx);
      languageDocumentFault(input,language,source.text,!!source.live?.dirty,catalog);
    }
    check(target,'wrong_resource');
    check(catalog.entries.some(e=>!e.folder && e.path===path),'not_found');
    check(!open.pending?.settings && !open.pending?.inspector,'conflict');
    const {live,disk,text}=await v.files.source(path,ctx,false,catalog);
    const before:LiveDocument=live ?? {path,disk:disk.hash,handle:'',revision:0,active:false,dirty:false,
      locked:false,text:disk.content.replace(/^\uFEFF/,'')};
    const stamp=digest(text);
    const owner=library(catalog)?.address(path)?.resourceId;
    const match=(r:Json)=>object(r) && (r.path===path || !!owner && r.resourceId===owner);
    const reading=ctx.latest(input.particleEdit?['project_read','document_edit','particle_preview','particle_compare','particle_tune']:
      input.uiEdit?['project_read','document_edit','ui_preview']:['project_read','block_edit','worldgen_edit','document_edit'],r=>match(r) ||
      object(r) && Array.isArray(r.files) && r.files.some(match));
    const seen=object(reading)&&Array.isArray(reading.files) ? reading.files.find(match) : reading;
    if (input.hash && input.hash!==stamp ||
        object(seen) && ((seen.contentHash??seen.hash)!==stamp || seen.revision!==before.revision))
      throw new Fault('conflict',true,'Source changed before preview. Read it again with project_read. Keep user edits and reapply only the requested changes against the new hash.');
    check(!save || before.dirty && before.handle,'not_ready');
    const persist=save || input.save===true;
    if (!manifest) check(!input.packEdit && !input.subpackEdit,'bad_args');
    const uiKind=input.uiEdit&&target.startsWith('RP/')?classifyNative(subpackLocation(path,catalog.roots)?.relative??target.slice(3),'rp'):undefined;
    let terrain:ReturnType<typeof editTerrain>|undefined;
    let edited:string|undefined;
    if(!save&&typeof input.particleEdit==='string'){
      check(input.hash&&/^RP\/particles\/.+\.json$/i.test(target)&&catalog.objects.some(e=>e.path===path&&e.kind==='particle'),'wrong_resource');
      edited=editParticle(path,before.text,input.particleEdit);
    }else if(!save&&input.worldgen!==undefined){
      check(object(input.worldgen)&&/^BP\/dimensions\/.+\.json$/i.test(target),'wrong_resource');
      check(input.hash||object(seen),'not_ready');
      const scope=catalog.platforms?.find(r=>r.path===path)?.scope??'bedrock';
      const doc=documentJson(path,before.text);
      const plan=input.worldgen as unknown as Terrain|{mode:'void'};
      if(plan.mode==='void')check(Object.keys(plan).length===1,'bad_args');
      else validateTerrain(doc,scope,plan);
      edited=patch(before.text,[dimensionRoot,terrainKey],plan.mode==='void'?undefined:plan,path);
    }else if (!save && object(input.sceneEdit)){
      check(input.hash&&target.startsWith('BP/')&&classifyNative(target.slice(3),'bp')==='dialogue','wrong_resource');
      const {scene:index,when,command,target:next}=input.sceneEdit;
      const key=when==='open'?'on_open_commands':'on_close_commands';
      const field=['minecraft:npc_dialogue','scenes',Number(index),key,Number(command)];
      const current=documentJson(path,before.text)['minecraft:npc_dialogue'].scenes[index as number]?.[key]?.[command as number];
      const token=typeof current==='string'&&writableScene(current);
      check(token,'wrong_resource');
      edited=replaceScene(before.text,field,current,token,String(next));
    } else if (!save && input.block!==undefined) {
      check(object(input.block)&&/^BP\/blocks\/.+\.json$/i.test(target),'wrong_resource');
      check(input.hash||object(seen),'not_ready');
    } else if (!save && input.terrainEdit!==undefined) {
      check(object(input.terrainEdit)&&!manifest,'wrong_resource');
      check(input.hash || object(seen),'not_ready');
      const sub=target.startsWith('RP/')?subpackLocation(path,catalog.roots):undefined;
      terrain=editTerrain(input.terrainEdit,path,sub?'RP/'+sub.relative:target,before.text,v.project);
    } else if (!save && input.uiEdit!==undefined) {
      check(object(input.uiEdit)&&isUI(uiKind)&&!manifest,'wrong_resource');
      check(input.hash||object(seen),'not_ready');
    } else if (!save && (input.oreEdit!==undefined || input.placementEdit!==undefined)) {
      check(object(input.oreEdit??input.placementEdit) && /^BP\/features\/.+\.json$/i.test(target) && !manifest,'bad_args');
    } else if (!save && input.scatterEdit!==undefined) {
      check(object(input.scatterEdit) && /^BP\/(features|feature_rules)\/.+\.json$/i.test(target) && !manifest &&
        !input.edits && input.source===undefined && input.recipeVariant===undefined && !input.structureEdit &&
        !input.renderPbr && !input.biomeVisual && !input.biomeMusic,'bad_args');
      const expected=target.startsWith('BP/feature_rules/')?'minecraft:feature_rules':'minecraft:scatter_feature';
      check(object(documentJson(path,before.text)?.[expected]),'wrong_resource');
    } else if (!save && input.recipeVariant!==undefined) {
      check(typeof input.recipeVariant==='string' && /^BP\/recipes\/.+\.json$/i.test(target) && !manifest &&
        !input.edits && input.source===undefined && !input.structureEdit && !input.renderPbr && !input.biomeVisual && !input.biomeMusic,'bad_args');
    } else if (!save && (input.biomeVisual || input.biomeMusic)) {
      check(object(input.biomeVisual)!==object(input.biomeMusic),'bad_args');
      const relative=subpackLocation(path,catalog.roots)?.relative??target.slice(3);
      check(target.startsWith('RP/') && classifyNative(relative,'rp')==='clientBiome' && !input.edits &&
        !input.source && !input.structureEdit && !input.renderPbr && !input.packEdit,'bad_args');
    } else if (!save && manifest) {
      check([input.renderPbr,input.packEdit,input.subpackEdit].filter(object).length===1 && ((!input.renderPbr && !input.subpackEdit) || manifest==='rp') &&
        !input.edits && !input.source && !input.structureEdit,'bad_args');
      if (object(input.subpackEdit)) check(input.subpackEdit.action==='unlink'
        ? input.subpackEdit.name===undefined && input.subpackEdit.memoryTier===undefined
        : input.subpackEdit.name!==undefined && input.subpackEdit.memoryTier!==undefined,'bad_args');
      if (object(input.packEdit)) check((input.packEdit.action==='setVersion')===(input.packEdit.version!==undefined),'bad_args');
      check(!before.dirty,'conflict');
    } else if (!save && input.structureEdit) {
      check(structurePath(path) && !input.edits && !input.source && !input.renderPbr,'bad_args');
    } else if (!save) check(!input.renderPbr && (input.source!==undefined)!==Array.isArray(input.edits),'bad_args');
    if (input.source!==undefined) {
      check(/\.[jt]s$/.test(path),'wrong_resource');
      check(input.hash || object(seen),'not_ready');
    }
    const updated=save ? before.text :
      edited!==undefined?edited:
      object(input.block)?editBlock(path,before.text,input.block,catalog):
      terrain?terrain.text:
      object(input.uiEdit)&&uiKind?editUI(uiKind,path,before.text,input.uiEdit as unknown as UIEdit).text:
      object(input.placementEdit)?editPlacement(before.text,v.project,input.placementEdit as unknown as PlacementEdit,catalog.objects):
      object(input.oreEdit)?editOre(before.text,input.oreEdit as unknown as OreEdit):
      object(input.scatterEdit)?editScatter(before.text,v.project,input.scatterEdit as ScatterEdit):
      typeof input.recipeVariant==='string'?flattenRecipe(before.text,v.project,input.recipeVariant):
      object(input.biomeMusic)?
      musicPlan(documentJson(path,before.text),v.project,input.biomeMusic as unknown as MusicEdit)
        .reduce((src,change)=>patch(src,change.keys,change.value,path),before.text) :
      object(input.biomeVisual)?
      visualPlan(documentJson(path,before.text),v.project,input.biomeVisual as unknown as VisualEdit)
        .reduce((src,change)=>patch(src,change.keys,change.value,path),before.text) :
      object(input.structureEdit) ?
      structureText(changeLayout(documentJson(path,before.text),input.structureEdit as LayoutAction,{target:v.project,source:catalog.objects})) :
      manifest && object(input.subpackEdit)?patchSubpack(before.text,input.subpackEdit as SubpackEdit):
      manifest && object(input.packEdit)?patchPack(before.text,input.packEdit as PackEdit,peer):
      manifest && object(input.renderPbr) ?
      patchRendering(before.text,v.project,input.renderPbr.enable===true,input.renderPbr.raiseEngine===true) : typeof input.source==='string' ?
      checkedText(input.source).replace(/\n/g,before.text.includes('\r\n')?'\r\n':'\n') :
      transform(path,before.text,input.edits as Dict[]);
    const next=(persist && disk.content.startsWith('\ufeff')?'\ufeff':'')+updated;
    const prior=persist?disk.content:before.text;
    checkedText(prior);
    check(bytes(next)<=524288,'too_large');
    let audit:Dict;
    if (manifest) {
      const change=manifest==='rp'?renderingChange(disk.content,next,v.project):undefined;
      const release=change?undefined:packChange(disk.content,next,peer);
      const subpack=manifest==='rp' && !change && !release?subpackChange(disk.content,next):undefined;
      check(change || release || subpack,'denied');
      if (release?.action==='syncDependency') check(peer && !open.documents.some(d=>d.path===peer.path &&
        (d.dirty || d.external || d.saving)),'conflict');
      validateDocument('manifest',documentJson(path,next),v.project);
      audit=subpack?{kind:'subpackManifest',subpackEdit:subpack,remove:subpack.action==='unlink',verified:true}:
        change?{kind:'renderManifest',renderPbr:change,verified:true}:
        {kind:'packVersion',packEdit:release!,verified:true};
    } else audit=await validateSource(v,path,next,persist);
    let nextHash=digest(next);
    if (structurePath(path)) {
      const file=await projectFile(v.project.path,path);
      const data=await structureChange(file,disk.hash,documentJson(path,next),{target:v.project,source:catalog.objects});
      check(data,'conflict');
      if (persist) nextHash=digest(data);
    }
    if (audit.verified) {
      const projected=await s.service.agentDocument(s.session.id,path,next);
      if(persist&&projected)nextHash=projected;
    }
    if (save) {
      check(before.diagnostics,'not_ready');
      check(before.diagnostics.errors===0,'verification_failed');
    }
    const details:Dict={...audit,...(audit.kind==='script'?{scriptRevision:audit.revision}:{}),resource:target,path,revision:before.revision,dirty:before.dirty,
      ...(input.save?{save:true}:{}),...(terrain?.remove ? {remove:true}:{}),
      baseline:digest(JSON.stringify([before.handle,before.active,before.disk,stamp])),
      diskHash:before.disk,hash:stamp,nextHash,contentHash:digest(checkedText(next)),
      changed:prior!==next,edit:diff(prior,next,true)};
    ctx.assertCurrent();
    return {target,details,before,next};
  }
  async function confirm(result:Dict,ctx:Invocation) {
    try {
      const review=ctx.reviewed;
      check(review && object(review.details) && review.details.nextHash===result.hash &&
        result.resource===review.target && result.path===review.details.path,'verification_failed');
      const path=String(result.path);
      let read=await s.files.source(path,ctx);
      const deadline=performance.now()+diagnosticWaitMs;
      while (read.live && read.live.revision===result.revision && !read.live.diagnostics && performance.now()<deadline) {
        await delay(100,undefined,{signal:ctx.signal});
        read=await s.files.source(path,ctx);
      }
      const {live,disk,text}=read;
      const diagnostics=live?.diagnostics;
      check(live && (!review.details.save || result.saved) && live.revision===result.revision && digest(text)===review.details.contentHash &&
        (result.saved ? !live.dirty && disk.hash===result.hash : live.dirty && digest(live.text)===result.hash),'verification_failed');
      return {...result,contentHash:review.details.contentHash!,kind:review.details.kind!,
        ...(review.details.kind==='script'?{entry:review.details.entry!,modules:review.details.modules!,ready:review.details.ready!,
          scriptRevision:review.details.scriptRevision!,sdk:review.details.sdk!,surface:result.saved?'disk':'draft'}:{}),
        diagnostics:diagnostics?{errors:diagnostics.errors,warnings:diagnostics.warnings,lines:diagnostics.lines}:null,
        ...(!diagnostics?{issue:'not_ready'}:{}),verified:!!diagnostics && !diagnostics.errors};
    } catch (e) {
      ctx.assertCurrent();
      return {...result,verified:false,issue:codeOf(e)};
    }
  }
  const block=shape({path:pathField,hash,block:blockInput,save:{type:'boolean'}},['path','block']);
  const worldgen=shape({path:pathField,hash,worldgen:shape({...terrainSchema.properties,mode:choice('void',...modes)},['mode']),save:{type:'boolean'}},['path','worldgen']);
  function effect(name:'worldgen_edit'|'block_edit'|'document_save'|'document_edit'):EffectTool {
    const save=name==='document_save',blockOnly=name==='block_edit',generator=name==='worldgen_edit';
    return {
      name,version:'1',access:save?'save':'draft',evidence:{verified:true},tags,
      description:generator?'Replace the generator on a custom dimension. Read path and hash first. Shared flat/hills/islands use explicit seed, base = surface Y, layers top down, ascending region thresholds, feature parts bottom up relative to cell center and ground. noise takes only java settings and requires Java scope. Use mode void to clear. save:true persists.':blockOnly?'Edit a block using project_read path and hash. Pass block fields, e.g. {collision:false,selection:true}. Choose either a boolean or custom box per shape. Set save:true to persist.':save?'Save a dirty native source draft after rechecking it, including existing user edits. Use item_save for items.':
        'One undoable edit on an existing virtual path. Use hash from project_read. For particles pass particleEdit and hash from particle_tune or particle_compare. Use block_edit for blocks. Only typed actions for JSON and structures. Code accepts unique {find,replace}. JS/TS also accept source. save:true persists. Zero-based indices. Use document_inspect for terrain and structure actions, ui_preview for JSON UI. Clean manifests accept packEdit or RP renderPbr/subpackEdit only. No item or language edits.',
      input:generator?worldgen:blockOnly?block:save?saving:editing,
      async preview(args,ctx) {
        const {target,details}=await prepare(args,ctx,save);
        requireVerified(details);
        check(details.verified,'verification_failed');
        check(details.changed,'not_ready');
        return {target,details};
      },
      async run(args,ctx) {
        const {target,details,before,next}=await prepare(args,ctx,save).catch(()=>fail('conflict'));
        check(ctx.reviewed?.target===target && details.verified && details.changed &&
          canonical(ctx.reviewed.details)===canonical(details),'conflict');
        return confirm(await s.port.applyDocument(ctx,before,next,save||!!details.save,!!details.save),ctx);
      },
      async receipt(operation,who,_,ctx) {
        const result=s.port.receipt(who,operation);
        return result && confirm(result,ctx);
      }
    };
  }
  return [{name:'document_preview',access:'read',version:'1',input:editing,tags,
    description:'Preview a document_edit diff and diagnostics without changing a draft. For JSON UI use uiEdit with the hash from ui_preview or project_read.',
    async run(args,ctx) {return (await prepare(args,ctx,false)).details;}
  },{name:'block_preview',access:'read',version:'1',input:block,tags,
    description:'Validate block_edit settings and preview the diff without writing.',
    async run(args,ctx){return (await prepare(args,ctx,false)).details;}
  },{name:'worldgen_preview',access:'read',version:'1',input:worldgen,tags,
    description:'Check worldgen_edit settings and preview the dimension diff without writing.',
    async run(args,ctx){return (await prepare(args,ctx,false)).details;}
  },effect('worldgen_edit'),effect('block_edit'),effect('document_edit'),effect('document_save')];
}
