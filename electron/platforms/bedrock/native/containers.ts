import {simpleRecord} from '../world/records';
import {failure} from '../../../i18n';
import {vanillaDecision,vanillaNames} from '../compatibility/vanilla';
import {blockStates} from '../compatibility/blockStates';
import {changeState,initialBlock,type StateContext} from '../world/stateRules';
import type {Block,StoredItems} from '../world/types';
import {signature} from '../world/types';
import {structureBlock,structureIndex,structurePosition,type SlotStack,type BlockRecord,type StructureView} from './structureView';

export const storageTypes=['chest','trapped_chest','barrel','undyed_shulker_box','dispenser','dropper','hopper'] as const;
export function storageId(name?:string){
  if(!name?.startsWith('minecraft:'))return;
  switch(name.slice(10)){
    case 'chest':case 'trapped_chest':return 'Chest';
    case 'barrel':return 'Barrel';
    case 'hopper':return 'Hopper';
    case 'dropper':return 'Dropper';
    case 'dispenser':return 'Dispenser';
    case 'lit_furnace':case 'furnace':return 'Furnace';
    case 'lit_smoker':case 'smoker':return 'Smoker';
    case 'lit_blast_furnace':case 'blast_furnace':return 'BlastFurnace';
    default:if(/^(?:minecraft:)(?:waxed_)?(?:(?:exposed|weathered|oxidized)_)?copper_chest$/.test(name))return 'Chest';
      if(/^minecraft:(undyed|white|orange|magenta|light_blue|yellow|lime|pink|gray|light_gray|silver|cyan|purple|blue|brown|green|red|black)_shulker_box$/.test(name))return 'ShulkerBox';
  }
}
export function storageCatalog(ctx:StateContext){
  const names=[...vanillaNames(ctx.target,'block')].filter(name=>storageId(name)&&blockStates(ctx.target,name,ctx.source));
  const priority=(name:string)=>{const k=storageTypes.findIndex(type=>'minecraft:'+type===name);return k<0?storageTypes.length:k;};
  return names.sort((a,b)=>priority(a)-priority(b));
}
export const slots=(id:string)=>['Furnace','BlastFurnace','Smoker'].includes(id)?3:id==='Hopper'?5:id==='Dispenser'||id==='Dropper'?9:27;
export const lootPath=(s:unknown):s is string=>typeof s==='string'&&s.length<=256&&
  /^loot_tables\/(?:[\w.-]+\/)*[\w.-]+\.json$/.test(s)&&!s.includes('..')&&!s.includes('/./');
