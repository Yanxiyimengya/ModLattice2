import {itemFields} from '../../../../agent/resourceFields';
import type { ProjectAccess, ProjectSession } from '../ports';
import { createContent, iconKey, iconPath, menuCategories, patch, resourceJson, type CreateInput } from '../../bedrock';
import { atlasPath } from '../../catalog';
import { resolveTexture, textureMap, type ResourceSave } from '../../references/textures';
import { inspectNative } from '../../compatibility/inspect';
import { portableItemBounds, portableItemIssue, validatePortableFields } from '../../workspace/portableFields';
import { validateDocument } from '../../compatibility/write';
import { branch, itemCatalog, type Shape } from '../../items/catalog';
import { invalid } from '../../items/diagnostics';
import { armorPieces, itemPresets } from '../../items/presets';
import { sharedPreset } from '../../../../application/itemTargets';
import { itemReference, type Path } from '../../items/references';
import {correctValue,stockFields,stockFormat,stockItem,stockKeys,stockValue} from '../../items/overrides';
import {loadOverride} from '../../items/overrideSource';
import { canonical as referenceId } from '../../references/scan';
import { canonical, check, codeOf, data, digest, fail, object, own, parse, type Dict, type Json } from '../../../../agent/node/data';
import { read } from '../../../../serialization/values';
import type { EffectTool, Invocation, Tool } from '../../../../agent/core/protocol';
import { choice, shape, str, int, type Schema } from '../../../../agent/core/schema';
import {creationFolder,originalChanges} from '../../assets';
import {library,virtualFolder} from './library';
import { readItem } from './bedrock';
import type { ProjectFiles } from './files';
import { resourceKind } from './port';
import { projectPath } from '../../../../agent/content';
import { checkedText, diff, jsonUpload } from '../../../../agent/local/text';
import { nearest } from './compatibility';
import { checkJavaProfiles,feedbackFault,requireVerified } from './diagnostics';
import { embedded } from './molang';
import { localizedNameFault } from './translationRoute';
import type { ProjectPort } from './workspace';

type View = Awaited<ReturnType<ProjectFiles['overlay']>>;
type Action = 'draft' | 'create' | 'save';
const native = ['minecraft:item','components'];
const changes:Schema = {
  type:'array',minItems:1,maxItems:12,
  items:shape({
    component:str(96,'Component'),
    field:str(128,'Dotted field.'),
    valueJson:str(1024,'JSON value.'),
  },['component','valueJson']),
};
const properties = { category:choice(...menuCategories), name:str(128,'Literal. Use translation_edit for keys.'),
  icon:str(260,'Texture resourceId, path, unique filename or atlas key.'), changes };
const editing={...properties,save:{type:'boolean' as const,description:'Save edit and icon.'}};
const edit = shape(editing,[]);
const creationFields = {item:itemFields,id:str(128,'New namespaced game identifier.'), virtualFolder,preset:choice(...itemPresets),
  sourceUpload:{...int(1,4),description:'Import attached item JSON, preserving its ID. Vanilla requires overrideItem:true.'},
  overrideItem:{type:'boolean',description:'Explicitly override a vanilla item identifier from compatibility_check kind=itemOverride. Uses a pinned local Bedrock Sample, no preset or generated icon.'},
  piece:choice(...armorPieces), ...properties } as const;

