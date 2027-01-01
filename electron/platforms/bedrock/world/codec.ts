import {originalBlock} from '../native/blockPayload';
import {actorKind} from './records';
import {storageCell} from '../native/containers';
import {readCompound, type Node} from '../native/nbt';
import {newStructureSize,structureBlock,type StructureView} from '../native/structureView';
import {encodeLayout,readStructure} from '../native/structure';
import {air,plain,signature,protectedId,type Block,type Volume} from './types';
import {check} from './level';
import {isWater,safeOverlay,waterHost} from './stateRules';
const widths=[1,2,3,4,5,6,8,16];
export {protectedId} from './types';
export function validBlock(b:Block){
  check(b&&!b.opaque&&structureBlock(b.name)&&b.states&&typeof b.states==='object'&&!Array.isArray(b.states) &&
    Object.keys(b.states).length<=64&&Number.isInteger(b.version)&&b.version>=0&&b.version<=2147483647,'block');
  for(const [key,n] of Object.entries(b.states)){
    const t=b.types?.[key]??(typeof n==='string'?8:3);
    check(/^[\w.:-]{1,150}$/.test(key)&&(t===8?typeof n==='string'&&n.length<512:
      [1,2,3].includes(t)&&typeof n==='number'&&Number.isInteger(n)&&n>=-(2**(2**(t+2)-1))&&n<2**(2**(t+2)-1)),'state');
  }
}
export function typedStates(b:Block) {
  return Object.entries(b.states).map(([k,n])=>{
    const t=b.types?.[k]??(typeof n==='string'?8:3);
    return {k,n,t};
  });
}
function int(n:number) {const b=Buffer.alloc(4);b.writeInt32LE(n);return b;}
function str(s:string){const v=Buffer.from(s);check(v.length<=65535);return Buffer.concat([Buffer.of(v.length&255,v.length>>8),v]);}
export function validateTransfer(b:Block){
  if(b?.opaque)originalBlock(b);else validBlock(b);
}
export function blockBytes(b:Block) {
  if(b.opaque)return Buffer.concat([Buffer.of(10,0,0),originalBlock(b)]);
  validBlock(b);
  const entries=typedStates(b).map(({k,n,t})=>{
    const size=[0,1,2,4][t];
    const val=t===8?str(String(n)):Buffer.alloc(size);
    if(t!==8)val.writeIntLE(Number(n),0,size);
    return Buffer.concat([Buffer.of(t),str(k),val]);
  });
  return Buffer.concat([Buffer.of(10,0,0,8),str('name'),str(b.name),Buffer.of(10),str('states'),...entries,
    Buffer.of(0,3),str('version'),int(b.version),Buffer.of(0)]);
}
export type Layer={indices:Uint16Array;blocks:Block[];raw:Buffer[]};
export interface SubChunk {header:Buffer;layer:Layer;extra?:Layer;tail:Buffer}
function parseLayer(buf:Buffer,stream:{offset:number}) {
  const h=buf[stream.offset++],bits=h>>>1;
  check(h!==undefined&&!(h&1)&&(!bits||widths.includes(bits)),'block storage');
  const indices=new Uint16Array(4096);
  if(bits){
    const per=Math.floor(32/bits),mask=(1<<bits)-1;
    for(let i=0;i<4096;){
      let n=buf.readUInt32LE(stream.offset);stream.offset+=4;
      for(let j=0;j<per&&i<4096;j++){indices[i++]=n&mask;n>>>=bits;}
    }
  }
  const count=bits?buf.readInt32LE(stream.offset):1;
  if(bits)stream.offset+=4;
  check(count>=1&&count<=4096&&count<=(1<<bits),'block palette');
  const blocks:Block[]=[],raw:Buffer[]=[];
  for(let i=0;i<count;i++){
    const start=stream.offset;
    const tag=readCompound(buf,{name:true,version:true,states:{'*':true},'*':true},4<<20,stream);
    const fields:Record<string,Node>=tag.states?.children??{};
    const states:Block['states']=Object.create(null),types:Record<string,number>=Object.create(null);
    for(const [key,f] of Object.entries(fields)){
      if(f.value!==undefined)states[key]=f.value;types[key]=f.type;
    }
    check(typeof tag.name?.value==='string','palette name');
    const opaque=Object.keys(states).length!==Object.keys(types).length||Object.keys(tag).some(k=>!['name','states','version'].includes(k))||
      tag.version?.type!==3||tag.states?.type!==10||Object.values(types).some(t=>![1,2,3,8].includes(t));
    blocks.push({name:tag.name.value,version:Number(tag.version?.value??18095650),states,
      ...(Object.keys(types).length?{types}:{}),...(opaque?{opaque:true,payload:buf.subarray(start+3+buf.readUInt16LE(start+1),stream.offset).toString('base64')}:{})});
    raw.push(buf.subarray(start,stream.offset));
  }
  for(const id of indices)check(id<count,'palette index');
  return {indices,blocks,raw};
}
export function parseSub(buf:Buffer):SubChunk {
  check([8,9].includes(buf[0])&&[1,2].includes(buf[1]),'subchunk version');
  const stream={offset:buf[0]===9?3:2},header=buf.subarray(0,stream.offset);
  const layer=parseLayer(buf,stream),tail=buf.subarray(stream.offset);
  const extra=buf[1]===2?parseLayer(buf,stream):undefined;
  check(stream.offset===buf.length,'trailing subchunk');
  return {header,layer,tail,extra};
}
export function freshSub(sy:number):SubChunk {
  const b=plain(air);
  return {header:Buffer.of(9,1,sy&255),layer:{blocks:[b],indices:new Uint16Array(4096),raw:[blockBytes(b)]},tail:Buffer.alloc(0)};
}
function encodeLayer({blocks,indices,raw}:Layer){
  const bits=widths.find(n=>1<<n>=blocks.length);
  check(bits&&blocks.length<=4096,'palette width');
  const per=Math.floor(32/bits),buf=Buffer.alloc(Math.ceil(4096/per)*4);
  for(let i=0,off=0;i<4096;off+=4){
    let word=0;
    for(let j=0;j<per&&i<4096;j++)word|=indices[i++]<<(bits*j);
    buf.writeUInt32LE(word>>>0,off);
  }
  return Buffer.concat([Buffer.of(bits<<1),buf,int(blocks.length),...raw]);
}
export function encodeSub(sub:SubChunk,editExtra=false){
  const {indices,blocks}=sub.layer;
  const header=Buffer.from(sub.header);
  if(editExtra&&sub.extra)header[1]=2;
  const data=Buffer.concat([header,encodeLayer(sub.layer),editExtra&&sub.extra?encodeLayer(sub.extra):sub.tail]);
  const checkSub=parseSub(data);
  check(checkSub.layer.indices.every((v,i)=>v===indices[i])&&checkSub.layer.blocks.every((b,i)=>signature(b)===signature(blocks[i])),'palette roundtrip');
  if(editExtra&&sub.extra){
    const extra=sub.extra;
    check(checkSub.extra?.indices.every((v,i)=>v===extra.indices[i])&&
      checkSub.extra.raw.every((r,i)=>r.equals(extra.raw[i])),'secondary roundtrip');
  }
  return data;
}
export function extract(v:Volume) {
  check(newStructureSize(v.size)&&v.cells instanceof Uint16Array&&v.locked instanceof Uint8Array&&
    v.cells.length===v.size[0]*v.size[1]*v.size[2]&&v.locked.length===v.cells.length,'selection');
  const palette:Block[]=[],remap=new Map<number,number>();
  check(!v.secondary||v.secondary instanceof Uint16Array&&v.secondary.length===v.cells.length,'secondary size');
  const records:NonNullable<StructureView['blockEntities']>=[],loot:string[]=[];
  const byIndex=new Map(v.blockEntities?.map(r=>[r.index,r]));
  const project=(id:number,i:number,storage=false)=>{
    const items=storage?v.storage?.[i]:undefined;
    check(!v.locked[i]||v.locked[i]===3,'protected position');
    if(!id)return -1;
    const b=v.palette[id-1];
    if(storage&&byIndex.has(i)){
      const {path,...row}=byIndex.get(i)!;
      if(path!==undefined)row.loot=loot.push(path)-1;
      else delete row.loot;
      records.push(row);
    }else if(items){
      const r=storageCell(b,items).blockEntities![0];r.index=i;
      if(items.loot)r.loot=loot.push(items.loot)-1;
      records.push(r);
    }else check(!protectedId(b?.name)||!actorKind(b?.name),'block entity');
    if(!remap.has(id)){
      validateTransfer(b);
      remap.set(id,palette.length);palette.push(b);
    }
    return remap.get(id)!;
  };
  const cells=Array.from(v.cells,(id,i)=>project(id,i,true));
  const secondary=cells.map((n,i)=>{
    const id=v.secondary?.[i]??0,b=v.palette[id-1];
    check(safeOverlay(b)&&(!isWater(b)||n>=0&&(waterHost(palette[n].name)||!palette[n].name.startsWith('minecraft:'))),'secondary layer');
    return project(id,i);
  });
  check(palette.length>0&&palette.length<=2048,'empty or large palette');
  if(!palette.some(b=>b.name===air))palette.push(plain(air));
  const scene:StructureView={format_version:1,origin:[0,0,0],size:v.size,layers:[cells,secondary],
    palette,entities:0,protected:records.map(b=>b.index),loot,connectors:[]};
  if(records.length)scene.blockEntities=records;
  const result=encodeLayout(scene);
  const round=readStructure(result).view;
  check(round.layers?.[0].every((c,i)=>c===cells[i]&&round.layers![1][i]===secondary[i])&&palette.every((b,i)=>round.palette[i].name===b.name&&JSON.stringify(round.palette[i].states)===JSON.stringify(b.states)),'structure roundtrip');
  return result;
}
