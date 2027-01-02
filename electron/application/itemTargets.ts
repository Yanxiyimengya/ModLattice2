import type { BuildProfile, ResourceRecord } from '../kernel/types';
import targets from './javaTargets.json';

export const loaders = ['fabric','forge','neoforge'] as const;
export type Loader = typeof loaders[number];
export type ItemTarget = 'bedrock' | Loader;
export const gameVersion = '1.21.4';
export type JavaVersion=keyof typeof targets;
export const javaVersions=Object.keys(targets) as JavaVersion[];
export function isJavaVersion(value:unknown):value is JavaVersion {
  return typeof value==='string'&&Object.hasOwn(targets,value);
}
export function javaTarget(version:JavaVersion){
  const {loaders,java,pack,api,scripts}=targets[version];
  return {loaders:loaders as Partial<Record<Loader,string>>,java,pack,api,scripts,classic:'classic' in targets[version]};
}
export const loaderVersions=targets[gameVersion].loaders;
export const fabricApi=targets[gameVersion].api;
export const runtimeVersion = '1.6.4';
export const itemTargets=['bedrock',...loaders] as const;
export const isItemTarget=(name:string):name is ItemTarget=>itemTargets.some(t=>t===name);
export function targetReport(targets:ItemTarget[],defaults:ItemTarget[],files:{target:ItemTarget}[]){
  const status=Object.fromEntries([...new Set([...defaults,...targets])].map(t=>[t,
    !targets.includes(t)?'notChecked':files.some(f=>f.target===t)?'passed':'failed']));
  return {targets,status};
}
export function requirements(target:ItemTarget,version:string,mc:JavaVersion=gameVersion){
  const pin=javaTarget(mc);
  return target==='bedrock'?['Bedrock '+version]:['Minecraft '+mc,'Java '+pin.java,target+' '+pin.loaders[target],
    ...(target==='fabric'?['Fabric API '+pin.api]:[])];
}
export const portableKinds = ['item','texture','recipe','block','entity','model','animation','biome','dimension','trade','particle','loot','script'] as const;
export const scopes=['common','bedrock','java'] as const;
export type Scope=typeof scopes[number];

// Describe what to author from the saved scope. The native storage label
// and the currently selected build profile do not determine this contract.
export function authoringDefaults(defaultScope:Scope){
  const common=defaultScope==='common';
  const defaultTargets:ItemTarget[]=common?[...itemTargets]:defaultScope==='java'?[...loaders]:['bedrock'];
  return {
    framework:'ModLattice 2',
    authoringMode:common?'cross-platform-mod':defaultScope==='java'?'java-mod':'bedrock-native',
    defaultScope,
    defaultTargets,
    authoringRule:common?'Build one shared mod. Keep resources and scripts compatible with every default target.':
      defaultScope==='java'?'Build a Java mod for all default loaders.':'Author for the configured Bedrock target.',
  };
}
export const tabs=['auto','building_blocks','colored_blocks','natural_blocks','functional_blocks','redstone_blocks',
  'tools_and_utilities','combat','food_and_drinks','ingredients','spawn_eggs','none'] as const;
