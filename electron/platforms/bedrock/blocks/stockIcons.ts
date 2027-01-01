import {installedVisuals} from './javaGui';
import {inventoryName} from './inventoryName';
import {containerModel} from './storageModel';
import { createHash, randomUUID } from 'node:crypto';
import { mkdirSync, readFileSync, renameSync, statSync, writeFileSync } from 'node:fs';
import { availableParallelism, homedir } from 'node:os';
import { isMainThread, parentPort, Worker, workerData } from 'node:worker_threads';
import path from 'node:path';
import { unzipSync, zipSync } from 'fflate';
import { PNG } from 'pngjs';
import { pngSize } from '../../../texture';
import { potionFile, potionIds, potionPlan, potionSize } from '../recipes/potionIcons';
import { blockIconSize, projectIcon, type Element, type Face, type Pixels } from './projectIcon';

import {models,javaBlockName} from './javaModels';
export interface Icon { image:string; baked?:boolean }
const base='assets/minecraft/';
const clean=(name:string)=>name.replace(/^minecraft:/,'');
const url=(bytes:Uint8Array)=>'data:image/png;base64,'+Buffer.from(bytes).toString('base64');
const maxFile=128*1024;
function archive(bytes:Buffer) {
  let budget=64*1024*1024;
  const files=unzipSync(bytes,{filter:f=>{
    if (!f.name.startsWith(base) || f.originalSize>maxFile || f.originalSize>budget) return false;
    if (f.name!==base+'textures/gui/sprites/container/slot/potion.png' &&
      !/^(?:items\/|models\/(?:block|item)\/|textures\/(?:block|item|entity\/(?:chest|shulker|skeleton|zombie|player\/wide|creeper|piglin|enderdragon|copper_golem|decorated_pot|shield|banner))\/)[\w.-]+\.(?:png|json)$/.test(f.name.slice(base.length))) return false;
    budget-=f.originalSize;
    return true;
  }});
  return {files,...models(key=>files[base+key]),ids:Object.keys(files).filter(k=>k.startsWith(base+'items/')).map(k=>k.slice((base+'items/').length,-5))};
}

// The extracted reference has the same asset paths as the local client JAR.
// Limit reads from the optional directory to the brewing models and sprites.
function brewingSource(directory:string) {
  const root=path.join(directory,statSync(path.join(directory,'resources'),{throwIfNoEntry:false})?.isDirectory()?'resources':'',base);
  return models(key=>{
    if (!/^(?:(?:items|models\/item)\/(?:potion|splash_potion|lingering_potion|generated)\.json|textures\/(?:item\/(?:potion|potion_overlay|splash_potion|lingering_potion)|gui\/sprites\/container\/slot\/potion)\.png)$/.test(key)) return;
    const file=path.join(root,key), info=statSync(file,{throwIfNoEntry:false});
    if (info?.isFile() && info.size<=maxFile) return readFileSync(file);
  });
}

