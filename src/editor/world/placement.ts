import type {Block,Vec} from '../../../electron/platforms/bedrock/world/types';
import {doubleSlab,joinsSlab,oriented,singleSlab,stair,stairCorner,type Hit} from '../../../electron/platforms/bedrock/world/placement';
import {matchesKnown,traitsFor} from '../../../electron/platforms/bedrock/world/stateRules';
import {idx,inside,plus,type SceneModel} from './model';
import {shape,full} from './shape';

export interface Placement {point:Vec;block?:Block}
export function resolvePlacement(m:SceneModel,h:Hit,brush?:Block,pinned:readonly string[]=[],merge=true):Placement{
  const v=m.v;
  const at=(p:Vec)=>inside(v,p)?v.palette[v.cells[idx(v,p)]-1]:undefined;
  const point=h.floor?h.point:plus(h.point,h.normal);
  if(!brush||brush.opaque)return {point,block:brush};
  if(merge&&singleSlab(brush.name)){
    const clicked=at(h.point);
    const same=clicked?.name===brush.name&&joinsSlab(h,clicked);
    const target=same?h.point:point;
    const dest=at(target);
    if(dest?.name===brush.name&&!dest.opaque){
      const combined=doubleSlab(m.rules,brush.name);
      if(combined)return {point:target,block:combined};
    }
  }
  const read=(offset:Vec)=>at(plus(point,offset));
  const source=m.rules?.source;
  const traits=!brush.name.startsWith('minecraft:')&&Array.isArray(source)?
    source.find(e=>e.kind==='block'&&e.id===brush.name&&!e.issue)?.blockPlacement:undefined;
  let block=oriented(brush,h,read,b=>{
    if(b.name==='minecraft:air')return false;
    const s=shape(b);
    return !s.cross&&!s.water&&!s.lava&&s.parts.length===1&&full(s.parts[0]);
  },pinned,traits);
  if(stair(block)&&'minecraft:corner' in block.states&&!pinned.includes('minecraft:corner'))
    block.states['minecraft:corner']=stairCorner(block,read);
  if(block!==brush&&m.rules){
    const defs=traitsFor(m.rules,brush.name);
    if(!defs||!matchesKnown(block,defs))block=brush;
  }
  return {point,block};
}
