import { array, isObject, read as readField } from '../../../serialization/values';
import { versionNumber, type Experiment } from '../compatibility/target';

// Resource IDs, filenames and keys inside shared catalogs have different lifetimes.
// Keep path matching independent from the current target so older packs remain visible.
export type Pack = 'bp' | 'rp';
export type Family = 'terrain' | 'structures' | 'gameplay' | 'environment' | 'bindings' | 'interface';
type Identity = 'description' | 'preset' | 'scenes' | 'path' | 'singleton' | 'texture' | 'structure' | 'categories';
interface Profile {
  pack: Pack;
  family: Family;
  directory: string;
  root?: string;
  id: Identity;
  file?: string;
  game?: string;
  experiment?: Experiment;
  stableGame?: string;
  source: string;
}
const world = {pack:'bp', family:'terrain', id:'description', source:'features'} as const;
export const voidDimensions=['minecraft:overworld','minecraft:nether','minecraft:the_end'] as const;
export const dimensionHeight=(bounds:unknown):bounds is [number,number]=>Array.isArray(bounds) && bounds.length===2 &&
  bounds.every(v=>Number.isInteger(v) && v>=-512 && v<=512 && v%16===0) && bounds[0]<bounds[1];
const jigsaw = {pack:'bp', family:'structures', id:'description', game:'1.21.50', experiment:'dataDrivenJigsaw',
  stableGame:'1.21.120', source:'jigsaw'} as const;
const logic = {pack:'bp', family:'gameplay', source:'creator'} as const;
const aim = {...logic,directory:'cameras/presets/aim_assist',game:'1.21.50',experiment:'aimAssist',stableGame:'1.21.70'} as const;
const visual = {pack:'rp', family:'environment', id:'description', source:'clientBiomes'} as const;
const vibrant = {...visual, game:'1.21.90', source:'vibrant'} as const;
export const pointLightsRemoved='1.26.10';
const linked = {pack:'rp', family:'bindings', id:'singleton', source:'samples'} as const;
const ui = {...linked, family:'interface',directory:'ui',source:'jsonUI'} as const;
const profiles = {
  feature: {...world, directory:'features'},
  featureRule: {...world, directory:'feature_rules', root:'minecraft:feature_rules'},
  biome: {...world, directory:'biomes', root:'minecraft:biome', source:'biomes'},
  voxelShape: {...world, directory:'shapes', root:'minecraft:voxel_shape', source:'creator',
    game:'1.26.10', experiment:'voxelShapes', stableGame:'1.26.30'},
  dimension: {...world, directory:'dimensions', root:'minecraft:dimension', source:'voidGeneration'},
  structure: {...world, family:'structures', directory:'structures', id:'structure', source:'structure'},
  jigsaw: {...jigsaw, directory:'worldgen/structures', root:'minecraft:jigsaw'},
  structureSet: {...jigsaw, directory:'worldgen/structure_sets', root:'minecraft:structure_set'},
  templatePool: {...jigsaw, directory:'worldgen/template_pools', root:'minecraft:template_pool'},
  processorList: {...jigsaw, directory:'worldgen/processors', root:'minecraft:processor_list'},
  function: {...logic, directory:'functions', id:'path'},
  tick: {...logic, directory:'functions', file:'functions/tick.json', id:'singleton'},
  dialogue: {...logic, directory:'dialogue', root:'minecraft:npc_dialogue', id:'scenes'},
  camera: {...logic, directory:'cameras/presets', root:'minecraft:camera_preset', id:'preset'},
  aimCategories: {...aim, file:aim.directory+'/categories.json', root:'minecraft:aim_assist_categories', id:'categories'},
  aimPreset: {...aim, root:'minecraft:aim_assist_preset', id:'preset'},
  craftingCatalog: {...logic, directory:'item_catalog', file:'item_catalog/crafting_item_catalog.json',
    root:'minecraft:crafting_items_catalog', id:'singleton', game:'1.21.60'},
  clientBiome: {...visual, directory:'biomes', root:'minecraft:client_biome', game:'1.21.40'},
  fog: {...visual, directory:'fogs', root:'minecraft:fog_settings', source:'fogs'},
  atmosphere: {...vibrant, directory:'atmospherics', root:'minecraft:atmosphere_settings'},
  lighting: {...vibrant, directory:'lighting', root:'minecraft:lighting_settings'},
  colorGrading: {...vibrant, directory:'color_grading', root:'minecraft:color_grading_settings'},
  water: {...vibrant, directory:'water', root:'minecraft:water_settings'},
  cubemap: {...vibrant, directory:'cubemaps', game:'1.21.130', root:'minecraft:cubemap_settings'},
  shadows: {...vibrant, directory:'shadows', file:'shadows/global.json', root:'minecraft:shadow_settings', id:'singleton'},
  localLights: {...vibrant, directory:'local_lighting', game:'1.21.120', file:'local_lighting/local_lighting.json', root:'minecraft:local_light_settings', id:'singleton'},
  pointLights: {...vibrant, directory:'point_lights', file:'point_lights/global.json', root:'minecraft:point_light_settings', id:'singleton'},
  pbr: {...vibrant, directory:'pbr', file:'pbr/global.json', root:'minecraft:pbr_fallback_settings', id:'singleton'},
  culling: {...linked, directory:'block_culling', root:'minecraft:block_culling_rules', id:'description'},
  textureSet: {...linked, directory:'textures', root:'minecraft:texture_set', id:'texture'},
  flipbook: {...linked, directory:'textures', file:'textures/flipbook_textures.json'},
  soundDefinitions: {...linked, directory:'sounds', file:'sounds/sound_definitions.json'},
  languageNames: {...linked, directory:'texts', file:'texts/language_names.json',source:'samples'},
  musicDefinitions: {...linked, directory:'sounds', file:'sounds/music_definitions.json'},
  soundEvents: {...linked, directory:'', file:'sounds.json'},
  biomeCatalog: {...linked, directory:'', file:'biomes_client.json'},
  blockCatalog: {...linked, directory:'', file:'blocks.json'},
  textureList: {...linked, directory:'textures', file:'textures/texture_list.json'},
  uiScreen: {...ui,id:'path'},
  uiDefs: {...ui,file:'ui/_ui_defs.json'},
  uiVariables: {...ui,file:'ui/_global_variables.json'},
  uiTexture: {...ui,id:'path',directory:'textures/ui',source:'samples'},
} satisfies Record<string, Profile>;

