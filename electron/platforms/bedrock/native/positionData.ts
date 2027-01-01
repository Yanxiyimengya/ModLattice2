import type {CellRecord as BlockRecord} from '../world/types';
import {valid,readRoot,type Node} from './nbt';
import {partner,leader} from '../world/records';
import {itemList,encodeStack,tag,string} from './stackTags';
import {validStacks} from './containers';
import {storageFields} from './containerData';

export const positionFields={...storageFields,id:true,x:true,y:true,z:true,CustomName:true,LootTable:true,LootTableSeed:true,
  facing:true,AttachedBlocks:true,BreakBlocks:true,pistonPosX:true,ExitPortal:true,State:true} as const;
const root=Buffer.of(10,0,0);
const field=(name:string)=>Buffer.concat([Buffer.of(10,name.length,0),Buffer.from(name)]);
export const wrapActor=(bytes:Buffer)=>Buffer.concat([field('block_entity_data'),bytes,Buffer.of(0)]);
function inspect(raw:Buffer){
  const bytes=Buffer.concat([root,raw]);
  try{return readRoot(bytes,{block_entity_data:positionFields},16<<20).children!.block_entity_data;}
  catch{return readRoot(bytes,{block_entity_data:{...positionFields,Items:true}},16<<20).children!.block_entity_data;}
}
export function describePosition(raw:Buffer,b:BlockRecord,at:number[],size:number[],origin:number[]){
  const node=inspect(raw),f=node?.children;
  if(!f){b.native=raw.toString('base64');b.fixed=true;return;}
  const same=['x','y','z'].every((k,i)=>f[k]?.type===3&&f[k].value===at[i]);
  if(!same||f.AttachedBlocks?.count||f.BreakBlocks?.count||f.ExitPortal||f.pistonPosX||
    b.id==='PistonArm'&&f.State?.value)b.fixed=true;
  if(b.id==='ShulkerBox'&&f.facing?.type===1&&Number(f.facing.value)!==1)b.facing=Number(f.facing.value);
  if(b.id==='Chest'&&!b.container&&(f.pairx||f.pairz)){
    const x=Number(f.pairx?.value)-origin[0],y=at[1]-origin[1],z=Number(f.pairz?.value)-origin[2];
    if(f.pairx?.type===3&&f.pairz?.type===3&&x>=0&&x<size[0]&&z>=0&&z<size[2]){
      b.pair=(x*size[1]+y)*size[2]+z;
      if(f.pairlead?.value)b.lead=true;
    }else b.fixed=true;
  }
  // Strip only projected payloads. Keeping every original tag and its order
  // makes undo possible even after the source has been deleted and saved.
  b.native=patch(raw,b,undefined,undefined,true).toString('base64');
}
export function unpackPosition(b:BlockRecord,at:number[],pair?:number[],loot?:string,world=false){
  valid(b.native&&b.native.length<=22_369_624);
  const raw=Buffer.from(b.native,'base64');
  valid(raw.toString('base64')===b.native);
  const patched=patch(raw,b,at,pair,false,loot);
  if(!world)return patched;
  const node=inspect(patched);
  valid(node&&node.end===patched.length+2&&node.start===3+field('block_entity_data').length);
  return patched.subarray(node.start-3,node.end-3);
}
function patch(raw:Buffer,b:BlockRecord,at?:number[],pair?:number[],blank=false,loot?:string){
  const node=inspect(raw),f=node?.children;
  if(!f){valid(!b.id);return raw;}
  valid((f.id?.value??'')===b.id);
  const out=Buffer.from(raw),changes:{a:number;z:number;bytes:Buffer}[]=[];
  const replace=(tag:Node,bytes:Buffer,head=0)=>changes.push({a:tag.start-3-head,z:tag.end!-3,bytes});
  if(!b.fixed)for(const [i,k] of ['x','y','z'].entries()){
    valid(f[k]?.type===3);
    out.writeInt32LE(at?.[i]??0,f[k].start-3);
  }
  if(partner(b)!==undefined){
    valid(f.pairx?.type===3&&f.pairz?.type===3&&(pair||blank));
    out.writeInt32LE(pair?.[0]??0,f.pairx.start-3);out.writeInt32LE(pair?.[2]??0,f.pairz.start-3);
    if(f.pairlead?.type===1)out.writeInt8(Number(!blank&&leader(b)),f.pairlead.start-3);
    else if(!blank&&leader(b))changes.push({a:node.end!-4,z:node.end!-4,bytes:Buffer.concat([Buffer.of(1,8,0),Buffer.from('pairlead'),Buffer.of(1)])});
  }else if(!blank&&b.id==='Chest'&&!b.fixed){
    for(const key of ['pairx','pairz','pairlead'])if(f[key]&&(key!=='pairlead'||f.pairx||f.pairz))replace(f[key],Buffer.alloc(0),key.length+3);
  }
  const update=(name:string,bytes:Buffer)=>{
    const prior=f[name];
    if(prior)replace(prior,bytes,name.length+3);
    else {
      const a=name==='LootTable'&&f.LootTableSeed?f.LootTableSeed.start-3-3-'LootTableSeed'.length:node.end!-4;
      changes.push({a,z:a,bytes});
    }
  };
  if(b.id==='ShulkerBox'){
    if(f.facing?.type===1)out.writeInt8(blank?1:b.facing??1,f.facing.start-3);
    else if(!blank&&b.facing!==undefined&&!f.facing)update('facing',tag(1,'facing',Buffer.of(b.facing)));
  }
  // Keep unknown compounds and non-canonical encodings byte-for-byte. Canonical
  // rows already live in the projected inventory and would otherwise go stale
  // in the opaque copy when an existing stack is replaced or removed.
  const tailLoot=blank&&b.container&&f.LootTable?.type===8&&(f.LootTableSeed?f.LootTable.end===f.LootTableSeed.start-3-'LootTableSeed'.length:f.LootTable.end===node.end!-1);
  if(tailLoot)update('LootTable',Buffer.alloc(0));
  if(blank&&b.container&&f.Items?.type===9&&f.Items.subtype===10){
    const stacks=b.container.stacks,rows=Object.values(f.Items.children??{});
    if(rows.length===stacks.length&&rows.length===f.Items.count){
      const keep=rows.filter((r,i)=>!out.subarray(r.start-3,r.end!-3).equals(encodeStack(stacks[i])));
      if(keep.length!==rows.length){
        const bytes=keep.map(r=>out.subarray(r.start-3,r.end!-3));
        update('Items',itemList(keep.map(r=>stacks[rows.indexOf(r)]),()=>bytes.shift()!));
      }
    }
  }
  if(!blank&&b.container){
    const rows=Object.values(f.Items?.children??{}),stacks=b.container.stacks;
    valid(validStacks(b.id,stacks)&&(!stacks.length||!loot)&&rows.length===(f.Items?.count??0));
    const original=stacks.map(s=>rows.find(row=>{
      const item=row.children!;
      return item.Slot.value===s.slot&&item.Name.value===s.name&&item.Damage.value===s.damage;
    }));
    if(rows.length!==stacks.length||rows.some((r,i)=>r!==original[i]||r.children!.Count.value!==stacks[i].count)){
      // A stack with opaque tags can only change count. Keep its entire original compound.
      for(const row of rows)if(!original.includes(row)){
        const picked=row.children!.WasPickedUp;
        valid(row.count===4+Number(!!picked)&&(!picked||picked.type===1&&picked.value===0));
      }
      update('Items',itemList(stacks,s=>{
        const src=original[stacks.indexOf(s)];
        if(!src){valid(!s.preserve);return encodeStack(s);}
        const bytes=Buffer.from(out.subarray(src.start-3,src.end!-3));
        bytes.writeInt8(s.count,src.children!.Count.start-src.start);
        return bytes;
      }));
    }
    if(!f.LootTable&&loot!==undefined)update('LootTable',tag(8,'LootTable',string(loot)));
    if(f.LootTable?.type===8&&loot===undefined)update('LootTable',Buffer.alloc(0));
  }
  if(b.port&&!blank){
    const link=readRoot(Buffer.concat([root,raw]),{block_entity_data:{name:true,target:true,target_pool:true,final_state:true,joint:true}},16<<20).children!.block_entity_data.children!;
    for(const k of ['name','target','target_pool','final_state','joint'] as const){
      const src=link[k],dest=b.port[k];
      if(src?.type===8&&dest!==undefined&&dest!==src.value)replace(src,string(dest));
    }
  }
  if(b.id!=='JigsawBlock')for(const [k,value] of [['CustomName',b.customName],['LootTable',loot]] as const){
    if(f[k]?.type!==8||k==='LootTable'&&(tailLoot||!blank&&b.container&&loot===undefined))continue;
    const bytes=Buffer.from(blank?'':value??'');
    valid(bytes.length<=65535);
    replace(f[k],Buffer.concat([Buffer.of(bytes.length&255,bytes.length>>8),bytes]));
  }
  const parts:Buffer[]=[];let cursor=0;
  for(const c of changes.sort((a,b)=>a.a-b.a)){
    valid(c.a>=cursor);parts.push(out.subarray(cursor,c.a),c.bytes);cursor=c.z;
  }
  parts.push(out.subarray(cursor));return Buffer.concat(parts);
}
