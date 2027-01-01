import {leafBlock} from '../compatibility/blockNames';
import {obj} from './check';

// 1.26.71 evaluates these as a layer interval around the block above the trunk.
// Keep the slope and variation explicit even though the schema marks them optional.
export const regularCanopy=(version:string)=>({
  canopy_offset:{min:-3,max:0},min_width:1,canopy_slope:{rise:2,run:1},
  variation_chance:{numerator:1,denominator:2},leaf_block:leafBlock(version,'oak'),
});
export const regularTrunk=()=>({
  trunk_block:'minecraft:oak_log',trunk_height:{range_min:4,range_max:6},height_modifier:{range_min:0,range_max:1},
});

// Bounds checked by FeatureRegistry but absent from Features.html's int_range nodes.
export function treeMinimum(parent:string|undefined,key:string) {
  if (parent==='poplar_canopy' && key==='height') return 4;
  if (parent==='cherry_canopy') {
    if (key==='height') return 4;
    if (key==='radius') return 3;
  }
  if (key==='trunk_height' || key==='trunk_width' || key==='canopy_height' || key==='canopy_radius') return 1;
}
export function aboveTrunk(offset:unknown) {
  return obj(offset) && (typeof offset.min==='number' && offset.min>0 || typeof offset.max==='number' && offset.max>0);
}
