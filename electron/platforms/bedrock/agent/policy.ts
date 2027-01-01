import { projectPath, publicName } from '../../../agent/core/input';
import { check, noSecrets, object, type Dict, type Json } from '../../../agent/core/data';
import {digest} from '../../../agent/node/data';
import { Authority as CoreAuthority, type ApprovalRequest, type Grants as HostGrants } from '../../../agent/node/runtime';
import type { ProjectPermit } from '../../../agent/core/policy';
import type { Access, Identity, Permission, Reviewer } from '../../../agent/core/protocol';
import { batchTarget, batchTools, deleteTarget, editable, movePair } from './editor/domains';
import { resourceKind } from './editor/port';
import { isItemTarget } from '../../../application/itemTargets';
import { validUUID } from '../native/manifest';
import { subpackLocation } from '../native/subpacks';

export interface BedrockGrants {
  permission?: Permission;
  editorPacks?: ('BP'|'RP')[];
  worldExport?:boolean;
  roots?: { bp?: string; rp?: string };
  // Host-owned resolver for project-wide native item operations. It checks
  // the live index, including verified creations made earlier in this task.
  projectItem?: (resource: string) => boolean;
  draft?: boolean;
  // Optional host-owned subset of readable targets eligible for one-shot approval.
  // Exact, case-sensitive comparison against the tool's resolved preview target.
  draftTargets?: readonly string[];
  // Separate, one-shot decisions. A draft grant alone cannot persist anything.
  saveTarget?: string;
  createItem?: boolean;
  // Exact, host-provided paths of the target release's vanilla item files.
  stockItems?: readonly string[];
  importTexture?: boolean;
  importPackages?:{id:number;hash:string}[];
  undoCreation?: string;
}

// These names are assigned by the desktop, never by a tool's annotations.
export const readOperations = Object.freeze([
  'particle_preview','particle_compare','particle_tune',
  'artwork_workspace','artwork_animation_preview','artwork_inspect','artwork_validate',
  'project_overview', 'resource_list', 'item_read', 'model_inspect', 'stack_preview', 'stack_verify',
  'inspector', 'diagnostic_summary', 'compatibility_check', 'item_create_preview', 'item_preview',
  'workspace_status', 'document_inspect', 'index_search', 'resource_references', 'project_files',
  'project_diff', 'project_read', 'project_search', 'project_image', 'attachment_read',
  'runtime_inspect','project_validate', 'package_inspect', 'script_check', 'script_platform', 'script_api', 'script_lsp', 'script_preview',
  'texture_preview', 'ui_preview', 'resource_delete_preview', 'resource_move_preview', 'molang_api',
  'molang_check', 'content_preview', 'translation_preview', 'subpack_copy_preview', 'worldgen_preview', 'block_preview', 'document_preview',
  'update_plan', 'task_list', 'terminal_status', 'spawn_agent', 'agent_status',
]);
const observations = new Set(readOperations);
const effects=new Map<string,Access>([
  ['stack_apply','draft'],['stack_change','draft'],['item_edit','draft'],['document_edit','draft'],['block_edit','draft'],['worldgen_edit','draft'],
  ['item_save','save'],['document_save','save'],['item_create','create'],['texture_import','import'],
  ['resource_delete','delete'],['project_export','export'],['item_undo_create','undoCreate'],
  ['package_import','import'],
  ['external_item','mcp'],
  ...batchTools.map(name=>[name,'batch'] as const)
]);
export function nativeMutation(name:string) {
  const access=effects.get(name);
  return !!access && name!=='package_import' && !['network','command','mcp','export','external'].includes(access);
}

