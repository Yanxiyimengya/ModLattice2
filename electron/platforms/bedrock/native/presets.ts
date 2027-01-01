import { documentJson, patch, pretty, validId, validNamespace, validStem, validTableStem, type CreateInput, type Entry } from '../bedrock';
import { failure } from '../../../i18n';
import { capability } from '../compatibility/bedrock';
import { contentVersion, context, requireAllowed, versionNumber, type Target } from '../compatibility/target';
import { featureBinding, featureBody, ruleDefaults } from './features';
import {biomeId} from './links';
import {initialReplacement} from './biomeReplacement';
import {grassSurface} from '../compatibility/blockNames';
import {initialTerrain,terrainKey} from '../../../worldgen/terrain';
import {dimensionRoot,validateTerrain,customDimension,dimensionFormat,hasHeight} from './dimension';
import {namespaced} from './check';
import { dimensionHeight, isFeature, isReservedFeature, featureKeys, namedIds, needsProcessor, numericHeight, profile, structureFolder, voidDimensions, type FeatureType, type NativeKind } from './registry';

export function bindingType(kind:NativeKind, feature:FeatureType='ore_feature') {
  switch(kind) {
    case 'feature': return featureBinding(feature);
    case 'featureRule': return 'feature';
    case 'jigsaw': return 'templatePool';
    case 'structureSet': return 'jigsaw';
    case 'templatePool': return 'structure';
    case 'tick': return 'function';
    case 'aimPreset': return 'aimCategories';
    case 'craftingCatalog': return 'item';
    case 'blockCatalog': return 'block';
    case 'uiDefs': return 'uiScreen';
    case 'flipbook': case 'textureList': return 'texture';
    case 'soundDefinitions': return 'audio';
    case 'musicDefinitions': case 'soundEvents': return 'sound';
  }
}
export function optionalBinding(kind:NativeKind, feature:FeatureType='ore_feature') {
  if (kind==='structure'||kind==='localLights') return 'block';
  if (kind==='clientBiome' || kind==='biomeCatalog') return 'fog';
  if (kind==='biome' || kind==='dimension') return 'biome';
  if (kind==='camera') return 'camera';
  if (kind==='feature' && ['ore_feature','single_block_feature','partially_exposed_blob_feature','fossil_feature'].includes(feature)) return 'block';
}

const qualified = (id:string) => validId(id) && validNamespace(id.split(':')[0]) && validStem(id.split(':')[1]);
export function nativePath(kind:NativeKind,id:string,version:string,importing=false) {
  const info=profile(kind);
  if (kind==='aimCategories' && !importing && !qualified(id)) throw failure('errors.identifier');
  if (kind==='voxelShape' && !qualified(id)) throw failure('native.shapeId');
  if (info.file) return info.file;
  const folder=kind==='jigsaw'?structureFolder(version):info.directory;
  if (kind==='dimension') {
    if (voidDimensions.some(key=>key===id)) return folder+'/'+id.slice('minecraft:'.length)+'.json';
    requireAllowed(capability(context(version,dimensionFormat),'dimension.custom'));
    if (!customDimension(id) || !qualified(id)) throw failure('native.dimId');
    return folder+'/'+id.replace(':','_')+'.json';
  }
  if (kind==='structure') {
    const [namespace,name,...extra]=id.split(':');
    if (extra.length || !validNamespace(namespace) || !name || !validTableStem(name) || name.endsWith('.mcstructure'))
      throw failure('errors.identifier');
    return folder+'/'+namespace+'/'+name+'.mcstructure';
  }
  if (kind==='uiScreen' || kind==='uiTexture') {
    if (!validTableStem(id) || /\.(?:json|texture_set|png|tga)$/i.test(id) ||
        kind==='uiScreen' && ['_ui_defs','_global_variables'].includes(id)) throw failure('native.path');
    return folder+'/'+id+'.json';
  }
  if (kind==='function' || kind==='textureSet' || kind==='dialogue') {
    if (!validTableStem(id) || /\.(mcfunction|texture_set|png|tga)$/i.test(id)) throw failure('native.path');
    return folder+'/'+id+(kind==='function'?'.mcfunction':kind==='textureSet'?'.texture_set.json':'.json');
  }
  // Features must match the bare identifier, even if the pack has a namespace.
  const vanilla=importing || kind==='clientBiome' || kind==='biome';
  if (!qualified(id) && !(kind==='feature' && validStem(id)) && !(vanilla && /^(?:minecraft:)?[a-z0-9_][a-z0-9_.-]{0,119}$/.test(id)))
    throw failure('errors.identifier');
  const name=id.split(':').at(-1)!;
  if (kind==='aimPreset' && name==='categories') throw failure('native.path');
  const suffix=kind==='biome'?'.biome':kind==='clientBiome'?'.client_biome':'';
  return folder+'/'+name+suffix+'.json';
}

