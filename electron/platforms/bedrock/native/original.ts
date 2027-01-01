import { record } from '../../../serialization/values';
import {classifyMotion} from '../animation/classify';
import {documentJson,object,plugin,resourceDecision,resourceJson,validId,validTableStem,type Catalog,type Kind} from '../bedrock';
import {isMotion,type MotionKind} from '../compatibility/resources';
import {requireAllowed,type TargetLike} from '../compatibility/target';
import {failure} from '../../../i18n';
import {overrideDecision} from '../items/overrides';
import {geometryIdentifier,geometryIds} from './geometry';
import {featureKeys,nativeKinds,profile} from './registry';

// File roots are checked before considering paths or names. An item icon,
// recipe ingredient or embedded loot entry cannot become its own document.
const roots={
  'minecraft:item':'item','minecraft:block':'block','minecraft:entity':'entity',
  'minecraft:client_entity':'clientEntity','minecraft:spawn_rules':'spawnRules',
  'minecraft:attachable':'attachable','minecraft:geometry':'model',render_controllers:'renderController',
  pools:'loot',tiers:'trade',particle_effect:'particle',
} as const;
const parts={
  spawnRules:{pack:'bp',directory:'spawn_rules'},clientEntity:{pack:'rp',directory:'entity'},
  attachable:{pack:'rp',directory:'attachables'},renderController:{pack:'rp',directory:'render_controllers'},
} as const;
export type OriginalKind=typeof roots[keyof typeof roots]|'recipe'|MotionKind;
export type OriginalInput={kind:OriginalKind;source:string;stem:string;virtualParent?:string;displayName?:string};
export type OriginalInfo={
  kind:OriginalKind;pack:'bp'|'rp';directory:string;resource:Kind;names:string[];
  needsPack:boolean;format?:string;related:boolean;vanilla:boolean;
};
export function originalInfo(source:string,explicit?:OriginalKind,owners:Catalog['objects']=[]):OriginalInfo|undefined {
  if (typeof source!=='string') throw failure('errors.contentType');
  const doc=resourceJson(source);
  if (!object(doc)) return;
  if (explicit==='loot' && Object.keys(doc).length===0)
    return {kind:'loot',resource:'loot',directory:'loot_tables',pack:'bp',names:[],needsPack:false,related:false,vanilla:false};
  const found=Object.keys(roots).filter(key=>Object.hasOwn(doc,key));
  const recipes=Object.keys(doc).filter(key=>key.startsWith('minecraft:recipe_'));
  const legacy=Object.keys(doc).some(key=>key.startsWith('geometry.'));
  const motion=Object.hasOwn(doc,'animations')||Object.hasOwn(doc,'animation_controllers');
  const count=found.length+recipes.length+Number(motion)+Number(legacy);
  if (!count) return;
  if (count!==1 || featureKeys(doc).length || nativeKinds.some(k=>profile(k).root && Object.hasOwn(doc,profile(k).root!)))
    throw failure('native.importMixed');
  let names:string[]=[],needsPack=false,kind:OriginalKind;
  if (motion) {
    const result=classifyMotion(doc,isMotion(explicit)?explicit:undefined,undefined,owners);
    kind=result.kind;
    names=result.choices;
    needsPack=result.needsPack;
  } else {
    const key=recipes[0]??found[0];
    kind=legacy?'model':recipes.length?'recipe':roots[key as keyof typeof roots];
    if (kind==='model') {
      names=geometryIds(doc);
      if (!names.length || names.some(id=>!geometryIdentifier(id))) throw failure('assets.geometry');
    } else if (kind==='renderController') {
      const table=doc.render_controllers;
      if (!object(table) || !Object.keys(table).length || !Object.values(table).every(object)) throw failure('assets.geometry');
      names=Object.keys(table);
    } else if (kind==='loot'||kind==='trade') {
      if (!Array.isArray(doc[key])) throw failure('native.importError');
    } else {
      const desc=record(record(doc[key]).description),id=desc.identifier;
      if (typeof id!=='string' || !id.length || id.length>256) throw failure('errors.identifierMissing');
      if (kind==='attachable' && (!object(desc.geometry) || !object(desc.textures))) throw failure('assets.geometry');
      if (kind!=='recipe' && !validId(id) && !/^minecraft:[\w.-]+$/.test(id)) throw failure('errors.identifier');
      if (kind==='block' && id.startsWith('minecraft:')) throw failure('native.importBlock');
      names=[id];
    }
  }
  if (explicit!==undefined && kind!==explicit) throw failure('native.importMixed');
  if (new Set(names).size!==names.length || names.some(n=>!n.trim())) throw failure('errors.idTaken');
  const related=Object.hasOwn(parts,kind);
  const resource:Kind=related?'appearance':kind as Kind;
  const {pack,directory}=related?parts[kind as keyof typeof parts]:plugin(resource);
  return {kind,resource,directory,pack:pack!,related,names,needsPack,format:typeof doc.format_version==='string'?doc.format_version:undefined,
    vanilla:names.some(n=>n.startsWith('minecraft:'))};
}

