import type {Block} from '../world/types';
import {readCompound,valid} from './nbt';

// Payload is the exact LE compound body, without a root tag or a palette list header.
// Its projection cannot be edited independently of the captured bytes.
export function originalBlock(b:Block){
  valid(b.opaque&&b.payload&&b.payload.length<=6<<20);
  const bytes=Buffer.from(b.payload,'base64');
  valid(bytes.toString('base64')===b.payload);
  const node=readCompound(Buffer.concat([Buffer.of(10,0,0),bytes]),{name:true,version:true,states:{'*':true}},4<<20);
  valid(node.name?.type===8&&node.name.value===b.name&&[3,4].includes(node.version?.type)&&
    Number(node.version.value)===b.version&&node.states?.type===10);
  const keys=Object.entries(node.states.children??{});
  valid(keys.filter(([,v])=>v.value!==undefined).length===Object.keys(b.states).length);
  for(const [key,v] of keys)valid((v.value===undefined?!Object.hasOwn(b.states,key):v.value===b.states[key])&&
    v.type===(b.types?.[key]??3));
  return bytes;
}
