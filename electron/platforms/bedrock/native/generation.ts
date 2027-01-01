import { finite, isObject, read as readField } from '../../../serialization/values';
import {assemblyNode} from './assembly';
import {alignPort,horizontalFace,rotatedPalette} from './jointPreview';
import {structureIndex,structurePosition,newStructureSize,type StructureView} from './structureView';
import type {Vec,Volume} from '../world/types';

// A deterministic authoring preview, independent of the runtime's chunk RNG.
function random(seed:number){
  let state=seed|0;
  return ()=>{state=(Math.imul(1664525,state)+1013904223)|0;return (state>>>0)/4294967296;};
}
function pick<T extends {weight:number}>(rows:T[],rng:()=>number){
  const sum=rows.reduce((n,r)=>n+Math.max(0,r.weight),0);
  let x=rng()*sum;
  return rows.find(r=>(x-=Math.max(0,r.weight))<0);
}
export function spreadPoints(body:unknown,seed:number){
  const p=readField(body,'placement'),node=assemblyNode('structureSet',body);
  if(!isObject(p)||p.type!=='minecraft:random_spread'&&p.type!=='random_spread'||node?.kind!=='structureSet')return [];
  const {spacing:s,separation}=p;
  if(typeof s!=='number'||typeof separation!=='number'||!Number.isInteger(s)||!Number.isInteger(separation)||
    s<=separation||separation<0||s>65535)return [];
  const range=s-separation, salt=finite(p.salt)??0;
  const points=[];
  for(let x=-3;x<=3;x++)for(let z=-3;z<=3;z++){
    const mix=(seed^salt^Math.imul(x,73856093)^Math.imul(z,19349663))|0,rng=random(mix);
    const jitter=()=>Math.floor(range*(p.spread_type==='triangular'?(rng()+rng())/2:rng()));
    const a=x*s+jitter(),b=z*s+jitter(),start=pick(node.starts,rng);
    if(start)points.push({x:a,z:b,cx:x,cz:z,id:start.id,index:node.starts.indexOf(start),seed:mix});
  }
  return points;
}

export type GenerationKind='jigsaw'|'templatePool'|'structureSet';
type File={path:string;body:unknown};
type Reader=(kind:'structure'|'templatePool'|'jigsaw',id:string)=>Promise<File|undefined>;
export type Part={path:string;id:string;scene:StructureView;turn:number;parent:number;depth:number;from?:Vec;to?:Vec;
  first:Vec;last:Vec;move:(r:number[])=>number[];port?:number;incoming?:number};
const vec=(f:(k:number)=>number):Vec=>[f(0),f(1),f(2)];
const span=(lo:Vec,hi:Vec)=>vec(k=>hi[k]-lo[k]+1);
const count=([x,y,z]:Vec)=>x*y*z;
function valid(value:unknown): value is StructureView & {layers:number[][]} {
  if(!isObject(value)||!newStructureSize(value.size)||!Array.isArray(value.connectors)||!Array.isArray(value.palette)||
    !Array.isArray(value.layers)||value.layers.length!==2)return false;
  const cells=count(value.size),paletteSize=value.palette.length;
  const cell=(index:unknown)=>typeof index==='number'&&Number.isInteger(index)&&index>=0&&index<cells;
  if(!Number.isInteger(value.format_version)||!Number.isInteger(value.entities)||
    !Array.isArray(value.origin)||value.origin.length!==3||!value.origin.every(Number.isInteger)||
    !Array.isArray(value.protected)||!value.protected.every(cell)||
    !Array.isArray(value.loot)||!value.loot.every((key:unknown)=>typeof key==='string'))return false;
  if(value.blockEntities!==undefined&&(!Array.isArray(value.blockEntities)||!value.blockEntities.every((row:unknown)=>
    isObject(row)&&cell(row.index)&&typeof row.id==='string'&&
    (row.container===undefined||isObject(row.container)&&Array.isArray(row.container.stacks)))))return false;
  return value.layers.every((layer:unknown)=>Array.isArray(layer)&&layer.length===cells&&
    layer.every((i:unknown)=>typeof i==='number'&&Number.isInteger(i)&&i>=-1&&i<paletteSize))&&
    value.palette.every((row:unknown)=>isObject(row)&&typeof row.name==='string'&&Number.isInteger(row.version)&&
      isObject(row.states)&&Object.values(row.states).every(state=>typeof state==='string'||typeof state==='number'))&&
    value.connectors.every((port:unknown)=>isObject(port)&&cell(port.index)&&
      ['name','target','target_pool','final_state','joint'].every(key=>port[key]===undefined||typeof port[key]==='string'));
}

