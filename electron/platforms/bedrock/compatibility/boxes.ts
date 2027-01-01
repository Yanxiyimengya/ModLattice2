import { capability } from './bedrock';
import type { Context } from './target';

export const boxHeight = (ctx:Context,key:string) =>
  key==='minecraft:collision_box' && capability(ctx,'block.collision_box.extended').allowed ? 24 : 16;

function triple(value:unknown):value is number[] {
  return Array.isArray(value) && value.length===3 && value.every(Number.isFinite);
}
export function boxFits(value:{origin?:unknown;size?:unknown;min?:unknown;max?:unknown},height=16,corners=false) {
  if (!value || typeof value!=='object' || Array.isArray(value)) return false;
  if ('min' in value || 'max' in value) {
    const {min=[0,0,0],max=[16,24,16]}=value;
    return corners && !('origin' in value || 'size' in value) && triple(min) && triple(max) &&
      min.every((v,i)=>v>=0 && v<max[i] && max[i]<=(i===1?height:16));
  }
  const {origin=[-8,0,-8],size=[16,16,16]}=value;
  return triple(origin) && triple(size) && [-8,0,-8].every((min,i) =>
    origin[i]>=min && size[i]>=0 && origin[i]+size[i]<=min+(i===1?height:16));
}
