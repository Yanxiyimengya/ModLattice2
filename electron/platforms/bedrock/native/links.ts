import {terrainRefs,terrainKey,terrainIssue,type Terrain} from '../../../worldgen/terrain';
import { array as list, entries, isObject, read as readField, text } from '../../../serialization/values';
import type { Field, Registry } from '../references/graph';
import { rootKey, structureId, type NativeKind } from './registry';
import {treeReferences,treeRoot} from './treeProfiles';
import { uiLinks } from './interface';
import {poolChoices} from './jigsaw';
import {visualKinds,visualSlot} from './clientBiome';

export interface NativeLink {type:Registry; id:string; field:Field; key?:boolean; companion?:boolean; states?:unknown; multi?:'rotate'|'fixed'}
export const biomeId=(id:string)=>id.includes(':')?id:'minecraft:'+id;

export function memberships(doc:unknown):NativeLink[] {
  const field=['minecraft:biome','components','minecraft:tags','tags'];
  return list(field.reduce((v,k)=>readField(v,k),doc)).flatMap((id,i)=>
    typeof id==='string' && id?[{type:'biomeTag' as const,id,field:[...field,i]}]:[]);
}
export const filterGroups=['all_of','any_of','none_of','all','any','none','AND','OR','NOT'];
export function filterLinks(value:unknown,field:Field,includeEmpty=false):NativeLink[] {
  const links:NativeLink[]=[];
  function visit(v:unknown,p:Field) {
    if (Array.isArray(v)) v.forEach((entry,i)=>visit(entry,[...p,i]));
    else if (isObject(v) && v.test!==undefined) {
      // Preserve possible local dependencies from legacy namespaced filters
      // for deletion checks. Never resolve a documented type as a biome ID.
      const type=v.test==='is_biome'?(typeof v.value==='string' && v.value.includes(':')?'biome':'biomeType'):
        v.test==='has_biome_tag'?'biomeTag':undefined;
      if (type && typeof v.value==='string' && (v.value || includeEmpty))
        links.push({type,id:v.value,field:[...p,'value']});
    } else for (const k of filterGroups) if (readField(v,k)) visit(readField(v,k),[...p,k]);
  }
  visit(value,field);
  return links;
}
export function spawnFilters(doc:unknown,includeEmpty=false):NativeLink[] {
  const root='minecraft:spawn_rules',key='minecraft:biome_filter';
  return list(readField(doc,root,'conditions')).flatMap((v,i)=>filterLinks(readField(v,key),[root,'conditions',i,key],includeEmpty));
}

