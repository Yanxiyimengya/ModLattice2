import type {StorageConfig} from '../../application/blockComponents';
import {machineRuntime,machineForm} from './machineRuntime';

// This source is emitted only for packs using block storage. Minecraft owns
// the item stacks in persistent inventories, including all opaque item data.
export function storageRuntime(spec:Record<string,StorageConfig>,types:Record<string,string>,ui:boolean){
  const machines=Object.values(spec).some(c=>!!c.machine);
  return `import {world,system${machines?',ItemStack':''}} from "@minecraft/server";
${ui?'import {ActionFormData} from "@minecraft/server-ui";':''}
const config=${JSON.stringify(spec)};
const types=${JSON.stringify(types)};
const ids=new Set(Object.values(types));
const live=new Map();
const pending=new Set();
const center=b=>({x:b.x+0.5,y:b.y+0.5,z:b.z+0.5});
const inventory=e=>e.getComponent("minecraft:inventory").container;
function at(block){
  return block.dimension.getEntities({location:center(block),maxDistance:0.35}).filter(e=>ids.has(e.typeId));
}
function matches(e,b){
  return e.isValid && b && b.isValid && config[b.typeId] && e.getDynamicProperty("block")===b.typeId;
}
function spill(e){
  if(!e.isValid)return;
  const inv=inventory(e);
  for(let i=0;i<inv.size;i++){
    const item=inv.getItem(i);
    if(!item)continue;
    e.dimension.spawnItem(item,e.location);
    inv.setItem(i);
  }
  live.delete(e.id);
  ${machines?'processors.delete(e.id);':''}
  e.remove();
}
function storage(block){
  if(!block.isValid||!config[block.typeId])return;
  const found=at(block);
  if(found.length>1)throw Error("Ambiguous block storage");
  let e=found[0];
  if(e&&!matches(e,block)){spill(e);e=undefined;}
  if(!e){
    e=block.dimension.spawnEntity(types[config[block.typeId].rows],center(block));
    e.setDynamicProperty("block",block.typeId);
  }
  live.set(e.id,e);
  ${machines?'if(config[block.typeId].machine)attach(e,config[block.typeId].machine);':''}
  return e;
}
function checkKey(key){
  if(typeof key!=="string"||!/^[A-Za-z0-9_:.-]{1,64}$/.test(key))throw Error("storage key");
}
function byteSize(s){
  let bytes=0;
  for(const c of s){
    const cp=c.codePointAt(0);
    bytes+=cp<128?1:cp<2048?2:cp<65536?3:4;
  }
  return bytes;
}
export const blockEntities={
  get(block){
    const e=storage(block);
    if(!e)return;
    const size=inventory(e).size;
    const check=()=>{if(!matches(e,block))throw Error("Detached block entity");};
    const data=()=>JSON.parse(e.getDynamicProperty("data")||"{}");
    const slot=i=>{
      check();
      if(!Number.isInteger(i)||i<0||i>=size)throw Error("storage slot");
      return i;
    };
    return Object.freeze({
      size,
      ${machines?'machine:processors.has(e.id)?controls(processors.get(e.id),check):undefined,':''}
      getData(key){
        check();checkKey(key);
        const obj=data();
        return Object.prototype.hasOwnProperty.call(obj,key)?obj[key]:undefined;
      },
      setData(key,value){
        check();checkKey(key);
        const obj=Object.assign(Object.create(null),data());
        if(value===undefined)delete obj[key];
        else if(typeof value==="boolean"||typeof value==="string"||Number.isFinite(value))obj[key]=value;
        else throw Error("storage value");
        const json=JSON.stringify(obj);
        if(byteSize(json)>8192)throw Error("storage capacity");
        e.setDynamicProperty("data",json);
      },
      itemId(i){return inventory(e).getItem(slot(i))?.typeId;},
      itemCount(i){return inventory(e).getItem(slot(i))?.amount??0;},
      swapSlots(a,b){
        slot(a);slot(b);
        ${machines?'if(processors.has(e.id)&&a!==b)throw Error("Machine slots have fixed roles");':''}
        if(a!==b)inventory(e).swapItems(a,b,inventory(e));
      }
    });
  }
};
function remove(block){for(const e of at(block))spill(e);}
world.afterEvents.playerBreakBlock.subscribe(ev=>{
  if(config[ev.brokenBlockPermutation.type.id])remove(ev.block);
});
world.afterEvents.blockExplode.subscribe(ev=>{
  if(config[ev.explodedBlockPermutation.type.id])remove(ev.block);
});
world.afterEvents.entityLoad.subscribe(({entity})=>{
  if(!ids.has(entity.typeId))return;
  live.set(entity.id,entity);
  ${machines?'const c=config[entity.getDynamicProperty("block")];if(c?.machine)attach(entity,c.machine);':''}
});
// Reconcile command replacements incrementally. Never scan the world or load chunks.
system.runInterval(()=>{
  let budget=Math.min(16,live.size);
  while(budget-->0){
    const [id,e]=live.entries().next().value;
    live.delete(id);
    if(!e.isValid)continue;
    try{
      const block=e.dimension.getBlock(e.location);
      if(block&&!matches(e,block)){spill(e);continue;}
    }finally{if(e.isValid)live.set(id,e);}
  }
},10);
${machines?machineRuntime:''}
${ui&&machines?machineForm:''}
${ui?forms(machines):''}`;
}