export function originalFile(info:OriginalInfo,stem:string,target:TargetLike) {
  const stock=info.kind==='item' && info.vanilla && stem===info.names[0].slice(10);
  if (typeof stem!=='string'||stem.includes('..')||info.needsPack) throw failure('errors.assetName');
  // The shipped donkey controller includes a single space before .json.
  // Only the final component of this filename-based resource permits it.
  const checked=info.kind==='renderController' && stem.endsWith(' ')?stem.slice(0,-1):stock?stem.toLowerCase():stem;
  if (!validTableStem(checked)) throw failure('errors.assetName');
  requireAllowed(resourceDecision(target,info.resource));
  if (info.kind==='item' && info.vanilla) requireAllowed(overrideDecision(target,info.names[0]));
  return info.directory+'/'+stem+'.json';
}
export function originalLeaf(name:string,info:OriginalInfo) {
  if (info.kind==='item' && info.vanilla) return info.names[0].slice(10);
  const leaf=name.replace(/\.json$/i,'').toLowerCase();
  if (info.kind==='renderController' && /^[a-z0-9_][a-z0-9_.-]* $/.test(leaf)) return leaf;
  return leaf.replace(/[^\w.-]+/g,'_');
}
export function describeOriginal(input:OriginalInput,target:TargetLike,catalog:Catalog) {
  const info=originalInfo(input.source,input.kind,catalog.objects);
  if (!info || info.kind!==input.kind) throw failure('native.importError');
  const root=catalog.roots[info.pack];
  if (root===undefined || catalog.roots.world) throw failure('native.importConflict',{pack:info.pack.toUpperCase()});
  const local=originalFile(info,input.stem,target),relative=root+local;
  const value=documentJson(local,input.source);
  const wanted=new Set(info.names);
  for (const entry of catalog.objects) {
    if(entry.path.toLowerCase()===relative.toLowerCase()) throw failure('errors.nameTaken');
    if(entry.subpack || entry.kind!==info.resource) continue;
    const ids=info.kind==='clientEntity'||info.kind==='spawnRules'?
      entry.entityPart?.kind===(info.kind==='clientEntity'?'client':'spawn')?[entry.entityPart.id]:[]
      :info.kind==='renderController'?entry.renderIds??[]:info.kind==='attachable'?(entry.attachableId?[entry.attachableId]:[])
      :entry.geometry??entry.controllers??entry.animations??(entry.id?[entry.id]:[]);
    const match=ids.find(id=>wanted.has(id));
    if (match) throw failure('errors.duplicateId',{id:match});
  }
  if (Object.hasOwn(catalog.imports,relative)) throw failure('errors.importExists');
  return {info,local,relative,value};
}