function claims(grants:BedrockGrants): Record<string,Json> {
  if (grants.worldExport!==undefined) check(typeof grants.worldExport==='boolean' &&
    (!grants.worldExport || !grants.editorPacks?.length),'denied');
  if (grants.editorPacks) check(grants.editorPacks.every(p=>p==='BP' || p==='RP'),'denied');
  if (grants.projectItem !== undefined)
    check((grants.permission==='onDemand' || grants.permission==='autoReview' || grants.permission === 'full') && typeof grants.projectItem === 'function', 'denied');
  check(grants.draft===undefined||typeof grants.draft==='boolean','denied');
  const targets = grants.draftTargets;
  if (grants.saveTarget !== undefined) check(targets?.includes(grants.saveTarget),'denied');
  if (targets !== undefined) {
    check(Array.isArray(targets) && targets.length <= 512, 'denied');
    for (const value of targets) {
      check(
        typeof value === 'string' && value.length > 0 && value.length <= 256 && !/[\x00-\x1f\x7f]/u.test(value),
        'denied'
      );
      noSecrets(value);
    }
  }
  const stock=grants.stockItems;
  if(stock?.length)check(Array.isArray(stock)&&stock.length<=512&&stock.every(
    path=>typeof path==='string'&&path.length<=256),'denied');
  return {
    ...(grants.editorPacks ? {editorPacks:grants.editorPacks} : {}),
    ...(grants.roots ? {roots:[grants.roots.bp??null,grants.roots.rp??null]} : {}),
    ...(grants.worldExport ? {worldExport:true} : {}),
    ...(grants.projectItem ? { projectItems:true } : {}),
    draft: !!grants.draft,
    draftTargets: targets === undefined ? null : [...new Set(targets)].sort(),
    ...(grants.saveTarget ? { saveTarget:grants.saveTarget } : {}),
    ...(grants.createItem ? { createItem:true } : {}),
    ...(grants.stockItems?.length ? { stockItems:[...new Set(grants.stockItems)].sort() } : {}),
    ...(grants.importTexture ? { importTexture:true } : {}),
    ...(grants.importPackages?.length?{importPackages:grants.importPackages}:{}),
    ...(grants.undoCreation ? { undoCreation:grants.undoCreation } : {}),
  };
}

function allows(grants:BedrockGrants,actor:string,access:Access,tool:string) {
  if (access==='delete' || tool==='resource_delete')
    return grants.permission!=='readOnly' && access==='delete' && tool==='resource_delete' &&
      actor==='editor' && !!grants.editorPacks?.length;
  if (access==='export') return tool==='project_export' && actor==='editor' &&
    (!!grants.editorPacks?.length || grants.worldExport===true);
  if (access === 'batch' || tool==='worldgen_edit' || tool==='block_edit' || tool==='document_edit' || tool==='document_save')
    return !!grants.editorPacks?.length && actor==='editor' &&
      (access==='batch' ? batchTools.includes(tool) : access==='draft' && (tool==='document_edit'||tool==='worldgen_edit'||tool==='block_edit') ||
        access==='save' && tool==='document_save');
  if (access === 'draft') return grants.draft === true &&
    (grants.draftTargets?.length !== 0 || !!grants.projectItem);
  if (access === 'create') return tool === 'item_create' && grants.createItem === true;
  if (access === 'import') return tool==='package_import'
    ? actor==='editor' && !!grants.importPackages?.length
    : tool === 'texture_import' && grants.importTexture === true;
  if (access === 'save') return tool === 'item_save' && !!(grants.saveTarget || grants.projectItem);
  if (access === 'undoCreate') return tool === 'item_undo_create' && !!grants.undoCreation;
  return false;
}

