import { read as readField } from '../../../serialization/values';
import type {Catalog,Entry} from '../bedrock';
import {documentJson} from '../bedrock';
import type {Insets,Layer,Pair} from '../../../design2d/scene';
import {obj} from './check';
import {uiLibrary} from './uiScene';

export interface TextureInput {key:string;image:string;base?:Pair;border?:Insets;tiled?:boolean}
export interface PaintJob {width:number;height:number;layers:Layer[];textures:TextureInput[]}
export const logicalTexture=(path:string)=>path.replace(/\.(png|tga)$/i,'');
export function textureMatch<T>(map:Map<string,T>,key:string){
  if(map.has(key))return map.get(key);
  const lower=key.toLowerCase();
  for(const [path,data] of map)if(path.toLowerCase()===lower)return data;
}
export function uiAssets(index:Catalog){
  const textures=new Map<string,Entry>(),configs=new Map<string,Entry>();
  for(const e of index.objects){
    const rel=e.subpack?.relative??e.path.slice(index.roots.rp?.length??0);
    if(!rel.startsWith('textures/'))continue;
    if(e.kind==='texture'&&/\.(png|tga)$/i.test(rel))textures.set(logicalTexture(rel),e);
    else if(e.kind==='uiTexture')configs.set(rel.slice(0,-5),e);
  }
  return {textures,configs};
}
export function uiPack(index:Catalog,folder?:string):Catalog{
  const overrides=index.objects.filter(e=>folder&&e.subpack?.folder===folder);
  const replaced=new Set(overrides.map(e=>e.subpack!.base));
  return {...index,objects:[...index.objects.filter(e=>!e.subpack&&!replaced.has(e.path)),
    ...overrides.map(e=>({...e,kind:e.subpack!.kind??e.kind}))]};
}
export async function readUILibrary(index:Catalog,path:string,document:unknown,read:(e:Entry)=>Promise<string>){
  let partial=false,chars=0;
  async function parse(e:Entry|undefined){
    if(!e)return;
    try{
      const raw=await read(e);
      if((chars+=raw.length)>3*1024*1024){partial=true;return}
      return documentJson(e.path,raw);
    }catch{partial=true}
  }
  const defs=index.objects.find(e=>e.kind==='uiDefs');
  const globals=index.objects.find(e=>e.kind==='uiVariables');
  const [list,vars]=await Promise.all([parse(defs),parse(globals)]);
  const files:string[]=Array.isArray(list?.ui_defs)?list.ui_defs.filter((s:unknown)=>typeof s==='string'):[];
  const byNS=new Map<string,Entry[]>();
  for(const e of index.objects)if(e.kind==='uiScreen'&&e.path!==path&&e.uiNamespace){
    const entries=byNS.get(e.uiNamespace)??[];
    entries.push(e);byNS.set(e.uiNamespace,entries);
  }
  const loaded:unknown[]=[],seen=new Set([path]);
  await collect(document);
  async function collect(source:unknown){
    if(!obj(source)||chars>3*1024*1024)return;
    const refs=new Set<string>();
    function walk(v:unknown){
      if(!v||typeof v!=='object')return;
      for(const [k,x] of Object.entries(v)){
        const key=k.split('@')[1];
        if(key?.includes('.'))refs.add(key.split('.')[0]);
        if(typeof x==='string'&&/^@?[\w-]+\./.test(x))refs.add(x.replace(/^@/,'').split('.')[0]);
        if(x&&typeof x==='object')walk(x);
      }
    }
    walk(source);
    for(const ns of refs)for(const entry of byNS.get(ns)??[]){
      if(seen.has(entry.path))continue;
      if(seen.size>=32){partial=true;return}
      seen.add(entry.path);
      const data=await parse(entry);
      if(obj(data)){
        loaded.push(data);
        if(!files.includes(entry.subpack?.relative??entry.path.slice(index.roots.rp?.length??0)))partial=true;
        await collect(data);
      }
    }
  }
  const external=uiLibrary(loaded,obj(vars)?vars:{});
  const library=uiLibrary([document],external.globals);
  for(const [id,def] of external.definitions)if(!library.definitions.has(id))library.definitions.set(id,def);
  return {library,external,files,partial};
}
export function spriteInput(key:string,image:string,settings:unknown):TextureInput{
  const value=readField(settings,'nineslice_size');
  const borders=typeof value==='number'?[value,value,value,value]:value;
  const base=readField(settings,'base_size');
  return {key,image,
    base:Array.isArray(base)&&base.length===2&&base.every(x=>Number.isInteger(x)&&x>0)?base as Pair:undefined,
    border:Array.isArray(borders)&&borders.length===4&&borders.every(x=>Number.isInteger(x)&&x>=0)?borders as Insets:undefined,
    tiled:readField(settings,'tiled')===true};
}
export function textureKeys(nodes:Layer[]){
  const keys=new Set<string>();
  function walk(n:Layer){
    if(!n.visible)return;
    if(n.artwork)keys.add(n.artwork.key);
    for(const part of n.parts??[])if(part.artwork)keys.add(part.artwork.key);
    n.children.forEach(walk);
  }
  nodes.forEach(walk);return [...keys];
}
export async function readUITextures(index:Catalog,keys:string[],read:(e:Entry)=>Promise<string>){
  const {textures,configs}=uiAssets(index);
  const result:TextureInput[]=[];
  let bytes=0;
  for(const key of keys.slice(0,64)){
    const id=logicalTexture(key),e=textureMatch(textures,id),config=textureMatch(configs,id);
    if(!e)continue;
    try{
      const image=await read(e);
      if(!image.startsWith('data:image/png;base64,')||(bytes+=image.length)>24*1024*1024)break;
      let settings;
      if(config)try{settings=documentJson(config.path,await read(config))}catch{/* Keep the raw image. */}
      result.push(spriteInput(key,image,settings));
    }catch{/* An unresolved project asset is drawn as a missing texture. */}
  }
  return result;
}