export type NativeKind = keyof typeof profiles;
export const arrayCatalog=(kind:unknown)=>kind==='flipbook'||kind==='textureList'||kind==='languageNames';
export const nativeKinds = Object.keys(profiles) as NativeKind[];
export const isNative = (kind:unknown): kind is NativeKind => typeof kind === 'string' && Object.hasOwn(profiles,kind);
export const profile = (kind:NativeKind):Profile => profiles[kind];
export const groups:Family[] = ['terrain','structures','gameplay','environment','bindings','interface'];
export const needsProcessor = (version:string)=>versionNumber(version)<versionNumber('1.21.90');
export const numericHeight = (version:string)=>versionNumber(version)<versionNumber('1.21.80');
export const structureFolder = (version:string) => versionNumber(version)>=versionNumber('1.21.100')
  ? 'worldgen/structures' : 'worldgen/jigsaw_structures';

const paths = {bp:new Map<string,NativeKind>(),rp:new Map<string,NativeKind>()};
const files = {bp:new Map<string,NativeKind>(),rp:new Map<string,NativeKind>()};
for (const kind of nativeKinds) {
  const {pack,directory,file} = profile(kind);
  if (file) files[pack].set(file,kind);
  else paths[pack].set(directory,kind);
}
paths.bp.set('worldgen/jigsaw_structures','jigsaw');
// Microsoft deferred_lighting_starter uses this filename. Preserve it on read,
// save and export. New packs use the Creator shadow schema's documented path.
files.rp.set('shadows/shadows.json','shadows');

export function classifyNative(relative:string, pack:Pack):NativeKind | undefined {
  const exact=files[pack].get(relative);
  if (exact) return exact;
  const pieces=relative.split('/');
  if (pieces.length<2) return;
  if (pack==='rp' && relative.startsWith('textures/ui/') && !relative.endsWith('.texture_set.json') &&
      relative.endsWith('.json') && pieces.at(-1)!.length>5) return 'uiTexture';
  const group=pack==='bp' && relative.startsWith(aim.directory+'/')?aim.directory:
    pieces[0]==='worldgen' || pieces[0]==='cameras' ? pieces.slice(0,2).join('/') : pieces[0];
  const kind=paths[pack].get(group);
  if (!kind) return;
  const suffix=kind==='function'?'.mcfunction':kind==='structure'?'.mcstructure':kind==='textureSet'?'.texture_set.json':'.json';
  if (relative.endsWith(suffix) && pieces.at(-1)!.length>suffix.length) return kind;
}

