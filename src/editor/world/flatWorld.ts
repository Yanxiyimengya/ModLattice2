import {air,plain,type Snapshot} from '../../../electron/platforms/bedrock/world/types';
import {waterSource} from '../../../electron/platforms/bedrock/world/stateRules';
import {blank,idx} from './model';

// Only synthetic worlds can opt into a water surface. Imported cells are never changed.
export function flatWorld(side=48,water=false):Snapshot {
  const v=blank([side,32,side]);
  const empty=v.palette.push(plain(air));
  const rock=v.palette.push(plain('minecraft:bedrock'));
  const soil=v.palette.push(plain('minecraft:dirt'));
  const grass=v.palette.push(plain('minecraft:grass_block'));
  const liquid=water?v.palette.push(waterSource()):0;
  const sand=water?v.palette.push(plain('minecraft:sand')):0;
  v.cells.fill(empty);
  const center=side/2;
  for(let x=0;x<side;x++)for(let z=0;z<side;z++){
    // Keep a dry bank under the default camera. Extend the water past
    // the render distance so its visibility is governed by the fog profile.
    const pool=water&&x>=center-9;
    const start=idx(v,[x,0,z]);
    v.cells[start]=rock;
    v.cells[start+side]=pool?sand:soil;
    v.cells[start+2*side]=pool?liquid:soil;
    v.cells[start+3*side]=pool?liquid:grass;
  }
  return {volume:v,id:'f1'.repeat(32),name:'Flat',dim:0,dims:[0],chunks:[],x:center,z:center,
    radius:Math.floor(side/32),warnings:0,writable:false};
}

// Open sight lines around the aiming point. The contrasting compass arms
// make the orientation visible even when looking straight down.
export function cameraSample(){
  const v=flatWorld(64).volume;
  const tile=v.palette.push(plain('minecraft:smooth_stone'));
  const border=v.palette.push(plain('minecraft:stone_bricks'));
  const gold=v.palette.push(plain('minecraft:gold_block'));
  const xAxis=v.palette.push(plain('minecraft:red_concrete'));
  const zAxis=v.palette.push(plain('minecraft:blue_concrete'));
  for(let x=-7;x<=7;x++)for(let z=-7;z<=7;z++){
    const r=Math.max(Math.abs(x),Math.abs(z));
    if(r>5&&x&&z)continue;
    v.cells[idx(v,[32+x,3,32+z])]=z===0&&x>0?xAxis:x===0&&z>0?zAxis:r===5?border:tile;
  }
  v.cells[idx(v,[32,4,32])]=border;
  v.cells[idx(v,[32,5,32])]=gold;
  return v;
}

// A read-only light sample. Keep the platform out of the imported-world path.
export function lightSample(block:string,water=false):Snapshot{
  const sample=flatWorld(48,water),v=sample.volume;
  const tile=v.palette.push(plain('minecraft:smooth_stone'));
  const edge=v.palette.push(plain('minecraft:stone_bricks'));
  const lamp=v.palette.push(plain(block));
  for(let x=-5;x<=4;x++)for(let z=-4;z<=5;z++){
    const border=x===4||z===-4;
    v.cells[idx(v,[24+x,3,24+z])]=border?edge:tile;
    if(border)for(let y=4;y<=6;y++)v.cells[idx(v,[24+x,y,24+z])]=y===6?edge:tile;
  }
  v.cells[idx(v,[24,4,24])]=edge;
  v.cells[idx(v,[24,5,24])]=lamp;
  return sample;
}
