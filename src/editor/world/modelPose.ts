import type {SceneModels} from '../../../electron/platforms/bedrock/blocks/sceneModels';
import type {Element,Side,Face} from '../../../electron/platforms/bedrock/blocks/projectIcon';
import type {Block,Vec} from '../../../electron/platforms/bedrock/world/types';
import {faceOf} from '../../../electron/platforms/bedrock/world/records';

const aroundY={north:'east',east:'south',south:'west',west:'north',up:'up',down:'down'} as const;
const aroundX={up:'north',north:'down',down:'south',south:'up',east:'east',west:'west'} as const;
const pitchUV={up:180,north:180,down:0,south:0,east:90,west:270};
const turnUV={up:90,down:270,north:0,east:0,south:0,west:0};
function bounds({from:[x,y,z],to:[X,Y,Z]}:Element,side:Side):NonNullable<Face['uv']>{
  switch(side){
    case 'up':return [x,z,X,Z];
    case 'down':return [x,16-Z,X,16-z];
    case 'north':return [16-X,16-Y,16-x,16-y];
    case 'south':return [x,16-Y,X,16-y];
    case 'east':return [16-Z,16-Y,16-z,16-y];
    case 'west':return [z,16-Y,Z,16-y];
  }
}
// Rotate the full local texture frame along with each cuboid, including its
// secondary rotation origin. Freeze automatic UV rectangles before moving it.
function quarter(part:Element,pitch:boolean):Element{
  const map=pitch?aroundX:aroundY,angles=pitch?pitchUV:turnUV;
  const point=([x,y,z]:Vec):Vec=>pitch?[x,z,16-y]:[16-z,y,x];
  const a=point(part.from),b=point(part.to);
  const faces:Element['faces']={};
  for(const side of Object.keys(part.faces) as Side[]){
    const f=part.faces[side];
    if(f)faces[map[side]]={...f,uv:f.uv??bounds(part,side),rotation:((f.rotation??0)+angles[side])%360};
  }
  const result:Element={from:a.map((n,k)=>Math.min(n,b[k])) as Vec,to:a.map((n,k)=>Math.max(n,b[k])) as Vec,faces};
  const r=part.rotation;
  if(r){
    const axes=pitch?{x:'x',y:'z',z:'y'} as const:{x:'z',y:'y',z:'x'} as const;
    result.rotation={...r,origin:point(r.origin),axis:axes[r.axis],angle:r.axis===(pitch?'y':'z')?-r.angle:r.angle};
  }
  return result;
}
export function orientPart(part:Element,x:number,y:number){
  for(let i=0;i<x;i++)part=quarter(part,true);
  for(let i=0;i<y;i++)part=quarter(part,false);
  return part;
}
const rails=['north_south','east_west','ascending_east','ascending_west','ascending_north','ascending_south','south_east','south_west','north_west','north_east'];
const horizontal=['north','east','south','west'];
function properties(b:Block){
  const s=b.states,id=b.name.slice(10);
  const p:Record<string,string>={
    facing:String(s['minecraft:block_face']??s['minecraft:facing_direction']??faceOf(b)),
    open:String(!!s.open_bit),extended:'false',lit:String(id.startsWith('lit_')),
    powered:String(!!s.powered_bit||id.startsWith('powered_')||!!s.output_lit_bit||!!s.button_pressed_bit||!!s.rail_data_bit),
    locked:String(!!s.locked),delay:String(Number(s.repeater_delay??0)+1),mode:s.output_subtract_bit?'subtract':'compare',
    honey_level:String(s.honey_level),hydration:String(s.rehydration_level),eye:String(!!s.end_portal_eye_bit),
    crafting:String(!!s.crafting),triggered:String(!!s.triggered_bit),orientation:String(s.orientation),
    conditional:String(!!s.conditional_bit),ominous:String(!!s.ominous),vault_state:String(s.vault_state),
    attached:String(!!s.attached_bit),shape:rails[Number(s.rail_direction??0)],vertical_direction:s.hanging?'down':'up',
    thickness:s.dripstone_thickness==='merge'?'tip_merge':String(s.dripstone_thickness??'tip'),
    mount:'primary',candles:String(Number(s.candles??0)+1),can_summon:String(!!s.can_summon),bloom:String(!!s.bloom),
    axis:id==='portal'?(s.portal_axis==='z'?'z':'x'):String(s.pillar_axis??'y'),tip:String(!!s.tip),
    hatch:String(s.cracked_state==='max_cracked'?2:s.cracked_state==='cracked'?1:0),
    sculk_sensor_phase:['inactive','active','cooldown'][Number(s.sculk_sensor_phase??0)],
    part:s.head_piece_bit?'head':'foot',rotation:String(s.ground_sign_direction??0),
    pickles:String(Number(s.cluster_count??0)+1),waterlogged:String(!s.dead_bit),hanging:String(!!s.hanging),
    side_chain:['unconnected','left','center','right'][Number(s.powered_shelf_type??0)],
    half:s.upper_block_bit?'upper':'lower',age:String(s.growth??s.age??0),
    berries:String(id.endsWith('_with_berries')),tilt:String(s.big_dripleaf_tilt??'none').replace('_tilt',''),
    flower_amount:String(Math.min(4,Number(s.growth??0)+1)),segment_amount:String(Math.min(4,Number(s.growth??0)+1)),
  };
  if(id.endsWith('candle')||id.endsWith('candle_cake'))p.lit=String(!!s.lit);
  if(id.endsWith('_hanging_sign')&&!s.hanging)p.mount='alternate';
  if((id.endsWith('_sign')||id.endsWith('_shelf')||id==='bed')&&!horizontal.includes(p.facing))p.facing='south';
  if(id==='bamboo'){
    p.age=s.bamboo_stalk_thickness==='thick'?'1':'0';
    p.leaves=String(s.bamboo_leaf_size??'no_leaves').replace('_leaves','').replace(/^no$/,'none');
  }
  if(id==='big_dripleaf'&&s.big_dripleaf_head===0)p.mount='alternate';
  if(id==='seagrass'&&String(s.sea_grass_type).startsWith('double')){
    p.mount='alternate';p.half=s.sea_grass_type==='double_top'?'upper':'lower';
  }
  if(id==='beetroot')p.age=String(Math.floor(Number(p.age)/2));
  if(id==='mangrove_propagule')p.age=String(s.propagule_stage??0);
  if(id==='pitcher_crop')p.age=String(Math.min(4,Number(p.age)));
  if(id==='torchflower_crop')p.age=String(Math.min(1,Number(p.age)));
  if(id==='cocoa')p.age=String(Math.min(2,Number(p.age)));
  if(id==='nether_wart'||id==='sweet_berry_bush')p.age=String(Math.min(3,Number(p.age)));
  if(id==='vine'||id==='sculk_vein'||id==='glow_lichen'){
    const dirs=id==='vine'?['south','west','north','east']:['down','up','south','west','north','east'];
    const mask=Number(s.multi_face_direction_bits??s.vine_direction_bits??0);
    p.up='false';
    dirs.forEach((d,i)=>p[d]=String(!!(mask&(1<<i))));
  }
  if(id==='fire')for(const d of [...horizontal,'up'])p[d]=String(!!s['minecraft:connection_'+d]);
  if(id.endsWith('campfire'))p.lit=!s.extinguished?'true':'false';
  if(id.endsWith('coral_wall_fan'))p.facing=['west','east','north','south'][Number(s.coral_direction)];
  // Java has no vertical ladder or glazed-terracotta model. Use its north
  // preview for legacy permutations while retaining the exact native value.
  if((id==='ladder'||id.endsWith('_glazed_terracotta'))&&!horizontal.includes(p.facing))p.facing='north';
  if(id.endsWith('torch')){
    const d=String(s.torch_facing_direction);
    p.lit=String(!id.startsWith('unlit_'));
    p.mount=horizontal.includes(d)?'alternate':'primary';
    if(p.mount==='alternate')p.facing=horizontal[(horizontal.indexOf(d)+2)%4];
  }
  if(id.endsWith('button')||id==='lever'){
    const d=String(s.lever_direction??p.facing);
    p.face=d.startsWith('up')?'floor':d.startsWith('down')?'ceiling':'wall';
    p.facing=p.face==='wall'?d:d.endsWith('east_west')?'east':'north';
    if(id==='lever')p.powered=p.open;
  }
  if(id.endsWith('pressure_plate')){
    p.power=String(s.redstone_signal??0);p.powered=String(!!s.redstone_signal);
  }
  if(id==='redstone_wire'||id==='trip_wire')for(const d of horizontal)
    p[d]=id==='redstone_wire'?String(s['redstone_'+d]??'none'):String(!!s['minecraft:connection_'+d]);
  return p;
}
export function sceneParts(block:Block,scene:SceneModels){
  const p=properties(block);
  const poses:SceneModels['multipart'][number]['apply'][]=[];
  for(const [key,pose] of Object.entries(scene.variants)){
    if(!key||key.split(',').every(term=>{
      const [k,value]=term.split('=');
      return p[k]===value;
    })){poses.push(pose);break;}
  }
  for(const {any,apply} of scene.multipart)
    if(any.some(cond=>Object.entries(cond).every(([k,v])=>v.split('|').includes(p[k]))))poses.push(apply);
  const parts=poses.flatMap(pose=>scene.parts[pose.model].map(element=>{
    const part=orientPart(element,(pose.x??0)/90,(pose.y??0)/90);
    return pose.z===180?orientPart(part,2,2):part;
  }));
  // Translucent surfaces share a draw pass. Composite the core before the
  // outer shell independently of the order in the source model.
  if(block.name==='minecraft:honey_block')parts.reverse();
  return poses.length?parts:undefined;
}
