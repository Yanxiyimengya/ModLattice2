import * as T from 'three';
import type {MenuItem} from 'lattice-ui';
import type {Catalog} from '../../../electron/platforms/bedrock/bedrock';
import type {Atlas} from '../../../electron/platforms/bedrock/world/types';
import {projectBlocks,projectTexture} from './addonBlocks';
import {bake} from './tiles';
import type {labels} from './labels';
import type {CloudMask} from './clouds';

export interface SkyArt {
  sun?:HTMLImageElement;
  moon?:HTMLImageElement;
  phases:boolean;
  clouds?:CloudMask;
  still?:HTMLImageElement;
  flow?:HTMLImageElement;
  lavaStill?:HTMLImageElement;
  lavaFlow?:HTMLImageElement;
  underwater?:HTMLImageElement;
  invalid:boolean;
}

// Decode before allocating GPU resources. A late response after a tab switch
// can then be discarded without leaking textures. Resolve overrides per image.
export async function skyArt(session:string,catalog:Catalog):Promise<SkyArt>{
  const {sky}=await window.desktop.previewScene(session,{type:'sky'});
  const prefix=catalog.roots.rp+'textures/environment/';
  const textures=new Map(catalog.objects.filter(o=>o.kind==='texture').map(o=>[o.subpack?.base??o.path,o.path]));
  let invalid=false;
  async function decode(src:string){
    const image=new Image();
    image.src=src;await image.decode();
    return image;
  }
  async function load(name:string,fallback?:string,strip=false){
    const base=strip?catalog.roots.rp+'textures/blocks/':prefix;
    const path=catalog.roots.rp!==undefined&&textures.get(base+name+'.png');
    if(path)try{
      const f=await window.desktop.readDocument(session,path);
      const dim=f.dimensions;
      if(f.kind==='png'&&dim&&dim.width>0&&dim.width<=2048&&dim.height>0&&dim.height<=(strip?4096:2048)&&f.bytes<=8<<20&&
        (strip?dim.height%dim.width===0:name==='moon_phases'?dim.width===2*dim.height&&dim.width%4===0:dim.width===dim.height))
        return await decode(f.content);
      invalid=true;
    }catch{invalid=true;}
    if(fallback)return decode(fallback).catch(()=>undefined);
  }
  const [sun,moon,image,still,flow,lavaStill,lavaFlow,underwater]=await Promise.all([
    load('sun',sky?.sun),load('moon_phases',sky?.moon),load('clouds',sky?.clouds),
    load('water_still_grey',sky?.still,true),load('water_flow_grey',sky?.flow,true),
    load('lava_still',sky?.lavaStill,true),load('lava_flow',sky?.lavaFlow,true),
    sky?.underwater?decode(sky.underwater).catch(()=>undefined):undefined]);
  let clouds:CloudMask|undefined;
  if(image){
    const canvas=document.createElement('canvas'),size=Math.min(512,image.width);
    canvas.width=canvas.height=size;
    const ctx=canvas.getContext('2d')!;
    ctx.imageSmoothingEnabled=false;
    ctx.drawImage(image,0,0,size,size);
    const pixels=ctx.getImageData(0,0,size,size).data,alpha=new Uint8Array(size*size);
    for(let i=0;i<alpha.length;i++)alpha[i]=pixels[i*4+3];
    clouds={size,alpha};
  }
  return {sun,moon,still,flow,lavaStill,lavaFlow,underwater,phases:!!moon&&moon.width===2*moon.height,clouds,invalid};
}

// All workspaces use the same project overrides, film strips and optional cubemap.
// Late requests cannot attach resources to a disposed canvas.
export function attachWorldArt(stage:import('./viewport').Viewport,session:string,catalog:Catalog,
  failed?:()=>void,cubemap?:(present:boolean)=>void){
  let closed=false;
  void skyArt(session,catalog).then(art=>{
    if(closed)return;
    stage.setSkyArt(art);
    if(art.invalid)failed?.();
  }).catch(()=>{if(!closed)failed?.();});
  void projectSky(session,catalog).then(cube=>{
    if(closed)cube?.dispose();
    else {stage.setSkybox(cube);cubemap?.(!!cube);}
  }).catch(()=>{if(!closed)failed?.();});
  return ()=>{closed=true;};
}

export function worldSources(l:ReturnType<typeof labels>,project=false):MenuItem[]{
  return [
    ...(project?[{id:'project',label:l.project}]:[]),
    {id:'archive',icon:'file',label:l.archive+'  .mcworld / .mctemplate'},
    {id:'folder',icon:'folder',label:l.folder},
    {id:'split',label:'',separator:true},
    {id:'flat',icon:'layers',label:l.flat}
  ];
}

export async function worldTiles(session:string,blocks:ReturnType<typeof projectBlocks>,ids:string[],
  fetch:(names:string[])=>Promise<{atlas?:Atlas}>,atlas:Atlas={}){
  if(ids.length>2048)throw Error('limit');
  const missing=ids.filter(id=>id.startsWith('minecraft:')&&!Object.hasOwn(atlas,id));
  for(let i=0;i<missing.length;i+=512)Object.assign(atlas,(await fetch(missing.slice(i,i+512))).atlas);
  for(const id of ids)if(!id.startsWith('minecraft:')){
    const row=await projectTexture(session,blocks,id);
    if(row)atlas[id]=row;
    else delete atlas[id];
  }
  return bake(ids,atlas);
}

// Resolve only catalogued files. Never combine faces of different sizes
// or bind a partially decoded texture. The caller owns the resulting cube.
export async function projectSky(session:string,catalog:Catalog){
  if(catalog.roots.rp===undefined)return;
  const prefix=catalog.roots.rp+'textures/environment/overworld_cubemap/cubemap_';
  const files=new Map(catalog.objects.filter(o=>o.kind==='texture').map(o=>[o.subpack?.base??o.path,o.path]));
  const paths=[1,3,4,5,0,2].map(i=>files.get(prefix+i+'.png'));
  if(!paths.some(Boolean))return;
  if(!paths.every(Boolean))throw Error('Incomplete cubemap');
  const faces=await Promise.all(paths.map(async path=>{
    const f=await window.desktop.readDocument(session,path!);
    if(f.kind!=='png'||!f.dimensions||f.dimensions.width!==f.dimensions.height||f.dimensions.width>2048||f.bytes>8<<20)
      throw Error('Unsupported cubemap face');
    const image=new Image();
    image.src=f.content;
    await image.decode();
    return image;
  }));
  if(faces.some(i=>i.width!==faces[0].width))throw Error('Unequal cubemap faces');
  const cube=new T.CubeTexture(faces);
  cube.colorSpace=T.SRGBColorSpace;
  cube.needsUpdate=true;
  return cube;
}