export type Tab=typeof tabs[number];
export const links=['model','texture','animation','biome','loot'] as const;
export type Link=typeof links[number];
export interface PlatformSetting {
  scope:Scope; loaders?:Loader[]; tab?:Tab; links?:Partial<Record<Link,string>>;
}
export interface PlatformEntry extends PlatformSetting {motionConfig?:string; id:string; path:string; kind:string; key?:string; food?:boolean}
export interface PlatformChange {revision:number; ids:string[]; setting:PlatformSetting; preview:boolean}
export const platformKind=(kind:string)=>kind==='modelCollection'?'model':kind==='animationCollection'?'animation':kind;
export const isPortable=(kind:string)=>portableKinds.some(k=>k===platformKind(kind));
export const standalone=(kind:string)=>isPortable(kind)&&!['texture','model','animation'].includes(platformKind(kind));
export const hasJava=(r:ResourceRecord)=>standalone(r.kind)&&loaders.some(l=>applies(r,l));
export function creativeTab(category:unknown,kind:string,food:boolean) {
  if(category==='none')return 'none';
  if(category==='construction')return 'building_blocks';
  if(category==='nature')return 'natural_blocks';
  if(category==='equipment')return 'tools_and_utilities';
  if(food)return 'food_and_drinks';
  return kind==='block'?'functional_blocks':'ingredients';
}
export const itemContract = 'items.v1';
export const itemCapabilities = {
  item: {presets:['plain','food'], shared:['displayName','icon','maxStackSize','nutrition','saturationModifier','use_duration','can_always_eat'],
    overrides:['maxStackSize']},
  texture: {format:'png',square:true},
  recipe: {form:'shapeless',station:'crafting_table',slots:9}
} as const;
export function sharedPreset(preset:unknown) {
  return itemCapabilities.item.presets.some(value=>value===preset);
}
export const scopedTemplates=['block','entity','recipe','trade','loot','biome','dimension','particle','script'] as const;
export function templateScope(scope:Scope|undefined,kind:string,preset?:unknown){
  if(kind==='item'?sharedPreset(preset??'plain'):scopedTemplates.some(k=>k===kind))return scope;
}
export function validModId(id:string) {
  return /^[a-z][a-z0-9_]{1,63}$/.test(id) &&
    !['minecraft','forge','neoforge','fabric','fabricloader','java','modlattice_items'].includes(id);
}

export function itemProfile(loader:Loader):BuildProfile {
  return {id:'java-'+loader,platform:'java',version:gameVersion,mode:'release',
    loader:{id:loader,version:loaderVersions[loader]},
    options:{contract:itemContract,runtime:runtimeVersion,...(loader==='fabric'?{fabricApi}:{})}};
}
function compatibleRuntime(value:unknown){
  if(typeof value!=='string')return false;
  const [major,minor,patch]=runtimeVersion.split('.');
  const match=/^(\d+)\.(\d+)\.(0|[1-9]\d*)$/.exec(value);
  return !!match&&match[1]===major&&match[2]===minor&&Number(match[3])<=Number(patch);
}
export function compatible(profile:BuildProfile, loader:Loader) {
  const pin=itemProfile(loader);
  const options=profile.options;
  return profile.id===pin.id && profile.platform===pin.platform && profile.version===pin.version &&
    profile.mode===pin.mode && profile.loader?.id===loader && profile.loader.version===loaderVersions[loader] &&
    compatibleRuntime(options?.runtime) &&
    options.contract===itemContract &&
    (loader!=='fabric'||options.fabricApi===fabricApi);
}

// Unmarked legacy records belong to their native projection. An explicit common
// resource must never disappear just because a target has no converter for it.
export function applies(record:ResourceRecord,target:ItemTarget) {
  const {scope,loaders:only}=record.properties;
  if(scope==='common')return true;
  if(scope==='java')return target!=='bedrock' && (only===undefined || Array.isArray(only)&&only.includes(target));
  return target==='bedrock';
}
export interface PortableFood {nutrition:number;saturation:number;seconds:number;always:boolean}
export type PortableAction={op:'sendMessage'|'addTag'|'removeTag'; value:string}|{op:'addExperience';value:number};
export interface PortableItem {
  id:string;name:string;stack:number;food?:PortableFood;
  tab:string; actions?:PortableAction[];
  labels:Record<string,string>;png:Uint8Array;
}
export interface PortableRecipe {name:string;ingredients:string[];result:string;count:number;pattern?:string[];key?:Record<string,string>}
export type BlockBox = [number,number,number,number,number,number];
export interface PortableBlock {
  storage?:import('./blockComponents').StorageConfig;
  name:string; tab:string; strength:number; resistance:number; slipperiness:number; light:number;
  collision:BlockBox[]; selection:BlockBox[]; occludes:boolean;
  layer:'solid'|'cutout'|'translucent'; mapColor?:number;
}
export interface Families {
  poses?:Record<string,object>;
  scripts?:object[];
  blocks:PortableBlock[]; entities:object[]; particles:object[]; trades:object[];
  translations?:Record<string,Record<string,string>>;
  files:Record<string,Uint8Array>; labels:Record<string,string>;
}
export interface PortableContent {namespace:string;items:PortableItem[];recipes:PortableRecipe[];families:Families}
