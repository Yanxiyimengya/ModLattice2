// Bedrock LevelDB snapshot. Only the active version set and live WALs are replayed.
// Never open a native database handle on the source. All edits target a new archive.
import {inflateRawSync,inflateSync} from 'node:zlib';

export type Files=Record<string,Uint8Array>;
export function check(ok:unknown,why='LevelDB'):asserts ok {
  if (!ok) throw Error('Invalid or unsupported '+why);
}
export function bytes(b:Uint8Array) {return Buffer.from(b.buffer,b.byteOffset,b.byteLength);}
const table=Uint32Array.from({length:256},(_,i)=>{
  for(let j=0;j<8;j++)i=(i>>>1)^((i&1)?0x82f63b78:0);
  return i;
});
function crc(data:Buffer,start:number,end:number,first?:number) {
  let c=0xffffffff;
  if(first!==undefined)c=table[(c^first)&255]^(c>>>8);
  for(let j=start;j<end;j++)c=table[(c^data[j])&255]^(c>>>8);
  c=~c;
  return (((c>>>15)|(c<<17))+0xa282ead8)>>>0;
}
class Cursor {
  pos=0;
  constructor(readonly buf:Buffer){}
  take(n:number) {
    const a=this.pos;
    check(n>=0 && (this.pos+=n)<=this.buf.length,'record length');
    return this.buf.subarray(a,this.pos);
  }
  read() {
    let n=0;
    for(let s=1;s<=2**49;s*=128){
      const v=this.buf[this.pos++];
      check(v!==undefined,'varint');
      n+=(v&127)*s;
      if(v<128){check(Number.isSafeInteger(n));return n;}
    }
    throw Error('LevelDB overflow');
  }
  slice(){return this.take(this.read());}
}
const page=32768;
function records(b:Buffer,visit:(record:Buffer)=>void) {
  let parts:Buffer[]=[];
  for(let p=0;p<b.length;){
    const left=page-p%page;
    if(left<7){check(!b.subarray(p,p+left).some(Boolean));p+=left;continue;}
    check(p+7<=b.length,'WAL header');
    const n=b.readUInt16LE(p+4),t=b[p+6],end=p+7+n;
    if(!t&&!n&&!b.subarray(p,p+left).some(Boolean)){p+=left;continue;}
    check(t>=1 && t<=4 && end<=b.length && n+7<=left && crc(b,p+6,end)===b.readUInt32LE(p),'WAL checksum');
    check((t<=2)===(!parts.length),'WAL fragments');
    parts.push(b.subarray(p+7,end));
    if(t===1||t===4){visit(parts.length===1?parts[0]:Buffer.concat(parts));parts=[];}
    p=end;
  }
  check(!parts.length,'incomplete WAL');
}
function manifest(b:Buffer) {
  const active=new Map<number,number>();
  let log=-1,prev=0,last=0;
  records(b,row=>{
    const c=new Cursor(row);
    while(c.pos<row.length){
      switch(c.read()){
        case 1:check(c.slice().toString()==='leveldb.BytewiseComparator','comparator');break;
        case 2:log=c.read();break;
        case 3:c.read();break;
        case 4:last=c.read();break;
        case 5:c.read();c.slice();break;
        case 6:c.read();active.delete(c.read());break;
        case 7:c.read();active.set(c.read(),c.read());c.slice();c.slice();break;
        case 9:prev=c.read();break;
        default:throw Error('Unsupported manifest tag');
      }
    }
  });
  check(log>=0,'manifest');
  return {active,log,prev,last};
}
function block(b:Buffer,c:Cursor) {
  const start=c.read(),n=c.read(),end=start+n;
  check(end+5<=b.length && n<=32<<20 && crc(b,start,end+1)===b.readUInt32LE(end+1),'SST checksum');
  const src=b.subarray(start,end),opt={maxOutputLength:32<<20};
  switch(b[end]){
    case 0:return src;
    case 2:return inflateSync(src,opt);
    case 4:return inflateRawSync(src,opt);
    default:throw Error('Unsupported SST compression '+b[end]);
  }
}
function entries(b:Buffer,visit:(k:Buffer,v:Buffer)=>void) {
  const end=b.length-4-4*b.readUInt32LE(b.length-4);
  check(end>=0,'restart table');
  const c=new Cursor(b.subarray(0,end));
  let prev:Buffer=Buffer.alloc(0);
  while(c.pos<end){
    const shared=c.read(),n=c.read(),len=c.read();
    check(shared<=prev.length && n+shared<=65536,'shared key');
    const suffix=c.take(n);
    prev=shared?Buffer.concat([prev.subarray(0,shared),suffix]):suffix;
    visit(prev,c.take(len));
  }
}
export function scan(files:Files) {
  const current=bytes(files['db/CURRENT']??new Uint8Array()).toString().trim();
  check(/^MANIFEST-\d+$/.test(current)&&files['db/'+current],'CURRENT');
  const {active,log,prev,last}=manifest(bytes(files['db/'+current]));
  const rows=new Map<string,{seq:number;value?:Buffer}>();
  let maxSeq=last,budget=0;
  function put(k:Buffer,value:Buffer|undefined,seq:number){
    check(Number.isSafeInteger(seq),'sequence');
    maxSeq=Math.max(seq,maxSeq);
    if((k.length!==9&&k.length!==10&&k.length!==13&&k.length!==14))return;
    const tag=k[k.length-(k.length%2===0?2:1)];
    if(![43,44,47,49,51,118].includes(tag))return;
    const id=k.toString('hex'),old=rows.get(id);
    if(!old||old.seq<seq){
      budget+=(value?.length??0)-(old?.value?.length??0);
      check(budget<384*1024*1024&&rows.size<1100000,'world size');
      rows.set(id,{seq,value:value&&Buffer.from(value)});
    }
  }
  const logs:{name:string;index:number}[]=[];
  for(const name of Object.keys(files)){
    const m=/^db\/(\d+)\.(ldb|sst|log)$/.exec(name);
    if(!m)continue;
    const index=Number(m[1]);
    if(m[2]==='log'){if(index>=log||index===prev)logs.push({name,index});continue;}
    if(!active.has(index))continue;
    const b=bytes(files[name]);
    check(active.get(index)===b.length && b.length>=48 && b.subarray(-8).toString('hex')==='57fb808b247547db','SST footer');
    active.delete(index);
    const footer=new Cursor(b.subarray(-48));
    footer.read();footer.read();
    entries(block(b,footer),(_,handle)=>entries(block(b,new Cursor(handle)),(key,v)=>{
      const i=key.length-8;
      check(i>=0 && key[i]<=1,'SST key');
      put(key.subarray(0,i),key[i]?v:undefined,key.readUIntLE(i+1,6)+key[i+7]*2**48);
    }));
  }
  check(!active.size,'missing SST');
  logs.sort((a,b)=>a.index-b.index);
  for(const {name} of logs) records(bytes(files[name]),row=>{
    check(row.length>=12,'batch');
    const seq=Number(row.readBigUInt64LE()),count=row.readUInt32LE(8);
    const c=new Cursor(row);c.pos=12;
    for(let i=0;i<count;i++){
      const t=c.take(1)[0];check(t<=1,'WAL key');
      put(c.slice(),t?c.slice():undefined,seq+i);
    }
    check(c.pos===row.length,'batch length');
  });
  return {rows,maxSeq,wal:logs.at(-1)?.name};
}
function varint(n:number) {
  const a=[];
  while(n>=128){a.push((n&127)|128);n>>>=7;}
  return Buffer.from([...a,n]);
}
// A single WriteBatch, fragmented on physical WAL boundaries. Old SSTs, manifests,
// actor and unknown keys are untouched. Reopen the output before offering it.
export function writeCopy(files:Files,db:ReturnType<typeof scan>,updates:Map<string,Buffer>):Files {
  check(db.wal&&updates.size&&Number.isSafeInteger(db.maxSeq+updates.size),'writable WAL');
  const head=Buffer.alloc(12);
  head.writeBigUInt64LE(BigInt(db.maxSeq+1));
  head.writeUInt32LE(updates.size,8);
  const chunks:Buffer[]=[head];
  for(const [hex,data] of updates){
    const key=Buffer.from(hex,'hex');
    chunks.push(Buffer.of(1),varint(key.length),key,varint(data.length),data);
  }
  const batch=Buffer.concat(chunks),out=[bytes(files[db.wal])];
  let off=out[0].length;
  for(let p=0;p<batch.length;){
    let avail=page-off%page;
    if(avail<=7){out.push(Buffer.alloc(avail));off+=avail;avail=page;}
    const n=Math.min(batch.length-p,avail-7),end=p+n;
    const type=(p===0?0:2)+(end===batch.length?(p?2:1):(p?1:2));
    const h=Buffer.alloc(7);
    h.writeUInt32LE(crc(batch,p,end,type));h.writeUInt16LE(n,4);h[6]=type;
    out.push(h,batch.subarray(p,end));p=end;off+=7+n;
  }
  const copy={...files,[db.wal]:Buffer.concat(out)};
  const verified=scan(copy);
  for(const [key,data] of updates)check(verified.rows.get(key)?.value?.equals(data),'write verification');
  return copy;
}
