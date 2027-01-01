import {originalBlock} from './blockPayload';
import {isDeepStrictEqual as same} from 'node:util';
import {failure} from '../../../i18n';
import {resourceDecision} from '../compatibility/resources';
import {vanillaDecision} from '../compatibility/vanilla';
import {blockStates} from '../compatibility/blockStates';
import {inheritedStates,isWater,matchesStates,safeOverlay,waterAllowed,type StateContext} from '../world/stateRules';
import {structureIndex,structurePosition,type StructureView} from './structureView';

// Compare semantic changes against the disk projection. Historical rows that
// the target cannot describe may remain, but cannot be synthesized by raw edits.
export function checkSceneChanges(old:StructureView,next:StructureView,ctx:StateContext){
  const deny=()=>{throw failure('native.lockedNBT');};
  if(!Array.isArray(next?.palette))deny();
  if(!resourceDecision(ctx.target,'jigsaw').allowed){
    if(!same(old.connectors,next.connectors))deny();
    for(const port of old.connectors){
      const before=old.palette[old.layers?.[0]?.[port.index]??-1];
      const after=next.palette[next.layers?.[0]?.[port.index]??-1];
      if(!same(before,after))deny();
    }
  }
  for(const [i,a] of old.actors?.entries()??[]){
    const id=next.actors?.[i]?.identifier;
    if(a.identifier===id)continue;
    const src=ctx.source;
    if(!id||!(id.startsWith('minecraft:')?vanillaDecision(ctx.target,id,'entity').allowed:
      Array.isArray(src)?src.filter(e=>e.kind==='entity'&&e.id===id&&!e.issue).length===1:src?.resolve('entity',id).length===1))deny();
  }
  // Allow edits to existing stacks with historical names. Only newly
  // introduced names with a definitive version/experiment denial are gated.
  const previousItems=new Set(old.blockEntities?.flatMap(b=>b.container?.stacks.map(s=>s.name)??[]));
  for(const b of next.blockEntities??[])for(const stack of b.container?.stacks??[]){
    if(!stack.name?.startsWith('minecraft:')||previousItems.has(stack.name))continue;
    const result=vanillaDecision(ctx.target,stack.name);
    if(!result.allowed&&result.status!=='unknown')deny();
    previousItems.add(stack.name);
  }
  const changed=new Set<number>();
  for(const [i,row] of next.palette.entries()){
    if(same(row,old.palette[i]))continue;
    changed.add(i);
    if(row?.opaque){originalBlock(row);continue;}
    if(!row?.states||row.name==='minecraft:jigsaw')continue;
    const defs=blockStates(ctx.target,row.name,ctx.source);
    if((Object.keys(row.states).length||defs?.length)&&(!defs||!matchesStates(row,defs)&&!old.palette.some(b=>inheritedStates(b,row,defs))))deny();
  }
  if(!old.layers||!next.layers)return;
  const resized=!same(old.size,next.size);
  if(resized)for(let i=0;i<old.layers[1].length;i++){
    if(!safeOverlay(old.palette[old.layers[1][i]])&&
      structurePosition(old.size,i).some((n,k)=>n>=next.size[k]))deny();
  }
  const hosts=new Map<number,boolean>(),previousHosts=new Map<number,boolean>();
  const indices=next.layers[0];
  if(!Array.isArray(indices)||!Array.isArray(next.layers[1]))deny();
  for(let i=0;i<indices.length;i++){
    const id=indices[i],overlay=next.layers[1][i];
    let prior=i;
    if(resized){
      const [x,y,z]=structurePosition(next.size,i);
      prior=x<old.size[0]&&y<old.size[1]&&z<old.size[2]?structureIndex(old.size,x,y,z):-1;
    }
    const before=old.layers[1][prior]??-1;
    const original=old.layers[0][prior];
    if(original!==id&&next.palette[id]?.opaque&&!next.palette[id].payload)deny();
    if(before===-1&&overlay===-1)continue;
    if(!changed.has(id)&&!changed.has(overlay)&&old.layers[0][prior]===id&&before===overlay)continue;
    const extra=next.palette[overlay];
    if(!safeOverlay(old.palette[before])||!safeOverlay(extra))deny();
    if(isWater(old.palette[before])){
      if(!previousHosts.has(original))previousHosts.set(original,!!old.palette[original]&&waterAllowed(ctx,old.palette[original]));
      if(!previousHosts.get(original))deny();
    }
    if(!isWater(extra))continue;
    if(!hosts.has(id))hosts.set(id,!!next.palette[id]&&waterAllowed(ctx,next.palette[id]));
    if(!hosts.get(id))deny();
  }
}