// Walk only fields with a known meaning. A tag, block state value, arbitrary
// string or Molang literal must not become a hard reference by coincidence.
export function nativeLinks(kind:NativeKind,doc:unknown,relative:string,includeEmpty=false):NativeLink[] {
  const result:NativeLink[]=[];
  const root=rootKey(kind,doc);
  const value=root?readField(doc,root):doc;
  if (!isObject(value) && !Array.isArray(value)) return result;
  const d=isObject(value)?value:{};
  if (kind==='uiScreen'||kind==='uiVariables'||kind==='uiDefs'||kind==='uiTexture') return uiLinks(kind,d,relative);
  const at:Field=root?[root]:[];
  function ref(type:Registry,id:unknown,path:Field,key=false,companion=false) {
    if (typeof id!=='string' || !id && !includeEmpty || (type==='templatePool' && id==='minecraft:empty')) return;
    result.push({type,id,field:[...at,...path],...(key?{key}:{}),...(companion?{companion}:{})});
  }
  function block(value:unknown,path:Field) {
    const first=result.length;
    if (typeof value==='string') ref('block',value,path);
    else if (Array.isArray(value)) value.forEach((b,i)=>Array.isArray(b)?block(b[0],[...path,i,0]):block(b,[...path,i]));
    else if (isObject(value) && typeof value.name==='string' && (value.name || includeEmpty)) {
      const link:NativeLink={type:'block',id:value.name,field:[...at,...path,'name']};
      if ((kind==='feature' || kind==='biome') && readField(value,'states')!==undefined) link.states=readField(value,'states');
      result.push(link);
    }
    else if (readField(value,'block')) block(readField(value,'block'),[...path,'block']);
    if (root==='minecraft:multi_block_feature' && path.length===1 && path[0]==='places_block' && result.length>first)
      result[first].multi=readField(d,'randomize_rotation')===true?'rotate':'fixed';
  }
  function filters(value:unknown,path:Field) {
    for (const link of filterLinks(value,path,includeEmpty)) ref(link.type,link.id,link.field);
  }
  function processor(v:unknown,path:Field) {
    if (readField(v,'delegate')) processor(readField(v,'delegate'),[...path,'delegate']);
    block(readField(v,'blocks'),[...path,'blocks']);
    list(readField(v,'rules')).forEach((r,i)=>{
      const p=[...path,'rules',i];
      for (const k of ['input_predicate','location_predicate']) for (const b of ['block','block_state'])
        block(readField(r,k,b),[...p,k,b]);
      block(readField(r,'output_state'),[...p,'output_state']);
      ref('loot',readField(r,'block_entity_modifier','loot_table'),[...p,'block_entity_modifier','loot_table']);
    });
  }
  switch(kind) {
    case 'featureRule':
      ref('feature',readField(d.description,'places_feature'),['description','places_feature']);
      filters(readField(d,'conditions','minecraft:biome_filter'),['conditions','minecraft:biome_filter']);
      break;
    case 'feature': {
      if (root===treeRoot) {
        treeReferences(d,block,(v,p)=>ref('feature',v,p));
        break;
      }
      for (const k of ['places_feature','scan_surface_feature','feature_to_snap','feature_to_place','vegetation_feature'])
        ref('feature',readField(d,k),[k]);
      list(d.features).forEach((v,i)=>Array.isArray(v)?ref('feature',v[0],['features',i,0]):ref('feature',v,['features',i]));
      list(d.conditional_features).forEach((v,i)=>ref('feature',readField(v,'places_feature'),['conditional_features',i,'places_feature']));
      list(d.feature_areas).forEach((v,i)=>ref('feature',readField(v,'feature'),['feature_areas',i,'feature']));
      ref('structure',d.structure_name,['structure_name']);
      for (const k of ['places_block','may_replace','can_place_on','can_place_sculk_patch_on','central_block','ore_block',
        'surface_block_type','subsurface_block_type','filler','inner_layer','alternate_inner_layer','middle_layer','outer_layer',
        'inner_placements','ground_block','replaceable_blocks','head_blocks','body_blocks','allowed_surface_blocks',
        'tip_block','frustum_block','middle_block','may_place_on','surface_block','fill_block',
        'base_block','may_grow_through','may_grow_on','fill_with','replace_air_with']) block(readField(d,k),[k]);
      list(d.replace_rules).forEach((r,i)=>{
        for (const k of ['places_block','may_replace']) block(readField(r,k),['replace_rules',i,k]);
      });
      for (const k of ['block_allowlist','block_whitelist'])
        block(readField(d.constraints,'block_intersection',k),['constraints','block_intersection',k]);
      for (const k of ['may_attach_to','may_not_attach_to']) for (const [face,allowed] of entries(readField(d,k)))
        if (/^(?:top|bottom|north|south|east|west|sides|all|diagonal)$/.test(face)) block(allowed,[k,face]);
      break;
    }
    case 'dimension': {
      const plan=d[terrainKey];
      if(plan&&!terrainIssue(plan,[-512,512]))for(const r of terrainRefs(plan as Terrain))
        ref(r.kind,r.id,[terrainKey,...r.path]);
      ref('biome',readField(d,'components','minecraft:default_biome','biome'),['components','minecraft:default_biome','biome']);
      break;
    }
    case 'biome': {
      const c=d.components;
      list(readField(c,'minecraft:replace_biomes','replacements')).forEach((r,i)=>list(readField(r,'targets')).forEach((t,j)=>
        ref('biome',t,['components','minecraft:replace_biomes','replacements',i,'targets',j])));
      for (const k of ['minecraft:surface_parameters','minecraft:surface_builder']) {
        const path=k.endsWith('builder')?[k,'builder']:[k];
        const val=path.length===2?readField(c,k,'builder'):readField(c,k);
        for (const [field,material] of entries(val)) if (field.endsWith('_material')) block(material,['components',...path,field]);
      }
      for (const [field,targets] of entries(readField(c,'minecraft:overworld_generation_rules'))) if (field.endsWith('_transformation')) {
        const p=['components','minecraft:overworld_generation_rules',field];
        if (typeof targets==='string') ref('biome',targets,p);
        else list(targets).forEach((v,i)=>ref('biome',readField(v,0),[...p,i,0]));
      }
      break;
    }
    case 'languageNames':
      list(value).forEach((pair,i)=>ref('locale',readField(pair,0),[i,0]));
      break;
    case 'blockCatalog':
      for (const [key,row] of entries(d)) if (key!=='format_version') ref('blockSound',readField(row,'sound'),[key,'sound']);
      break;
    case 'soundEvents':
      for (const [key,row] of entries(d.block_sounds)) {
        const p=['block_sounds',key];
        ref('blockSound',readField(row,'base'),[...p,'base']);
        for (const [name,event] of entries(readField(row,'events'))) {
          const path=[...p,'events',name];
          if (typeof event==='string') ref('sound',event,path);
          else ref('sound',readField(event,'sound'),[...path,'sound']);
        }
      }
      for (const [key,row] of entries(readField(d.individual_named_sounds,'sounds')))
        ref('sound',readField(row,'sound'),['individual_named_sounds','sounds',key,'sound']);
      break;
    case 'musicDefinitions':
      for (const [name,row] of entries(d)) ref('sound',readField(row,'event_name'),[name,'event_name']);
      break;
    case 'clientBiome': {
      ref('biome',readField(d.description,'identifier'),['description','identifier'],false,true);
      for (const type of visualKinds) {
        const {key,component}=visualSlot(type);
        ref(type,readField(d,'components',component,key),['components',component,key]);
      }
      ref('musicDefinitions',readField(d,'components','minecraft:biome_music','music_definition'),
        ['components','minecraft:biome_music','music_definition']);
      for (const [k,v] of entries(readField(d,'components','minecraft:ambient_sounds'))) {
        const p=['components','minecraft:ambient_sounds',k];
        if (!/^(underwater_)?(mood|loop|addition)$/.test(k)) continue;
        if (typeof v==='string') ref('namedSound',v,p); else ref('namedSound',readField(v,'asset'),[...p,'asset']);
      }
      break;
    }
    case 'biomeCatalog':
      for (const [id,b] of entries(d.biomes)) {
        if (id!=='default') ref('biome',id,['biomes',id],true,true);
        ref('fog',readField(b,'fog_identifier'),['biomes',id,'fog_identifier']);
      }
      break;
    case 'jigsaw':
      ref('templatePool',d.start_pool,['start_pool']);
      filters(d.biome_filters,['biome_filters']);
      for (const choice of poolChoices(d.pool_aliases,undefined,root,includeEmpty))
        ref('templatePool',choice.target,choice.field.slice(1));
      break;
    case 'structureSet':
      list(d.structures).forEach((s,i)=>ref('jigsaw',readField(s,'structure'),['structures',i,'structure']));
      break;
    case 'templatePool':
      ref('templatePool',d.fallback,['fallback']);
      list(d.elements).forEach((e,i)=>{
        const p=['elements',i,'element'];
        ref('structure',readField(e,'element','location'),[...p,'location']);
        ref('processorList',readField(e,'element','processors'),[...p,'processors']);
      });
      break;
    case 'processorList':
      list(d.processors).forEach((v,i)=>processor(v,['processors',i]));
      break;
    case 'structure':
      list(d.palette).forEach((v,i)=>block(v,['palette',i]));
      list(d.connectors).forEach((v,i)=>{
        ref('templatePool',readField(v,'target_pool'),['connectors',i,'target_pool']);
        if (typeof readField(v,'final_state')==='string' && /^[\w.-]+:[\w.-]+$/.test(text(readField(v,'final_state'))??''))
          ref('block',readField(v,'final_state'),['connectors',i,'final_state']);
      });
      list(d.actors).forEach((v,i)=>ref('entity',readField(v,'identifier'),['actors',i,'identifier']));
      list(d.blockEntities).forEach((v,i)=>list(readField(v,'container','stacks')).forEach((s,j)=>
        ref('stack',readField(s,'name'),['blockEntities',i,'container','stacks',j,'name'])));
      list(d.loot).forEach((v,i)=>ref('loot',v,['loot',i]));
      break;
    case 'tick':
      list(d.values).forEach((id,i)=>ref('function',id,['values',i]));
      break;
    case 'camera':
      ref('camera',d.inherit_from,['inherit_from']);
      ref('aimPreset',readField(d.aim_assist,'preset'),['aim_assist','preset']);
      break;
    case 'aimCategories':
      list(d.categories).forEach((v,i)=>{
        for (const group of ['entities','blocks']) for (const [name] of entries(readField(v,'priorities',group)))
          ref(group==='entities'?'entity':'block',name,['categories',i,'priorities',group,name],true);
      });
      break;
    case 'aimPreset':
      for (const k of ['default_item_settings','hand_settings']) ref('aimCategories',readField(d,k),[k]);
      for (const [key,value] of entries(d.item_settings)) {
        ref('item',key,['item_settings',key],true);
        ref('aimCategories',value,['item_settings',key]);
      }
      list(d.liquid_targeting_list).forEach((name,i)=>ref('item',name,['liquid_targeting_list',i]));
      break;
    case 'craftingCatalog':
      list(d.categories).forEach((c,i)=>list(readField(c,'groups')).forEach((g,j)=>{
        const p=['categories',i,'groups',j];
        ref('stack',readField(g,'group_identifier','icon'),[...p,'group_identifier','icon']);
        list(readField(g,'items')).forEach((t,k)=>ref('stack',t,[...p,'items',k]));
      }));
      break;
    case 'pointLights':
      for (const key of Object.keys(d.colors??{})) ref('block',key,['colors',key],true);
      break;
    case 'localLights':
      for (const key of Object.keys(d)) ref('block',key,[key],true);
      break;
    case 'water':
      ref('texture',readField(d.caustics,'texture'),['caustics','texture']);
      break;
    case 'textureSet':
      for (const key of ['color','normal','heightmap','metalness_emissive_roughness','metalness_emissive_roughness_subsurface']) {
        const field=readField(d,key);
        if (typeof field==='string' && !field.startsWith('#'))
          ref('texture',relative.slice(0,relative.lastIndexOf('/')+1)+field,[key]);
      }
      break;
    case 'textureList':
      list(value).forEach((name,i)=>ref('texture',name,[i]));
      break;
  }
  return result;
}

export function canonicalNative(type:Registry,id:string) {
  if (type==='uiScreen' && id.endsWith('.json')) return id.replace(/^ui\//,'').slice(0,-5);
  if (type==='structure') return structureId(id);
  if (type==='biome'||type==='clientBiome') return biomeId(id);
  return id;
}
