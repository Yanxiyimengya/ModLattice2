import {wireParts} from './redstone';
import {sceneParts,orientPart} from './modelPose';
import {faceOf} from '../../../electron/platforms/bedrock/world/records';
import {heading} from '../../../electron/platforms/bedrock/world/transform';
import {stair,stairCorner} from '../../../electron/platforms/bedrock/world/placement';
import {isWater} from '../../../electron/platforms/bedrock/world/stateRules';
import type {Block,Vec,Volume} from '../../../electron/platforms/bedrock/world/types';
import type {Element,Side} from '../../../electron/platforms/bedrock/blocks/projectIcon';
import type {Material} from './tiles';

export const sides:Side[]=['east','west','up','down','south','north'];
const box=(from:Vec,to:Vec):Element=>({from,to,faces:{}});
const cube=box([0,0,0],[16,16,16]);
export const full=(e:Element)=>e.from.every(n=>n===0)&&e.to.every(n=>n===16);
export type Shape=ReturnType<typeof shape>;
export function liquidDepth(depth:number){
  return (depth>=8?8:8-depth)/9;
}

// Integer model units are shared by mesh culling, UVs and the picking ray.
export function shape(block:Block,material?:Material){
  const {states:s}=block;
  const name=block.name.startsWith('minecraft:')?block.name:'';
  const water=isWater(block);
  const lava=/^minecraft:(?:flowing_)?lava$/.test(name);
  const chest=name==='minecraft:ender_chest'||name==='minecraft:chest'||name==='minecraft:trapped_chest'||name.endsWith('copper_chest');
  const shulker=name.endsWith('_shulker_box');
  const transparent=/^minecraft:light_block_\d+$/.test(name)||/leaves|glass|ice$|grate$|slime|honey_block|spawner|cobweb|bars$/.test(name);
  const cross=/short_grass$|tallgrass$|tall_grass$|fern|flower$|poppy|dandelion|sapling|mushroom$|tulip|bush$|roots$|cobweb$|sugar_cane$|reeds$|seagrass$/.test(name)&&!material?.model;
  const wall=/_wall$/.test(name),fence=/(?:_|:)fence$/.test(name);
  const pane=/(?:glass_pane|iron_bars|copper_bars)$/.test(name);
  const gate=wall||fence||pane;
  const posed=name==='minecraft:redstone_wire'?wireParts(block):material?.scene&&sceneParts(block,material.scene);
  if(posed){
    const solid=posed.length===1&&full(posed[0])&&!transparent&&!posed[0].rotation;
    return {parts:posed,solid,cross:false,water,lava,chest,shulker,wall,fence,gate,faces:sides,material,block,waterSpace:undefined};
  }
  let parts=material?.model??[cube];
  if(water||lava)parts=[box([0,0,0],[16,16*liquidDepth(Number(s.liquid_depth??0)),16])];
  // A transparent ground cover must not cull the grass face below it.
  if(/:(wildflowers|pink_petals|leaf_litter)$/.test(name))
    parts=[{...box([0,0,0],[16,1,16]),faces:{up:{texture:''}}}];
  if(/_carpet$/.test(name))parts=[box([0,0,0],[16,1,16])];
  if(/_slab$/.test(name)){
    const top=s['minecraft:vertical_half']==='top'||s.top_slot_bit===1;
    parts=[/double/.test(name)?cube:box([0,top?8:0,0],[16,top?16:8,16])];
  }
  if(/:snow_layer$/.test(name))parts=[box([0,0,0],[16,Math.min(8,1+Number(s.height??0))*2,16])];
  if(gate)parts=[pane?box([7,0,7],[9,16,9]):wall?box([4,0,4],[12,16,12]):box([6,0,6],[10,16,10])];
  if(/_stairs$/.test(name)){
    const d=Number(s.weirdo_direction??0),up=!!s.upside_down_bit;
    const a:Vec=[d===0?8:0,up?0:8,d===2?8:0],b:Vec=[d===1?8:16,up?8:16,d===3?8:16];
    const corner=String(s['minecraft:corner']??'none');
    parts=[box([0,up?8:0,0],[16,up?16:8,16])];
    if(corner==='none')parts.push(box(a,b));
    else{
      const right=corner.endsWith('right');
      const axis=d<2?2:0,positive=right===(d===0||d===3);
      if(corner.startsWith('inner')){
        parts.push(box([...a],[...b]));
        const run=d<2?0:2;
        a[run]=8-a[run];b[run]=24-b[run];
      }
      a[axis]=positive?8:0;b[axis]=positive?16:8;
      parts.push(box(a,b));
    }
  }
  const tex=(part:Element,key:string,rotation=0):Element=>({...part,faces:Object.fromEntries(sides.map(side=>[side,{texture:key,rotation}]))});
  const compass:Side[]=['north','east','south','west'];
  let dir=String(s['minecraft:facing_direction']??s['minecraft:block_face']??faceOf(block));
  const door=name.endsWith('_door'),trap=name.endsWith('trapdoor');
  if(door||trap){
    if(trap)dir=['east','west','south','north'][Number(s.direction)];
    if(door&&s.open_bit)dir=heading(dir,s.door_hinge_bit?3:1);
    const y=s.upside_down_bit?13:0;
    const piece=trap&&!s.open_bit?box([0,y,0],[16,y+3,16]):box([0,0,13],[16,16,16]);
    parts=[door?tex(piece,(name==='minecraft:wooden_door'?'oak_door':name.slice(10))+(s.upper_block_bit?'_top':'_bottom')):piece];
  }
  if(/_fence_gate$|:fence_gate$/.test(name)){
    parts=[box([0,5,7],[2,16,9]),box([14,5,7],[16,16,9])];
    for(const h of [6,13])parts.push(...(s.open_bit?[box([0,h,1],[2,h+3,7]),box([14,h,1],[16,h+3,7])]:[box([2,h,7],[14,h+3,9])]));
  }
  if(/(?:standing|wall)_sign$/.test(name)){
    const plate=box([0,7,7],[16,16,9]);
    if(name.endsWith('wall_sign'))parts=[box([0,4,14],[16,13,16])];
    else {
      dir=compass[(Math.round(Number(s.ground_sign_direction??0)/4)+2)%4];
      parts=[plate,box([7,0,7],[9,7,9])];
    }
  }
  if(name==='minecraft:bed'||name==='minecraft:straw_bed'){
    const z=s.head_piece_bit?0:13;
    parts=[tex(box([0,3,0],[16,9,16]),'red_wool'),tex(box([0,0,z],[3,3,z+3]),'oak_planks'),tex(box([13,0,z],[16,3,z+3]),'oak_planks')];
    if(s.head_piece_bit)parts.push(tex(box([2,9,1],[14,10,6]),'white_wool'));
  }
  // Wire geometry is assembled above with the other posed models.
  if(/_(?:repeater|comparator)$/.test(name)){
    const type=name.endsWith('repeater')?'repeater':'comparator',on=name.startsWith('minecraft:powered_');
    parts=[tex(box([0,0,0],[16,2,16]),type+(on?'_on':''),Math.max(0,compass.indexOf(dir as Side))*90)];
    const torch=(x:number,z:number,h:number)=>tex(box([x-1,2,z-1],[x+1,h,z+1]),'redstone_torch'+(on?'':'_off'));
    parts.push(torch(8,3,s.output_subtract_bit?5:8));
    if(type==='repeater')parts.push(torch(8,7+2*Number(s.repeater_delay??0),8));
    else parts.push(torch(4,12,8),torch(12,12,8));
  }
  if(/button$/.test(name)){
    const depth=s.button_pressed_bit?1:2;
    parts=[dir==='up'?box([5,0,6],[11,depth,10]):dir==='down'?box([5,16-depth,6],[11,16,10]):box([5,6,16-depth],[11,10,16])];
  }
  if(name==='minecraft:lever'){
    const state=String(s.lever_direction),x=s.open_bit?4:10;
    dir=state.endsWith('north_south')?'east':state;
    parts=[tex(box([3,0,5],[13,3,11]),'cobblestone'),tex(box([x,3,7],[x+2,11,9]),'lever')];
    if(state.startsWith('down'))parts=parts.map(p=>pitch(p,2));
    if(compass.includes(state as Side))parts=parts.map(p=>pitch(p,1));
  }
  if(name.endsWith('torch')&&s.torch_facing_direction){
    dir=heading(String(s.torch_facing_direction),2);
    const z=dir==='top'||dir==='unknown'?7:12;
    parts=[box([7,0,z],[9,10,z+2])];
  }
  if(name==='minecraft:hopper'){
    parts=[box([0,10,0],[16,16,16]),box([4,4,4],[12,10,12]),dir==='down'?box([6,0,6],[10,4,10]):box([6,4,0],[10,8,5])];
  }
  if(name==='minecraft:rail'||name.endsWith('_rail')){
    const n=Number(s.rail_direction);
    const texture=name==='minecraft:rail'?(n>=6?'rail_corner':'rail'):name.slice(10);
    parts=[{...box([0,1,0],[16,1,16]),faces:{up:{texture,rotation:(n>=6?n-6:n===1||n===2||n===3?1:0)*90}}}];
  }
  const solid=!water&&!lava&&!transparent&&!cross&&parts.length===1&&full(parts[0])&&
    (!material?.renderMethods||sides.every(face=>material.renderMethods![face]==='opaque'));
  const faces=sides.slice();
  if(s.pillar_axis==='x'||s.pillar_axis==='z'){
    const n=s.pillar_axis==='x'?0:4;
    [faces[n],faces[n+1],faces[2],faces[3]]=['up','down','east','west'];
  }
  const turn=compass.indexOf(dir as Side);
  if(turn>0)for(let i=0;i<4;i++)faces[sides.indexOf(compass[i])]=compass[(4+i-turn)%4];
  if(turn>0&&(chest||door||trap||/button$|lever$|sign$|bed$|_gate$|torch$|hopper$|repeater$|comparator$/.test(name)))parts=parts.map(p=>yaw(p,turn));
  if(name==='minecraft:barrel'||name.endsWith('piston')){
    if(turn!==-1){
      const front=sides.indexOf(compass[turn]);
      [faces[front],faces[front^1],faces[2],faces[3]]=['up','down','north','south'];
    }else if(dir==='down')[faces[2],faces[3]]=['down','up'];
  }else if((dir==='up'||dir==='down')&&/dispenser$|dropper$|observer$/.test(name)){
    [faces[2],faces[3],faces[4],faces[5]]=dir==='up'?['north','south','up','down']:['south','north','down','up'];
  }
  if(name==='minecraft:barrel'&&s.open_bit||name==='minecraft:observer'&&s.powered_bit||/^minecraft:lit_(?:furnace|smoker|blast_furnace)$/.test(name)){
    const side=name.endsWith('barrel')?'up':name.endsWith('observer')?'south':'north';
    const key=side==='up'?'barrel_top_open':side==='south'?'observer_back_on':name.slice(14)+'_front_on';
    parts=parts.map(p=>({...p,faces:{...p.faces,[side]:{texture:key}}}));
  }
  const waterSpace=/_stairs$|_slab$/.test(name)?halfSpaces(parts):undefined;
  return {parts,solid,cross,water,lava,chest,shulker,wall,fence,gate,faces,material,block,waterSpace};
}