const forms=(machines:boolean)=>`
function empty(inv){
  for(let i=0;i<inv.size;i++)if(!inv.getItem(i))return i;
  return -1;
}
function near(player,block,e){
  if(!player.isValid||!matches(e,block)||player.dimension.id!==block.dimension.id)return false;
  const a=player.location,b=center(block);
  return Math.hypot(a.x-b.x,a.y-b.y,a.z-b.z)<=6;
}
async function open(player,block,e){
  const id=player.id;
  if(pending.has(id))return;
  pending.add(id);
  try{
    while(near(player,block,e)){
      const box=inventory(e),bag=inventory(player);
      const held=player.selectedSlotIndex;
      const actions=[];
      const form=new ActionFormData().title(block.typeId.split(":")[1]);
      ${machines?`if(processors.has(e.id)){
        panel(processors.get(e.id),bag,held,box,form,actions);
        const answer=await form.show(player);
        if(answer.canceled||!near(player,block,e)||!actions[answer.selection])break;
        actions[answer.selection]();
        continue;
      }`:''}
      const offer=(from,to,i,icon)=>{
        const item=from.getItem(i);
        if(!item)return;
        form.button(icon+" "+(i+1)+"   "+(item.nameTag||item.typeId.split(":")[1])+" ×"+item.amount);
        actions.push({from,to,i,item});
      };
      if(empty(box)>=0)offer(bag,box,held,"↓");
      for(let i=0;i<box.size;i++)offer(box,bag,i,"↑");
      if(!actions.length)form.button("×");
      const answer=await form.show(player);
      const a=actions[answer.selection];
      if(answer.canceled||!a||!near(player,block,e))break;
      const now=a.from.getItem(a.i),dest=empty(a.to);
      if(dest<0)break;
      if(!now||now.typeId!==a.item.typeId||now.amount!==a.item.amount||now.nameTag!==a.item.nameTag)continue;
      a.from.moveItem(a.i,dest,a.to);
    }
  }finally{pending.delete(id);}
}
world.beforeEvents.playerInteractWithBlock.subscribe(ev=>{
  const {block,player}=ev;
  if(!config[block.typeId]?.open||player.isSneaking)return;
  ev.cancel=true;
  if(ev.isFirstEvent===false)return;
  system.run(()=>{
    if(!player.isValid||!block.isValid||!config[block.typeId]?.open)return;
    const e=storage(block);
    if(e)open(player,block,e).catch(err=>console.warn("ModLattice storage: "+err));
  });
});`;
