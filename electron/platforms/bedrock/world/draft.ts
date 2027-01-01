import { isDeepStrictEqual } from 'node:util';
import { parseRecord, patchRecord, type JsonObject, type JsonValue } from '../../../kernel';
import { check } from './level';
import type { BlockRecord, SlotStack } from '../native/structureView';
import { finite, type ActorEdit, type Block, type CellRecord, type Edit, type StoredItems } from './types';

// Only this view crosses the editor boundary. In particular an unknown field
// on a block must not turn a read operation into new IPC write privileges.
interface Fields { [key:string]:true|Fields|[Fields] }
type Schema<T>=Record<keyof T,Fields[string]>;
const block:Schema<Block>={name:true,states:true,version:true,types:true,opaque:true,payload:true};
const stack:Schema<SlotStack>={slot:true,name:true,count:true,damage:true,preserve:true};
const storage:Schema<StoredItems>={stacks:[stack],loot:true};
const record:Schema<BlockRecord>={index:true,id:true,loot:true,items:true,customName:true,native:true,order:true,
  facing:true,pair:true,lead:true,fixed:true,container:{stacks:[stack],pair:true,lead:true}};
const port:Schema<NonNullable<CellRecord['port']>>={index:true,name:true,target:true,target_pool:true,
  final_state:true,joint:true,payload:record};
const cell:Schema<CellRecord>={...record,path:true,port};
const actor:Schema<ActorEdit>={partner:true,record:cell};
const shapes=[block,block,storage,actor];
const object=(v:unknown):v is JsonObject=>typeof v==='object'&&v!==null&&!Array.isArray(v);
const same=(a:JsonValue[],b:JsonValue[])=>a.length===b.length&&a.every((v,i)=>Object.is(v,b[i]));

function project(value:JsonValue,fields:Fields):JsonObject{
  check(object(value),'scene draft field');
  const visible:JsonObject={};
  let changed=false;
  for(const key of Object.keys(value)){
    if(!Object.hasOwn(fields,key)){changed=true;continue;}
    const kind=fields[key],v=value[key];
    if(kind===true)visible[key]=v;
    else if(Array.isArray(kind)){
      check(Array.isArray(v),'scene draft inventory');
      const rows=v.map(item=>project(item,kind[0]));
      visible[key]=same(v,rows)?v:rows;
    }else visible[key]=project(v,kind);
    if(!Object.is(v,visible[key]))changed=true;
  }
  // A shared reference means that there are no private fields below it.
  return changed?visible:value;
}

interface Cell { raw:JsonValue[]; visible:JsonValue[] }
export function readDraft(text:string){
  const source=parseRecord(text);
  check(source.version===1,'scene draft version');
  check(Array.isArray(source.edits)&&source.edits.length<=131072,'edit size');
  const cells=new Map<string,Cell>();
  const edits=source.edits.map(raw=>{
    check(Array.isArray(raw)&&raw.length>=5&&raw.slice(0,4).every(n=>typeof n==='number'&&finite(n)),'coordinates');
    const key=raw.slice(0,4).join(',');
    check(!cells.has(key),'duplicate scene cell');
    const view=raw.slice(0,8);
    // Legacy JSON can have a null placeholder in the optional actor slot.
    if(view[7]===null)view.pop();
    for(let i=4;i<view.length;i++)if(i===4||view[i]!==null)view[i]=project(view[i],shapes[i-4]);
    const visible=same(view,raw)?raw:view;
    cells.set(key,{raw,visible});
    return visible;
  });
  return {text,source,cells,edits};
}