// Listed in the schema, but explicitly excluded from custom content by
// Creator documentation or the 26.70 release notes. Keep the roots detectable.
export const reservedFeatures=['beards_and_shavers','conditional_list','rect_layout','scan_surface',
  'sculk_patch_feature','crevasse_feature'] as const;
export const isReservedFeature=(key:string)=>(reservedFeatures as readonly string[]).includes(key);
export const featureTypes = [
  'ore_feature','single_block_feature','structure_template_feature','scatter_feature','aggregate_feature',
  'sequence_feature','weighted_random_feature','search_feature',
  'snap_to_surface_feature','surface_relative_threshold_feature','tree_feature','growing_plant_feature',
  'vegetation_patch_feature','multiface_feature','partially_exposed_blob_feature','geode_feature','fossil_feature',
  'height_difference_filter_feature','horizontal_tree_decoration_feature','multi_block_feature','multipart_block_column_feature',
  'cave_carver_feature','nether_cave_carver_feature','underwater_cave_carver_feature',
] as const;
export type FeatureType = typeof featureTypes[number];
export const isFeature = (key:string):key is FeatureType => (featureTypes as readonly string[]).includes(key);
export const steps=['raw_generation','lakes','local_modifications','underground_structures','surface_structures','strongholds',
  'underground_ores','underground_decoration','fluid_springs','vegetal_decoration','top_layer_modification'];
export const isCarver=(root?:string)=>!!root && /^minecraft:(?:(?:nether|underwater)_)?cave_carver_feature$/.test(root);
export const placementPasses = ['pregeneration_pass','first_pass','before_underground_pass','underground_pass',
  'after_underground_pass','before_surface_pass','surface_pass','after_surface_pass','before_sky_pass','sky_pass','after_sky_pass','final_pass'];
export const featureKeys = (doc:unknown) => Object.keys(doc??{}).filter(k=>k.startsWith('minecraft:') &&
  (isFeature(k.slice(10)) || isReservedFeature(k.slice(10)) || k.endsWith('_feature')));

export function rootKey(kind:NativeKind,doc:unknown) {
  return kind==='feature' ? featureKeys(doc)[0] : profile(kind).root;
}
export function fileIdentity(kind:NativeKind,relative:string) {
  const info=profile(kind);
  if (info.file) return info.file;
  const path=relative.slice(info.directory.length+1);
  if (kind==='function') return path.replace(/\.mcfunction$/,'');
  if (kind==='uiScreen' || kind==='uiTexture') return path.replace(/\.json$/,'');
  if (kind==='textureSet') return path.replace(/\.texture_set\.json$/,'');
  if (kind==='structure') return structureId(path);
}
// A top-level template has Minecraft's default mystructure namespace.
// In a template pool the same location may be written as folder/path.
export function structureId(value:string) {
  const name=value.replace(/\.mcstructure$/,'');
  return name.includes(':') ? name : name.includes('/') ? name.replace('/',':') : 'mystructure:'+name;
}
export function namedIds(kind:NativeKind,doc:unknown,relative:string):string[] {
  if (kind==='aimCategories') {
    const groups=readField(doc,'minecraft:aim_assist_categories','categories');
    return array(groups).flatMap(v=>isObject(v)&&typeof v.name==='string'?[v.name]:[]);
  }
  if (kind==='languageNames') return (Array.isArray(doc)?doc:[]).flatMap(row=>typeof row?.[0]==='string'?[row[0]]:[]);
  if (kind==='musicDefinitions') return doc && typeof doc==='object' && !Array.isArray(doc)?Object.keys(doc):[];
  const first=fileIdentity(kind,relative);
  if (first) return [first];
  const key=rootKey(kind,doc);
  const body=key && readField(doc,key);
  if (kind==='dialogue') return array(readField(body,'scenes'))
    .flatMap(v=>isObject(v)&&typeof v.scene_tag==='string'?[v.scene_tag]:[]);
  const id=profile(kind).id==='preset'?readField(body,'identifier'):readField(body,'description','identifier');
  return typeof id==='string' && id ? [id] : [];
}
