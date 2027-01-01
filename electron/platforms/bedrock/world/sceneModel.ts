import {storageCell} from '../native/containers';
import {faceOf,step,sideStep,bed,pairedPlant,partner,leader,linked,simpleRecord} from './records';
import {transform,facing} from './transform';
import {stair,stairCorner} from './placement';
import type {CellRecord,StoredItems} from './types';
import {structureIndex,structurePosition,newStructureSize,type StructureView} from '../native/structureView';
import {air,plain,signature,protectedId,type Block,type Edit,type Vec,type Volume} from './types';

import {isWater,safeOverlay,waterAllowed,waterSource,traitsFor,matchesKnown,structuralKey,changeState,editState,type StateContext} from './stateRules';

export type Tool='single'|'select'|'pick'|'place'|'paint'|'erase'|'line'|'raise'|'lower'|'smooth'|'flatten';
export type Shape='fill'|'hollow'|'ellipsoid'|'remove'|'replace';
export type Box=[Vec,Vec];
export type Brush={radius:number;power:number;shape:'round'|'square'|'sphere';level:number;cut:number};
export type Stroke=Map<number,number>&{
  secondary?:Map<number,number>;records?:Map<number,CellRecord|undefined>;
  connect?:boolean;keepCorners?:boolean;
};
type Delta=[index:number,before:number,after:number,secondaryBefore:number,secondaryAfter:number,oldActor?:CellRecord,newActor?:CellRecord][];
// A lock with no captured position payload remains a hard boundary.
const overlayLock=3;
export const stock='oak_planks cobblestone stone grass_block dirt sand oak_log oak_leaves water brick_block stone_bricks glass spruce_planks birch_planks dark_oak_planks cherry_planks sandstone smooth_stone andesite diorite granite deepslate tuff moss_block gravel calcite packed_ice mud snow quartz_block sea_lantern glowstone gold_block iron_block copper_block diamond_block obsidian netherrack end_stone white_concrete red_concrete orange_concrete yellow_concrete lime_concrete cyan_concrete light_blue_concrete blue_concrete purple_concrete pink_concrete black_concrete'.split(' ').map(n=>'minecraft:'+n);
export const pos=(v:Volume,i:number)=>structurePosition(v.size,i) as Vec;
export const vec=(fn:(a:number)=>number):Vec=>[fn(0),fn(1),fn(2)];
export const plus=(a:Vec,b:Vec)=>vec(k=>a[k]+b[k]);
export const minus=(a:Vec,b:Vec)=>vec(k=>a[k]-b[k]);
export const bounds=([a,b]:Box):Box=>[vec(k=>Math.min(a[k],b[k])),vec(k=>Math.max(a[k],b[k]))];
export const sizeOf=([a,b]:Box)=>vec(k=>Math.abs(b[k]-a[k])+1);
export const count=([x,y,z]:Vec)=>x*y*z;
export const keyOf=([dim,x,y,z]:Edit)=>[dim,x,y,z].join(',');
export const idx=(v:Volume,p:Vec)=>structureIndex(v.size,...p);
export const inside=(v:Volume,p:Vec)=>p.every((x,k)=>Number.isInteger(x)&&x>=0&&x<v.size[k]);
export const blank=(size:Vec):Volume=>({size,origin:[0,0,0],palette:[],cells:new Uint16Array(count(size)),locked:new Uint8Array(count(size))});
export function structureVolume(s:StructureView){
  if(!s.layers||s.layers.length!==2||s.layers.some(l=>l.length!==count(s.size as Vec))||s.palette.length>65534)throw Error('invalid');
  const v=blank([...s.size] as Vec);
  v.palette=s.palette.slice();
  v.secondary=new Uint16Array(v.cells.length);
  v.blockEntities=s.connectors.length?[...s.blockEntities??[],...s.connectors.map(({payload,...port})=>({
    ...payload,index:port.index,id:'JigsawBlock',port,
  }))]:s.blockEntities;
  s.layers[0].forEach((id,i)=>{
    if(!Number.isInteger(id)||id< -1||id>=s.palette.length)throw Error('invalid');
    v.cells[i]=id+1;
    const extra=s.layers![1][i];
    if(!Number.isInteger(extra)||extra< -1||extra>=s.palette.length)throw Error('invalid');
    v.secondary![i]=extra+1;
    if(extra!==-1)v.locked[i]=overlayLock;
    if(v.palette[id]?.opaque&&!v.palette[id].payload||v.palette[extra]?.opaque)v.locked[i]=1;
  });
  for(const i of s.protected)v.locked[i]=1;
  return v;
}
function* boxPoints([a,b]:Box):Generator<Vec>{
  for(let x=a[0];x<=b[0];x++)for(let y=a[1];y<=b[1];y++)for(let z=a[2];z<=b[2];z++)yield [x,y,z];
}
export function* segment(a:Vec,b:Vec):Generator<Vec>{
  const diff=minus(b,a),len=Math.max(...diff.map(Math.abs));
  if(!len){yield [...a] as Vec;return;}
  for(let i=0;i<=len;i++)yield vec(k=>Math.round(a[k]+diff[k]*i/len));
}
export const cap=131072;
const compass=['north','east','south','west'];
// This is the complete data contract of the viewport. No edit methods, draft
// replay, history or extra copies of cell layers are needed for a map preview.
export class WorldSurface {
  readonly airIds=new Set<number>([0]);
  constructor(readonly v:Volume,readonly structure?:StructureView){
    v.palette.forEach((b,i)=>{if(b.name===air)this.airIds.add(i+1);});
  }
  surface(x:number,z:number,cut=this.v.size[1]-1){
    const [sx,,sz]=this.v.size;
    if(x<0||x>=sx||z<0||z>=sz)return -1;
    let i=structureIndex(this.v.size,x,cut,z);
    for(let y=cut;y>=0;y--,i-=sz)if(!this.airIds.has(this.v.cells[i]))return y;
    return -1;
  }
}
export class SceneModel extends WorldSurface {
  readonly base:Uint16Array;
  readonly baseSecondary?:Uint16Array;
  readonly history:Delta[]=[];
  readonly future:Delta[]=[];
  readonly reserved=new Set<number>();
  readonly names=new Map<string,number>();
  readonly originalLength:number;
  private sequence=0;
  private past:number[]=[];
  private ahead:number[]=[];
  revision=0;
  private readonly records=new Map<number,CellRecord>();
  private readonly original=new Map<number,CellRecord>();
  private readonly fixed=new Set<number>();
  constructor(v:Volume,structure?:StructureView,readonly edits=new Map<string,Edit>(),readonly dim=0,readonly rules?:StateContext){
    super(v,structure);
    this.base=v.cells.slice();this.baseSecondary=v.secondary?.slice();
    this.originalLength=v.palette.length;
    v.palette.forEach((b,i)=>this.register(b,i+1));
    for(const b of v.blockEntities??[]){
      const r=b.loot===undefined?b:{...b,path:structure?.loot[b.loot]??b.path};
      this.records.set(b.index,r);this.original.set(b.index,r);
    }
    for(const i of structure?.protected??[])if(!this.records.has(i))this.fixed.add(i);
    for(const [d,x,y,z,b,extra,items,actor] of edits.values()){
      if(d!==dim)continue;
      const p=minus([x,y,z],v.origin);
      if(!inside(v,p))continue;
      const i=idx(v,p);
      if(!this.writable(i)||this.records.has(i)&&!actor)throw Error('protected');
      if(items){
        if(!this.airIds.has(v.cells[i]))throw Error('protected');
        const row=storageCell(b,items).blockEntities![0];
        this.records.set(i,{...row,index:i,path:items.loot});
      }else if(actor){
        if(actor.record){
          const other=actor.partner&&minus(actor.partner,v.origin);
          const r={...actor.record,index:i};
          if(other&&!inside(v,other))r.fixed=true;
          this.records.set(i,linked(r,other&&inside(v,other)?idx(v,other):undefined));
        }else this.records.delete(i);
      }
      if(extra!==undefined){
        if(extra&&(!isWater(extra)||!this.acceptsWater(b)))throw Error('protected');
        this.setExtra(i,extra?this.id(extra):0);
      }
      v.cells[i]=this.id(b);
      v.locked[i]=this.records.has(i)?1:v.secondary?.[i]?overlayLock:0;
    }
    this.syncRecords();
  }
  private syncRecords(){
    const v=this.v;
    v.blockEntities=[...this.records.values()].sort((a,b)=>a.index-b.index);
    if(!this.structure){
      v.storage={};
      for(const b of v.blockEntities)if(b.container&&!b.native)v.storage[b.index]={stacks:b.container.stacks,loot:b.path};
    }
  }
  private writable(i:number){
    const v=this.v;
    return !v.readOnly&&i>=0&&i<v.cells.length&&!this.fixed.has(i)&&
      (!v.locked[i]||v.locked[i]===overlayLock||v.locked[i]===1&&this.records.has(i));
  }
  private register(b:Block,id:number){
    if(!this.names.has(b.name))this.names.set(b.name,id);
    this.names.set(signature(b),id);
    if(b.name===air)this.airIds.add(id);
    if(b.opaque||protectedId(b.name)&&(!this.structure||b.name.startsWith('minecraft:')))this.reserved.add(id);
  }
  id(b:Block|string):number{
    const k=typeof b==='string'?b:signature(b);
    const found=this.names.get(k);
    if(found)return found;
    let block=typeof b==='string'?plain(b):b;
    if(!this.structure&&typeof b==='string'){
      if(['minecraft:oak_log','minecraft:deepslate','minecraft:quartz_block'].includes(b))block={...block,states:{pillar_axis:'y'},types:{pillar_axis:8}};
      if(b==='minecraft:oak_leaves')block={...block,states:{persistent_bit:1,update_bit:0},types:{persistent_bit:1,update_bit:1}};
      if(b==='minecraft:water'||b==='minecraft:lava')block={...block,states:{liquid_depth:0},types:{liquid_depth:3}};
    }
    if(block.opaque&&!block.payload)throw Error('protected');
    if(this.v.palette.length>=(this.structure?2048:65534))throw Error('limit');
    // Palette rows and drafts must remain structured-cloneable even when
    // a property field or a hotbar slot supplied a reactive object.
    const row={...block,states:{...block.states},...(block.types?{types:{...block.types}}:{})};
    const id=this.v.palette.push(row);
    this.register(block,id);
    return id;
  }
  // A native commit can already have mutated v.cells when the document
  // publishes its new projection. Compare the two immutable load snapshots.
  *changedFrom(previous:SceneModel){
    const changed=new Uint8Array(this.originalLength+1);
    for(let i=0;i<this.originalLength;i++){
      const old=previous.v.palette[i];
      if(!old||signature(old)!==signature(this.v.palette[i]))changed[i+1]=1;
    }
    if(JSON.stringify(this.v.blockEntities)!==JSON.stringify(previous.structure?.blockEntities)){
      for(const row of previous.structure?.blockEntities??[])yield row.index;
      for(const row of this.v.blockEntities??[])yield row.index;
    }
    for(let i=0;i<this.base.length;i++){
      const main=this.base[i],extra=this.baseSecondary?.[i]??0;
      if(main!==previous.base[i]||extra!==(previous.baseSecondary?.[i]??0)||changed[main]||changed[extra])yield i;
    }
  }
  projection():StructureView{
    const s=this.structure!;
    // New rows that existed only during a cancelled stroke must not enter NBT.
    const used=new Set(this.v.cells),palette=s.palette.slice(),remap=new Map<number,number>();
    this.v.secondary?.forEach(id=>used.add(id));
    for(let i=this.originalLength;i<this.v.palette.length;i++)if(used.has(i+1))remap.set(i,palette.push(this.v.palette[i])-1);
    const project=(row:Uint16Array)=>Array.from(row,id=>remap.get(id-1)??id-1);
    const out={...s,palette,layers:[project(this.v.cells),project(this.v.secondary!)]};
    if(palette.some(b=>b.opaque))delete out.layout;
    if(this.records.size||s.blockEntities?.length||s.connectors.length){
      out.loot=[];
      out.connectors=[];
      out.blockEntities=this.v.blockEntities!.flatMap(({path,port,...b})=>{
        if(port){
          out.connectors.push({...port,index:b.index,...(b.native?{payload:b}:{})});
          return [];
        }
        if(path!==undefined)b.loot=out.loot.push(path)-1;
        else delete b.loot;
        return b;
      });
      if(out.blockEntities.some(r=>r.native)||out.connectors.some(r=>r.payload))delete out.layout;
      if(!out.blockEntities.length)delete out.blockEntities;
      else delete out.resizable;
      out.protected=[...this.fixed,...this.records.keys()].sort((a,b)=>a-b);
    }
    return out;
  }
  secondary(i:number){return this.v.palette[(this.v.secondary?.[i]??0)-1];}
  private setExtra(i:number,id:number){
    if(id||this.v.secondary)(this.v.secondary??=new Uint16Array(this.v.cells.length))[i]=id;
    this.v.locked[i]=id?overlayLock:0;
  }
  private acceptsWater(b:Block){
    return (!!this.structure||b.name.startsWith('minecraft:'))&&waterAllowed(this.rules,b);
  }
  private block(i:number){return this.v.palette[this.v.cells[i]-1];}
  portable(i:number){
    const b=this.block(i),extra=this.secondary(i);
    return this.writable(i)&&(!b?.opaque||!!b.payload)&&safeOverlay(extra)&&(!isWater(extra)||!!b&&this.acceptsWater(b));
  }
  inspect(p:Vec){
    if(!inside(this.v,p))throw Error('bounds');
    const i=idx(this.v,p),b=this.block(i),extra=this.secondary(i),record=this.records.get(i);
    const defs=b&&traitsFor(this.rules,b.name);
    const mutable=!!b&&this.portable(i)&&!!defs&&matchesKnown(b,defs);
    const options=record?.port?defs?.filter(d=>d.name==='facing_direction').map(d=>({...d,values:d.values.filter(n=>Number(n)>=2)})):defs;
    return {i,b,extra,record,defs:mutable?options?.filter(d=>!structuralKey(d.name)):undefined,
      wet:isWater(extra),water:mutable&&!record?.port&&this.acceptsWater(b),locked:!this.portable(i)};
  }
  private relative(i:number,offset:Vec){
    const p=plus(pos(this.v,i),offset);
    if(!inside(this.v,p))throw Error('bounds');
    return idx(this.v,p);
  }
  private sibling(i:number){
    const b=this.block(i),r=this.records.get(i),pair=partner(r);
    if(pair!==undefined){
      if(partner(this.records.get(pair))!==i||this.block(pair)?.name!==b.name)throw Error('incompletePair');
      return pair;
    }
    if(!b||!bed(b)&&!pairedPlant(b))return;
    const key=bed(b)?'head_piece_bit':'upper_block_bit';
    const diff:Vec=bed(b)?step(faceOf(b)):[0,1,0];
    const j=this.relative(i,vec(k=>diff[k]*(b.states[key]?-1:1))),other=this.block(j);
    if(other?.name!==b.name||other.states[key]===b.states[key])throw Error('incompletePair');
    return j;
  }
  private put(c:Stroke,i:number,id:number,record?:CellRecord,extra=this.v.secondary?.[i]??0){
    c.set(i,id);
    (c.secondary??=new Map()).set(i,extra);
    (c.records??=new Map()).set(i,record);
    if(c.size>cap)throw Error('limit');
  }
  state(p:Vec,key:string,value:string|number|boolean):Stroke{
    const {i,b,defs,record}=this.inspect(p),changes:Stroke=new Map();
    if(key==='@facing'&&record?.id==='ShulkerBox'&&typeof value==='number'&&Number.isInteger(value)&&value>=0&&value<=5){
      const next:CellRecord={...record,facing:value};if(value===1)delete next.facing;
      this.put(changes,i,this.v.cells[i],next);
      return changes;
    }
    const next=defs?.some(d=>d.name===key&&d.values.includes(value))&&editState(this.rules,b,key,value);
    if(!next)throw Error('protected');
    if(next.states[key]===b.states[key])return changes;
    return this.reorient(i,next,key,value);
  }
  private reorient(i:number,next:Block,key?:string,value?:string|number|boolean):Stroke{
    const c:Stroke=new Map(),v=this.v,b=this.block(i),r=this.records.get(i),j=this.sibling(i);
    if(stair(next)&&key!=='minecraft:corner')c.connect=true;
    if(j===undefined){this.put(c,i,this.id(next),r);return c;}
    const other=this.block(j),second=this.records.get(j);
    const updated=key?editState(this.rules,other,key,value):transform(other,1,false,this.rules);
    if(!updated)throw Error('incompletePair');
    let dest=j;
    if(faceOf(b)!==faceOf(next)&&(partner(r)!==undefined||bed(b))){
      const turns=(compass.indexOf(faceOf(next))-compass.indexOf(faceOf(b))+4)%4;
      let [x,,z]=minus(pos(v,j),pos(v,i));
      if(Math.abs(x)+Math.abs(z)!==1)throw Error('incompletePair');
      for(let k=0;k<turns;k++)[x,z]=[-z,x];
      dest=this.relative(i,[x,0,z]);
      if(dest!==j){
        if(!this.airIds.has(v.cells[dest])||v.secondary?.[dest]||this.records.has(dest))throw Error('occupiedPair');
        this.put(c,j,this.empty(),undefined,0);
      }
    }
    this.put(c,i,this.id(next),r&&linked(r,partner(r)===undefined?undefined:dest));
    this.put(c,dest,this.id(updated),second&&{...second,index:dest},v.secondary?.[j]??0);
    return c;
  }
  rotate(p:Vec){
    const {i,record,b}=this.inspect(p);
    if(!b)throw Error('empty');
    if(record?.id==='ShulkerBox')return this.state(p,'@facing',facing(record.facing??1,1));
    const next=transform(b,1,false,this.rules);
    return signature(next)===signature(b)?new Map<number,number>():this.reorient(i,next);
  }
  water(p:Vec,enabled:boolean):Stroke{
    const {i,wet,water,record}=this.inspect(p);
    if(!water)throw Error('protected');
    const changes:Stroke=new Map();
    if(wet!==enabled)this.put(changes,i,this.v.cells[i],record,enabled?this.id(waterSource()):0);
    return changes;
  }
  private detach(c:Stroke,i:number){
    let other:number|undefined;
    try{other=this.sibling(i);}catch{ /* A lone loaded half can still be removed. */ }
    if(other===undefined||c.has(other))return;
    const r=this.records.get(other);
    if(r&&partner(r)===i)this.put(c,other,this.v.cells[other],linked(r));
    else this.put(c,other,this.empty(),undefined,0);
  }
  private write(changes:Stroke,p:Vec,id:number|'erase'){
    if(!inside(this.v,p))throw Error('bounds');
    const i=idx(this.v,p),v=this.v;
    if(!this.writable(i))throw Error(v.locked[i]===2?'unloadedCell':id==='erase'?'nativeOnly':'protected');
    const extra=this.secondary(i);
    if(extra&&!this.portable(i))throw Error('protectedOverlay');
    const block=id==='erase'?undefined:v.palette[id-1];
    if(block?.opaque||block?.name==='minecraft:jigsaw')throw Error('protected');
    // Overlapping brush footprints and repeated drag endpoints can visit
    // a pair more than once. Never treat its own pending upper half as a wall.
    if(block&&(bed(block)||pairedPlant(block))&&changes.has(i)){
      const pending=v.palette[changes.get(i)!-1];
      if(pending?.name===block.name)return;
    }
    if(id===v.cells[i]&&!(this.airIds.has(id)&&(extra||this.records.has(i))))return;
    if(stair(block)||stair(this.block(i)))changes.connect=true;
    this.detach(changes,i);
    const wet=isWater(extra);
    const next=id==='erase'?wet?v.secondary![i]:this.empty():id;
    this.put(changes,i,next,block&&simpleRecord(block.name,i),wet&&block&&block.name!==air&&this.acceptsWater(block)?v.secondary![i]:0);
    if(block&&(bed(block)||pairedPlant(block))){
      const k=bed(block)?'head_piece_bit':'upper_block_bit';
      const j=this.relative(i,bed(block)?step(faceOf(block)):[0,1,0]);
      if(!this.airIds.has(changes.get(j)??v.cells[j])||v.secondary?.[j])throw Error('occupiedPair');
      this.put(changes,i,this.id(changeState(block,k,false)),simpleRecord(block.name,i),0);
      this.put(changes,j,this.id(changeState(block,k,true)),simpleRecord(block.name,j),0);
    }
  }
  private empty(){return this.structure?0:this.id(air);}
  brush(changes:Stroke,p:Vec,tool:Tool,id:number,brush:Brush){
    const [x,y,z]=p,{radius:r,shape,power,level,cut}=brush;
    const terrain=['raise','lower','smooth','flatten'].includes(tool);
    const h=shape==='sphere'&&!terrain?r:0;
    for(let a=-r;a<=r;a++)for(let c=-r;c<=r;c++){
      const u=x+a,w=z+c,d=Math.hypot(a,c);
      if((shape!=='square'&&d>r+.15)||u<0||w<0||u>=this.v.size[0]||w>=this.v.size[2])continue;
      if(terrain){
        const top=this.surface(u,w,cut);
        if(top<0)continue;
        const strength=Math.max(1,Math.round(power*(shape==='square'?1:1-(d/(r+1))**2)));
        let goal=top+(tool==='lower'?-strength:strength);
        if(tool==='flatten')goal=Math.max(top-strength,Math.min(top+strength,level));
        if(tool==='smooth'){
          let sum=0,n=0;
          for(let i=-1;i<=1;i++)for(let j=-1;j<=1;j++){
            const t=this.surface(u+i,w+j,cut);if(t>=0){sum+=t;n++;}
          }
          goal=Math.max(top-strength,Math.min(top+strength,Math.round(sum/n)));
        }
        const skin=this.v.cells[idx(this.v,[u,top,w])];
        for(let k=top+1;k<=goal;k++)this.write(changes,[u,k,w],skin);
        for(let k=top;k>goal;k--)this.write(changes,[u,k,w],this.empty());
        if(goal<top&&goal>=0)this.write(changes,[u,goal,w],skin);
      }else for(let b=-h;b<=h;b++){
        if(h&&Math.hypot(d,b)>r+.15)continue;
        const q:Vec=[u,y+b,w];
        if(!inside(this.v,q))continue;
        const was=this.v.cells[idx(this.v,q)];
        if(tool==='paint'&&this.airIds.has(was))continue;
        this.write(changes,q,tool==='erase'?'erase':id);
      }
    }
  }
  fill(box:Box,mode:Shape,id:number,match?:number){
    const [a,b]=bounds(box),s=sizeOf(box);
    if(!inside(this.v,a)||!inside(this.v,b))throw Error('bounds');
    if(count(s)>cap)throw Error('limit');
    const changes:Stroke=new Map();
    for(const p of boxPoints([a,b])){
      if(mode==='hollow'&&!p.some((x,k)=>x===a[k]||x===b[k]))continue;
      if(mode==='ellipsoid'&&Math.hypot(...vec(k=>(2*p[k]-a[k]-b[k])/s[k]))>1)continue;
      if(mode==='replace'&&this.v.cells[idx(this.v,p)]!==match)continue;
      this.write(changes,p,mode==='remove'?this.empty():id);
    }
    return changes;
  }
  crop(box:Box,_includeStorage=true){
    const [a,b]=bounds(box),s=sizeOf(box);
    if(!inside(this.v,a)||!inside(this.v,b))throw Error('bounds');
    if(!newStructureSize(s))throw Error('size');
    const source=this.structure;
    if(source?.entities&&(!source.actors||source.actors.some(actor=>
      !actor.position||actor.position.every((n,k)=>n-source.origin[k]>=a[k]&&n-source.origin[k]<b[k]+1))))throw Error('protected');
    const out=blank(s);
    out.palette=this.v.palette.slice();
    const remap=(i:number)=>{
      const q=minus(pos(this.v,i),a);
      if(!inside(out,q))throw Error('incompletePair');
      return idx(out,q);
    };
    for(const p of boxPoints([a,b])){
      const i=idx(this.v,p),dest=remap(i),r=this.records.get(i);
      if(!this.portable(i))throw Error('protected');
      const j=this.sibling(i);
      if(j!==undefined)remap(j);
      if(r){
        if(r.fixed)throw Error('fixedActor');
        (out.blockEntities??=[]).push(linked({...r,index:dest},partner(r)===undefined?undefined:remap(partner(r)!)));
      }
      out.cells[dest]=this.v.cells[i];
      if(this.v.secondary?.[i])(out.secondary??=new Uint16Array(out.cells.length))[dest]=this.v.secondary[i];
    }
    return out;
  }
  paste(src:Volume,at:Vec,rotate:number,mirror:boolean,skipAir:boolean,move?:Box){
    const changes:Stroke=new Map(),table=new Map<number,number>(),v=this.v;
    if(!Number.isInteger(rotate)||rotate<0||rotate>3)throw Error('direction');
    if(move)for(const p of boxPoints(bounds(move))){
      const i=idx(v,p);if(!inside(v,p)||!this.portable(i))throw Error('protected');
      this.put(changes,i,this.empty(),undefined,0);
    }
    const records=new Map(src.blockEntities?.map(r=>[r.index,r]));
    const target=(i:number)=>{
      let [x,y,z]=pos(src,i),[sx,,sz]=src.size;
      if(mirror)x=sx-1-x;
      for(let j=0;j<rotate;j++){[x,z]=[sz-1-z,x];[sx,sz]=[sz,sx];}
      const p=plus(at,[x,y,z]);
      if(!inside(v,p))throw Error('bounds');
      return idx(v,p);
    };
    for(let i=0;i<src.cells.length;i++){
      const r=records.get(i);
      if(r?.fixed)throw Error('fixedActor');
      if(src.locked[i]&&src.locked[i]!==overlayLock&&!r)throw Error('protected');
      const extra=src.palette[(src.secondary?.[i]??0)-1];
      if(!safeOverlay(extra))throw Error('protected');
      const id=src.cells[i];
      if(!id&&!extra)continue;
      if(!id&&(!this.structure||extra?.name!==air))throw Error('protected');
      const block=src.palette[id-1];
      if(block?.name===air&&skipAir)continue;
      if(!table.has(id))table.set(id,block?this.id(transform(block,rotate,mirror,this.rules)):0);
      const dest=target(i),base=block?table.get(id)!:v.cells[dest];
      if(!this.writable(dest))throw Error('protected');
      if(!changes.has(dest))this.detach(changes,dest);
      let record:CellRecord|undefined;
      if(r){
        const pair=partner(r);
        if(pair!==undefined&&partner(records.get(pair))!==i)throw Error('incompletePair');
        record=linked({...r,index:dest,...(r.port?{port:{...r.port,index:dest}}:{})},pair===undefined?undefined:target(pair),mirror?!leader(r):leader(r));
        if(record.facing!==undefined)record.facing=facing(record.facing,rotate,mirror);
      }
      this.put(changes,dest,base,record,extra&&(this.structure||extra.name!==air)?this.id(extra):0);
    }
    return changes;
  }
  private apply(delta:Delta,target:1|2){
    const patches=new Map<string,Edit|null>();
    if(!this.structure){
      let n=this.edits.size;
      for(const row of delta){
        const i=row[0],next=row[target],record=target===1?row[5]:row[6],original=this.original.get(i);
        const e:Edit=[this.dim,...plus(pos(this.v,i),this.v.origin),this.v.palette[next-1]??plain(air)];
        const overlay=target===1?row[3]:row[4],base=this.baseSecondary?.[i]??0;
        if(overlay!==base||overlay||record||original)e.push(overlay?this.v.palette[overlay-1]:null);
        if(record||original){
          const j=partner(record);
          e.push(null,{...(record?{record}:{}),...(j!==undefined?{partner:plus(pos(this.v,j),this.v.origin)}:{})});
        }
        const key=keyOf(e),remove=overlay===base&&record===original&&(this.base[i]===next||this.airIds.has(this.base[i])&&this.airIds.has(next));
        n+=Number(!remove)-Number(this.edits.has(key));
        patches.set(key,remove?null:e);
      }
      if(n>cap)throw Error('limit');
      for(const [k,v] of patches)if(v)this.edits.set(k,v);else this.edits.delete(k);
    }
    for(const row of delta){
      const i=row[0],r=target===1?row[5]:row[6];
      this.v.cells[i]=row[target];
      this.setExtra(i,target===1?row[3]:row[4]);
      if(r){this.records.set(i,r);this.v.locked[i]=1;}
      else this.records.delete(i);
    }
    this.syncRecords();
  }
  private connectStairs(changes:Stroke){
    const v=this.v,candidates=new Set<number>();
    const next=(i:number)=>v.palette[(changes.get(i)??v.cells[i])-1];
    for(const i of changes.keys()){
      if(!stair(this.block(i))&&!stair(next(i)))continue;
      candidates.add(i);
      const p=pos(v,i);
      for(const face of compass){
        const q=plus(p,step(face));
        if(inside(v,q))candidates.add(idx(v,q));
      }
    }
    for(const i of candidates){
      if(changes.keepCorners&&changes.has(i))continue;
      const block=next(i);
      if(!stair(block)||!('minecraft:corner' in block.states)||!this.writable(i)||this.records.has(i))continue;
      const p=pos(v,i);
      const corner=stairCorner(block,offset=>{
        const q=plus(p,offset);
        return inside(v,q)?next(idx(v,q)):undefined;
      });
      if(corner===block.states['minecraft:corner'])continue;
      const updated=editState(this.rules,block,'minecraft:corner',corner);
      if(updated)this.put(changes,i,this.id(updated),undefined,changes.secondary?.get(i));
    }
  }
  commit(changes:Stroke){
    if(!changes.size)return;
    if(changes.connect)this.connectStairs(changes);
    const delta:Delta=Array.from(changes,([i,id])=>{
      const before=this.v.secondary?.[i]??0,next=changes.secondary?.get(i)??before;
      const old=this.records.get(i),r=changes.records?.get(i);
      if(!this.writable(i)||id<0||id>this.v.palette.length||old&&!changes.records?.has(i))throw Error('protected');
      const overlay=this.v.palette[next-1],block=this.v.palette[id-1];
      if(next&&(!overlay||!safeOverlay(overlay)||isWater(overlay)&&(!block||!this.acceptsWater(block))))throw Error('protected');
      if(r&&(!block||r.index!==i))throw Error('protected');
      return [i,this.v.cells[i],id,before,next,old,r];
    });
    this.record(delta);
  }
  store(p:Vec,block:Block,items?:StoredItems,double=false,facingValue=1){
    const v=this.v,i=idx(v,p),prev=this.records.get(i);
    if(!inside(v,p)||!this.writable(i)||(!items&&!prev))throw Error('protected');
    const changes:Stroke=new Map();
    if(!items){this.write(changes,p,'erase');this.commit(changes);return;}
    const r=storageCell(block,items).blockEntities![0];
    const rec:CellRecord={...r,index:i,...(items.loot?{path:items.loot}:{})};
    if(r.id==='ShulkerBox'&&facingValue!==1)rec.facing=facingValue;
    this.detach(changes,i);
    if(double&&r.id==='Chest'){
      const j=this.relative(i,sideStep(faceOf(block),true));
      if(!this.airIds.has(v.cells[j])||v.secondary?.[j])throw Error('occupiedPair');
      this.put(changes,i,this.id(block),linked(rec,j,true),0);
      this.put(changes,j,this.id(block),linked(simpleRecord(block.name,j)!,i,false),0);
    }else this.put(changes,i,this.id(block),rec,this.acceptsWater(block)?v.secondary?.[i]??0:0);
    this.commit(changes);
  }
  inventory(p:Vec,rows:CellRecord[]){
    const changes:Stroke=new Map(),i=idx(this.v,p);
    for(const r of rows){
      const j=r.index;
      if(j!==i&&partner(this.records.get(i))!==j||!this.records.has(j))throw Error('protected');
      this.put(changes,j,this.v.cells[j],r);
    }
    this.commit(changes);
  }
  private record(delta:Delta){
    this.apply(delta,2);
    this.past.push(this.revision);this.revision=++this.sequence;
    this.history.push(delta);this.future.length=this.ahead.length=0;
    while(this.history.length>100||this.history.reduce((n,d)=>n+d.length,0)>550000){this.history.shift();this.past.shift();}
  }
  undo(redo=false){
    const from=redo?this.future:this.history,to=redo?this.history:this.future;
    const delta=from.at(-1);
    if(!delta)return;
    this.apply(delta,redo?2:1);
    from.pop();to.push(delta);
    (redo?this.past:this.ahead).push(this.revision);
    this.revision=(redo?this.ahead:this.past).pop()!;
  }
}