// The first result aligns retained tokens by slot before editing. The second
// contains the desired values. An ambiguous replacement must leave the draft
// untouched, even when the remaining fields are valid in isolation.
function retain(raw:JsonValue,visible:JsonValue,next:JsonValue):[JsonValue,JsonValue]{
  if(Object.is(raw,visible))return [raw,next];
  if(Array.isArray(raw)){
    check(Array.isArray(visible)&&Array.isArray(next),'extended scene inventory');
    const slots=new Map<number,number>();
    for(const [i,row] of raw.entries()){
      check(object(row)&&typeof row.slot==='number'&&!slots.has(row.slot),'scene inventory slot');
      slots.set(row.slot,i);
    }
    const aligned:JsonValue[]=[],result:JsonValue[]=[],used=new Set<number>();
    for(const row of next){
      check(object(row)&&typeof row.slot==='number'&&!used.has(row.slot),'scene inventory slot');
      used.add(row.slot);
      const i=slots.get(row.slot);
      aligned.push(i===undefined?null:raw[i]);
      result.push(i===undefined?row:retain(raw[i],visible[i],row)[1]);
      slots.delete(row.slot);
    }
    for(const i of slots.values())check(raw[i]===visible[i],'removed extended scene slot');
    return [same(raw,aligned)?raw:aligned,result];
  }
  check(object(raw)&&object(visible)&&object(next),'extended scene field');
  for(const id of ['id','name'])if(Object.hasOwn(visible,id))check(visible[id]===next[id],'extended scene identity');
  if(object(visible.record))check(object(next.record)&&visible.record.id===next.record.id,'extended scene actor');
  const extra=Object.fromEntries(Object.entries(raw).filter(([key])=>!Object.hasOwn(visible,key)));
  const merged={...extra,...next};
  let aligned=raw;
  for(const key of Object.keys(visible)){
    if(Object.is(raw[key],visible[key]))continue;
    const [order,value]=retain(raw[key],visible[key],next[key]);
    if(order!==raw[key])aligned={...aligned,[key]:order};
    merged[key]=value;
  }
  return [aligned,merged];
}

function update({raw,visible}:Cell,next:JsonValue[]):[JsonValue[],JsonValue[]]{
  if(isDeepStrictEqual(visible,next))return [raw,raw];
  if(raw===visible)return [raw,next];
  check(object(raw[4])&&object(next[4])&&raw[4].name===next[4].name,'extended scene block');
  const merged=next.slice();
  let aligned=raw;
  for(let i=4;i<visible.length;i++){
    if(raw[i]===visible[i])continue;
    const [order,value]=retain(raw[i],visible[i],next[i]);
    if(order!==raw[i]){
      if(aligned===raw)aligned=raw.slice();
      aligned[i]=order;
    }
    merged[i]=value;
  }
  if(raw[7]===null&&merged.length===7)merged.push(null);
  if(raw.length>8){
    check(merged.length===8,'extended scene operation');
    return [aligned,merged.concat(raw.slice(8))];
  }
  return [aligned,merged];
}

export function saveDraft(before:ReturnType<typeof readDraft>|undefined,edits:Edit[]){
  const rows=edits.map(row=>row.length===8&&row[7]===undefined?row.slice(0,7):row);
  const input=JSON.stringify({version:1,edits:rows});
  check(Buffer.byteLength(input)<=16<<20,'draft size');
  const next=readDraft(input);
  const matched:JsonValue[]=[],aligned:JsonValue[]=[],result:JsonValue[]=[];
  for(const [key,{raw,visible}] of next.cells){
    check(raw===visible,'unrecognized scene draft field');
    const cell=before?.cells.get(key);
    if(!cell){matched.push(null);aligned.push(null);result.push(raw);continue;}
    const [order,merged]=update(cell,raw);
    matched.push(cell.raw);
    aligned.push(order);
    result.push(merged);
  }
  if(!before)return input;
  // Move cells by identity, then align nested inventories, then edit in place.
  // Null placeholders ensure a newly inserted row never borrows deleted tokens.
  let {text,source}=before;
  for(const stage of [matched,aligned,result]){
    if(Array.isArray(source.edits)&&same(source.edits,stage))continue;
    const updated={...source,edits:stage};
    text=patchRecord(text,updated,source);
    source=updated;
  }
  return text;
}