export function validStacks(id:string,stacks:SlotStack[]){
  const seen=new Set<number>();
  return Array.isArray(stacks)&&stacks.length<=slots(id)&&stacks.every(s=>{
    if(!s||seen.has(s.slot))return false;
    seen.add(s.slot);
    return Number.isInteger(s.slot)&&s.slot>=0&&s.slot<slots(id)&&structureBlock(s.name)&&s.name!=='minecraft:air'&&
      Number.isInteger(s.damage)&&s.damage>=-32768&&s.damage<=32767&&Number.isInteger(s.count)&&s.count>=1&&s.count<=64;
  });
}
export function host(v:StructureView,index:number){return v.palette[v.layers?.[0][index]??-1];}
export function validPair(v:StructureView,b:BlockRecord,other?:BlockRecord){
  const a=b.container,c=other?.container;
  if(!a||!c||!other||b.id!=='Chest'||other.id!==b.id||c.pair!==b.index||a.pair!==other.index||!!a.lead===!!c.lead)return false;
  const left=host(v,b.index),right=host(v,other.index);
  const [x,y,z]=structurePosition(v.size,b.index),[i,j,k]=structurePosition(v.size,other.index);
  if(!left||!right||left.name!==right.name||y!==j||Math.abs(i-x)+Math.abs(k-z)!==1)return false;
  const face=(r:typeof left)=>r.states['minecraft:cardinal_direction']??r.states.facing_direction;
  const d=face(left);
  return d===face(right)&&(x===i?['east','west',4,5]:['north','south',2,3]).includes(d);
}
function guard(ok:unknown):asserts ok {if(!ok)throw failure('native.lockedNBT');}
export function canonicalStorage(v:StructureView){
  const rows=v.blockEntities??[],byIndex=new Map(rows.map(b=>[b.index,b])),loot:string[]=[];
  guard(rows.length<=2048&&byIndex.size===rows.length);
  const records=rows.map(b=>{
    const {container:c,index,id}=b;
    guard(Number.isInteger(index)&&host(v,index));
    if(!c){
      const plain=simpleRecord(host(v,index).name,index);
      guard(plain&&!plain.container&&plain.id===id);
      return plain;
    }
    guard(storageId(host(v,index)?.name)===id&&validStacks(id,c.stacks));
    const r:BlockRecord={index,id,items:c.stacks.length,container:{stacks:c.stacks.map(({slot,count,name,damage})=>({slot,count,name,damage}))}};
    if(b.facing!==undefined){
      guard(id==='ShulkerBox'&&Number.isInteger(b.facing)&&b.facing>=0&&b.facing<=5);
      if(b.facing!==1)r.facing=b.facing;
    }
    if(c.pair!==undefined){
      guard(validPair(v,b,byIndex.get(c.pair)));r.container!.pair=c.pair;
      if(c.lead)r.container!.lead=true;
    }
    if(b.loot!==undefined){
      const path=v.loot[b.loot];
      guard(!c.stacks.length&&lootPath(path));
      r.loot=loot.push(path)-1;
    }
    return r;
  }).sort((a,b)=>a.index-b.index);
  return {records,loot};
}
export function canStore(v:StructureView,index:number){
  const n=v.layers?.[0]?.[index];
  return !!v.layout&&(n===-1||v.palette[n??-1]?.name==='minecraft:air')&&v.layers?.[1][index]===-1&&!v.protected.includes(index);
}
// Loot indices are positional in the projection. Rebuild them only when the
// entire mapping is known, including unrelated block entities with LootTable.
export function mappedLoot(v:StructureView){
  const keys=v.blockEntities?.flatMap(b=>b.loot===undefined?[]:[b.loot])??[];
  return keys.length===v.loot.length&&keys.every((n,i)=>n===i);
}
export function storageEdit(v:StructureView,edits:{index:number;stacks:SlotStack[];loot?:string}[]){
  const loot:string[]=[],complete=mappedLoot(v);
  const blockEntities=v.blockEntities?.map(b=>{
    const edit=edits.find(a=>a.index===b.index);
    const r={...b},path=edit?edit.loot:b.loot===undefined?undefined:v.loot[b.loot];
    if(edit){
      guard(b.container&&validStacks(b.id,edit.stacks)&&(!path||lootPath(path)&&!edit.stacks.length));
      r.container={...b.container,stacks:edit.stacks};r.items=edit.stacks.length;
      if(!complete)guard(path===(b.loot===undefined?undefined:v.loot[b.loot]));
    }
    if(complete){
      if(path!==undefined)r.loot=loot.push(path)-1;
      else delete r.loot;
    }
    return r;
  });
  return {...v,blockEntities,loot:complete?loot:v.loot};
}
export function storageCell(block:Block,items:StoredItems,origin=[0,0,0]):StructureView{
  const id=storageId(block.name);
  guard(id&&items&&validStacks(id,items.stacks)&&items.stacks.every(s=>!s.preserve)&&
    (items.loot===undefined||lootPath(items.loot)&&!items.stacks.length));
  const row:BlockRecord={index:0,id,items:items.stacks.length,container:{stacks:items.stacks}};
  if(items.loot)row.loot=0;
  return {size:[1,1,1],origin,format_version:1,entities:0,layout:true,palette:[block],
    blockEntities:[row],layers:[[0],[-1]],protected:[0],connectors:[],loot:items.loot?[items.loot]:[]};
}
export function storageBlock(name:string,direction:number,ctx:StateContext){
  const id=storageId(name),defs=blockStates(ctx.target,name,ctx.source);
  guard(id&&defs&&vanillaDecision(ctx.target,name,'block').allowed&&Number.isInteger(direction)&&direction>=0&&direction<=5&&!(id==='Hopper'&&direction===1));
  let block=initialBlock(name,defs);
  if('minecraft:cardinal_direction' in block.states){guard(direction>=2);block=changeState(block,'minecraft:cardinal_direction',['north','south','west','east'][direction-2]);}
  else if('facing_direction' in block.states)block=changeState(block,'facing_direction',direction);
  return block;
}
export function addStorage(v:StructureView,index:number,type:string,direction:number,double:boolean,ctx:StateContext){
  const name='minecraft:'+type,block=storageBlock(name,direction,ctx),id=storageId(name)!;
  guard(!double||id==='Chest');
  const cells=[index];
  if(double){
    const [x,y,z]=structurePosition(v.size,index);
    // The second half lies to the right of a player looking at the front.
    const i=x+(direction===2?-1:direction===3?1:0),k=z+(direction===4?1:direction===5?-1:0);
    if(i<0||k<0||i>=v.size[0]||k>=v.size[2])throw failure('native.boundsNBT');
    cells.push(structureIndex(v.size,i,y,k));
  }
  if(!cells.every(n=>canStore(v,n)))throw failure('native.boundsProtected');
  const palette=v.palette.slice(),layers=v.layers!.map(a=>a.slice());
  let number=palette.findIndex(p=>!p.opaque&&signature(p)===signature(block));
  if(number<0)number=palette.push(block)-1;
  const records=v.blockEntities?.map(b=>({...b}))??[];
  cells.forEach((n,i)=>{
    layers[0][n]=number;
    records.push({index:n,id,items:0,...(id==='ShulkerBox'&&direction!==1?{facing:direction}:{}),container:{stacks:[],...(double?{pair:cells[1-i],...(!i?{lead:true as const}:{})}:{})}});
  });
  return {...v,palette,layers,blockEntities:records.sort((a,b)=>a.index-b.index),protected:[...v.protected,...cells].sort((a,b)=>a-b)};
}
export function removeStorage(v:StructureView,index:number){
  const record=v.blockEntities?.find(b=>b.index===index);
  guard(v.layout&&record?.container);
  const cells=[index];
  if(record.container.pair!==undefined)cells.push(record.container.pair);
  const next:StructureView=storageEdit(v,cells.map(n=>({index:n,stacks:[]})));
  next.blockEntities=next.blockEntities?.filter(b=>!cells.includes(b.index));
  if(!next.blockEntities?.length)delete next.blockEntities;
  next.protected=v.protected.filter(i=>!cells.includes(i));
  next.layers=v.layers!.map(a=>a.slice());
  for(const n of cells){next.layers[0][n]=next.layers[1][n];next.layers[1][n]=-1;}
  return next;
}