// Independent static inventory poses for the common entity-backed items. The
// skin comes from the local install. These are not animated entity previews.
function specialModel(id:string, special?:{type?:string;texture?:string;kind?:string}):Element[]|undefined {
  const type=clean(special?.type??'');
  if (type==='chest'||type==='shulker_box')
    return containerModel(type,'entity/'+(type==='shulker_box'?'shulker':type)+'/'+clean(special?.texture??''));
  let texture='', width=64, height=64;
  function part(x:number,y:number,z:number,w:number,h:number,d:number,u:number,v:number):Element {
    const face=(s:number,t:number,a:number,b:number):Face=>({texture,uv:[s*16/width,t*16/height,(s+a)*16/width,(t+b)*16/height]});
    return {from:[x,y,z],to:[x+w,y+h,z+d],faces:{
      up:face(u+d,v,w,d),north:face(u+d,v+d,w,h),east:face(u+d+w,v+d,d,h),
    }};
  }
  if (type==='head'||type==='player_head') {
    const kind=special?.kind??'player';
    if (kind==='dragon') {
      texture='entity/enderdragon/dragon';
      width=height=256;
      return [part(0,0,0,16,16,16,112,30),part(2,3,-12,12,5,16,176,44),part(2,0,-12,12,4,16,176,65),
        part(2,16,8,2,4,6,0,0),part(12,16,8,2,4,6,0,0)];
    }
    if (kind==='piglin') {
      texture='entity/piglin/piglin';
      return [part(0,0,0,10,8,8,0,0),part(3,0,-1,4,4,1,31,1),part(-2,2,3,2,5,1,39,6),part(10,2,3,2,5,1,39,6)];
    }
    if (kind==='creeper'||kind.includes('skeleton')) height=32;
    texture='entity/'+(kind==='player'?'player/wide/steve':(kind.includes('skeleton')?'skeleton':kind)+'/'+kind);
    return [part(0,0,0,8,8,8,0,0)];
  }
  if (type==='copper_golem_statue') {
    texture=clean(special?.texture??'').replace(/^textures\//,'').replace(/\.png$/,'');
    return [part(0,0,0,4,5,4,0,27),part(4,0,0,4,5,4,16,27),part(0,5,-1,8,6,6,0,15),
      part(-3,1,0,3,10,4,36,16),part(8,1,0,3,10,4,50,16),part(0,10,-4,8,5,10,0,0),
      part(3,9,-5,2,3,2,56,0),part(3,15,0,2,4,2,36,0),part(2,19,-1,4,4,4,40,0)];
  }
  if (type==='decorated_pot') {
    texture='entity/decorated_pot/decorated_pot_base';
    width=height=32;
    const body=part(0,0,0,14,13,14,0,0);
    body.faces.north=body.faces.east={texture:'entity/decorated_pot/decorated_pot_side',uv:[1,0,15,13]};
    body.faces.up={texture,uv:[0,6.5,7,13.5]};
    return [body,part(5,13,5,4,2,4,0,5),part(4,15,4,6,1,6,0,0)];
  }
  if (id==='shield') {
    texture='entity/shield/shield_base_nopattern';
    return [part(0,0,0,12,22,1,0,0),part(5,8,1,2,6,6,26,0)];
  }
  if (type==='banner') {
    texture='entity/banner/banner_base';
    return [part(9,0,1,2,42,2,44,0),part(0,41,0,20,2,2,0,42),part(0,1,-1,20,40,1,0,0)];
  }
}

export function decodeBlockTexture(bytes:Uint8Array):Pixels|undefined {
  const size=pngSize(bytes);
  if (size.width>256 || size.height>4096 || size.width*size.height>262144) return;
  return PNG.sync.read(Buffer.from(bytes));
}

type Files=Record<string,Uint8Array>;
function bake(source:ReturnType<typeof models>, ids:string[]) {
  const icons:Files=Object.create(null);
  const textures=new Map<string,Pixels>();
  const sprites=new Map<string,Buffer>();
  function texture(name:string) {
    const known=textures.get(name);
    if (known) return known;
    const data=source.png(name);
    if (!data) return;
    const pixels=decodeBlockTexture(data);
    if (pixels) textures.set(name,pixels);
    return pixels;
  }
  for (const id of ids) {
    try {
      const m=source.model(id,id==='frosted_ice'?'block/frosted_ice_0':undefined);
      let elements=m.elements;
      if (id==='red_bed') {
        elements=[];
        for (const [key,z] of [['head',0],['foot',16]] as const) {
          const half=source.model(id,'block/red_bed_'+key);
          for (const element of half.elements??[]) {
            element.from[2]+=z;
            element.to[2]+=z;
            for (const face of Object.values(element.faces)) face.texture=half.resolve(face.texture);
            elements.push(element);
          }
        }
      }
      elements??=specialModel(id,m.special);
      if (!elements) {
        // Inventory-only sprites must never be projected as six block faces.
        const layer=m.resolve('#layer0');
        if(layer&&!m.tint&&!m.resolve('#layer1')&&!m.special?.type){
          const prior=sprites.get(layer);
          if(prior){icons[id+'.png']=prior;continue;}
          const sprite=texture(layer);
          if(sprite&&sprite.width===sprite.height){
            const out=new PNG({width:blockIconSize,height:blockIconSize});
            const side=sprite.width, stride=blockIconSize*4;
            let previous=-1;
            for(let j=0;j<blockIconSize;j++){
              const y=Math.floor(j*side/blockIconSize), start=j*stride;
              if(y===previous){out.data.copyWithin(start,start-stride,start);continue;}
              previous=y;
              for(let i=0;i<blockIconSize;i++){
                const p=4*(Math.floor(i*side/blockIconSize)+y*side), at=start+i*4;
                out.data[at]=sprite.data[p];
                out.data[at+1]=sprite.data[p+1];
                out.data[at+2]=sprite.data[p+2];
                out.data[at+3]=sprite.data[p+3];
              }
            }
            const bytes=PNG.sync.write(out,{filterType:0,deflateLevel:5});
            sprites.set(layer,bytes);
            icons[id+'.png']=bytes;
          }
        }
        continue;
      }
      const image=projectIcon(elements,key=>texture(m.resolve(key)),m.color);
      if (image) icons[id+'.png']=image;
    } catch { /* Unknown or incomplete local models use the sprite fallback. */ }
  }
  return icons;
}

interface BakeJob { kind:'stock-icons'; files: Files; ids: string[] }
if (!isMainThread && workerData?.kind==='stock-icons') {
  const job:BakeJob=workerData;
  parentPort!.postMessage(bake(models(key=>job.files[base+key]),job.ids));
}

// On a cold, full inventory only, the existing loot worker and one helper
// share the cost. The helper receives filtered assets, never filesystem paths.
async function parallelBake(source:ReturnType<typeof archive>) {
  const ids=[...source.ids,'frosted_ice'];
  if (ids.length<256 || availableParallelism()<2) return bake(source,ids);
  const local=ids.filter((_,i)=>i%2===0), remote=ids.filter((_,i)=>i%2===1);
  // Avoid cloning a large archive or transferring bytes outside the slices
  // accepted by the inventory filter.
  const files:Files=Object.create(null);
  let size=0;
  for(const [key,data] of Object.entries(source.files)){
    if((size+=data.byteLength)>16*1024*1024) return bake(source,ids);
    files[key]=data.byteLength===data.buffer.byteLength?data:new Uint8Array(data);
  }
  const job:BakeJob={kind:'stock-icons',files,ids:remote};
  let worker:Worker;
  try { worker=new Worker(__filename,{workerData:job}); }
  catch { return bake(source,ids); }
  let deadline:NodeJS.Timeout | undefined;
  try {
    const pending=new Promise<Files|undefined>(resolve=>{
      deadline=setTimeout(()=>resolve(undefined),30_000);
      worker.once('message',resolve);
      worker.once('error',()=>resolve(undefined));
      worker.once('exit',()=>resolve(undefined));
    });
    const first=bake(source,local);
    const rest=await pending;
    const second=rest??bake(source,remote);
    const icons:Files=Object.create(null);
    for (const id of ids) {
      const key=id+'.png';
      const bytes=first[key]??second[key];
      if(bytes) icons[key]=bytes;
    }
    return icons;
  } finally {
    clearTimeout(deadline);
    await worker.terminate();
  }
}

// This cache belongs to the user's local installation. Neither source textures
// nor derived assets enter the application bundle, a project or its .mcaddon.
export function iconCache(name:string, fingerprint?:string, generate?:()=>Files, size=blockIconSize) {
  const cache=readIconCache(name,fingerprint,size);
  return cache.hit ? cache : writeIconCache(cache.file,fingerprint,generate?.()??{});
}
function readIconCache(name:string, fingerprint:string|undefined, size:number) {
  if (!/^[\w.-]+$/.test(name)) throw new Error('Invalid icon collection');
  const folder=path.join(process.env.LOCALAPPDATA||path.join(homedir(),'.cache'),'ModLattice2','icons');
  const file=path.join(folder,name+'.zip');
  try {
    if (statSync(file).size<32*1024*1024) {
      let remaining=32*1024*1024;
      const icons=unzipSync(readFileSync(file),{filter:f=>(f.name==='source' || /^[\w.-]+\.png$/.test(f.name)) &&
        f.originalSize<=maxFile && (remaining-=f.originalSize)>=0});
      const previous=Buffer.from(icons.source??[]).toString();
      delete icons.source;
      if ((!fingerprint || previous===fingerprint) && Object.keys(icons).length && Object.values(icons).every(bytes=>{
        const {width,height}=pngSize(bytes);
        return width===size && height===size;
      })) return {icons,hit:true as const,file};
    }
  } catch { /* Rebuild a missing or unreadable local cache. */ }
  return {hit:false as const,file};
}
function writeIconCache(file:string, fingerprint:string|undefined, icons:Files) {
  if (!fingerprint || !Object.keys(icons).length) return {icons,hit:false,file:undefined};
  try {
    mkdirSync(path.dirname(file),{recursive:true});
    const temp=file+'.'+randomUUID()+'.tmp';
    writeFileSync(temp,zipSync({...icons,source:Buffer.from(fingerprint)},{level:0}),{flag:'wx'});
    renameSync(temp,file);
    return {icons,hit:false,file};
  } catch { return {icons,hit:false,file:undefined}; }
}

interface DesktopIcons {
  result: Map<string, Icon>;
  potionIcons: Record<string,string>;
  potionHit: boolean;
  count?:number;
  hit?:boolean;
  cache?:string;
}
export function desktopIcons(ids:Set<string>): DesktopIcons;
export function desktopIcons(ids:Set<string>,parallel:true): DesktopIcons|Promise<DesktopIcons>;
export function desktopIcons(ids:Set<string>,parallel=false) {
  const local=process.env.MODLATTICE_JAVA_26_3;
  const directory=local && path.isAbsolute(local) && statSync(local,{throwIfNoEntry:false})?.isDirectory() ? local : undefined;
  const imported=installedVisuals();
  const file=local && !directory ? local : imported ? path.join(imported,'inventory.zip') : path.join(process.env.APPDATA??'','.minecraft/versions/26.3/26.3.jar');
  const result=new Map<string,Icon>();
  const info=path.isAbsolute(file) ? statSync(file,{throwIfNoEntry:false}) : undefined;
  const data=info?.isFile() && info.size<=96*1024*1024 ? readFileSync(file) : undefined;
  let loaded:ReturnType<typeof archive>|undefined;
  const source=()=>loaded??=archive(data!);
  const potionIcons:Record<string,string>={};
  let potionHit=false;
  try {
    const plan=directory ? potionPlan(brewingSource(directory)) : data ? potionPlan(source()) : undefined;
    const cached=iconCache('potions-26.3',plan?.fingerprint,plan?.generate,potionSize);
    potionHit=cached.hit;
    for (const id of potionIds) {
      const bytes=cached.icons[potionFile(id)];
      if (!bytes) continue;
      potionIcons[id]=url(bytes);
      if (ids.has(clean(id))) result.set(clean(id),{image:potionIcons[id]});
    }
  } catch { /* Missing or invalid local brewing assets leave other previews available. */ }
  if (!data) return {result,potionIcons,potionHit};
  const key=createHash('sha256').update('inventory-3d-5').update(data).digest('hex').slice(0,24);
  const saved=readIconCache('desktop-'+blockIconSize,key,blockIconSize);
  function finish({icons,hit,file:cache}:ReturnType<typeof iconCache>) {
    for (const id of ids) {
      if (result.has(id)) continue;
      try {
        const name=javaBlockName(inventoryName(id));
        const baked=icons[name+'.png'];
        if (baked) {
          result.set(id,{image:url(baked),baked:true});
          continue;
        }
        const {model,png}=source();
        const item=model(name);
        if (item.resolve('#layer0')==='item/potion_overlay') continue;
        const fallback:Record<string,string>={compass:'compass_16',clock:'clock_00',recovery_compass:'recovery_compass_16'};
        const bytes=png(item.resolve('#layer0'))??png('item/'+(fallback[name]??name))??png('block/'+name);
        if (bytes) {
          const {width,height}=pngSize(bytes);
          if (width<=256 && height<=256) result.set(id,{image:url(bytes)});
        }
      } catch { /* An unresolved item keeps its original ID and placeholder. */ }
    }
    return {result,count:Object.keys(icons).length,hit,cache,potionIcons,potionHit};
  }
  if (saved.hit) return finish(saved);
  const render=(icons:Files)=>finish(writeIconCache(saved.file,key,icons));
  if (parallel) return parallelBake(source()).then(render);
  return render(bake(source(),[...source().ids,'frosted_ice']));
}