function field(shape:Shape, parent:unknown, part:string) {
  const node=branch(shape,parent ?? {});
  check(node && !node.deprecated,'bad_args');
  if (node.type==='array') {
    check(node.items && Array.isArray(parent) && /^(0|[1-9]\d*)$/.test(part) && +part<parent.length,'bad_args');
    return { schema:node.items, key:+part };
  }
  if (!node.properties || !own(node.properties,part)) {
    const keys=Object.keys(node.properties??{}).filter(k=>!node.properties![k]!.deprecated);
    if (keys.length) feedbackFault('bad_args',part+' · Available fields: '+[...new Set([...nearest(part,keys),...keys])].slice(0,12).join(', '));
    feedbackFault('bad_args',part+' · Expected '+node.type+' instead of a nested field.');
  }
  return { schema:node.properties[part]!,key:part };
}
// Only declared schema fields may be introduced. Existing component objects
// (including unknown fields) can be modified only at individual leaves.
function accept(schema:Shape, value:Json, component:string, path:Path, state:View) {
  const node=branch(schema,value);
  const issue=invalid(schema,value);
  if (issue) feedbackFault('bad_args',[component,...path].join('.')+' · Expected '+issue);
  check(node && !node.deprecated && !schema.deprecated,'bad_args');
  if (object(value)) {
    const missing=node.required?.filter(k=>!own(value,k));
    if (missing?.length) feedbackFault('bad_args',[component,...path].join('.')+' · Required fields: '+missing.join(', '));
  }
  if (typeof value==='number' && Number.isInteger(value)) check(Number.isSafeInteger(value),'bad_args');
  const type=itemReference(component,path);
  if (type && typeof value==='string' && value.includes(':') && !value.startsWith('minecraft:')) {
    const id=referenceId(type,value);
    const matches=state.entries.filter(e=>e.id===id && (type==='stack' ? ['item','block'].includes(e.kind) : e.kind===type));
    check(matches.length===1 && !matches[0].issue && !state.drafts.has(matches[0].path),'not_found');
  }
  if (object(value) || Array.isArray(value)) {
    for (const [part,child] of Object.entries(value)) {
      const next=field(schema,value,part);
      accept(next.schema,child,component,[...path,next.key],state);
    }
  }
}
function transform(input:Dict, raw:string, state:View, project:ProjectSession['project']) {
  const doc=resourceJson(raw),rows=itemCatalog(project,doc.format_version);
  const spec=stockFormat(stockItem(project,doc['minecraft:item']?.description?.identifier),doc.format_version);
  const updates: Dict[]=[];
  const touched:Path[]=[];
  let text=raw;
  const current=()=>resourceJson(text)['minecraft:item'].components ?? {};
  function set(path:Path, after:Json) {
    check(!touched.some(prev=>prev.slice(0,Math.min(prev.length,path.length)).every((p,i)=>p===path[i])),'bad_args');
    touched.push(path);
    const get=()=>read(resourceJson(text),...path);
    const before=get();
    check(before===undefined || (before!==null && typeof before!=='object' && typeof before===typeof after),'bad_args');
    text=patch(text,path,after);
    check(canonical(data(get()))===canonical(after),'verification_failed');
    if (before!==after) updates.push({path:path.join('/'),from:data(before??null),to:after});
  }
  function writable(component:string, dedicated:boolean) {
    const row=rows.find(r=>r.key===component);
    if (!row?.writable || !row.schema || row.dedicated!==dedicated) {
      const fix=row?.dedicated?'Use the dedicated item field.':!row?'Nearest keys: '+nearest(component,rows.filter(r=>r.writable).map(r=>r.key)).join(', '):
        'Not editable for this format. Do not guess other versions.';
      feedbackFault('bad_args',component+' · '+resourceJson(raw).format_version+' · '+fix);
    }
    return row.schema;
  }
  if (input.category) set(['minecraft:item','description','menu_category','category'],input.category);
  if (input.name) {
    const key='minecraft:display_name';
    writable(key,true);
    const name=current()[key], old=typeof name==='string' ? name : name?.value;
    if(old && (own(state.source.languages.strings,old) || /^item\..+\.name$/.test(old)))
      localizedNameFault(input,String(old),state.source);
    set([...native,key,...(typeof name==='string' ? [] : ['value'])],input.name);
  }
  if (input.icon) {
    const key='minecraft:icon';
    writable(key,true);
    set([...native,key,...iconPath(current()[key])],input.icon);
  }
  for (const change of (input.changes ?? []) as Dict[]) {
    const key=String(change.component);
    const value=parse(String(change.valueJson),2048);
    const stock=spec && stockFields(spec).find(f=>f.component===key && (f.field??'')===(change.field??''));
    if (stock && stockValue(current(),stock)!==undefined) {
      check(correctValue(stock,value),'bad_args');
      set(stockKeys(stock),value);
      continue;
    }
    let schema=writable(key,false);
    let old=current()[key];
    const parts=change.field ? String(change.field).split('.') :
      object(old) && own(old,'value') && typeof value!=='object' ? ['value'] : [];
    const path:Path=[];
    for (const part of parts) {
      const next=field(schema,old,part);
      old=old?.[next.key];
      path.push(next.key);
      schema=next.schema;
    }
    accept(schema,value,key,path,state);
    set([...native,key,...path],value);
  }
  return {text,updates};
}

