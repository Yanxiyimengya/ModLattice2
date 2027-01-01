import {object,type Catalog,type Entry} from '../../../electron/platforms/bedrock/bedrock';
import {faces,fullCube,geometry,geometryId,material,materials,methods,rotatedDown,textureName,type Face} from '../../../electron/platforms/bedrock/blocks/materials';
import {structureBlock} from '../../../electron/platforms/bedrock/native/structureView';
import type {Element} from '../../../electron/platforms/bedrock/blocks/projectIcon';
import type {BlockTexture,FaceMethods} from '../../../electron/platforms/bedrock/world/types';

interface AddonCube {
  paths:Record<Face,string>;
  rotatedDown:boolean;
  renderMethods:FaceMethods;
}
type BlockCatalog=Pick<Catalog,'objects'|'terrain'|'terrainVariants'>;

// Use only project files already resolved by the catalog. No probing the
// filesystem with an identifier or guessing a texture from its short name.
function cube(entry:Entry,catalog:BlockCatalog,files:Set<string>):AddonCube|undefined{
  if(entry.issue||entry.blockDynamic||entry.blockStates?.length)return;
  const c=entry.blockVisual;
  if(!c||c['minecraft:transformation']!==undefined)return;
  const id=geometryId(c[geometry]),map=c[materials];
  if(!fullCube(id)||!object(map))return;
  const paths={} as Record<Face,string>;
  const renderMethods={} as FaceMethods;
  for(const face of faces){
    const def=material(map,face),key=textureName(def);
    if(!key||!Object.hasOwn(catalog.terrain!,key))return;
    const file=catalog.terrain![key];
    if(!files.has(file)||(catalog.terrainVariants?.[key]?.length??1)!==1)return;
    const method=def?.render_method===undefined?'opaque':def.render_method;
    const name=methods.find(value=>value===method);
    if(!name)return;
    renderMethods[face]=name;
    paths[face]=file;
  }
  return {paths,rotatedDown:rotatedDown(id,entry.format),renderMethods};
}

export function projectBlocks(catalog:BlockCatalog){
  const result=new Map<string,AddonCube>();
  if(!catalog.terrain)return result;
  const files=new Set<string>(),unique=new Map<string,Entry|null>();
  for(const row of catalog.objects){
    if(row.kind==='texture'&&!row.issue&&/\.png$/i.test(row.path))files.add(row.path);
    if(row.kind!=='block'||!structureBlock(row.id)||row.id.startsWith('minecraft:'))continue;
    unique.set(row.id,unique.has(row.id)?null:row);
  }
  for(const [id,entry] of unique){
    const block=entry&&cube(entry,catalog,files);
    if(block)result.set(id,block);
  }
  return result;
}

// Deferred until a block is actually used. Duplicate material references
// share one read, but each face keeps its own UV binding in the world mesh.
export async function addonTexture(block:AddonCube,read:(file:string)=>Promise<string|undefined>):Promise<BlockTexture|undefined>{
  const cache=new Map<string,Promise<string|undefined>>();
  for(const file of Object.values(block.paths))if(!cache.has(file))cache.set(file,read(file));
  const images:Record<string,string>={};
  const part:Element={from:[0,0,0],to:[16,16,16],faces:{}};
  for(const face of faces){
    const url=await cache.get(block.paths[face]);
    if(!url)return;
    images[face]=url;
    part.faces[face]={texture:face,rotation:face==='down'&&block.rotatedDown?180:0};
  }
  return {side:images.north,top:images.up,bottom:images.down,images,elements:[part],renderMethods:block.renderMethods};
}

export function projectTexture(session:string,blocks:ReadonlyMap<string,AddonCube>,id:string){
  const block=blocks.get(id);
  if(!block)return;
  return addonTexture(block,async file=>{
    const f=await window.desktop.readDocument(session,file).catch(()=>undefined);
    if(f?.kind==='png'&&f.bytes<262144&&f.dimensions&&f.dimensions.width<=256&&f.dimensions.height===f.dimensions.width)
      return f.content;
  });
}