// Slab and stair shapes (including corners) are exact unions of half-block cubes.
// Cache their complement once per palette entry for both water and camera tests.
function halfSpaces(parts:Element[]){
  const spaces:Element[]=[];
  const width=parts.length===1?16:8;
  for(let x=0;x<16;x+=width)for(let y=0;y<16;y+=8)for(let z=0;z<16;z+=width){
    if(!parts.some(({from,to})=>x>=from[0]&&x<to[0]&&y>=from[1]&&y<to[1]&&z>=from[2]&&z<to[2]))
      spaces.push(box([x,y,z],[x+width,y+8,z+width]));
  }
  return spaces;
}

function yaw(piece:Element,n:number){
  let from:Vec=[...piece.from],to:Vec=[...piece.to];
  for(let i=0;i<n;i++)[from,to]=[[16-to[2],from[1],from[0]],[16-from[2],to[1],to[0]]];
  return {...piece,from,to};
}
function pitch(piece:Element,n:number){
  let from:Vec=[...piece.from],to:Vec=[...piece.to],faces=piece.faces;
  for(let i=0;i<n;i++){
    [from,to]=[[from[0],from[2],16-to[1]],[to[0],to[2],16-from[1]]];
    faces={...faces,north:faces.up,up:faces.south,south:faces.down,down:faces.north};
  }
  return {...piece,from,to,faces};
}
// Resolve the face after block orientation, not by atlas texture (one PNG
// can be used by both opaque and transparent faces).
export function coversFace(s:Shape,f:number){
  return s.solid||s.material?.renderMethods?.[s.faces[f]]==='opaque';
}