function biome(id:string,target:Target,binding?:string) {
  const version=contentVersion(target);
  const replacement=binding?initialReplacement(target,binding):undefined;
  const nether=replacement?.dimension==='minecraft:nether';
  const modern=versionNumber(version)>=versionNumber('1.21.110');
  const rock='minecraft:netherrack';
  const material=nether?{sea_floor_depth:5,sea_floor_material:rock,foundation_material:rock,mid_material:rock,
    top_material:rock,sea_material:'minecraft:lava'}:{sea_floor_depth:5,sea_floor_material:'minecraft:sand',foundation_material:'minecraft:stone',
    mid_material:'minecraft:dirt',top_material:grassSurface(version),sea_material:'minecraft:water'};
  return {format_version:nether?'1.26.0':modern?'1.21.110':version,'minecraft:biome':{description:{identifier:id},components:{
    'minecraft:climate':nether?{temperature:2,downfall:0}:{temperature:0.65,downfall:0.3},
    ...(modern ? {'minecraft:surface_builder':{builder:{type:'minecraft:overworld',...material}}} :
      {'minecraft:surface_parameters':material}),
    'minecraft:tags':{tags:[nether?'nether':'overworld',id.split(':').at(-1)]},
    ...(replacement?{'minecraft:replace_biomes':{replacements:[replacement]}}:{}),
  }}};
}