// Breadth-first expansion with a hard budget independent of document depth.
// Never guess between files that share the same identifier.
export async function assemble(kind:GenerationKind,body:unknown,read:Reader,seed:number,choose?:number,depthLimit=20){
  const rng=random(seed),parts:Part[]=[],issues=new Set<string>();
  let pool=kind==='templatePool'?body:undefined;
  let config=kind==='jigsaw'?body:undefined;
  const cache=new Map<string,File|undefined>();
  let budget=512,cells=0,rows=0;
  async function file(k:Parameters<Reader>[0],id:string){
    const key=k+' '+id;
    if(cache.has(key))return cache.get(key);
    if(cache.size>=64||cells>=524288){issues.add('…');return;}
    const data=await read(k,id);
    if(!data){issues.add(id||'?');cache.set(key,undefined);return;}
    if(k==='structure'){
      if(!valid(data.body)){issues.add(id||'?');cache.set(key,undefined);return;}
      cells+=data.body.layers[0].length;
    }
    cache.set(key,data);
    return data;
  }
  if(kind==='structureSet'){
    const set=assemblyNode(kind,body);
    const start=set?.kind==='structureSet'&&(choose===undefined?pick(set.starts,rng):set.starts[choose]);
    if(start)config=(await file('jigsaw',start.id))?.body;
  }
  const j=assemblyNode('jigsaw',config);
  if(j?.kind==='jigsaw')pool=(await file('templatePool',j.start))?.body;
  const depth=Math.min(depthLimit,Math.max(0,Math.min(20,finite(readField(config,'max_depth'))??3)));
  const boundary=readField(config,'max_distance_from_center');
  const root=assemblyNode('templatePool',pool);
  const options=root?.kind==='templatePool'?root.pieces:[];
  if(options.length!==(readField(pool,'elements','length')??0))issues.add('element_type');
  const start=choose!==undefined&&kind==='templatePool'?options[choose]:pick(options,rng);
  const source=start?.id?await file('structure',start.id):undefined;
  let low:Vec=[0,0,0],high:Vec=[0,0,0];
  if(source&&start&&valid(source.body)){
    const scene:StructureView=source.body;
    if(j?.kind==='jigsaw'&&j.name&&!scene.connectors.some(c=>c.name===j.name))issues.add(j.name);
    else{
      high=vec(k=>scene.size[k]-1);rows=scene.palette.length;
      parts.push({path:source.path,id:start.id,scene,turn:0,first:low,last:high,parent:-1,depth:0,move:r=>r});
    }
  }
  const center=vec(k=>high[k]/2);
  for(const [parent,a] of parts.entries()){
    if(a.depth>=depth)continue;
    ports:for(const port of a.scene.connectors){
      if(port.index===a.incoming||!port.target_pool||port.target_pool==='minecraft:empty')continue;
      if(parts.length>=32||--budget<=0){issues.add('…');return {parts,issues};}
      const direction=horizontalFace(a.scene,port.index);
      let id=port.target_pool;
      const aliases=j?.kind==='jigsaw'?j.aliases.get(id):undefined;
      if(aliases){
        if(aliases.length!==1||aliases[0].group){issues.add(id);continue;}
        id=aliases[0].target;
      }
      if(direction<0||!port.target){issues.add(id);continue;}
      const from=a.move(structurePosition(a.scene.size,port.index)) as Vec;
      const seen=new Set<string>();
      while(id&&id!=='minecraft:empty'&&!seen.has(id)&&budget>0){
        seen.add(id);
        const group=assemblyNode('templatePool',(await file('templatePool',id))?.body);
        if(group?.kind!=='templatePool')break;
        const entries=group.pieces.slice();
        while(entries.length&&--budget>0){
          const entry=pick(entries,rng);
          if(!entry)break;
          if(!entry.id)continue ports;
          entries.splice(entries.indexOf(entry),1);
          const child=await file('structure',entry.id);
          if(!child||!valid(child.body))continue;
          const scene:StructureView=child.body;
          for(const other of scene.connectors){
            if(other.name!==port.target||horizontalFace(scene,other.index)<0)continue;
            if(--budget<=0)break;
            const {anchor,rotation,move,first:p,last:q}=alignPort(from,(direction+a.turn)%4,scene,other.index);
            const first=vec(k=>Math.min(p[k],q[k])),last=vec(k=>Math.max(p[k],q[k]));
            if(parts.some(b=>first.every((n,k)=>n<=b.last[k]&&last[k]>=b.first[k])))continue;
            const lo=vec(k=>Math.min(low[k],first[k])),hi=vec(k=>Math.max(high[k],last[k]));
            if(lo.some((n,k)=>Math.max(center[k]-n,hi[k]-center[k])>(typeof boundary==='number'?boundary:finite(readField(boundary,k===1?'vertical':'horizontal'))??Infinity)))continue;
            if(count(span(lo,hi))>128**3||rows+scene.palette.length>65534){issues.add('…');continue;}
            low=lo;high=hi;rows+=scene.palette.length;
            parts.push({id:entry.id,path:child.path,scene,turn:rotation,parent,depth:a.depth+1,move,first,last,
              from,to:anchor,port:port.index,incoming:other.index});
            continue ports;
          }
        }
        id=group.fallback;
      }
      issues.add(port.target+' → '+port.target_pool);
    }
  }
  return {parts,issues};
}
export function compose(parts:Part[],solo=-1){
  const visible=solo<0?parts:[parts[solo]];
  const lo=vec(k=>Math.min(...visible.map(p=>p.first[k]))),hi=vec(k=>Math.max(...visible.map(p=>p.last[k])));
  const size=span(lo,hi),n=count(size);
  const volume:Volume={size,origin:[0,0,0],cells:new Uint16Array(n),secondary:new Uint16Array(n),locked:new Uint8Array(n),palette:[],blockEntities:[]};
  const owner=new Uint8Array(n);
  const local=(p:number[])=>vec(k=>p[k]-lo[k]);
  for(const part of visible){
    const {scene,move,turn}=part,offset=volume.palette.length,index=parts.indexOf(part);
    volume.palette.push(...rotatedPalette(scene,turn));
    const cell=(i:number)=>structureIndex(size,...local(move(structurePosition(scene.size,i))));
    const [main,extra]=scene.layers!;
    for(let i=0;i<main.length;i++){
      if(main[i]<0&&extra[i]<0)continue;
      const at=cell(i);owner[at]=index+1;
      if(main[i]>=0)volume.cells[at]=main[i]+offset+1;
      if(extra[i]>=0)volume.secondary![at]=extra[i]+offset+1;
    }
    for(const b of scene.blockEntities??[])volume.blockEntities!.push({...b,index:cell(b.index),container:b.container&&
      {...b.container,pair:b.container.pair===undefined?undefined:cell(b.container.pair)}});
  }
  return {volume,owner,local};
}
