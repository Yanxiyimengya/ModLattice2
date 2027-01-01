import runtime from './runtimeBlocks.json';
import {blockStates,type BlockState,type StateSource} from '../compatibility/blockStates';
import {context,versionNumber,type TargetLike} from '../compatibility/target';
import {vanillaDecision} from '../compatibility/vanilla';
import {plain,air,type Block} from './types';

export type StateContext={target:TargetLike;source?:StateSource};
export const encoded=(v:string|number|boolean)=>typeof v==='boolean'?Number(v):v;
const tag=(v:string|number|boolean)=>typeof v==='boolean'?1:typeof v==='number'?3:8;
export function initialBlock(name:string,states:readonly BlockState[]){
  const block=plain(name),types:Record<string,number>={};
  for(const state of states){
    const observed=(runtime.defaults as Record<string,Record<string,boolean|string|number>>)[name.slice(10)]?.[state.name];
    // A new brush starts on a floor. Imported permutations keep their native values.
    const floor=state.name==='torch_facing_direction'?'top':state.name==='lever_direction'?'up_north_south':
      state.name==='facing_direction'&&name.endsWith('_button')?1:undefined;
    const value=floor!==undefined&&state.values.includes(floor)?floor:state.name==='persistent_bit'&&state.values.includes(true)?true:
      observed!==undefined&&state.values.includes(observed)?observed:state.values[0];
    block.states[state.name]=encoded(value);
    types[state.name]=tag(value);
  }
  if(states.length)block.types=types;
  return block;
}
export function changeState(block:Block,key:string,value:string|number|boolean):Block{
  return {...block,states:{...block.states,[key]:encoded(value)}};
}
export function matchesStates(block:Block,states:readonly BlockState[]){
  return Object.keys(block.states).length===states.length&&matchesKnown(block,states);
}
export function matchesKnown(block:Block,states:readonly BlockState[]){
  return !block.opaque&&states.every(s=>
    s.values.some(v=>encoded(v)===block.states[s.name]&&tag(v)===(block.types?.[s.name]??(typeof v==='string'?8:3))));
}
export const structuralKey=(k:string)=>['head_piece_bit','upper_block_bit','occupied_bit','minecraft:multi_block_part'].includes(k);
export function inheritedStates(before:Block,after:Block,defs:readonly BlockState[]){
  return before.name===after.name&&before.version===after.version&&matchesKnown(before,defs)&&matchesKnown(after,defs)&&
    JSON.stringify(before.types)===JSON.stringify(after.types)&&Object.keys(before.states).length===Object.keys(after.states).length&&
    Object.keys(before.states).every(k=>defs.some(d=>d.name===k)||before.states[k]===after.states[k]);
}
export function traitsFor(ctx:StateContext|undefined,name:string){
  if(!ctx)return;
  const vanilla=name.startsWith('minecraft:');
  if(vanilla&&!vanillaDecision(ctx.target,name,'block').allowed)return;
  const defs=blockStates(ctx.target,name,ctx.source);
  if(!defs||defs.some(s=>!s.values.length||s.name==='minecraft:multi_block_part'||!/^([\w.:-]{1,150})$/.test(s.name)||s.name==='__proto__'))return;
  if(!vanilla)return defs;
  return defs.map(s=>{
    if(s.name==='facing_direction'&&name==='minecraft:hopper')return {...s,values:s.values.filter(v=>v!==1)};
    if(s.name==='rail_direction'&&name!=='minecraft:rail')return {...s,values:s.values.filter(v=>Number(v)<6)};
    return s;
  });
}
// Bedrock's flattened leaf IDs store water in the second layer. Exclude
// legacy combined IDs and unrelated suffix matches (including custom blocks).
const leaves=new Set([
  'oak','spruce','birch','jungle','acacia','dark_oak','mangrove','cherry','pale_oak','azalea',
].map(wood=>'minecraft:'+wood+'_leaves').concat('minecraft:azalea_leaves_flowered'));
const waterIds=new Set(runtime.water.map(k=>'minecraft:'+k));
export const waterHost=(name:string)=>waterIds.has(name)||leaves.has(name)||/^minecraft:(?:[a-z0-9_]+_(?:fence|stairs|slab)|iron_bars|glass_pane|[a-z_]+_stained_glass_pane)$/.test(name)&&!name.includes('double');
export function waterAllowed(ctx:StateContext|undefined,block:Block){
  const defs=traitsFor(ctx,block.name);
  if(!ctx||!defs||!matchesKnown(block,defs))return false;
  if(block.name.startsWith('minecraft:'))return context(ctx.target).version==='1.26.70'?waterIds.has(block.name):waterHost(block.name);
  const src=ctx.source;
  if(!src||versionNumber(context(ctx.target).version)<versionNumber('1.21.60'))return false;
  if(Array.isArray(src))return !!src.find(e=>e.kind==='block'&&e.id===block.name&&!e.issue)?.blockWater;
  const path=src.resolve('block',block.name)[0]?.path;
  return !!path&&!!src.files.get(path)?.blockWater;
}
// The same check is used by the inspector, checked document edits and the agent.
export function editState(ctx:StateContext|undefined,block:Block,key:string,value:unknown){
  const defs=traitsFor(ctx,block.name);
  const option=defs?.find(s=>s.name===key)?.values.find(n=>n===value);
  if(!defs||option===undefined||!matchesKnown(block,defs)||structuralKey(key))return;
  return changeState(block,key,option);
}
export function compatibleLayers(ctx:StateContext|undefined,block?:Block,extra?:Block){
  return safeOverlay(extra)&&(!isWater(extra)||!!block&&waterAllowed(ctx,block));
}
export const waterSource=():Block=>({...plain('minecraft:water'),states:{liquid_depth:0},types:{liquid_depth:3}});
export function isWater(b?:Block){
  return !!b&&!b.opaque&&['minecraft:water','minecraft:flowing_water'].includes(b.name)&&(
    !Object.keys(b.states).length||Object.keys(b.states).length===1&&Number.isInteger(b.states.liquid_depth)&&
    Number(b.states.liquid_depth)>=0&&Number(b.states.liquid_depth)<=15&&(b.types?.liquid_depth??3)===3);
}
export function safeOverlay(b?:Block){return !b||!b.opaque&&b.name===air&&!Object.keys(b.states).length||isWater(b);}
