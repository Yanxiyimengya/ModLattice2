import {miningField,miningSeconds,otherMiningField} from '../blocks/mining';
import {modernMaterial,validAmbient} from '../blocks/renderMethods';
import { finite, isObject as object, read as readField, record as fields, text as stringField } from '../../../serialization/values';
import { itemFindings } from '../items/diagnostics';
import { inspectEntity } from '../entities/diagnostics';
import { controllerFindings } from '../controllers/diagnostics';
import { motionEvidence } from '../animation/classify';
import { isController } from './resources';
import { msg, type Message } from '../../../i18n';
import { DocumentFailure } from './report';
import { capability, componentDecision, componentId, formats, ruleFor } from './bedrock';
import { checkVersion, context, engineDecision, platformIssue, targetContext, type Decision, type TargetLike } from './target';
import { boxFits, boxHeight } from './boxes';
import {traitFindings} from '../blocks/traits';
import {checkShapeReferences} from '../blocks/shapes';
import {legacyFullBlock} from '../blocks/materials';
import {Check} from '../native/check';
import { resolveModules } from './modules';
import {stackData} from './stackEvidence';
import { stackDecision,vanillaDecision } from './vanilla';
import { classifyNative, isNative } from '../native/registry';
import { nativeFindings } from '../native/diagnostics';
import { renderingInfo } from '../native/renderManifest';
import { manifestFindings } from '../native/manifest';
import { geometryRecords } from '../native/geometry';
import { particleIssues } from '../particles/diagnostics';
import {oldItem,stockComponent,stockFindings,stockFormat,stockItem} from '../items/overrides';

type Path = (number|string)[];
type Data = Record<string,unknown>;
export interface Finding {
  path: Path;
  message: Message;
  code: 'component-version'|'script-version'|'format'|'engine'|'vanilla'|'experiment'|'unverified'|'controller'|'entity'|'native';
  level:'warning'|'error';
}
export function assertCompatible(findings: Finding[]) {
  const issue = findings.find(i=>i.level==='error');
  if (issue) throw new DocumentFailure(msg('errors.file',{path:issue.path.join('.') || issue.code,reason:issue.message}),findings);
}