function checkTarget(grants:BedrockGrants,actor:string,req:ApprovalRequest) {
  if(req.tool.startsWith('artwork_')){
    const d=req.details,{rp,bp}=grants.roots??{};
    const hash=(v:unknown)=>typeof v==='string'&&/^[a-f0-9]{64}$/.test(v);
    check(req.capability==='batch'&&actor==='editor'&&grants.editorPacks?.includes('RP')&&rp!==undefined&&
      req.target==='artwork'&&object(d)&&d.changed===true&&req.tool==='artwork_'+d.action&&hash(d.fingerprint)&&
      (d.placement===undefined || (d.action==='import'||d.action==='sync') && object(d.placement) &&
        typeof d.placement.virtualFolder==='string' && d.placement.virtualFolder.length<=256 &&
        typeof d.placement.folderId==='string' && /^[a-z0-9-]{0,64}$/.test(d.placement.folderId) &&
        (d.placement.treeHash===null||hash(d.placement.treeHash)) && (d.placement.nextTreeHash===null||hash(d.placement.nextTreeHash))) &&
      Array.isArray(d.files)&&(d.files.length>0||object(d.placement)&&d.placement.treeHash!==d.placement.nextTreeHash) &&
      d.files.length<=8&&d.files.every(f=>{
        if(!object(f)||typeof f.path!=='string'||!projectPath(f.path)||!hash(f.nextHash)||!(f.hash===null||hash(f.hash)))return false;
        if(bp!==undefined&&f.path.startsWith(bp)&&grants.editorPacks?.includes('BP')&&f.path===d.targetPath&&hash(f.hash)&&
          /^(items|blocks|entities)\/.+\.json$/i.test(f.path.slice(bp.length)))return true;
        return f.path.startsWith(rp)&&/^(?:textures\/(?:.+\.png|(?:item|terrain)_texture\.json)|(?:models|animations|entity)\/.+\.json)$/i.test(f.path.slice(rp.length));
      }),'denied');
    return;
  }
  if (req.tool==='resource_organize') {
    const d=req.details;
    const hash=(value:unknown)=>value===null || typeof value==='string' && /^[a-f0-9]{64}$/.test(value);
    check(req.capability==='batch' && actor==='editor' && grants.editorPacks?.length &&
      req.target==='library' && object(d) && typeof d.virtualFolder==='string' && d.virtualFolder.length<=256 &&
      typeof d.folderId==='string' && /^[a-z0-9-]{0,64}$/.test(d.folderId) &&
      hash(d.treeHash) && hash(d.nextTreeHash) && typeof d.changed==='boolean' &&
      Array.isArray(d.resources) && d.resources.length<=32 && d.resources.every(row=>
        object(row) && typeof row.path==='string' && projectPath(row.path)) &&
      Object.keys(d).every(k=>['virtualFolder','folderId','treeHash','nextTreeHash','resources','changed'].includes(k)),'denied');
    return;
  }
  if (req.capability==='export') {
    const details=req.details;
    if(req.target==='artifacts'){
      check(req.tool==='project_export' && grants.editorPacks?.length===2 && object(details) &&
        typeof details.directory==='string' && Array.isArray(details.files) &&
        details.files.length>0 && details.files.length<=4 && details.files.every(f=>object(f) &&
          typeof f.target==='string' && isItemTarget(f.target) && typeof f.name==='string' &&
          /^[a-z0-9_.-]+\.(jar|mcaddon)$/i.test(f.name) && typeof f.hash==='string' && /^[0-9a-f]{64}$/.test(f.hash) &&
          typeof f.bytes==='number' && f.bytes>0),'denied');
    } else if (grants.worldExport && object(details) && details.packId!==undefined) {
      const rows=details.contents,paired=details.output==='addon';
      check(validUUID(details.packId) && Array.isArray(rows) && rows.length===(paired?2:1) &&
        rows.every(p=>object(p) && validUUID(p.packId) && (p.role==='behavior'||p.role==='resource')) &&
        rows.some(p=>object(p) && p.packId===details.packId) &&
        (paired ? req.target==='mcaddon' && new Set(rows.map(p=>object(p)&&p.role)).size===2 &&
          new Set(rows.map(p=>object(p)&&String(p.packId).toLowerCase())).size===2 :
          req.target==='mcpack' && object(rows[0]) && rows[0].role===details.output),'denied');
    } else check(grants.worldExport
      ? ['mcworld','mctemplate','mcaddon'].includes(req.target) : req.target==='mcaddon' || req.target==='mcpack','denied');
  }
  if (req.capability==='delete') {
    const targets=object(req.details) && req.details.resources;
    const packs=object(req.details) && req.details.packs;
    if(packs!==undefined)check(Array.isArray(packs)&&packs.every(p=>
      (p==='BP'||p==='RP')&&grants.editorPacks?.includes(p)),'denied');
    check(Array.isArray(targets) && targets[0]===req.target && targets.every(resource=>
      typeof resource==='string' && deleteTarget(resource) &&
      grants.editorPacks?.some(side=>resource.startsWith(side+'/'))),'denied');
  }
  if(req.tool==='block_edit')check(/^BP\/blocks\/.+\.json$/i.test(req.target),'denied');
  if(req.tool==='worldgen_edit')check(/^BP\/dimensions\/.+\.json$/i.test(req.target),'denied');
  const documentTool=req.tool==='worldgen_edit'||req.tool==='block_edit'||req.tool==='document_edit' || req.tool==='document_save';
  const subpack=documentTool && req.target==='RP/manifest.json' && object(req.details) &&
    req.details.kind==='subpackManifest' && object(req.details.subpackEdit) &&
    ['add','update','unlink'].includes(String(req.details.subpackEdit.action)) && typeof req.details.subpackEdit.folder==='string';
  const packVersion=documentTool && /^(BP|RP)\/manifest\.json$/.test(req.target) && object(req.details) &&
    req.details.kind==='packVersion' && object(req.details.packEdit) && typeof req.details.packEdit.version==='string' &&
    (req.details.packEdit.action==='setVersion' || req.details.packEdit.action==='syncDependency' &&
      grants.editorPacks?.includes(req.target.startsWith('BP/')?'RP':'BP'));
  const rendering=documentTool && req.target==='RP/manifest.json' && object(req.details) &&
    req.details.kind==='renderManifest' && object(req.details.renderPbr) &&
    typeof req.details.renderPbr.enable==='boolean' && typeof req.details.renderPbr.raiseEngine==='boolean';
  if (documentTool || req.capability==='batch') {
    check(grants.editorPacks?.some(side=>req.target.startsWith(side+'/')) &&
      (documentTool ? rendering || packVersion || subpack || editable(req.target) : batchTarget(req.tool,req.target)), 'denied');
  }
  const indexed = !documentTool && (req.capability === 'draft' || req.capability === 'save') &&
    actor === 'editor' && grants.projectItem?.(req.target);
  if (!documentTool && req.capability === 'draft' && grants.draftTargets !== undefined)
    check(indexed || grants.draftTargets.includes(req.target), 'denied');
  if (!documentTool && req.capability === 'save') check(indexed || grants.saveTarget === req.target, 'denied');
  if (req.capability === 'undoCreate') check(req.target === grants.undoCreation,'denied');
  if (req.capability==='import' && req.tool==='package_import') {
    const d=req.details;
    check(object(d) && typeof d.name==='string' && publicName(d.name) && req.target==='Project/'+d.name &&
      object(d.entry) && ['behavior','resource','addon','world'].includes(String(d.entry.role)) &&
      typeof d.hash==='string' && /^[a-f0-9]{64}$/.test(d.hash) &&
      grants.importPackages?.some(g=>g.id===d.id && g.hash===d.hash),'denied');
  } else if (req.capability === 'import')
    check(actor==='editor' && /^RP\/textures\/(?:items|blocks|entity|particle|models|environment|ui)\/[a-z0-9_][a-z0-9_.-]{0,95}\.(?:png|tga)$/.test(req.target)
      && !req.target.includes('..'),'denied');
  if (req.capability === 'create' || req.capability === 'undoCreate') {
    const stock=req.capability==='undoCreate' && grants.stockItems?.includes(req.target) ||
      object(req.details) && req.details.overrideItem===true;
    check(!req.target.includes('..') && (stock
      ? grants.stockItems?.includes(req.target) && /^BP\/items\/[a-zA-Z0-9_][a-zA-Z0-9_.-]{0,95}\.json$/.test(req.target)
      : /^BP\/items\/[a-z0-9_][a-z0-9_.-]{0,95}\.json$/.test(req.target)),'denied');
  }
}