function preset(kind:NativeKind,id:string,target:Target,feature:FeatureType,binding?:string,processor?:string,bounds?:[number,number],objects?:readonly Entry[]) {
  const version=contentVersion(target);
  const info=profile(kind);
  const wrap=(fields:object,format_version=version)=>({format_version,[info.root!]:{
    ...(info.id==='description'?{description:{identifier:id}}:{}),...fields}});
  const worldFormat=versionNumber(version)>=versionNumber('1.21.100')?'1.21.100':'1.21.20';
  switch(kind) {
    case 'feature': return {format_version:version,['minecraft:'+feature]:{
      description:{identifier:id},...featureBody(feature,version,binding)}};
    case 'featureRule': return wrap({description:{identifier:id,places_feature:binding},
      ...ruleDefaults(objects,binding)});
    case 'biome': return biome(id,target,binding);
    case 'voxelShape': return {format_version:'1.21.110','minecraft:voxel_shape':{
      description:{identifier:id},shape:{boxes:[{min:[0,0,0],max:[16,8,16]}]}
    }};
    case 'dimension': {
      const [min,max]=bounds??[-64,320];
      if (customDimension(id)) return wrap({components:{
        'minecraft:generation':{generator_type:'void'},
        'minecraft:dimension_height':{min_y:min,height_range:max-min},
        ...(binding?{'minecraft:default_biome':{biome:binding}}:{}),
      }},dimensionFormat);
      return wrap({components:{
        ...(id==='minecraft:overworld'?{'minecraft:dimension_bounds':{min,max}}:{}),
        'minecraft:generation':{generator_type:'void'}
      }},versionNumber(version)>=versionNumber('1.21.60')?'1.21.60':'1.18.0');
    }
    case 'clientBiome': return wrap({components:{
      'minecraft:water_appearance':{surface_color:'#44AFF5'},
      ...(binding?{'minecraft:fog_appearance':{fog_identifier:binding}}:{})}},
      versionNumber(version)>=versionNumber('1.21.130')?'1.21.130':versionNumber(version)>=versionNumber('1.21.120')?'1.21.120':
        versionNumber(version)>=versionNumber('1.21.70')?'1.21.70':versionNumber(version)>=versionNumber('1.21.50')?'1.21.50':'1.21.40');
    case 'fog': return wrap({distance:{air:{fog_start:0.4,fog_end:1,fog_color:'#BED6E4',render_distance_type:'render'}}},'1.16.100');
    case 'jigsaw': return wrap({step:'surface_structures',start_pool:binding,max_depth:3,terrain_adaptation:'none',
      start_height:numericHeight(version)?0:{type:'constant',value:{absolute:0}},heightmap_projection:'world_surface'},worldFormat);
    case 'structureSet': return wrap({placement:{type:'minecraft:random_spread',salt:139015,separation:8,spacing:32,spread_type:'linear'},
      structures:[{structure:binding,weight:1}]},worldFormat);
    case 'templatePool': return wrap({elements:[{weight:1,element:{element_type:'minecraft:single_pool_element',
      location:binding!.replace(':','/'),...(processor?{processors:processor}:{})}}]},worldFormat);
    case 'processorList': return wrap({processors:[{processor_type:'minecraft:rule',rules:[
      {input_predicate:{predicate_type:'minecraft:random_block_match',block:'minecraft:cobblestone',probability:0.12},
        output_state:{name:'minecraft:mossy_cobblestone'}}]}]},worldFormat);
    case 'tick': return {values:[binding]};
    // Creator's NPC Dialogue tutorial uses "1.17". The dialogue document
    // reference recommends 1.20.80+ for newer targets.
    case 'dialogue': return wrap({scenes:[{scene_tag:id,npc_name:'NPC',text:id}]},
      versionNumber(version)<versionNumber('1.20.80')?'1.17':'1.20.80');
    case 'camera': return wrap({identifier:id,inherit_from:binding||'minecraft:free',
      ...(!binding || binding==='minecraft:free'?{pos_y:3,rot_x:15}:{})},'1.19.50');
    case 'aimCategories': return wrap({categories:[{name:id,entity_default:1,block_default:1,priorities:{}}]},
      versionNumber(version)>=versionNumber('1.21.70')?'1.21.70':version);
    case 'aimPreset': return wrap({identifier:id,default_item_settings:binding,hand_settings:binding,item_settings:{}},
      versionNumber(version)>=versionNumber('1.21.70')?'1.21.70':version);
    case 'craftingCatalog': return wrap({categories:[{category_name:'items',groups:[
      {group_identifier:{name:binding!.split(':')[0]+':collection',icon:binding},items:[binding]}]}]},'1.21.60');
    case 'culling': {
      const conditions=versionNumber(version)>=versionNumber('1.21.80');
      return wrap({rules:[{direction:'down',geometry_part:{bone:'root',cube:0,face:'down'},
        ...(conditions?{condition:'same_block'}:{})}]},conditions?'1.21.80':'1.20.60');
    }
    case 'textureSet': return wrap({color:id.split('/').at(-1),metalness_emissive_roughness:[0,0,220]},'1.16.100');
    case 'flipbook': return [{flipbook_texture:binding!.replace(/\.png$/i,''),atlas_tile:binding!.split('/').at(-1)!.replace(/\.png$/i,''),ticks_per_frame:2}];
    case 'soundDefinitions': return {format_version:'1.20.20',sound_definitions:{
      [binding!.replace(/^sounds\//,'').replace(/\.(wav|ogg)$/i,'').replaceAll('/','.')]:
        {category:'block',sounds:[binding!.replace(/\.(wav|ogg)$/i,'')]}}};
    case 'languageNames': return [['en_US','English (United States)']];
    case 'musicDefinitions': return {game:{event_name:binding,min_delay:600,max_delay:1200}};
    case 'soundEvents': return {block_sounds:{stone:{events:{step:{sound:binding,volume:0.8,pitch:1}}}}};
    case 'biomeCatalog': return {biomes:{default:{water_surface_color:'#478CC0',...(binding?{fog_identifier:binding}:{})}}};
    case 'blockCatalog': return {format_version:versionNumber(version)>=versionNumber('1.21.40')?'1.21.40':[1,1,0],
      [binding!.replace(/^minecraft:/,'')]:{sound:'stone'}};
    case 'textureList': return [binding!.replace(/\.(png|tga)$/i,'')];
    case 'uiDefs': return {ui_defs:[binding!.endsWith('.json')?binding!:'ui/'+binding+'.json']};
    case 'uiVariables': return {};
    case 'uiScreen': return {namespace:id.replace(/[^a-z0-9_]/g,'_'),panel:{type:'panel',size:['100%','100%'],controls:[]}};
    case 'uiTexture': return {base_size:[16,16],nineslice_size:3};
    case 'atmosphere': return wrap({sky_zenith_color:[82,145,220],sky_horizon_color:[186,210,236],rayleigh_strength:5},'1.21.90');
    case 'colorGrading': return wrap({color_grading:{midtones:{saturation:[1,1,1],contrast:[1,1,1]}},tone_mapping:{operator:'generic'}},'1.21.90');
    case 'lighting': return wrap({ambient:{color:'#D9E5FF',illuminance:0.03},sky:{intensity:1}},'1.21.90');
    case 'water': return wrap({particle_concentrations:{chlorophyll:0.1,suspended_sediment:0.05,cdom:0.01}},'1.21.90');
    case 'pointLights': return wrap({colors:{'minecraft:torch':[246,193,112]}},'1.21.40');
    case 'localLights': return wrap({[binding??'minecraft:torch']:{light_color:'#F6C170',light_type:'point_light'}},'1.21.120');
    case 'cubemap': return wrap({lighting:{sky_light_contribution:0.75,directional_light_contribution:0.25,
      affected_by_atmospheric_scattering:false,affected_by_volumetric_scattering:true}},'1.21.130');
    case 'pbr': return wrap({blocks:{global_metalness_emissive_roughness_subsurface:[0,0,230,0]}},'1.21.40');
    case 'shadows': return wrap({shadow_style:'blocky_shadows',texel_size:8},'1.21.80');
    default: throw failure('errors.contentType');
  }
}

export function nativeContent(kind:NativeKind,input:CreateInput,target:Target,objects?:readonly Entry[]) {
  const {id,binding,processor,source,feature='ore_feature'}=input;
  const path=nativePath(kind,id,target.version,source!==undefined);
  if (kind==='dimension' && binding!==undefined && (!customDimension(id) || !namespaced(binding) || source!==undefined))
    throw failure('native.dimBad');
  if(input.generator!==undefined&&(kind!=='dimension'||!customDimension(id)||source!==undefined))throw failure('native.dimBad');
  if (input.dimensionBounds!==undefined && (kind!=='dimension' || !hasHeight(id) ||
      source!==undefined || !dimensionHeight(input.dimensionBounds))) throw failure('native.voidHeight');
  if (kind==='feature' && isReservedFeature(feature)) requireAllowed(capability(context(target),'feature.'+feature));
  if (input.feature!==undefined && kind!=='feature' || !isFeature(feature)) throw failure('errors.contentType');
  if (processor!==undefined && (kind!=='templatePool' || source!==undefined || !qualified(processor)))
    throw failure('errors.identifier');
  if (kind==='function') return {path,text:source??'# '+id+'\n'};
  if (kind==='structure') throw failure('errors.contentType'); // handled as binary in contentChanges
  if (kind==='biome' && id.includes(':') && !id.startsWith('minecraft:'))
    requireAllowed(capability(context(target),'biome.custom'));
  if (source!==undefined) {
    const data=documentJson(path,source);
    if (kind==='feature') for (const root of featureKeys(data)) if (isReservedFeature(root.slice(10)))
      requireAllowed(capability(context(target),'feature.'+root.slice(10)));
    const actual=namedIds(kind,data,path)[0];
    // Mojang's stock definitions cannot be declared in an add-on. A new,
    // qualified id creates a copy, keeping source coordinates and extensions.
    if (kind==='voxelShape' && actual && /^minecraft:[a-z0-9_.-]+$/.test(actual))
      return {path,text:patch(source,['minecraft:voxel_shape','description','identifier'],id,path)};
    const sameBiome=(kind==='clientBiome'||kind==='biome') && !!actual && biomeId(actual)===biomeId(id);
    if (!profile(kind).file && kind!=='dialogue' && actual!==id && !sameBiome) throw failure('errors.identifier');
    return {path,text:source};
  }
  if (kind==='feature') requireAllowed(capability(context(target),'feature.'+feature));
  const required=bindingType(kind,feature);
  if (kind==='templatePool' && needsProcessor(target.version) && !processor) throw failure('native.processorNeeded');
  if (required && !binding?.trim()) throw failure('native.required',{type:required});
  if (binding && (!required && !optionalBinding(kind,feature) || binding.length>255 || /[\s\\\x00-\x1f]/.test(binding)))
    throw failure('errors.identifier');
  const doc=preset(kind,id,target,feature,binding,processor,input.dimensionBounds,objects);
  if(input.generator){
    const plan=initialTerrain(input.generator,input.dimensionBounds);
    validateTerrain(doc,input.creationScope??'bedrock',plan);
    return {path,text:patch(pretty(doc),[dimensionRoot,terrainKey],plan,path)};
  }
  if(input.biomeTag!==undefined){
    if(kind!=='featureRule'||typeof input.biomeTag!=='string'||!input.biomeTag.trim()||input.biomeTag.length>255)throw failure('errors.identifier');
    return {path,text:patch(pretty(doc),['minecraft:feature_rules','conditions','minecraft:biome_filter',0,'value'],input.biomeTag,path)};
  }
  return {path,text:pretty(doc)};
}
