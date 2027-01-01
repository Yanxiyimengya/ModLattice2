import { read } from '../../../electron/serialization/values';
import type {Field,Registry} from '../../../electron/platforms/bedrock/references/graph';
import {needsProcessor,type NativeKind} from '../../../electron/platforms/bedrock/native/registry';
import type {NativeEditor} from './editor';
import {obj} from '../../../electron/platforms/bedrock/native/check';
import {capability} from '../../../electron/platforms/bedrock/compatibility/bedrock';
import {context} from '../../../electron/platforms/bedrock/compatibility/target';
import {textureLayers,isTextureName} from '../../../electron/platforms/bedrock/native/renderChecks';

export type Collection={path:Field;seed?:(key:string,id:string)=>unknown;reference?:Registry;dictionary?:boolean;keyType?:Registry};
export const hasDomainList=(kind?:NativeKind)=>kind==='blockCatalog'||kind==='soundEvents'||kind==='localLights';
export const isResourceOnly=(kind?:NativeKind)=>!!kind&&['dimension','aimCategories','aimPreset',
  'languageNames','biomeCatalog','culling','uiDefs','uiVariables','uiTexture',
  'soundDefinitions','soundEvents','musicDefinitions','textureSet','textureList',
  'flipbook','blockCatalog','craftingCatalog','processorList','tick'].includes(kind);
export const inspectorOnly=(kind?:NativeKind)=>kind==='function'||isResourceOnly(kind);
export const ruleSeed={input_predicate:{predicate_type:'minecraft:random_block_match',block:'minecraft:cobblestone',probability:.12},output_state:{name:'minecraft:mossy_cobblestone'}};
const entries:Partial<Record<NativeKind,Collection>>={
  blockCatalog:{path:[],dictionary:true},soundEvents:{path:['block_sounds'],dictionary:true},localLights:{path:[],dictionary:true},
  templatePool:{path:['elements']},structureSet:{path:['structures']},
  processorList:{path:['processors'],seed:()=>({processor_type:'minecraft:rule',rules:[ruleSeed]})},
  craftingCatalog:{path:['categories']},aimCategories:{path:['categories'],seed:name=>({name,priorities:{}})},
  soundDefinitions:{path:['sound_definitions'],dictionary:true,reference:'audio',seed:(_,id)=>({category:'block',sounds:[id.replace(/\.(wav|ogg)$/i,'')]})},
  musicDefinitions:{path:[],dictionary:true,reference:'sound',seed:(_,id)=>({event_name:id,min_delay:600,max_delay:1200})},
  biomeCatalog:{path:['biomes'],dictionary:true,keyType:'biome',seed:()=>({water_surface_color:'#478CC0'})},
  languageNames:{path:[],seed:key=>[key,key]},pointLights:{path:['colors'],dictionary:true,keyType:'block',seed:()=>[255,255,255]},
  flipbook:{path:[],reference:'texture',seed:(_,id)=>({flipbook_texture:id.replace(/\.(png|tga)$/i,''),atlas_tile:id.split('/').at(-1)!.replace(/\.(png|tga)$/i,''),ticks_per_frame:2})},
  culling:{path:['rules'],seed:()=>({direction:'down',geometry_part:{bone:'root',cube:0,face:'down'}})}
};
export const collection=(kind?:NativeKind)=>kind && entries[kind];
export const hasEnvironment=(kind?:NativeKind)=>!!kind && ['biome','clientBiome','atmosphere','lighting','water','fog','colorGrading','shadows','cubemap','localLights','pointLights','pbr'].includes(kind);
export const rootOf=(e:NativeEditor):Field=>e.data?.root?[e.data.root]:[];
export const at=(v:unknown,path:Field)=>read(v,...path);
const labelFields:Field[]=[['element','location'],['element','element_type'],['structure'],['name'],
  ['atlas_tile'],['category_name'],['processor_type'],['direction'],[0]];