function checkFiles({tool,target}:ApprovalRequest,d:Dict,grants:BedrockGrants) {
  const roots=grants.roots;
  const physical=(resource:string)=>{
    check(projectPath(resource) && /^(BP|RP)\//.test(resource),'denied');
    check(!grants.editorPacks || grants.editorPacks.includes(resource.startsWith('BP/')?'BP':'RP'),'denied');
    const root=roots ? (resource.startsWith('BP/')?roots.bp:roots.rp) : resource.slice(0,3);
    check(root!==undefined,'denied');
    return root+resource.slice(3);
  };
  const path=physical(target);
  if (d.path!==undefined && !tool.startsWith('stack_')) check(d.path===path,'denied');
  if (d.resource!==undefined) check(d.resource===target,'denied');
  if (tool==='translation_edit' && target.endsWith('/texts/languages.json')) {
    const prefix=path.slice(0,-'languages.json'.length);
    const hash=(v:unknown)=>typeof v==='string' && /^[0-9a-f]{64}$/.test(v);
    check(d.kind==='languageSync' && d.pack===target.slice(0,2).toLowerCase() && hash(d.stamp) &&
      (d.action==='sync'||d.action==='undoSync'||d.action==='redoSync') && Array.isArray(d.files) && d.files.length>0,'denied');
    for (const f of d.files) {
      check(object(f) && typeof f.path==='string' && f.path.startsWith(prefix) &&
        /^(?:[a-z]{2,3}_[A-Z]{2}\.lang|languages\.json)$/.test(f.path.slice(prefix.length)),'denied');
      if (f.remove===true) check(d.action==='undoSync' && d.remove===true && hash(f.hash) && f.nextHash===null,'denied');
      else check(hash(f.nextHash) && (f.hash===null || f.path===path && hash(f.hash)) &&
        (f.path===path || f.bytes===0),'denied');
    }
    return;
  }
  if (tool==='subpack_copy') {
    const loc=subpackLocation(target,{rp:'RP/'});
    check(loc && !loc.unsafe && d.folder===loc.folder && d.source===physical(loc.base) && d.kind==='subpackOverride' &&
      Array.isArray(d.files) && d.files.length===1,'denied');
    const f=d.files[0];
    check(object(f) && f.path===path && f.created===true && f.hash===null && typeof f.nextHash==='string' &&
      /^[0-9a-f]{64}$/.test(f.nextHash),'denied');
    return;
  }
  if (tool==='resource_move') {
    const pairs=d.moves;
    check(Array.isArray(pairs) && pairs.length>0 && pairs.length<=16 && Array.isArray(d.files) && d.files.length<=64,'denied');
    const hash=(v:unknown)=>typeof v==='string' && /^[0-9a-f]{64}$/.test(v);
    const before=new Set<string>(),after=new Set<string>();
    for (const pair of pairs) {
      check(object(pair) && typeof pair.from==='string' && typeof pair.to==='string' &&
        movePair(pair.from,pair.to) &&
        pair.path===physical(pair.from) && pair.destination===physical(pair.to),'denied');
      before.add(pair.path);
      after.add(pair.destination);
    }
    check(before.size===pairs.length && after.size===pairs.length && object(pairs[0]) && pairs[0].from===target && before.has(path) &&
      ![...before].some(p=>after.has(p)),'denied');
    const touched=new Set<string>();
    for (const f of d.files) {
      check(object(f) && typeof f.path==='string' && !touched.has(f.path),'denied');
      touched.add(f.path);
      if (before.has(f.path)) check(hash(f.hash) && f.nextHash===null,'denied');
      else if (after.has(f.path)) check(f.hash===null && hash(f.nextHash),'denied');
      else if (/^lattice\/(?:folders|imports|texture-bindings)\.json$/.test(f.path)) {
        check(hash(f.hash) && (hash(f.nextHash) || f.nextHash===null),'denied');
      } else {
        const p=f.path;
        check(projectPath(p) && hash(f.hash) && hash(f.nextHash) &&
          (['BP','RP'] as const).some(side=>{
            const root=roots?(side==='BP'?roots.bp:roots.rp):side+'/';
            return root!==undefined && p.startsWith(root) && (!grants.editorPacks||grants.editorPacks.includes(side));
          }),'denied');
      }
    }
    check([...before,...after].every(p=>touched.has(p)),'denied');
    return;
  }
  const belongs=(p:string,side:'BP'|'RP')=>{
    if (grants.editorPacks && !grants.editorPacks.includes(side)) return false;
    const dir=roots ? (side==='BP'?roots.bp:roots.rp) : side+'/';
    if (dir===undefined || !p.startsWith(dir)) return false;
    const name=p.slice(dir.length);
    const logical=side+'/'+name;
    if (tool==='script_create' || tool==='script_configure')
      return side==='BP' && (name==='manifest.json'||tool==='script_create' && logical.startsWith('BP/scripts/') && editable(logical));
    if (/^texts\/(?:[a-z]{2,3}_[A-Z]{2}\.lang|languages\.json)$/.test(name))
      return tool==='translation_edit' || tool==='content_create';
    return tool==='content_create' && !logical.startsWith('RP/subpacks/') && (editable(logical) && !logical.startsWith('BP/scripts/') ||
      side==='RP' && /^textures\/.+\.png$/.test(name));
  };
  if (d.files!==undefined) {
    check(Array.isArray(d.files) && d.files.length>0 && d.files.every(f=>object(f) &&
      typeof f.path==='string' && projectPath(f.path) && typeof f.nextHash==='string' &&
      (belongs(f.path,'BP') || belongs(f.path,'RP'))),'denied');
  }
  if (d.companions!==undefined) {
    check(Array.isArray(d.companions) && d.companions.every(f=>object(f) && typeof f.path==='string' &&
      (!grants.editorPacks || grants.editorPacks.includes('RP')) &&
      (f.path==='lattice/texture-bindings.json' || f.path===physical('RP/textures/item_texture.json') ||
        tool==='texture_register' && f.path===physical('RP/textures/terrain_texture.json'))),'denied');
  }
  if (object(d.binding)) {
    const rp=roots?roots.rp:'RP/';
    check((!grants.editorPacks || grants.editorPacks.includes('RP')) && rp!==undefined && typeof d.binding.path==='string' && projectPath(d.binding.path) &&
      d.binding.path.startsWith(rp+'textures/') && /\.(png|tga)$/.test(d.binding.path),'denied');
  }
}

function validateOperation(grants:BedrockGrants,req:ApprovalRequest) {
  const {capability,tool,target,details:d}=req;
  if (capability==='mcp') {
    if (tool==='external_item') check(object(d) && d.name==='item_read' && object(d.arguments) &&
      typeof d.arguments.resource==='string' && resourceKind(d.arguments.resource)==='item','denied');
    return;
  }
  if (tool==='package_import' || !effects.has(tool) || !['draft','batch','create','import','save'].includes(capability)) return;
  check(object(d),'denied');
  if (tool==='resource_organize'||tool.startsWith('artwork_')) return;
  checkFiles(req,d,grants);
  if (d.save===true && tool==='item_edit')
    check(grants.saveTarget===target || grants.projectItem?.(target),'denied');
}

// Capture the exact host-issued paths, roles and attachment digests. The live
// item resolver is deliberately the only non-serializable part of the scope.
type BindingGrants = Omit<HostGrants,'project'> & BedrockGrants;
function bind(input:BindingGrants):HostGrants {
  const {read,externalRoot,assetRoot,assetRequest,localTools,permission,tools,mcp,endpoints,history,projectItem,...rest}=input;
  const grants:BedrockGrants={...structuredClone(rest),permission,projectItem};
  const project:ProjectPermit={
    permission,
    binding:Object.freeze(claims(grants)),
    effect:name=>effects.get(name) ?? (observations.has(name) ? 'read' : undefined),
    changesProject:nativeMutation,
    allows:(actor,access,name)=>allows(grants,actor,access,name),
    check:(actor,request)=>{
      if(request.tool==='texture_import'&&object(request.details)&&request.details.externalGrant!==undefined){
        const d=request.details;
        if(assetRoot)check(permission==='full'&&d.externalGrant===assetRoot,'denied');
        else check(permission!=='readOnly'&&!!assetRequest&&d.externalRequest===assetRequest&&
          typeof d.externalDirectory==='string'&&typeof d.externalIdentity==='string'&&
          d.externalGrant===digest(JSON.stringify([assetRequest,request.task,d.externalDirectory,d.externalIdentity,'task-assets-reviewed-v1'])),'denied');
      }
      checkTarget(grants,actor,request);
      validateOperation(grants,request);
    },
  };
  return {read,externalRoot,assetRoot,assetRequest,localTools,permission,tools,mcp,endpoints,history,project:Object.freeze(project)};
}

export class Authority extends CoreAuthority {
  constructor(identity:Identity, grants:BindingGrants, reviewer?:Reviewer, generation?:string) {
    super(identity,bind(grants),reviewer,generation);
  }
  override replace(identity:Identity,grants:BindingGrants) {
    super.replace(identity,bind(grants));
  }
}