// Interprets only known native locations. Opaque extensions and arbitrary strings are never walked as IDs.
export function inspectNative(kind:string, source:unknown, input:TargetLike, engine?:string, path?:string, blocks?:import('./blockStates').StateSource): Finding[] {
  const doc=fields(source);
  const ctx = context(input,stringField(doc.format_version));
  const findings:Finding[] = [];
  function add(path:Path,message:Message,code:Finding['code'],warning=false) {
    findings.push({path,message,code,level:warning?'warning':'error'});
  }
  function decision(path:Path, result:Decision, code:Finding['code']='component-version') {
    if (!result.reason) return;
    const unknown = result.status === 'unknown';
    add(path,result.reason,unknown ? 'unverified' : result.status==='experimental' ? 'experiment' : code,result.allowed || unknown);
  }
  const bad = platformIssue(ctx);
  if (bad) { add([],bad,'format'); return findings; }
  if (!targetContext(ctx).known) {
    add([],msg('compatibility.unknown',{name:kind,version:ctx.version}),'unverified',true);
    return findings;
  }
  if (isNative(kind)) return nativeFindings(kind,source,ctx,path,blocks,engine);
  if (kind==='particle') return particleIssues(doc,ctx.version).map(issue=>({
    path:issue.path,message:issue.message,level:issue.severity,code:issue.path[0]==='format_version'?'format':'native'
  }));
  if (kind==='manifest') {
    if (doc?.format_version !== formats.manifest && Array.isArray(doc?.modules) &&
        doc.modules.some((m:unknown)=>['data','script','resources','world_template'].includes(stringField(readField(m,'type'))??'')))
      add(['format_version'],msg('compatibility.manifest',{value:String(doc?.format_version ?? '—')}),'format');
    const field = Array.isArray(doc?.modules) && doc.modules.some((m:unknown)=>readField(m,'type')==='world_template') ? 'base_game_version' : 'min_engine_version';
    if (field==='base_game_version' && readField(doc,'header',field)==='*')
      add(['header',field],msg('native.worldWildcard'),'engine',true);
    else decision(['header',field],engineDecision(ctx,readField(doc,'header',field)),'engine');
    if (doc?.capabilities!==undefined && (!Array.isArray(doc.capabilities) ||
        doc.capabilities.some((c:unknown)=>typeof c!=='string' || !c) || new Set(doc.capabilities).size!==doc.capabilities.length))
      add(['capabilities'],msg('native.capabilityShape'),'native');
    if (Array.isArray(doc?.modules) && doc.modules.some((m:unknown)=>readField(m,'type')==='resources')) {
      const info=renderingInfo(doc,ctx,'','');
      if (info.pbr && info.needsEngine) add(['header','min_engine_version'],msg('native.legacyPbr'),'engine',true);
    }
    for (const i of resolveModules(ctx,doc?.dependencies).issues)
      add(['dependencies',i.index,i.field],i.reason,'script-version',i.warning);
    findings.push(...manifestFindings(doc));
    return findings;
  }
  function item(id:unknown,path:Path,row:Data) {
    if (typeof id !== 'string' || (id.includes(':') && !id.startsWith('minecraft:'))) return;
    const result = kind==='loot' || kind==='trade' ? stackDecision(ctx,id,kind,stackData(row)) : vanillaDecision(ctx,id);
    decision(path,result,'vanilla');
  }
  function list(raw:unknown,path:Path, fn:(value:Data,path:Path)=>void) {
    if (Array.isArray(raw)) raw.forEach((v,i)=>{ if (object(v)) fn(v,[...path,i]); });
  }
  function functions(data:Data,path:Path) {
    list(data.functions,[...path,'functions'],(v,p)=>{
      if (v.function==='set_ominous_bottle_amplifier')
        decision([...p,'function'],capability({...ctx,format:undefined},'trade.'+v.function));
    });
  }
  function offer(v:Data,p:Path) {
    if (typeof v.item === 'string') item(v.item,[...p,'item'],v);
    functions(v,p);
    list(v.choice,[...p,'choice'],offer);
  }
  function trades(v:Data,p:Path) {
    list(v.trades,[...p,'trades'],(trade,at)=>{
      for (const side of ['wants','gives']) list(trade[side],[...at,side],offer);
    });
  }
  function lootEntry(v:Data,p:Path) {
    if (v.type==='item') item(v.name,[...p,'name'],v);
    functions(v,p);
    list(v.children,[...p,'children'],lootEntry);
    list(v.pools,[...p,'pools'],pool);
  }
  function pool(v:Data,p:Path) {
    list(v.entries,[...p,'entries'],lootEntry);
    functions(v,p);
  }
  if (kind==='trade') list(doc?.tiers,['tiers'],(v,p)=>{
    trades(v,p);
    list(v.groups,[...p,'groups'],trades);
  });
  if (kind==='loot') list(doc?.pools,['pools'],pool);
  if (kind==='animation' || kind==='behaviorAnimation' || isController(kind)) {
    if (object(doc?.animations) && object(doc?.animation_controllers)) {
      add([],msg('assets.mixedMotion'),'controller');
      return findings;
    }
    if (kind!=='animation') return controllerFindings(kind,doc,ctx,engine);
    const {bp} = motionEvidence(doc,false);
    if (bp) add(bp,msg('ac.side',{field:'timeline',pack:'RP'}),'controller');
  }
  const subject = ['item','block','entity'].includes(kind);
  const itemId=kind==='item'?readField(doc?.['minecraft:item'],'description','identifier'):undefined;
  const vanilla=typeof itemId==='string' && itemId.startsWith('minecraft:');
  const sample=vanilla?stockItem(ctx,itemId):undefined;
  const override=stockFormat(sample,ctx.format);
  if (vanilla && !sample) {
    add(['minecraft:item','description','identifier'],msg('native.overrideMissing',{id:itemId,version:ctx.version}),'vanilla');
    return findings;
  }
  if (vanilla && sample?.format==='1.10' && !override) {
    add(['format_version'],msg('native.overrideVersion',{id:itemId,format:sample.format}),'format');
    return findings;
  }
  if (subject || (['animation','model','trade','appearance'].includes(kind) && doc?.format_version !== undefined)) {
    const short=override && oldItem(override) || kind==='appearance' && ctx.format==='1.10' &&
      (object(doc.render_controllers)||object(doc['minecraft:attachable']));
    const format=short && ctx.format?.split('.').length===2?ctx.format+'.0':ctx.format;
    const version = checkVersion(format,ctx.version);
    if (version) { add(['format_version'],version,'format'); return findings; }
  }
  function meshFindings(model:Data,path:Path) {
    if (!Array.isArray(model.bones)) return;
    model.bones.forEach((bone:unknown,i:number)=>{
      if (!object(bone) || bone.texture_meshes===undefined) return;
      const field=[...path,'bones',i,'texture_meshes'];
      if (!Array.isArray(bone.texture_meshes)) {add(field,msg('native.meshAlias'),'format');return;}
      bone.texture_meshes.forEach((mesh:unknown,j:number)=>{
        if (!object(mesh) || typeof mesh.texture!=='string' || !mesh.texture.trim() ||
            mesh.use_pixel_depth!==undefined && typeof mesh.use_pixel_depth!=='boolean' ||
            ['scale','local_pivot','position','rotation'].some(k=>mesh[k]!==undefined &&
              (!Array.isArray(mesh[k]) || mesh[k].length!==3 || !mesh[k].every(Number.isFinite))))
          add([...field,j],msg('native.meshAlias'),'format');
      });
    });
  }
  if (kind==='model' && Object.keys(doc??{}).some(key=>key.startsWith('geometry.'))) {
    try {
      for (const {body:g,key,base,id} of geometryRecords(doc)) if (key) {
        if (!base && !Array.isArray(g.bones)) add([key,'bones'],msg('native.geometryAbsent'),'format');
        if (base===id) add([key],msg('native.geometryLoop',{id}),'format');
        meshFindings(g,[key]);
        for (const axis of ['texturewidth','textureheight']) if (g[axis]!==undefined && (typeof g[axis]!=='number' || !Number.isInteger(g[axis]) || g[axis]<=0))
          add([key,axis],msg('native.geometryDimensions'),'format');
      }
    } catch {add([],msg('errors.geometryArray'),'format');}
  }
  if (kind==='model') list(doc?.['minecraft:geometry'],['minecraft:geometry'],(geometry,g)=>{
    meshFindings(geometry,g);
    list(geometry.bones,[...g,'bones'],(bone,b)=>list(bone.cubes,[...b,'cubes'],(cube,c)=>{
      if (object(cube.uv)) for (const [face,uv] of Object.entries(cube.uv)) {
        if (object(uv) && uv.uv_rotation!==undefined) field([...c,'uv',face,'uv_rotation'],'geometry.uv_rotation');
      }
    }));
  });
  if(kind==='entity'||(kind==='appearance'&&(doc?.['minecraft:client_entity']||doc?.['minecraft:spawn_rules'])))
    findings.push(...inspectEntity(doc,ctx).findings);
  if (!subject) return findings;
  const root = 'minecraft:'+kind, body = doc?.[root];
  if (!object(body)) {
    add([root],msg('errors.identifierMissing'),'format');
    return findings;
  }
  if (kind==='item') {
    if (body.components!==undefined && !object(body.components))
      add([root,'components'],msg('inspector.invalidItem'),'format');
    else {
      const components=body.components??{};
      if (override) findings.push(...stockFindings(override,components,ctx));
      if (!override || !oldItem(override)) for (const finding of itemFindings(components,ctx)) {
        const key=String(finding.path[0]);
        // Only the component structure on this exact vanilla definition can
        // predate the documented format floor. Keep value and experiment checks.
        if (override && typeof finding.message!=='string' && finding.message.key==='compatibility.format' &&
            stockComponent(override,key,components[key])) continue;
        findings.push({...finding,path:[root,'components',...finding.path]});
      }
    }
    return findings;
  }
  function field(path:Path,id:string) { decision(path,capability(ctx,id)); }
  function appearance(geo:unknown, materials:unknown, path:Path, nested=false) {
    if (geo===legacyFullBlock || readField(geo,'identifier')===legacyFullBlock)
      field([...path,nested?'geometry':'minecraft:geometry',...object(geo)?['identifier']:[]],'block.full_block_v1');
    if (readField(geo,'uv_lock') !== undefined) field([...path,nested?'geometry':'minecraft:geometry','uv_lock'],'block.geometry.uv_lock');
    if (object(materials)) for (const [name,m] of Object.entries(materials)) {
      const at=[...path,nested?'material_instances':'minecraft:material_instances',name];
      for (const f of ['tint_method','isotropic'])
        if (readField(m,f) !== undefined) field([...at,f],'block.material_instances.'+f);
      const ao=readField(m,'ambient_occlusion');
      if (ao!==undefined && !validAmbient(ctx,ao))
        add([...at,'ambient_occlusion'],msg('blocks.invalidAmbient'),'component-version');
    }
  }
  function components(data:unknown,path:Path) {
    if (!object(data)) return;
    for (const [key,value] of Object.entries(data)) {
      if (!key.startsWith('minecraft:')) continue;
      const id = componentId(kind,key), at = [...path,key];
      const result = componentDecision(ctx,ctx.format!,kind,key);
      decision(at,result);
      if (object(value)) for (const f of Object.keys(value)) {
        if (f!=='extended' && id!=='block.geometry' && id!=='block.material_instances' && ruleFor(id+'.'+f)) field([...at,f],id+'.'+f);
      }
      if(id==='block.destructible_by_mining'&&typeof value!=='boolean'){
        const field=miningField(ctx.format);
        if(miningSeconds(readField(value,field),ctx.format)===undefined||
            readField(value,otherMiningField(ctx.format))!==undefined)
          add([...at,field],msg('blocks.invalidMining',{field}),'component-version');
        list(readField(value,'item_specific_speeds'),[...at,'item_specific_speeds'],(v,p)=>item(v.item,[...p,'item'],v));
      }
      if (id==='block.sound' && (!object(value) || value.sound!==undefined &&
          (typeof value.sound!=='string' || value.sound.length>256)))
        add([...at,'sound'],msg('native.blockSoundForm'),'native');
      if (id==='block.collision_box' && typeof value==='string') continue;
      if ((id==='block.collision_box' || id==='block.selection_box') && typeof value!=='boolean') {
        const collision=id==='block.collision_box';
        const corners=collision && (Array.isArray(value)?value:[value]).some(v=>object(v) && ('min' in v || 'max' in v));
        const extended = collision && (Array.isArray(value) || (finite(readField(value,'origin',1)) ?? 0)+(finite(readField(value,'size',1)) ?? 16)>16 ||
          corners && (finite(readField(value,'max',1))??24)>16);
        const height = boxHeight(ctx,key);
        if (extended) field(at,'block.collision_box.extended');
        if (!extended || height===24) {
          const boxes = id==='block.collision_box' && Array.isArray(value) ? value : [value];
          if (boxes.length>16) add(at,msg('native.collisionCount'),'native');
          if (!boxes.length || boxes.some(v=>!boxFits(v,height,collision)))
            add(at,msg('compatibility.bounds',{height}),'component-version');
          else if (corners) add(at,msg('native.inlineCorners'),'unverified',true);
        }
      }
      if (id==='block.item_visual') appearance(readField(value,'geometry'),readField(value,'material_instances'),at,true);
    }
    if (kind==='block') {
      const geo = 'minecraft:geometry', mat = 'minecraft:material_instances';
      const shapes=new Check(ctx);
      checkShapeReferences(shapes,data,path);
      findings.push(...shapes.findings);
      if (readField(data[geo],'culling')!==undefined) field([...path,geo,'culling'],'block.geometry.culling');
      appearance(data[geo],data[mat],path);
      if (capability(ctx,'block.pair').allowed && (geo in data || mat in data)) {
        const base = fields(readField(body,'components'));
        if ((data[geo] ?? base[geo])===undefined || (data[mat] ?? base[mat])===undefined)
          add(path,msg('blocks.pair',{version:ruleFor('block.pair')!.format!}),'component-version');
      }
    }
  }
  components(body.components,[root,'components']);
  if (kind==='entity' && object(body.component_groups)) for (const [group,values] of Object.entries(body.component_groups))
    components(values,[root,'component_groups',group]);
  if (kind==='block') {
    if (readField(body.description,'internal_vanilla_data')!==undefined)
      add([root,'description','internal_vanilla_data'],msg('native.internalBlock'),'native');
    findings.push(...traitFindings(body,ctx));
    list(body.permutations,[root,'permutations'],(v,p)=>components(v.components,[...p,'components']));
    for (const [key,feature] of [['minecraft:connection','connection'],['minecraft:placement_direction','placement']])
      if (readField(body.description,'traits',key)!==undefined) field([root,'description','traits',key],'block.'+feature);
  }
  return findings;
}

const kinds:Record<string,string> = {items:'item',blocks:'block',entities:'entity',loot_tables:'loot',trading:'trade',
  recipes:'recipe',particles:'particle',animations:'animation',models:'model',attachables:'appearance',
  entity:'appearance',spawn_rules:'appearance',animation_controllers:'controller',render_controllers:'appearance'};
export function nativeKind(relative:string, behavior = false) {
  if (relative.toLowerCase()==='manifest.json') return 'manifest';
  const native=classifyNative(relative,behavior?'bp':'rp');
  if (native) return native;
  const folder = relative.split('/')[0].toLowerCase();
  if (behavior && /\.jsonc?$/i.test(relative)) {
    if (folder === 'animation_controllers') return 'behaviorController';
    if (folder === 'animations') return 'behaviorAnimation';
  }
  return /\.jsonc?$/i.test(relative) && Object.hasOwn(kinds,folder) ? kinds[folder] : undefined;
}
