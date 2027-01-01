import {createHash} from 'node:crypto';
import {readCompound} from '../native/nbt';
import {describePosition,wrapActor,unpackPosition,positionFields} from '../native/positionData';
import {readStorage} from '../native/containerData';
import {actorKind,leader,partner} from './records';
import {structurePosition,type StructureView,structureIndex} from '../native/structureView';
import {bytes,check,scan,writeCopy,type Files} from './level';
import {storageCell} from '../native/containers';
import {storageCompound} from '../native/structure';
import {parseSub,encodeSub,blockBytes,freshSub,protectedId,validBlock,validateTransfer,type SubChunk} from './codec';
import {isWater,waterHost} from './stateRules';
import {air,finite,signature,plain,type CellRecord,type Region,type Edit,type Block,type Volume,type Snapshot} from './types';

interface Column {
  dim:number; x:number; z:number; key:string; subs:Map<number,Buffer>; actors:Map<number,Buffer>;
  heights?:Buffer; bad:boolean;
}
const local=(x:number)=>x-Math.floor(x/16)*16;
const offset=(x:number,y:number,z:number)=>local(x)*256+local(z)*16+local(y);
const actorId=(x:number,y:number,z:number)=>y*256+local(z)*16+local(x);
const keyAt=(dim:number,x:number,z:number)=>[dim,Math.floor(x/16),Math.floor(z/16)].join(',');
const range=(dim:number)=>dim===0?[-64,320]:[0,dim===1?128:256];
const subId=(c:Column,y:number)=>c.key+'2f'+(y&255).toString(16).padStart(2,'0');
function blocked(sub:SubChunk,i:number) {
  const b=sub.layer.blocks[sub.layer.indices[i]],extra=sub.extra?.blocks[sub.extra.indices[i]];
  return b.opaque||protectedId(b.name)||!!extra&&(extra.opaque||extra.name!==air||Object.keys(extra.states).length>0);
}
export class BedrockWorld {
  readonly id:string;
  readonly name:string;
  readonly cols=new Map<string,Column>();
  readonly db:ReturnType<typeof scan>;
  readonly initial:Region;
  readonly writable:boolean;
  constructor(readonly files:Files) {
    check(files['level.dat']&&files['db/CURRENT'],'Bedrock world');
    const dat=bytes(files['level.dat']);
    const level=readCompound(dat.subarray(8),{LevelName:true,SpawnX:true,SpawnZ:true,editorWorldType:true,isCreatedInEditor:true},16<<20);
    this.name=String(level.LevelName?.value||'World');
    const hash=createHash('sha256');
    for(const file of Object.keys(files).sort())if(file==='level.dat'||file.startsWith('db/'))hash.update(file).update(files[file]);
    this.id=hash.digest('hex');
    this.db=scan(files);
    this.writable=!!this.db.wal&&!level.editorWorldType?.value&&!level.isCreatedInEditor?.value;
    for(const [id,{value:v}] of this.db.rows){
      if(!v)continue;
      const k=Buffer.from(id,'hex'),p=k.length>=13?12:8;
      const x=k.readInt32LE(),z=k.readInt32LE(4),dim=p===12?k.readInt32LE(8):0;
      if(!finite(x*16)||!finite(z*16)||!finite(dim))continue;
      const name=[dim,x,z].join(',');
      let c=this.cols.get(name);
      if(!c)this.cols.set(name,c={dim,x,z,key:id.slice(0,p*2),subs:new Map(),actors:new Map(),bad:false});
      if(k[p]===47&&k.length===p+2)c.subs.set(k.readInt8(p+1),v);
      if(k[p]===43&&v.length>=512)c.heights=v;
      if(k[p]===49) {
        try{
          const s={offset:0};
          while(s.offset<v.length){
            const start=s.offset,tag=readCompound(v,{x:true,y:true,z:true,id:true},16<<20,s);
            const a=Number(tag.x?.value),b=Number(tag.y?.value),d=Number(tag.z?.value);
            check(finite(a)&&finite(b)&&finite(d)&&keyAt(dim,a,d)===name);
            check(!c.actors.has(actorId(a,b,d))&&tag.x.type===3&&tag.y.type===3&&tag.z.type===3,'duplicate actor');
            c.actors.set(actorId(a,b,d),v.subarray(start,s.offset));
          }
        }catch{c.bad=true;}
      }
    }
    for(const [key,c] of this.cols)if(!c.subs.size)this.cols.delete(key);
    check(this.cols.size,'generated terrain');
    const sx=Number(level.SpawnX?.value??0),sz=Number(level.SpawnZ?.value??0);
    const nearest=Array.from(this.cols.values()).sort((a,b)=>Number(!a.dim)-Number(!b.dim)||
      Math.hypot(b.x*16-sx,b.z*16-sz)-Math.hypot(a.x*16-sx,a.z*16-sz)).at(-1)!;
    this.initial={dim:nearest.dim,x:nearest.x*16+8,z:nearest.z*16+8,radius:2};
  }
  region(r:Region=this.initial):Snapshot {
    const {dim,x,z,radius}=r;
    check(finite(x)&&finite(z)&&finite(dim)&&Number.isInteger(radius)&&radius>=1&&radius<=4,'region');
    const cx=Math.floor(x/16),cz=Math.floor(z/16);
    const list=Array.from(this.cols.values()),cols=list.filter(c=>c.dim===dim&&Math.abs(c.x-cx)<=radius&&Math.abs(c.z-cz)<=radius);
    check(cols.length,'unexplored region');
    const [low,high]=range(dim);
    const sy=cols.flatMap(c=>Array.from(c.subs.keys()));
    const y0=Math.min(low,Math.min(...sy)*16),y1=Math.max(high,(Math.max(...sy)+1)*16);
    const w=(radius*2+1)*16,n=w*w*(y1-y0);
    check(n<=9000000,'region size');
    const x0=(cx-radius)*16,z0=(cz-radius)*16;
    const volume:Volume={size:[w,y1-y0,w],origin:[x0,y0,z0],cells:new Uint16Array(n),locked:new Uint8Array(n).fill(2),palette:[]};
    const ids=new Map<string,number>();
    const intern=(b:Block)=>{
      const k=signature(b);
      if(!ids.has(k)){check(ids.size<65000);ids.set(k,volume.palette.push(b));}
      return ids.get(k)!;
    };
    const empty=intern(plain(air));
    let warnings=0;
    for(const c of cols){
      const ox=c.x*16-x0,oz=c.z*16-z0;
      const editable=this.writable&&!c.bad&&!!c.heights&&[0,1,2].includes(dim)&&Array.from(c.subs.values()).every(b=>b[0]===9);
      if(c.bad)warnings++;
      for(let lx=0;lx<16;lx++)for(let y=0;y<y1-y0;y++){
        const i=structureIndex(volume.size,ox+lx,y,oz);
        volume.cells.fill(empty,i,i+16);
        volume.locked.fill(editable&&y+y0>=low&&y+y0<high?0:1,i,i+16);
      }
      for(const [y,buf] of c.subs){
        const dy=y*16-y0;
        try{
          const sub=parseSub(buf),l=sub.layer,remap=l.blocks.map(intern);
          const lock=l.blocks.map(b=>b.opaque&&!b.payload);
          const extra=sub.extra,wet=extra?.blocks.map(b=>b.name===air&&!b.opaque&&!Object.keys(b.states).length?0:intern(b));
          if(extra)volume.secondary??=new Uint16Array(n);
          for(let lx=0;lx<16;lx++)for(let lz=0;lz<16;lz++){
            let i=structureIndex(volume.size,ox+lx,dy,oz+lz),j=lx*256+lz*16;
            for(let ly=0;ly<16;ly++,i+=w,j++){
              const id=l.indices[j];
              volume.cells[i]=remap[id];
              if(extra&&wet![extra.indices[j]]){
                volume.secondary![i]=wet![extra.indices[j]];
                if(!volume.locked[i])volume.locked[i]=3;
              }
              if(lock[id])volume.locked[i]=1;
            }
          }
        }catch{
          warnings++;
          for(let lx=0;lx<16;lx++)for(let ly=0;ly<16;ly++){
            const i=structureIndex(volume.size,ox+lx,dy+ly,oz);
            volume.locked.fill(2,i,i+16);volume.cells.fill(0,i,i+16);
          }
        }
      }
    }
    // Some actor records refer to an otherwise absent subchunk.
    const nodes=new Map<number,ReturnType<typeof import('../native/nbt').readRoot>>();
    const hosts:number[]=[],records:CellRecord[]=[],raw=new Map<number,Buffer>();
    for(const c of cols)for(const [key,payload] of c.actors){
      const y=Math.floor(key/256)-y0;
      if(y<0||y>=y1-y0)continue;
      const index=structureIndex(volume.size,c.x*16-x0+(key&15),y,c.z*16-z0+((key>>4)&15));
      const locked=volume.locked[index];
      if(locked===1||locked===2)continue;
      volume.locked[index]=1;
      try{
        let fields;
        try{fields=readCompound(payload,positionFields,16<<20);}
        catch{fields=readCompound(payload,{...positionFields,Items:true},16<<20);}
        const r:CellRecord={index,id:String(fields.id?.value??'')};
        if(fields.LootTable?.type===8)r.path=String(fields.LootTable.value);
        if(fields.CustomName?.type===8)r.customName=String(fields.CustomName.value);
        if(fields.Items?.type===9)r.items=fields.Items.count;
        nodes.set(index,{type:10,start:3,children:fields});
        raw.set(index,wrapActor(payload.subarray(3+payload.readUInt16LE(1))));
        hosts[index]=volume.cells[index]-1;
        records.push(r);
      }catch{warnings++;}
    }
    if(records.length){
      readStorage({format_version:1,entities:0,protected:[],loot:[],connectors:[],size:volume.size,origin:volume.origin,blockEntities:records,palette:volume.palette,layers:[hosts,[]]} as StructureView,nodes);
      for(const r of records)describePosition(raw.get(r.index)!,r,structurePosition(volume.size,r.index).map((n,k)=>n+volume.origin[k]),volume.size,volume.origin);
      volume.blockEntities=records;
    }
    volume.readOnly=!this.writable;
    const canWrite=cols.some(c=>!c.bad&&c.heights&&Array.from(c.subs.values()).every(sub=>sub[0]===9));
    return {...r,volume,warnings,id:this.id,name:this.name,writable:this.writable&&canWrite&&[0,1,2].includes(dim),
      dims:[...new Set(list.map(c=>c.dim))].sort((a,b)=>a-b),
      chunks:list.filter(c=>c.dim===dim).map(c=>[c.x,c.z,c.bad?1:0])};
  }
  copy(edits:Edit[]) {
    check(this.writable&&edits.length>0&&edits.length<=131072,'world edits');
    const updates=new Map<string,Buffer>(),dirty=new Map<Column,Set<number>>(),cache=new Map<string,SubChunk>();
    function get(c:Column,y:number) {
      const key=subId(c,y);
      if(!cache.has(key)){
        check(cache.size<4096,'edit spread');
        const buf=c.subs.get(y);
        check((buf?.[0]??c.subs.values().next().value?.[0])===9,'writable subchunk version');
        if(buf)cache.set(key,parseSub(buf));
        else{
          const empty=freshSub(y);
          const existing=parseSub(c.subs.values().next().value!);
          empty.layer.blocks[0].version=existing.layer.blocks[0].version;
          empty.layer.raw[0]=blockBytes(empty.layer.blocks[0]);
          cache.set(key,empty);
        }
      }
      return cache.get(key)!;
    }
    const modified=new Set<SubChunk>();
    const secondaryEdits=new Set<SubChunk>();
    const actors=new Map<Column,Map<number,Buffer>>(),positions=new Set<string>();
    const byPoint=new Map(edits.map(e=>[e.slice(0,4).join(','),e]));
    const changeActors=(c:Column)=>{
      if(!actors.has(c))actors.set(c,new Map(c.actors));
      return actors.get(c)!;
    };
    for(const [dim,x,y,z,b,layer2,items,edit] of edits){
      const at=[dim,x,y,z].join(',');
      check(!positions.has(at),'duplicate edit');positions.add(at);
      let liquid=items?undefined:layer2;
      const [lo,hi]=range(dim);
      check([0,1,2].includes(dim)&&finite(x)&&finite(y)&&finite(z)&&y>=lo&&y<hi,'coordinate');
      const c=this.cols.get(keyAt(dim,x,z));
      check(c&&!c.bad&&c.heights&&(!c.actors.has(actorId(x,y,z))||edit),'protected column');
      validateTransfer(b);
      const sy=Math.floor(y/16),sub=get(c,sy),i=offset(x,y,z);
      const old=sub.layer.blocks[sub.layer.indices[i]];
      const extra=sub.extra?.blocks[sub.extra.indices[i]];
      const key=actorId(x,y,z);
      if(items){
        check(!layer2&&!blocked(sub,i)&&old.name===air&&!edit,'occupied storage');
        const scene=storageCell(b,items,[x,y,z]);
        changeActors(c).set(key,Buffer.concat([Buffer.of(10,0,0),storageCompound(scene,scene.blockEntities![0])]));
      }
      if(edit){
        const r=edit.record,p=edit.partner;
        if(!r)changeActors(c).delete(key);
        else{
          check(r.native||actorKind(b.name)===r.id,'invalid actor');
          if(p){
            const other=byPoint.get([dim,...p].join(','))?.[7];
            if(other)check(other.record&&other.partner?.join()===[x,y,z].join()&&leader(other.record)!==leader(r),'invalid pair');
            else check(this.cols.get(keyAt(dim,p[0],p[2]))?.actors.has(actorId(...p)),'missing partner');
            check(p[1]===y&&Math.abs(p[0]-x)+Math.abs(p[2]-z)===1&&partner(r)!==undefined,'invalid pair');
          }else check(partner(r)===undefined,'missing partner');
          const origin=[x,y,z],at=p?origin.map((n,k)=>Math.min(n,p[k])):origin;
          const size=p?origin.map((n,k)=>1+Math.abs(n-p[k])):[1,1,1];
          const index=(point:number[])=>structureIndex(size,point[0]-at[0],point[1]-at[1],point[2]-at[2]);
          const row={...r,index:index(origin),...(r.container?{container:{...r.container,...(p?{pair:index(p)}:{})}}:{})};
          if(r.path!==undefined)row.loot=0;
          const body=r.native?unpackPosition(r,origin,p,r.path,true):storageCompound({
            origin:at,size,palette:[b],layers:[Array(2).fill(0)],loot:r.path?[r.path]:[]} as StructureView,row);
          changeActors(c).set(key,Buffer.concat([Buffer.of(10,0,0),body]));
        }
        if(!liquid&&!isWater(extra))liquid=undefined;
      }
      check((!old.opaque||old.payload)&&(!extra||extra.name===air||isWater(extra))&&
        (!protectedId(b.name)||items||edit?.record||!actorKind(b.name))&&(!isWater(extra)||liquid!==undefined&&waterHost(old.name)),'protected cell');
      if(liquid!==undefined){
        check(liquid===null?isWater(extra):waterHost(b.name)&&isWater(liquid),'waterlogged cell');
        const fluid=liquid??plain(air);validBlock(fluid);
        if(!sub.extra){
          const empty=plain(air);empty.version=sub.layer.blocks[0].version;
          sub.extra={blocks:[empty],indices:new Uint16Array(4096),raw:[blockBytes(empty)]};
        }
        const dest=sub.extra,next=fluid;
        let slot=dest.blocks.findIndex(row=>signature(row)===signature(next));
        if(slot<0){slot=dest.blocks.push(next)-1;dest.raw.push(blockBytes(next));}
        if(dest.indices[i]!==slot){dest.indices[i]=slot;secondaryEdits.add(sub);}
      }
      const layer=sub.layer;
      let index=layer.blocks.findIndex(v=>signature(v)===signature(b));
      if(index<0){index=layer.blocks.push(b)-1;layer.raw.push(blockBytes(b));}
      layer.indices[i]=index;modified.add(sub);
      if(!dirty.has(c))dirty.set(c,new Set());
      dirty.get(c)!.add(local(z)*16+local(x));
    }
    for(const [c,changed] of dirty){
      const heights=Buffer.from(c.heights!);
      const [lo,hi]=range(c.dim);
      for(const column of changed){
        let top=lo-1;
        for(let y=Math.floor((hi-1)/16);y>=lo/16;y--){
          if(!c.subs.has(y)&&!cache.has(subId(c,y)))continue;
          const l=get(c,y).layer,base=(column%16)*256+(column>>4)*16;
          for(let j=15;j>=0;j--)if(l.blocks[l.indices[base+j]].name!==air){top=y*16+j;break;}
          if(top>=lo)break;
        }
        heights.writeUInt16LE(top+1-lo,column*2);
      }
      updates.set(c.key+'2b',heights);
    }
    for(const [key,sub] of cache)if(modified.has(sub))updates.set(key,encodeSub(sub,secondaryEdits.has(sub)));
    for(const [column,records] of actors){
      const key=column.key+'31',raw=Buffer.concat([...records.values()]);
      check(raw.length<=16<<20,'column data');updates.set(key,raw);
    }
    return writeCopy(this.files,this.db,updates);
  }
}
