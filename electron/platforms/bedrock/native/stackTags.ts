import type {SlotStack} from './structureView';
import {valid} from './nbt';
export function int(n:number) {const b=Buffer.alloc(4);b.writeInt32LE(n);return b;}
export function string(s:string) {
  const buf=Buffer.from(s), length=Buffer.alloc(2);
  valid(buf.length<=65535);
  length.writeUInt16LE(buf.length);
  return Buffer.concat([length,buf]);
}

export const tag=(type:number,key:string,value:Buffer)=>Buffer.concat([Buffer.from([type]),string(key),value]);
export const compound=(...tags:Buffer[])=>Buffer.concat([...tags,Buffer.from([0])]);
export function encodeStack(s:SlotStack){
  const damage=Buffer.alloc(2);damage.writeInt16LE(s.damage);
  return compound(tag(1,'Count',Buffer.of(s.count)),tag(2,'Damage',damage),tag(8,'Name',string(s.name)),
    tag(1,'Slot',Buffer.of(s.slot)),tag(1,'WasPickedUp',Buffer.of(0)));
}
export function itemList(stacks:SlotStack[],encode=encodeStack){
  return tag(9,'Items',Buffer.concat([Buffer.of(10),int(stacks.length),...stacks.map(encode)]));
}
