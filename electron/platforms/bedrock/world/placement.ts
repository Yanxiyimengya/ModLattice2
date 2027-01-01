import type {Block,Vec} from './types';
import {heading} from './transform';
import {step} from './records';
import {encoded,initialBlock,traitsFor,type StateContext} from './stateRules';

// local is the actual ray contact within the clicked voxel, including for
// sub-boxes. look is the camera forward vector, not the off-centre pick ray.
export interface Hit {point:Vec;normal:Vec;floor:boolean;local:Vec;look:Vec}
const stairs=['east','west','south','north'];
const six=['down','up','north','south','west','east'];
const compass=['south','west','north','east'];
const horizontal=([x,,z]:Vec)=>Math.abs(x)>Math.abs(z)?x>0?'east':'west':z>0?'south':'north';
const nearest=([x,y,z]:Vec)=>Math.abs(y)>Math.max(Math.abs(x),Math.abs(z))?y>0?'up':'down':horizontal([x,y,z]);
const opposite=(d:string)=>six[six.indexOf(d)^1];
const topHit=(h:Hit)=>h.normal[1]<0||h.normal[1]===0&&h.local[1]>.5;
export const stair=(b?:Block)=>!!b&&!b.opaque&&b.name.startsWith('minecraft:')&&b.name.endsWith('_stairs')&&
  stairs[Number(b.states.weirdo_direction)]!==undefined;
export const singleSlab=(name:string)=>name.startsWith('minecraft:')&&name.endsWith('_slab')&&!name.includes('double_');
export function doubleSlab(ctx:StateContext|undefined,name:string){
  const id=name.endsWith('cut_copper_slab')?name.replace('cut_copper_slab','double_cut_copper_slab'):name.replace(/_slab$/,'_double_slab');
  const defs=traitsFor(ctx,id);
  return defs&&initialBlock(id,defs);
}
export function joinsSlab(hit:Hit,b:Block){
  if(hit.floor||b.opaque||!singleSlab(b.name))return false;
  const upper=b.states['minecraft:vertical_half']==='top'||b.states.top_slot_bit===1;
  return hit.normal[1]===0?upper!==(hit.local[1]>.5):upper?hit.normal[1]<0:hit.normal[1]>0;
}

type Read=(offset:Vec)=>Block|undefined;
// Check the higher step first. A parallel run on the other side of the
// bend prevents the end of a wide staircase from gaining a false corner.
export function stairCorner(block:Block,read:Read){
  const facing=stairs[Number(block.states.weirdo_direction)];
  const same=(b?:Block)=>stair(b)&&!!b?.states.upside_down_bit===!!block.states.upside_down_bit;
  for(const outer of [true,false]){
    const other=read(step(outer?facing:opposite(facing)));
    if(!other||!same(other))continue;
    const side=stairs[Number(other.states.weirdo_direction)];
    if(side===facing||side===opposite(facing))continue;
    const guard=read(step(outer?opposite(side):side));
    if(same(guard)&&guard?.states.weirdo_direction===block.states.weirdo_direction)continue;
    return (outer?'outer_':'inner_')+(heading(facing,3)===side?'left':'right');
  }
  return 'none';
}
function hinge(face:string,hit:Hit,read:Read,solid:(b:Block)=>boolean){
  const left=step(heading(face,3)),right=step(heading(face,1));
  const full=(b?:Block)=>Number(!!b&&solid(b));
  const weight=(p:Vec)=>full(read(p))+full(read([p[0],1,p[2]]));
  const door=(b?:Block)=>b?.name.endsWith('_door')&&!b.states.upper_block_bit;
  const balance=weight(right)-weight(left);
  if(door(read(left))&&!door(read(right))||balance>0)return true;
  if(door(read(right))&&!door(read(left))||balance<0)return false;
  return right[0]*(hit.local[0]-hit.normal[0]-.5)+right[2]*(hit.local[2]-hit.normal[2]-.5)>0;
}

