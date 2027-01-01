import { read as readField } from '../../../serialization/values';
import {obj,int32} from './check';

export const searchAxes=['-x','+x','-y','+y','-z','+z'] as const;
export type Offset=[number,number,number];
export type SearchVolume={min:Offset;max:Offset};
export function triple(v:unknown):v is Offset {
  return Array.isArray(v) && v.length===3 && int32(v[0]) && int32(v[1]) && int32(v[2]);
}
export function orderedVolume(v:unknown):v is SearchVolume {
  if (!obj(v)) return false;
  const {min,max}=v;
  return triple(min) && triple(max) && min.every((n,i)=>n<=max[i]);
}

// Display only the traversal direction and bounds. Generating valid positions
// requires the actual world, generator and results of the referenced feature.
export function searchSweep(d:unknown) {
  const box=readField(d,'search_volume');
  const axis=readField(d,'search_axis');
  const required=readField(d,'required_successes')===undefined?1:readField(d,'required_successes');
  if (!orderedVolume(box) || typeof axis!=='string' || !searchAxes.some(k=>k===axis) || !int32(required) || required<1) return;
  const i='xyz'.indexOf(axis[1]);
  const negative=axis[0]==='-';
  return {axis:axis as typeof searchAxes[number],min:box.min,max:box.max,required,
    first:negative?box.max[i]:box.min[i],last:negative?box.min[i]:box.max[i]};
}
export function surfaceThreshold(d:unknown) {
  const value=readField(d,'minimum_distance_below_surface')===undefined?0:readField(d,'minimum_distance_below_surface');
  return int32(value)?{distance:value,generator:'overworld',minGeneration:'1.18'}:undefined;
}