export function entryList(e:NativeEditor) {
  const spec=collection(e.kind);
  if(!spec)return [];
  const path=rootOf(e).concat(spec.path),data=at(e.data?.data,path);
  if(!obj(data)&&!Array.isArray(data)||Array.isArray(data)===!!spec.dictionary)return [];
  // Two fields in one row can use the same ID in different registries.
  // Resolve only the displayed field, keeping the editable key intact.
  const names=new Map<string,string>();
  for(const {use,definitions} of e.report?.dependencies??[]){
    if(definitions.length!==1 || !path.every((k,i)=>use.field[i]===k))continue;
    const name=e.namesByPath.get(definitions[0].path);
    if(name)names.set(JSON.stringify([use.field,use.value]),name);
  }
  return Object.keys(data).filter(k=>k!=='format_version' && !(spec.dictionary&&k==='description'&&e.data?.root)).map((k,i)=>{
    const key=spec.dictionary?k:Number(k);
    const v=read(data,k);
    const field=spec.dictionary?undefined:labelFields.find(p=>at(v,p)!=null);
    const label=spec.dictionary?k:field?at(v,field):String(i+1);
    const row=path.concat(key);
    const caption=names.get(JSON.stringify([field?row.concat(field):row,label]));
    return {key,path:row,index:i,label:String(label),caption,value:v};
  });
}
export const activeEntry=(e:NativeEditor)=>entryList(e)[e.selection];
export const mainProperties=(kind?:NativeKind)=>!!kind&&(
  !!collection(kind)&&!hasDomainList(kind)||['camera','aimPreset','shadows','textureSet','pbr','fog','colorGrading','biome','dialogue'].includes(kind));
export const shortList=(kind?:NativeKind)=>kind==='tick'||kind==='textureList';

export interface FieldSpec {
  initial?:unknown; min?:number;max?:number;step?:number;whole?:boolean;options?:readonly string[];
  ref?:Registry;gate?:string;required?:boolean;label?:string;color?:boolean;vector?:boolean;
}
type Rules=Record<string,FieldSpec>;
const probability={min:0,max:1,step:.01};
const directions=['north','south','east','west','up','down'];
const sampleFields:Rules={name:{ref:'audio',required:true},volume:{min:0,initial:1},pitch:{min:0,initial:1},
  weight:{initial:1,min:1,whole:true},stream:{initial:false}};
const schemas:Partial<Record<NativeKind,Rules>>={
  dialogue:{npc_name:{initial:'NPC'},text:{initial:''}},
  camera:{
    inherit_from:{ref:'camera',required:true},pos_x:{initial:0},pos_y:{initial:0},pos_z:{initial:0},rot_x:{initial:0},rot_y:{initial:0},
    'aim_assist.preset':{ref:'aimPreset',gate:'resource.aimPreset'},'aim_assist.distance':{min:1,max:16,initial:4,gate:'resource.aimPreset'},
    'aim_assist.target_mode':{options:['angle','distance'],initial:'angle',gate:'resource.aimPreset'},
    'aim_assist.angle':{vector:true,initial:[30,30],min:10,max:90,gate:'resource.aimPreset'}
  },
  aimPreset:{hand_settings:{ref:'aimCategories'},default_item_settings:{ref:'aimCategories'}},
  shadows:{shadow_style:{options:['blocky_shadows','soft_shadows'],initial:'blocky_shadows'},texel_size:{initial:8,min:1,whole:true}},
  fog:{'distance.*.fog_color':{color:true,initial:'#BED6E4'},'distance.*.fog_start':{initial:0},
    'distance.*.fog_end':{initial:1},'distance.*.render_distance_type':{options:['fixed','render'],initial:'render'}},
  colorGrading:{'tone_mapping.operator':{options:['generic','aces','reinhard','reinhard_luma','reinhard_luminance','hable'],initial:'generic'},
    'color_grading.temperature.temperature':{min:1000,max:15000,initial:6500,gate:'colorGrading.temperature'},
    'color_grading.temperature.type':{options:['white_balance','color_temperature'],initial:'white_balance',gate:'colorGrading.temperature'}},
  clientBiome:{
    'components.minecraft:sky_color.sky_color':{color:true,initial:'#72A5FF'},
    'components.minecraft:grass_appearance.color':{color:true,initial:'#92CB4D'},
    'components.minecraft:foliage_appearance.color':{color:true,initial:'#6EAC44'},
    'components.minecraft:water_appearance.surface_color':{color:true,initial:'#448AA9'},
    'components.minecraft:water_appearance.surface_opacity':{...probability,initial:.82}
  },
  biome:{'components.minecraft:climate.downfall':{...probability,initial:.5},'components.minecraft:climate.temperature':{initial:.5}},
  musicDefinitions:{event_name:{ref:'sound'},min_delay:{initial:600,min:0},max_delay:{initial:1200,min:0}},
  biomeCatalog:{fog_identifier:{ref:'fog'},water_surface_color:{color:true,initial:'#478CC0'}},
  soundDefinitions:{category:{initial:'block'}},
  culling:{direction:{options:directions},condition:{initial:'same_block',options:['same_culling_layer','same_block','same_block_permutation'],gate:'culling.condition'},
    'geometry_part.cube':{min:0,whole:true},'geometry_part.face':{options:directions}},
  structureSet:{weight:{min:1,max:200,whole:true,required:true},structure:{ref:'jigsaw',required:true}},
  templatePool:{weight:{min:1,max:200,whole:true,initial:1},'element.location':{ref:'structure',required:true},'element.processors':{ref:'processorList'}},
  flipbook:{ticks_per_frame:{min:1,whole:true,initial:1},blend_frames:{initial:false},flipbook_texture:{ref:'texture',required:true},atlas_tile:{ref:'terrain',required:true}},
  processorList:{'input_predicate.probability':probability,'location_predicate.probability':probability},
  aimCategories:{entity_default:{initial:1},block_default:{initial:1}}
};

