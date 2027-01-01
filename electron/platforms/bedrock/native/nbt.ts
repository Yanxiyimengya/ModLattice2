import {failure} from '../../../i18n';

// Map exactly the fields that we can show. Skip the other payloads in place, including
// 64-bit IDs, floating point bit patterns, entity data and future compound children.
export type Plan = true | {[name:string]:Plan};
export interface Node {
  type:number;
  start:number;
  end?:number;
  value?:string|number;
  count?:number;
  subtype?:number;
  children?:Record<string,Node>;
}
export function valid(condition:unknown):asserts condition {
  if (!condition) throw failure('native.badNBT');
}
export function limit(condition:unknown):asserts condition {
  if (!condition) throw failure('native.largeNBT');
}
const utf8=new TextDecoder('utf-8',{fatal:true,ignoreBOM:true});
export function readCompound(data:Buffer,schema:Plan,maxBytes:number,stream?:{offset:number}){
  return readRoot(data,schema,maxBytes,stream).children!;
}
export function readRoot(data:Buffer,schema:Plan,maxBytes:number,stream?:{offset:number}) {
  limit(data.byteLength<=maxBytes);
  let pos=stream?.offset??0,tags=0,saved=0;
  function take(size:number) {
    const base=pos;
    valid(size>=0 && pos+size<=data.length);
    pos+=size;
    return base;
  }
  const byte=()=>data[take(1)];
  const int=()=>data.readInt32LE(take(4));
  function string(needed:boolean) {
    const n=data.readUInt16LE(take(2)), start=take(n);
    if (!needed) return '';
    try {return utf8.decode(data.subarray(start,start+n));}
    catch {throw failure('native.badNBT');}
  }
  function read(type:number,plan:Plan|undefined,depth:number):Node|undefined {
    limit(depth<=64 && ++tags<=1000000);
    valid(type>=1 && type<=12);
    const row:Node|undefined=plan ? {type,start:pos}:undefined;
    if (row) limit(++saved<=120000);
    const width=[0,1,2,4,8,4,8][type];
    if (width) {
      const i=take(width);
      if (row && type<=3) row.value=data.readIntLE(i,width);
      // Some 1.15 GameTest palettes store the packed 32-bit version in TAG_Long.
      if (row && type===4 && data.readUInt32LE(i+4)===0) row.value=data.readUInt32LE(i);
    } else if (type===8) {
      const value=string(!!row);
      if (row) row.value=value;
    } else if (type===10) {
      const child=typeof plan==='object'?plan:undefined;
      const fields:Record<string,Node>|undefined=child ? Object.create(null):undefined;
      if (row && fields) {row.children=fields;row.count=0;}
      for (let subtype=byte();subtype;subtype=byte()) {
        if(row?.children)row.count!++;
        const key=string(!!fields);
        const next=child && (Object.hasOwn(child,key)?child[key]:child['*']);
        const item=read(subtype,next,depth+1);
        if (fields && item) {
          valid(!Object.hasOwn(fields,key));
          fields[key]=item;
        }
      }
    } else if (type===9) {
      const subtype=byte(), count=int();
      valid(count>=0 && subtype<=12 && (count===0 || subtype>0));
      if (row) {row.count=count;row.subtype=subtype;}
      const size=[0,1,2,4,8,4,8][subtype];
      if (size) take(count*size);
      else {
        const sub=typeof plan==='object'?plan['*']:undefined;
        if (row && sub) row.children=Object.create(null);
        limit(count<=1000000);
        for (let i=0;i<count;i++) {
          const item=read(subtype,sub,depth+1);
          if (row?.children && item) row.children[i]=item;
        }
      }
    } else {
      take(int()*(type===7?1:type===11?4:8));
    }
    if(row)row.end=pos;
    return row;
  }
  valid(byte()===10);
  string(false);
  const root=read(10,schema,0);
  valid(root?.children && (stream || pos===data.length));
  if (stream) stream.offset=pos;
  return root;
}
