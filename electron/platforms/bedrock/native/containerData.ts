import {isDeepStrictEqual as same} from 'node:util';
import {failure} from '../../../i18n';
import {host,lootPath,mappedLoot,storageId,validPair,validStacks} from './containers';
import {structureIndex,structurePosition,type BlockRecord,type SlotStack,type StructureView} from './structureView';
import type {Node} from './nbt';

export const storageFields={pairx:true,pairz:true,pairlead:true,forceunpair:true,
  Items:{'*':{Slot:true,Count:true,Name:true,Damage:true,WasPickedUp:true}}} as const;
export function readStorage(view:StructureView,nodes:Map<number,Node>){
  const rows=view.blockEntities??[],byIndex=new Map(rows.map(b=>[b.index,b]));
  for(const b of rows){
    const fields=nodes.get(b.index)?.children;
    if(!fields||storageId(host(view,b.index)?.name)!==b.id)continue;
    const {Items,LootTable,pairx,pairz,pairlead,forceunpair}=fields;
    if(Items&&(Items.type!==9||Items.count&&Items.subtype!==10)||LootTable&&(LootTable.type!==8||Items?.count)||
      forceunpair?.value&&pairx)continue;
    const stacks:SlotStack[]=[];
    for(const row of Object.values(Items?.children??{})){
      const f=row.children;
      if(f?.Slot?.type!==1||f.Count?.type!==1||f.Damage?.type!==2||f.Name?.type!==8)break;
      const s:SlotStack={slot:Number(f.Slot.value),name:String(f.Name.value),damage:Number(f.Damage.value),count:Number(f.Count.value)};
      if(row.count!==4+Number(!!f.WasPickedUp)||f.WasPickedUp&&(f.WasPickedUp.type!==1||f.WasPickedUp.value!==0))s.preserve=true;
      stacks.push(s);
    }
    if(stacks.length!==(Items?.count??0)||!validStacks(b.id,stacks))continue;
    const c:NonNullable<BlockRecord['container']>={stacks};
    if(pairx||pairz||pairlead?.value){
      if(pairx?.type!==3||pairz?.type!==3||pairlead&&(pairlead.type!==1||![0,1].includes(Number(pairlead.value))))continue;
      const x=Number(pairx.value)-view.origin[0],z=Number(pairz.value)-view.origin[2];
      if(x<0||x>=view.size[0]||z<0||z>=view.size[2])continue;
      c.pair=structureIndex(view.size,x,structurePosition(view.size,b.index)[1],z);
      if(pairlead?.value)c.lead=true;
    }
    b.container=c;b.items=stacks.length;
  }
  // Do not offer the apparently single half of a broken pair as an
  // independent chest. Adjacency on its own never creates a pair.
  const invalid=new Set<BlockRecord>();
  for(const b of rows){
    const k=b.container?.pair;
    if(k===undefined)continue;
    const other=byIndex.get(k);
    if(!validPair(view,b,other)){
      invalid.add(b);
      if(other?.id==='Chest'&&other.container?.pair===undefined)invalid.add(other);
    }
  }
  for(const b of invalid)delete b.container;
}

type Patch=(old:BlockRecord,next:BlockRecord,before?:string,after?:string)=>void;
function guard(test:unknown):asserts test {if(!test)throw failure('native.lockedNBT');}
export function checkStorage(view:StructureView,next:StructureView,patch?:Patch){
  const complete=mappedLoot(view);
  if(complete)guard(Array.isArray(next.loot)&&mappedLoot(next));
  view.blockEntities?.forEach((b,i)=>{
    const row=next.blockEntities?.[i];
    guard(row);
    const before=b.loot===undefined?undefined:view.loot[b.loot],after=row.loot===undefined?undefined:next.loot[row.loot];
    if(!b.container){
      guard((b.loot===undefined)===(row.loot===undefined));
      if(complete&&row.loot!==undefined)b.loot=row.loot;
      if(complete&&before!==after){
        guard(before!==undefined&&lootPath(after));patch?.(b,row,before,after);
      }
      return;
    }
    const stacks=row.container?.stacks;
    guard(stacks&&validStacks(b.id,stacks)&&(!after||!stacks.length));
    if(before!==after)guard(complete&&(after===undefined||lootPath(after)));
    // Keep every unknown compound on its original side and slot, even during a swap.
    const fixed=(a:SlotStack[])=>a.filter(s=>s.preserve).map(s=>({...s,count:0}));
    guard(same(fixed(stacks),fixed(b.container.stacks)));
    for(const s of stacks)guard(same(s,{slot:s.slot,name:s.name,damage:s.damage,count:s.count,...(s.preserve?{preserve:true}:{})}));
    if(!same(stacks,b.container.stacks)||before!==after)patch?.(b,row,before,after);
    b.container.stacks=stacks;b.items=stacks.length;
    if(complete){
      if(row.loot===undefined)delete b.loot;
      else b.loot=row.loot;
    }
  });
  if(complete)view.loot=next.loot.slice();
  return complete;
}

