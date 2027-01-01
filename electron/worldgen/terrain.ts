import vanilla from './vanilla-1.21.4.json';
import {choice,int,shape,str,argumentIssue,type Schema} from '../agent/core/schema';

export const terrainKey='modlattice:worldgen';
export const modes=['flat','hills','islands','noise'] as const;
export const presets=['overworld','large_biomes','amplified','floating_islands','caves','nether','end'] as const;
export type Mode=typeof modes[number];
export interface Layer {block:string;depth:number}
export interface Band {threshold:number;biome:string;surface:string}
export interface Deposit {block:string;replace:string;minY:number;maxY:number;scale:number;threshold:number}
export interface Piece {block:string;x:number;y:number;z:number;width:number;height:number;length:number}
export interface Feature {spacing:number;chance:number;parts:Piece[]}
export interface Terrain {
  mode:Mode;seed?:number;base?:number;scale?:number;amplitude?:number;octaves?:number;cutoff?:number;
  spawnRadius?:number;blend?:number;seaLevel?:number;fluid?:string;layers?:Layer[];
  biomeScale?:number;regions?:Band[];ores?:Deposit[];features?:Feature[];caves?:{scale:number;threshold:number};
  java?:{preset?:typeof presets[number];biomeSource?:'fixed'|'overworld'|'nether'|'end';decoration?:boolean;
    structures?:boolean;skylight?:boolean;natural?:boolean;ceiling?:boolean;ultrawarm?:boolean;
    ambientLight?:number;coordinateScale?:number;fixedTime?:number;effects?:'overworld'|'the_nether'|'the_end'};
}
const decimal=(minimum:number,maximum:number):Schema=>({type:'number',minimum,maximum});
const list=(items:Schema,maxItems:number,minItems=1):Schema=>({type:'array',items,minItems,maxItems});
const amount=decimal(0,1),y=int(-512,511),id=str(180),flag:Schema={type:'boolean'};
const frequency=int(2,1024);
export const terrainSchema=shape({
  mode:choice(...modes),seed:int(-2147483648,2147483647),base:y,scale:int(4,4096),amplitude:int(0,384),
  octaves:int(1,6),cutoff:amount,spawnRadius:int(0,1024),blend:int(0,1024),seaLevel:y,fluid:id,
  layers:{...list(shape({block:id,depth:int(1,1024)}),12),description:'Top to bottom. Block IDs and thickness in blocks.'},
  biomeScale:int(8,4096),regions:list(shape({threshold:amount,biome:id,surface:id}),7),
  caves:shape({scale:frequency,threshold:amount}),
  ores:list(shape({block:id,replace:id,minY:y,maxY:y,scale:frequency,threshold:amount}),8),
  features:list(shape({spacing:int(3,128),chance:amount,parts:list(shape({block:id,x:int(-64,64),y:int(1,96),z:int(-64,64),
    width:int(1,64),height:int(1,96),length:int(1,64)}),24)}),8),
  java:shape({preset:choice(...presets),biomeSource:choice('fixed','overworld','nether','end'),decoration:flag,structures:flag,
    skylight:flag,natural:flag,ceiling:flag,ultrawarm:flag,ambientLight:amount,coordinateScale:decimal(0.00001,30000000),
    fixedTime:int(0,23999),effects:choice('overworld','the_nether','the_end')},[])
},['mode']);
export const defaultLayers=():Layer[]=>[{block:'minecraft:grass_block',depth:1},{block:'minecraft:dirt',depth:3},{block:'minecraft:stone',depth:60}];

// Defaults for a new plan only. Never move existing layers or heights on load.
export function initialTerrain(mode:Mode,[min,max]:readonly number[]=[-64,320]):Terrain {
  const next:Terrain={mode};
  if(mode==='noise')return next;
  const span=max-min;
  const defaults=resolveTerrain(next);
  const amplitude=Math.min(defaults.amplitude,Math.floor((span-1)/2));
  const base=Math.max(min+amplitude,Math.min(defaults.base,max-1-amplitude));
  if(base!==defaults.base)next.base=base;
  if(amplitude!==defaults.amplitude)next.amplitude=amplitude;
  const depth=defaults.layers.reduce((sum,l)=>sum+l.depth,0);
  if(span<depth){
    next.layers=defaults.layers;
    next.layers.at(-1)!.depth-=depth-span;
  }
  return next;
}