const rulesFor=(e:NativeEditor):Rules=>e.kind==='soundDefinitions'&&e.focus[0]==='sounds'?sampleFields:schemas[e.kind!]??{};
export function fieldSpec(e:NativeEditor,relative:Field):FieldSpec {
  const rules=rulesFor(e);
  if(e.kind==='templatePool'&&relative.join('.')==='element.processors'&&needsProcessor(e.target.version))
    return {...rules['element.processors'],required:true};
  if(e.kind==='culling'&&relative.join('.')==='condition'&&e.target.version==='1.21.80')
    return {...rules.condition,options:[...rules.condition.options!,'default']};
  const match=Object.keys(rules).find(key=>{
    const path=key.split('.');
    return path.length===relative.length&&path.every((k,i)=>k==='*'||k===String(relative[i]));
  });
  return match?rules[match]:{};
}
export function additions(e:NativeEditor,data:unknown,relative:Field=[]) {
  if(e.kind==='dialogue'&&e.focus.length)return [];
  const entries=Object.entries(rulesFor(e));
  return entries.flatMap(([key,spec])=>{
    const p=key.split('.');
    if(p.includes('*')||p.some((k,i)=>i<relative.length&&k!==String(relative[i])))return [];
    if(spec.gate&&!capability(context(e.target,e.data?.data.format_version),spec.gate).allowed)return [];
    if(e.kind==='templatePool'&&p[0]==='element'&&read(data,'element','element_type')!=='minecraft:single_pool_element')return [];
    if(e.kind==='camera'&&p[0]==='aim_assist'&&read(data,'inherit_from')==='minecraft:free')return [];
    if(e.kind==='culling'&&p[0]==='geometry_part'&&!obj(read(data,'geometry_part')))return [];
    if(at(data,p)!==undefined||p.slice(0,-1).some((_,i)=>{const parent=at(data,p.slice(0,i+1));return parent!==undefined&&!obj(parent)}))return [];
    if(spec.initial===undefined&&!spec.ref)return [];
    return [{path:p,spec,label:key}];
  });
}
export function layerType(name:string,value:unknown) {
  if(!Object.hasOwn(textureLayers,name))return;
  if(isTextureName(value))return 'texture';
  if(name==='color')return 'color';
  return 'channels';
}
export function layerName(id:string,rows:readonly {id:string}[],previous?:unknown) {
  const stem=id.replace(/\.(png|tga)$/i,'');
  return typeof previous==='string'&&/\.(png|tga)$/i.test(previous)||rows.some(r=>r.id!==id&&r.id.replace(/\.(png|tga)$/i,'')===stem)?id:stem;
}
export function referenceValue(type:Registry,id:string,previous?:unknown) {
  if(type==='structure'&&typeof previous==='string'&&!previous.includes(':'))return id.replace(':','/');
  if(type==='texture'||type==='audio')return id.replace(/\.(?:png|tga|ogg|wav)$/i,'');
  if(type==='uiScreen')return 'ui/'+id+'.json';
  return id;
}
