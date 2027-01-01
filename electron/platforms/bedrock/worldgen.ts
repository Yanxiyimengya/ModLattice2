import {createSampler} from '../../worldgen/sampler';
import {resolveTerrain,type Plan,type Terrain} from '../../worldgen/terrain';
import {failure} from '../../i18n';

type Point={x:number;y:number;z:number};
type Dimension={
  id:string;
  getBlock(at:Point):unknown;
  containsBlock(volume:unknown,filter:{excludeTypes:string[]}):boolean;
  fillBlocks(volume:unknown,block:string,options?:{blockFilter:{includeTypes:string[]}}):unknown;
};
type World={
  getAllPlayers():{location:Point;dimension:Dimension}[];
  getDynamicProperty(key:string):string|undefined;
  setDynamicProperty(key:string,value:string):void;
};
type Region={id:string;min:number;plan:Plan};
type Span={x:number;end:number;low:number;high:number;block:string};

// This function is embedded in the behavior pack. Its only imports are stable server APIs.
export function populate(world:World,system:{runInterval(fn:()=>void,interval:number):void},
  Volume:new (a:Point,b:Point)=>unknown,sampler:typeof createSampler,regions:Region[]){
  const dimensions=new Map(regions.map(r=>[r.id,{min:r.min,sample:sampler(r.plan,r.min)}]));
  const occupied={excludeTypes:['minecraft:air']};
  const air={blockFilter:{includeTypes:['minecraft:air']}};
  type Job={dim:Dimension;x:number;z:number;marker:string;bit:number;distance:number;row:number;pending:Span[]};
  let queue:Job[]=[],ticks=0;
  function scan(){
    const jobs=new Map<string,Job>(),pages=new Map<string,string>();
    const active=new Map(queue.map(q=>[q.marker+'/'+q.bit,q]));
    for(const player of world.getAllPlayers()){
      const dim=player.dimension;
      if(!dimensions.has(dim.id))continue;
      const at=player.location;
      for(let dx=-3;dx<=3;dx++)for(let dz=-3;dz<=3;dz++){
        const cx=Math.floor(at.x/16)+dx,cz=Math.floor(at.z/16)+dz;
        const marker='mlwg/'+dim.id+'/'+Math.floor(cx/32)+'/'+Math.floor(cz/32),bit=(cx&31)+32*(cz&31);
        if(!pages.has(marker))pages.set(marker,world.getDynamicProperty(marker)??'');
        if(pages.get(marker)![bit]==='1')continue;
        const key=marker+'/'+bit,distance=dx*dx+dz*dz;
        const old=jobs.get(key);
        if(old){old.distance=Math.min(old.distance,distance);continue;}
        const job=active.get(key)??{dim,x:cx*16,z:cz*16,marker,bit,distance,row:0,pending:[]};
        job.distance=distance;
        jobs.set(key,job);
      }
    }
    queue=[...jobs.values()].sort((a,b)=>a.distance-b.distance||b.row-a.row);
  }
  // Merge equal vertical runs across adjacent columns before calling the engine.
  function row(job:Job){
    const {sample}=dimensions.get(job.dim.id)!;
    let previous=new Map<string,Span>();
    for(let x=job.x;x<job.x+16;x++){
      const next=new Map<string,Span>();
      sample.column(x,job.z+job.row,(low,high,block)=>{
        const id=block+'/'+low+'/'+high;
        const span=previous.get(id)??{x,end:x,low,high,block};
        if(span.x===x)job.pending.push(span);
        span.end=x;
        next.set(id,span);
      });
      previous=next;
    }
  }
  system.runInterval(()=>{
    if(ticks++%10===0)scan();
    if(!queue.length)return;
    const start=Date.now();
    let budget=160,rows=16;
    while(queue.length&&budget&&rows&&Date.now()-start<4){
      const job=queue[0],{dim,x,z,marker,bit}=job;
      if(!dim.getBlock({x,y:dimensions.get(dim.id)!.min,z})){queue.shift();continue;}
      if(!job.pending.length)row(job);
      while(job.pending.length&&budget){
        const s=job.pending[job.pending.length-1];
        const volume=new Volume({x:s.x,y:s.low,z:z+job.row},{x:s.end,y:s.high,z:z+job.row});
        // The air filter skips unallocated subchunks in a void dimension.
        if(dim.containsBlock(volume,occupied))dim.fillBlocks(volume,s.block,air);
        else dim.fillBlocks(volume,s.block);
        job.pending.pop();
        budget--;
      }
      if(job.pending.length)break;
      rows--;
      if(++job.row===16){
        const page=(world.getDynamicProperty(marker)??'').padEnd(1024,'0');
        world.setDynamicProperty(marker,page.slice(0,bit)+'1'+page.slice(bit+1));
        queue.shift();
      }
    }
  },1);
}

export interface TerrainSource {id:string;min:number;config:Terrain}
export function installTerrain(files:Record<string,Uint8Array>,entry:string,sources:TerrainSource[]){
  const list=sources.map(({id,min,config})=>({id,min,plan:resolveTerrain(config)}));
  const path=entry.slice(0,entry.lastIndexOf('/')+1)+'modlattice_terrain.js';
  if(files[path]||path===entry)throw failure('errors.sameOutput',{name:path});
  const js='import { world, system, BlockVolume } from "@minecraft/server";\n'+
    '('+populate.toString()+')(world,system,BlockVolume,'+createSampler.toString()+','+JSON.stringify(list)+');\n';
  files[path]=Buffer.from(js);
  files[entry]=Buffer.concat([Buffer.from('import "./modlattice_terrain.js";\n'),files[entry]??new Uint8Array()]);
}