const javaIds={block:new Set(vanilla.block),biome:new Set(vanilla.biome)};
export function terrainTarget(kind:'block'|'biome',id:string,scope?:string){
  return !scope || scope==='bedrock' || !id.startsWith('minecraft:') || javaIds[kind].has(id.slice(10));
}

export function resolveTerrain(config:Terrain){
  const {mode,seed=0,base=64,scale=80,amplitude=mode==='flat'?0:24,octaves=4,cutoff=0.42,
    spawnRadius=0,blend=0,seaLevel,fluid='minecraft:water',layers=defaultLayers(),biomeScale=192,
    regions=[],ores=[],features=[],caves}=config;
  return {mode,seed,base,scale,amplitude,octaves,cutoff,spawnRadius,blend,seaLevel,fluid,layers,biomeScale,regions,ores,features,caves};
}
export type Plan=ReturnType<typeof resolveTerrain>;

export function terrainRefs(config:Terrain){
  const result:{kind:'block'|'biome';id:string;path:(string|number)[]}[]=[];
  const block=(id:string,...path:(string|number)[])=>result.push({kind:'block',id,path});
  if(config.fluid)block(config.fluid,'fluid');
  config.layers?.forEach((l,i)=>block(l.block,'layers',i,'block'));
  config.regions?.forEach((r,i)=>{
    result.push({kind:'biome',id:r.biome,path:['regions',i,'biome']});
    block(r.surface,'regions',i,'surface');
  });
  config.ores?.forEach((o,i)=>{block(o.block,'ores',i,'block');block(o.replace,'ores',i,'replace');});
  config.features?.forEach((f,i)=>f.parts.forEach((p,j)=>block(p.block,'features',i,'parts',j,'block')));
  return result;
}

export function terrainIssue(input:unknown,bounds:readonly number[],scope?:string):string|undefined{
  const invalid=argumentIssue(terrainSchema,input,'worldgen');
  if(invalid)return invalid;
  const config=input as unknown as Terrain;
  const {mode,java}=config;
  if(mode==='noise'){
    if(scope&&scope!=='java')return 'noise (Java)';
    if(Object.keys(config).some(k=>k!=='java'&&k!=='mode'))return 'noise + layers';
    if(java?.decoration!==undefined||java?.structures!==undefined)return 'java.preset';
    return;
  }
  if(java?.preset||java?.biomeSource)return 'java.preset (noise)';
  if(mode==='flat'&&[config.amplitude,config.scale,config.octaves,config.cutoff].some(v=>v!==undefined))return 'flat';
  if(mode!=='islands'&&config.cutoff!==undefined)return 'cutoff';
  const [min,max]=bounds;
  const p=resolveTerrain(config);
  if(p.base-p.amplitude<min||p.base+p.amplitude>=max)return 'base ± amplitude';
  if(p.seaLevel!==undefined&&(p.seaLevel<min||p.seaLevel>=max))return 'seaLevel';
  if(config.fluid&&!Number.isInteger(p.seaLevel)||!['minecraft:water','minecraft:lava'].includes(p.fluid))return 'fluid';
  if(config.biomeScale&&!p.regions.length)return 'biomeScale';
  if(p.layers.reduce((n,l)=>n+l.depth,0)>max-min)return 'layers.depth';
  for(const r of terrainRefs(config)){
    if(!/^[a-z0-9_.-]+:[a-z0-9_.-]+$/.test(r.id)||!terrainTarget(r.kind,r.id,scope))return r.path.join('.')+' '+r.id;
  }
  for(const [i,b] of p.regions.entries())if(b.threshold<=(i?p.regions[i-1].threshold:0)||b.threshold>=1)return 'regions.'+i+'.threshold';
  for(const [i,o] of p.ores.entries()){
    if(o.minY>o.maxY||o.minY<min||o.maxY>=max)return 'ores.'+i+'.height';
    if(!p.layers.some(l=>l.block===o.replace))return 'ores.'+i+'.replace';
  }
  for(const [i,f] of p.features.entries())for(const [j,b] of f.parts.entries()){
    const half=Math.floor(f.spacing/2);
    if(b.x< -half||b.z< -half||b.x+b.width>f.spacing-half||b.z+b.length>f.spacing-half||
       p.base+p.amplitude+b.y+b.height>max)return 'features.'+i+'.parts.'+j;
  }
}