export function storageDirection(name:string,hit:Hit){
  const face=nearest(hit.normal);
  if(name.endsWith('shulker_box'))return six.indexOf(face);
  if(name==='minecraft:hopper')return hit.normal[1]?0:six.indexOf(opposite(face));
  return six.indexOf(opposite(/:(barrel|dispenser|dropper)$/.test(name)?nearest(hit.look):horizontal(hit.look)));
}

export function oriented(block:Block,hit:Hit,read:Read,solid:(b:Block)=>boolean,pinned:readonly string[]=[],
  traits?:{states:string[];offset:number}){
  if(block.opaque)return block;
  const name=block.name.slice(10),states={...block.states};
  const set=(key:string,value:string|number|boolean)=>{
    if(Object.hasOwn(states,key)&&!pinned.includes(key))states[key]=encoded(value);
  };
  const forward=horizontal(hit.look),back=opposite(forward),face=nearest(hit.normal);
  if(!block.name.startsWith('minecraft:')){
    if(!traits)return block;
    for(const key of traits.states){
      if(key==='minecraft:cardinal_direction')set(key,heading(forward,traits.offset/90));
      if(key==='minecraft:facing_direction')set(key,heading(nearest(hit.look),traits.offset/90));
      if(key==='minecraft:block_face')set(key,face);
      if(key==='minecraft:vertical_half')set(key,topHit(hit)?'top':'bottom');
    }
    return {...block,states};
  }
  const wall=hit.normal[1]===0,trap=name.endsWith('trapdoor');
  if(name==='pointed_dripstone'||name==='sulfur_spike'||name==='lantern'||name.endsWith('_lantern')||name==='mangrove_propagule')
    set('hanging',hit.normal[1]<0);
  if(name.endsWith('_hanging_sign'))set('hanging',!wall);
  const along=name.endsWith('_door')||name.endsWith('fence_gate')||name.endsWith('bed')||name.endsWith('stairs');
  const direction=along?forward:back;
  set('pillar_axis',hit.normal[0]?'x':hit.normal[2]?'z':'y');
  set('weirdo_direction',stairs.indexOf(forward));
  set('upside_down_bit',topHit(hit));
  set('minecraft:vertical_half',topHit(hit)?'top':'bottom');
  set('top_slot_bit',topHit(hit));
  set('minecraft:block_face',face);
  set('minecraft:cardinal_direction',direction);
  set('direction',trap?stairs.indexOf(wall?face:back):compass.indexOf(direction));
  if(name.endsWith('_door'))set('door_hinge_bit',hinge(String(states['minecraft:cardinal_direction']??compass[Number(states.direction)]),hit,read,solid));
  if(name.endsWith('torch'))set('torch_facing_direction',wall?opposite(face):'top');
  if(name.endsWith('rail'))set('rail_direction',Number(['east','west'].includes(forward)));
  if(name.endsWith('coral_wall_fan'))set('coral_direction',['west','east','north','south'].indexOf(wall?face:back));
  if(name==='lever')set('lever_direction',wall?face:face+(['east','west'].includes(forward)?'_east_west':'_north_south'));
  if(name.endsWith('standing_sign')||name.endsWith('standing_banner')||name.endsWith('hanging_sign'))
    set('ground_sign_direction',(Math.round(Math.atan2(hit.look[0],-hit.look[2])*8/Math.PI)+16)%16);
  const attached=/button$|^ladder$|wall_sign$|hanging_sign$|wall_banner$|frame$|end_rod$|lightning_rod$|amethyst_bud$|amethyst_cluster$/.test(name);
  const facing=attached?(wall||!/ladder|wall_sign|wall_banner/.test(name)?face:back):
    name==='observer'?nearest(hit.look):/piston$|^(barrel|dispenser|dropper)$/.test(name)?opposite(nearest(hit.look)):direction;
  set('facing_direction',six.indexOf(facing));
  set('minecraft:facing_direction',facing);
  return {...block,states};
}