export function neighbor(v:Volume,i:number,x:number,y:number,z:number,cut:number,f:number,c=v.cells){
  const [sx,sy,sz]=v.size,stride=sy*sz;
  return f===0?x+1<sx?c[i+stride]:0:f===1?x?c[i-stride]:0:
    f===2?y<cut?c[i+sz]:0:f===3?y?c[i-sz]:0:f===4?z+1<sz?c[i+1]:0:z?c[i-1]:0;
}

// Before Bedrock stored corners, stair geometry depended on its neighbors.
// Share the derived shapes between the renderer, the pick ray and water tests.
const bends=new WeakMap<Shape,Map<string,Shape>>();
export function shapeAt(v:Volume,shapes:(Shape|undefined)[],i:number,x:number,y:number,z:number){
  const s=shapes[v.cells[i]];
  if(!s||!('weirdo_direction' in s.block.states)||'minecraft:corner' in s.block.states||!stair(s.block))return s;
  const corner=stairCorner(s.block,([dx,,dz])=>{
    const u=x+dx,w=z+dz;
    if(u>=0&&w>=0&&u<v.size[0]&&w<v.size[2])return shapes[v.cells[(u*v.size[1]+y)*v.size[2]+w]]?.block;
  });
  if(corner==='none')return s;
  let variants=bends.get(s);
  if(!variants)bends.set(s,variants=new Map());
  let value=variants.get(corner);
  if(!value){
    value=shape({...s.block,states:{...s.block.states,'minecraft:corner':corner}},s.material);
    variants.set(corner,value);
  }
  return value;
}
export function partsAt(v:Volume,shapes:(Shape|undefined)[],i:number,x:number,y:number,z:number,cut:number){
  const s=shapeAt(v,shapes,i,x,y,z)!;
  if(s.shulker){
    const d=v.blockEntities?.find(b=>b.index===i)?.facing??1;
    if(d===1)return s.parts;
    return s.parts.map(part=>orientPart(part,d===0?2:1,[0,0,0,2,3,1][d]??0));
  }
  if(s.chest&&s.parts.length===3){
    const pair=v.blockEntities?.find(b=>b.index===i)?.container?.pair;
    if(pair!==undefined){
      const axis=Math.abs(pair-i)===1?2:0,positive=pair>i;
      return s.parts.map((part,k)=>{
        const from:Vec=[...part.from],to:Vec=[...part.to];
        if(positive)to[axis]=16;else from[axis]=0;
        if(k===2){if(positive)from[axis]=15;else to[axis]=1;}
        return {...part,from,to};
      });
    }
  }
  if(!s.gate)return s.parts;
  const pane=!s.wall&&!s.fence;
  const post=!s.wall||s.block.states.wall_post_bit!==0;
  const parts=post?s.parts.slice():[],r=s.wall?3:1;
  for(const f of [0,1,4,5]){
    const other=shapes[neighbor(v,i,x,y,z,cut,f)];
    const key=(s.wall?'wall_connection_type_':'minecraft:connection_')+sides[f];
    const state=s.block.states[key];
    if(state!==undefined?(!state||state==='none'):!other||!(coversFace(other,f^1)||s.wall&&other.wall||s.fence&&other.fence||pane&&other.gate&&!other.wall&&!other.fence))continue;
    for(const h of s.wall||pane?[0]:[6,12]){
      const top=pane?16:s.wall?state==='tall'?16:13:h+3,lo=pane?7:s.wall?post?4:8:6,hi=16-lo;
      if(f<2)parts.push(box([f?0:hi,h,8-r],[f?lo:16,top,8+r]));
      else parts.push(box([8-r,h,f===4?hi:0],[8+r,top,f===4?16:lo]));
    }
  }
  return parts.length?parts:s.parts;
}