export function itemTools(port:ProjectPort, files:ProjectFiles, session:ProjectSession,
    resources:ProjectAccess['itemResources'], baseline?:number,uploads?:import('../contract').InputFile[]):Tool[] {
  const {project,id}=session;
  const creation=shape({...creationFields,platform:port.creation.field()},['id']);
  async function iconBinding(state:View,reference:string) {
    const {roots,atlasHash}=state.source;
    check(roots.rp!==undefined,'not_ready');
    const atlas=atlasPath(roots.rp);
    check(!state.drafts.has(atlas),'conflict');
    check(!state.allowed.has(atlas) || !!atlasHash,'invalid_resource');
    const match=resolveTexture(state.source,'icon',reference);
    check(match!=='ambiguous','ambiguous_texture');
    check(match,'not_found');
    check(state.visible(match.entry.path),'denied');
    check(!match.entry.issue,'invalid_resource');
    await files.texture(match.entry.path,state.source);
    return resources.icon(id,match.entry.path,atlasHash,match.key).catch(()=>fail('invalid_resource'));
  }
  const resourceField = str(220, 'Item ID/path. Defaults to linked item.');
  const required = resourceKind(port.active) === 'item' ? [] : ['resource'];
  const editInput = port.projectItems ? shape({ ...editing, resource:resourceField }, required) : edit;
  const saveInput = port.projectItems ? shape({resource:resourceField},required) : shape();
  async function prepare(action:Action,input:Dict,ctx:Invocation) {
    const state=await files.overlay(undefined,ctx);
    if(action==='create'&&object(input.item)){
      check(!input.sourceUpload&&!input.overrideItem&&!input.changes,'bad_args');
      const {maxStackSize,nutrition,saturationModifier}=input.item;
      const food=nutrition!==undefined||saturationModifier!==undefined;
      if(food)check(!input.preset||input.preset==='food','bad_args');
      input={...input,...(food&&{preset:'food'}),changes:[
        ...(maxStackSize===undefined?[]:[{component:'minecraft:max_stack_size',valueJson:String(maxStackSize)}]),
        ...(nutrition===undefined?[]:[{component:'minecraft:food',field:'nutrition',valueJson:String(nutrition)}]),
        ...(saturationModifier===undefined?[]:[{component:'minecraft:food',field:'saturation_modifier',valueJson:String(saturationModifier)}])
      ]};
    }
    const requested=action==='create'?port.creation.resolve(input.platform,'item',
      !!state.source.platforms&&!input.sourceUpload&&!input.overrideItem&&sharedPreset(input.preset??'plain')):undefined;
    const creationScope=requested==='bedrock'?undefined:requested;
    if(creationScope)checkJavaProfiles(state.source);
    const combined=action==='draft' && input.save===true;
    check(!state.missing.conflict && !state.missing.locked,'conflict');
    check(!Object.keys(state.missing).length,'partial_scan');
    const {roots,imports}=state.source;
    check(roots.bp!==undefined,'not_ready');
    let resource=port.active, raw:string, prior:string, revision=0, dirty=false, diskHash:string|null=null;
    if (action==='create') {
      const override=input.overrideItem===true;
      const original=input.sourceUpload===undefined?undefined:jsonUpload(uploads,input.sourceUpload);
      check(override===String(input.id).startsWith('minecraft:'),'bad_args');
      check(original || override || !project.namespace || String(input.id).startsWith(project.namespace+':'),'bad_args');
      if (override || original) check(!['preset','piece','name','icon','category'].some(k=>own(input,k)),'bad_args');
      check(!input.piece || input.preset==='armor','bad_args');
      const config:CreateInput={kind:'item',language:'js',id:input.id as string,name:String(input.name??''),overrideItem:override,
        itemPreset:input.preset as CreateInput['itemPreset'],armorPiece:input.piece as CreateInput['armorPiece']};
      let content;
      if (original) {
        const stem=override?config.id.slice(10):original.name.slice(0,-5).toLowerCase().replace(/[^\w.-]+/g,'_');
        const plan=await originalChanges(project,{kind:'item',stem,source:original.source},state.source);
        check(plan.info.names[0]===config.id,'bad_args');
        content={path:plan.relative.slice(roots.bp.length),text:original.source};
      } else content=override?await loadOverride(config,project):createContent(config,project);
      resource='BP/'+content.path;
      const path=roots.bp+content.path;
      check(resourceKind(resource)==='item','bad_args');
      check(!state.source.objects.some(e=>e.kind==='item' && e.id===input.id) &&
        !own(imports,path) && ![...state.allowed].some(p=>p.toLowerCase()===path.toLowerCase()) &&
        !state.list.documents.some(d=>d.path.toLowerCase()===path.toLowerCase()),'conflict');
      raw=content.text;
      prior='';
    } else {
      if (port.projectItems && typeof input.resource === 'string') {
        resource = input.resource;
        check(projectPath(resource) || /^[\w.-]+:[\w.-]+$/.test(resource), 'denied');
        check(resourceKind(resource) === 'item', 'wrong_resource');
      }
      const doc=await port.read(ctx.identity,resource);
      const disk=await port.persisted(ctx.identity,resource);
      revision=doc.revision;
      dirty=doc.dirty;
      diskHash=disk.hash;
      raw=doc.text;
      prior=action==='save' || combined ? disk.text : raw;
      const owner=library(state.source)?.address(disk.path)?.resourceId;
      const matches=(r:Json)=>object(r) && (r.resource===resource || !!owner && r.resourceId===owner);
      const last=ctx.latest('item_read',matches);
      const applied=['item_edit','stack_change','stack_apply'].map(name=>ctx.latest(name,matches))
        .filter(object).sort((a,b)=>Number(b.revision)-Number(a.revision))[0];
      // Re-reading a newer buffer cannot silently enlarge an approved plan.
      if (resource===port.active && baseline!==undefined) check(revision===(applied?.revision ?? baseline),'conflict');
      const observed=applied ?? last;
      if (object(observed)) check(revision===observed.revision && observed.hash===digest(raw),'conflict');
      if (action==='save') {
        check(dirty,'not_ready');
        if (disk.text.startsWith('\ufeff') && !raw.startsWith('\ufeff')) raw='\ufeff'+raw;
        const diagnostics=await port.diagnostics(ctx,revision,resource);
        check(diagnostics.errors===0,'verification_failed');
      }
    }
    checkedText(raw);
    checkedText(prior);
    const path=roots.bp+resource.slice(3);
    const before=readItem({resource,text:raw,revision,dirty},project).summary;
    check(!state.entries.some(e=>e.kind==='item' && e.path!==path && e.id===before.id),'conflict');
    const binding = input.icon ? await iconBinding(state,String(input.icon)) : null;
    const source=combined?port.nativeText(path,raw):raw;
    const transformed=transform(binding ? {...input,icon:binding.key} : input,source,state,project);
    const {updates}=transformed;
    const text=(combined && prior.startsWith('\ufeff') && !raw.startsWith('\ufeff')?'\ufeff':'')+transformed.text;
    checkedText(text);
    const value=resourceJson(text);
    requireVerified(embedded(state.source,path,text,project.version));
    validateDocument('item',value,project);
    const scope=creationScope??state.source.platforms?.find(p=>p.path===path)?.scope;
    if(scope==='common'||scope==='java'){
      const issue=portableItemIssue(value['minecraft:item'].components??{});
      if(issue){
        const key=issue.split('.').at(-1);
        for(const [name,[min,max]] of Object.entries(portableItemBounds)){
          if(name===key||name==='maxStackSize'&&issue==='minecraft:max_stack_size')
            feedbackFault('bad_args',issue+' must be '+(name==='nutrition'||name==='maxStackSize'?'an integer ':'')+'in ['+min+', '+max+'] on shared and Java items.');
        }
        validatePortableFields('item',value,String(before.id));
      }
    }
    const after=readItem({resource,text,revision,dirty},project).summary;
    check(before.id===after.id,'verification_failed');
    const key=iconKey(value['minecraft:item'].components?.['minecraft:icon']);
    let linked=binding;
    if ((action==='save' || combined) && key && !linked) {
      // An unchanged key outside the pack can come from a dependency. Never
      // reinterpret it as a local filename when saving an unrelated edit.
      const local=Object.hasOwn(textureMap(state.source,'icon'),key);
      if (local || key!==iconKey(resourceJson(prior)?.['minecraft:item']?.components?.['minecraft:icon']))
        linked=await iconBinding(state,key);
    }
    check(!linked || key===linked.key,'invalid_resource');
    const companions=action==='draft' && !combined ? [] : await resources.preview(id,path,text,linked).catch(()=>fail('conflict'));
    check(!companions.some(f=>state.drafts.has(f.path)),'conflict');
    const folder=action==='create' && typeof input.virtualFolder==='string'
      ? await creationFolder(project,state.source,path,'item',input.virtualFolder) : undefined;
    const placement=folder && {virtualFolder:folder.virtualFolder,treeHash:state.source.treeHash,
      nextTreeHash:folder.change?.data?digest(folder.change.data):state.source.treeHash};
    const details:Dict={ resource,path, identifier:after.id!, format:after.format!, stack:after.stack!, revision,dirty,
      ...(placement?{placement}:{}),...(requested?{platform:requested}:{}),
      ...(action==='create' ? {displayName:input.name ?? null,preset:input.overrideItem?'vanilla':input.preset ?? 'plain'} : {}),
      ...(after.override?{overrideItem:true,commandName:after.commandName!,nativeFields:after.nativeFields!}:{}),
      ...(input.sourceUpload?{sourceUpload:input.sourceUpload}:{}),
      hash:action==='create'?null:digest(action==='save'?state.drafts.get(path)!.text:raw),
      ...(combined ? {save:true,bufferHash:digest(transformed.text)} : {}),
      diskHash, nextHash:digest(text), changed:text!==prior, changes:updates,binding:linked,companions,
      warnings:inspectNative('item',value,project).filter(i=>i.level==='warning').length,
      edit:diff(prior,text) };
    await state.verify();
    // Draft saves cross the renderer's closed IPC shape. Omit creation-only
    // keys entirely, including undefined values retained by structured clone.
    const save:ResourceSave={...(creationScope?{creationScope}:{}),icon:linked,files:companions,...(placement?{placement}:{})};
    return { target:resource, details, text, save };
  }
  async function confirm(result:Dict,ctx:Invocation):Promise<Dict> {
    const review=ctx.reviewed;
    const info=review?.details;
    let diagnostics:Dict|null=null,bufferHash:string|undefined;
    let stage='receipt';
    try {
      check(review && object(info) && info.nextHash===result.hash && review.target===result.resource,'verification_failed');
      const resource=review.target;
      if (result.saved) {
        stage='disk';
        const disk=await port.persisted(ctx.identity,resource);
        check(disk.hash===result.hash && digest(disk.text)===result.hash,'verification_failed');
        const item=readItem({resource,text:disk.text,revision:0,dirty:false},project);
        check(item.summary.id===info.identifier && item.summary.stack===info.stack,'verification_failed');
      }
      if (!result.created) {
        stage='buffer';
        const doc=await port.read(ctx.identity,resource);
        bufferHash=digest(doc.text);
        const nativeHash=info.save?digest(port.nativeText(String(info.path),doc.text)):bufferHash;
        check((!info.save || result.saved) && doc.revision===result.revision && (result.saved ? !doc.dirty &&
          nativeHash===(info.bufferHash ?? info.hash) : bufferHash===result.hash && (!result.changed || doc.dirty)),'verification_failed');
        stage='diagnostics';
        diagnostics=await port.diagnostics(ctx,doc.revision,resource);
      }
      stage='binding';
      const binding=info.binding;
      const atlas=Array.isArray(info.companions) && object(binding) ?
        info.companions.find(f=>object(f) && f.path===binding.atlas) : undefined;
      const resolved=object(binding) ? {...binding, key:String(binding.key), path:String(binding.path),
        pending:!result.saved && !!binding.pending,
        atlasHash:object(atlas) ? String(atlas.nextHash) : binding.atlasHash===null ? null : String(binding.atlasHash)} : null;
      if (resolved) {
        const actual=await resources.icon(id,resolved.path,resolved.atlasHash,resolved.key);
        check(object(binding) && actual.textureHash===binding.textureHash && actual.pending===resolved.pending,'verification_failed');
      }
      stage='references';
      const links=await files.itemLinks(String(info.path),ctx,resolved ? {...resolved,draft:!result.saved} : undefined);
      if(result.created && port.creation.portable)
        check(links.catalog.platforms?.find(r=>r.path===info.path)?.scope===info.platform,'verification_failed');
      if (object(info.placement)) check(links.catalog.treeHash===info.placement.nextTreeHash,'verification_failed');
      if (result.created) port.trackCreated(ctx,resource,links.entry,links.catalog);
      if (object(binding)) check(links.dependencies.some(d=>d.use.type==='icon' && d.use.id===binding.key &&
        d.definitions.length===1),'verification_failed');
      ctx.assertCurrent();
      return {...result,...(info.save ? {hash:bufferHash!,diskHash:result.hash!} : {}),
        path:info.path!,identifier:info.identifier!,stack:info.stack!,changes:info.changes!,diagnostics,
        ...(result.created?{platform:info.platform!}:{}),
        verified:(!diagnostics || diagnostics.errors===0) && !links.incomplete,
        compatibility:{errors:0,warnings:info.warnings!},
        references:{count:links.dependencies.length, incomplete:links.incomplete,binding:resolved},
        companions:info.companions!};
    } catch (err) {
      ctx.assertCurrent();
      return {...result,verified:false,diagnostics,issue:codeOf(err),stage};
    }
  }
  function effect(action:Action, name:string, description:string):EffectTool {
    return {
      name, access:action, version:'1', evidence:{verified:true},description,recheckAfterValidation:action==='draft',
      input:action==='create' ? creation : action==='save' ? saveInput : editInput,
      async preview(input,ctx) {
        const {target,details,save}=await prepare(action,input,ctx);
        if(!details.changed&&action==='draft'&&!details.dirty&&!save.files.length&&!save.icon?.pending)
          return {target,details,unchanged:{resource:target,identifier:details.identifier!,revision:details.revision!,
            hash:details.hash!,dirty:false,changed:false,verified:true}};
        check(details.changed,'not_ready');
        return {target,details};
      },
      async run(input,ctx) {
        // The second preparation is checked by Harness. Rebuild the bytes once more
        // at the commit boundary. Nothing in this block is allowed to write.
        const {target,details,text,save}=await prepare(action,input,ctx).catch(()=>fail('conflict'));
        check(ctx.reviewed?.target===target && canonical(ctx.reviewed.details)===canonical(details) &&
          ctx.expiresAt!==undefined && details.changed,'conflict');
        ctx.assertCurrent();
        if (action==='draft' && !details.save && save.icon?.pending) {
          await resources.stage(id,save.icon).catch(()=>fail('conflict'));
          ctx.assertCurrent();
        }
        const result=action==='create' ? await port.createItem(ctx,target,text,save) :
          await port.compareAndApply(ctx.identity,{operation:ctx.operation,resource:target,
            revision:Number(details.revision),beforeHash:String(details.hash),replacement:text},
            {signal:ctx.signal,assertCurrent:ctx.assertCurrent,expiresAt:ctx.expiresAt},action==='save'||!!details.save,
            (action==='save'||details.save) && (save.files.length || save.icon) ? save : undefined,!!details.save);
        return confirm(result,ctx);
      },
      async receipt(operation,who,_,ctx) {
        const result=port.receipt(who,operation);
        return result && confirm(result,ctx);
      },
    };
  }
  const tools:Tool[]=[effect('create','item_create',
    'Create a ModLattice item. Omit platform for the project default. Choose usable for scripted casts and throws (world.afterEvents.itemUse from @modlattice/core, no consumption, Bedrock 1.21.100+). Plain, usable and food support all targets with a square PNG. Equipment, native uploads and vanilla overrides require an explicit Bedrock task.')];
  tools.push({name:'item_create_preview',access:'read',version:'1',input:creation,
    description:'Inspect a new item and its atlas changes in a read-only session. For user-confirmed creation submit item_create directly to the editor review.',
    async run(input,ctx) {
      const {details}=await prepare('create',input,ctx);
      return details;
    },
  });
  if (port.projectItems || resourceKind(port.active)==='item') {
    tools.push({
      name:'item_preview', access:'read', version:'1',input:editInput,
      description:'Read-only preview; item_edit already previews and validates.',
      async run(input,ctx) {
        const {details}=await prepare('draft',input,ctx);
        const {edit,...summary}=details;
        return summary;
      },
    },effect('draft','item_edit',
      'One undoable batch. save:true validates, saves and verifies; otherwise draft.'),
      effect('save','item_save',
        'Save the same dirty item, including user edits and texture mappings.'));
  }
  return tools;
}
