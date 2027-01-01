import path from 'node:path';
import {parse} from 'jsonc-parser';
import {terrainFile} from '../blocks/materials';
import {readFileSync,statSync} from 'node:fs';
import {javaBlockName,models} from '../blocks/javaModels';
import {guiSprite,javaAssets} from '../blocks/javaGui';
import {PNG} from 'pngjs';
import {sceneModels} from '../blocks/sceneModels';
import {containerModel} from '../blocks/storageModel';
import {projectIcon} from '../blocks/projectIcon';
import {storageId} from '../native/containers';
import type {Element,Side} from '../blocks/projectIcon';
import {sampleFolders} from '../compatibility/sampleFolders';
import {release} from '../compatibility/target';
import {projectFile,readBytes, safeName} from '../../../files';
import {pngSize} from '../../../texture';
import {check} from './level';
import type {Atlas} from './types';

// Bedrock legacy storage IDs in addition to the inventory renderer's aliases.
const aliases:Record<string,string>={
  grass:'grass_block',tallgrass:'short_grass',log:'oak_log',log2:'acacia_log',leaves:'oak_leaves',
  leaves2:'acacia_leaves',planks:'oak_planks',stonebrick:'stone_bricks',lit_redstone_ore:'redstone_ore',
  reeds:'sugar_cane',water:'water_still',flowing_water:'water_still',lava:'lava_still',flowing_lava:'lava_still',
  yellow_flower:'dandelion',red_flower:'poppy',lit_furnace:'furnace',wooden_slab:'oak_slab',
  standing_sign:'oak_sign',wall_sign:'oak_wall_sign',darkoak_standing_sign:'dark_oak_sign',darkoak_wall_sign:'dark_oak_wall_sign',
  darkoak_hanging_sign:'dark_oak_hanging_sign',beetroot:'beetroots',cave_vines_body_with_berries:'cave_vines_plant',
  cave_vines_head_with_berries:'cave_vines',double_plant:'sunflower',portal:'nether_portal',
  normal_stone_double_slab:'stone_slab',lit_deepslate_redstone_ore:'deepslate_redstone_ore',
  stone_block_slab:'stone_slab',clay_block:'clay',copper:'copper_block',fence:'oak_fence',
};
export const defaultTextures=path.join(javaAssets(),'textures/block');
// Only resolve model JSON from the local reference. A selected PNG folder
// cannot change the model search path or introduce paths outside that folder.
const reference=path.resolve(defaultTextures,'../..');
// HUD resources never come from an arbitrary project path or the block PNG
// override. Read the pair together so a partial installation uses LatticeUI.
export async function hotbarSprites(){
  try{
    const [bar,selection]=await Promise.all([guiSprite('hud/hotbar'),guiSprite('hud/hotbar_selection')]);
    return {bar,selection};
  }catch{return undefined;}
}
const source=models(key=>{
  if(!/^(?:items|blockstates|models\/(?:item|block))\/[a-z0-9_]+\.json$/.test(key))return;
  const file=path.join(reference,key);
  const info=statSync(file,{throwIfNoEntry:false});
  if(info?.isFile()&&info.size<=128<<10)return readFileSync(file);
});
const sides:Side[]=['east','west','up','down','south','north'];
function geometry(base:string){
  const key=/_(fence|wall)$/.test(base)?base+'_post':base;
  let m=source.model(base,'block/'+key);
  if(!m.elements)m=source.model(base);
  if(!m.elements?.length||m.elements.length>64)return;
  const elements:Element[]=[];
  for(const element of m.elements){
    if(![element.from,element.to].every(p=>p.length===3&&p.every(x=>Number.isFinite(x)&&x>=0&&x<=16)))return;
    // Rotated billboards use the crossed-quad path in the scene renderer.
    if(element.rotation?.angle)return;
    const faces:Element['faces']={};
    for(const side of sides){
      const face=element.faces[side];
      if(!face)continue;
      const texture=m.resolve(face.texture).replace(/^block\//,'');
      if(!/^[a-z0-9_]+$/.test(texture))continue;
      faces[side]={texture,uv:face.uv,rotation:face.rotation};
    }
    if(Object.keys(faces).length)elements.push({from:element.from,to:element.to,faces});
  }
  if(elements.length)return elements;
}

// The voxel atlas stores 16 px tiles. Crop each native skin rectangle
// before resampling, otherwise small latches and lid borders disappear.
async function storageTexture(id:string,version?:string){
  const kind=id==='minecraft:ender_chest'?'Chest':storageId(id);
  if(kind!=='Chest'&&kind!=='ShulkerBox')return;
  const chest=kind==='Chest';
  const color=id.slice(10,-'_shulker_box'.length);
  const copper=id.endsWith('copper_chest'),oxidation=id.match(/(exposed|oxidized|weathered)_copper_chest/)?.[1];
  const skin=chest?'chest/'+(copper?'copper'+(oxidation?'_'+oxidation:''):id==='minecraft:trapped_chest'?'trapped':id==='minecraft:ender_chest'?'ender':'normal'):
    'shulker/shulker'+(color==='undyed'?'':'_'+(color==='silver'?'light_gray':color));
  const bedrock=chest?(copper&&!oxidation?'chest/copper_default':skin):'shulker/shulker_'+(color==='light_gray'?'silver':color);
  const tag=version&&release(version)?.sample;
  const candidates=tag?[...sampleFolders(tag)].map(root=>()=>projectFile(root,'resource_pack/textures/entity/'+bedrock+'.png')):[];
  candidates.push(async()=>path.join(reference,'textures/entity',skin+'.png'));
  let image:PNG|undefined;
  for(const candidate of candidates)try{
    const data=await readBytes(await candidate(),256<<10);
    const {width,height}=pngSize(data);
    if(width!==height||width%64||width>512)continue;
    image=PNG.sync.read(data);break;
  }catch{/* Optional local skin. */}
  if(!image)return;
  const {width}=image;
  const elements=containerModel(chest?'chest':'shulker_box',skin)!;
  const url=(png:Buffer)=>'data:image/png;base64,'+png.toString('base64');
  const icon=projectIcon(elements,()=>image!);
  const images:Record<string,string>={};
  for(const [k,part] of elements.entries())for(const [side,spec] of Object.entries(part.faces)){
    const [x,y,u,v]=spec.uv!.map(n=>n*width/16);
    const tile=new PNG({width:16,height:16});
    for(let i=0;i<256;i++){
      const col=Math.floor(x+(i%16+.5)*(u-x)/16),row=Math.floor(y+((i>>4)+.5)*(v-y)/16);
      const a=(col+row*width)*4;
      image.data.copy(tile.data,i*4,a,a+4);
    }
    const key=k+side;
    images[key]=url(PNG.sync.write(tile));
    spec.texture=key;spec.uv=[0,0,16,16];
  }
  return {side:images['0north'],top:images['1up'],bottom:images['0down'],elements,images,icon:icon&&url(icon)};
}

// Use the pinned Bedrock pack when the desktop reference has no corresponding model.
// Keep arbitrary texture overrides separate from the version-specific sample.
async function packFaces(sample:string){
  for(const root of sampleFolders(sample))try{
    const read=async(file:string)=>parse((await readBytes(await projectFile(root,'resource_pack/'+file),4<<20)).toString('utf8'));
    const blocks=await read('blocks.json'),terrain=(await read('textures/terrain_texture.json')).texture_data;
    const images=new Map<string,Promise<string|undefined>>();
    const get=async(key:string)=>{
      const file=terrainFile(terrain[key])??(key&&/^[a-z0-9_]+$/.test(key)?'textures/blocks/'+key+'.png':undefined);
      if(!file||!/^textures\/blocks\/[\w/-]+\.png$/.test(file))return;
      if(!images.has(file))images.set(file,(async()=>{
        const bytes=await readBytes(await projectFile(root,'resource_pack/'+file),128<<10);
        const {width,height}=pngSize(bytes);
        if(width>0&&width<=256&&height>=width&&height<=4096)return 'data:image/png;base64,'+bytes.toString('base64');
      })().catch(()=>undefined));
      return images.get(file);
    };
    return async(name:string)=>{
      const t=blocks[name]?.textures;
      if(!t&&!/^(chiseled_|ice_crystal|icicle|polished_|packed_|snow_)/.test(name))return;
      if(!t){const tile=await get(name);return tile?{side:tile,top:tile,bottom:tile}:undefined;}
      const k=typeof t==='string'?t:undefined;
      const [a,b,c]=await Promise.all([get(k??t.side??t.south??t.east),get(k??t.up),get(k??t.down)]);
      const side=a||b||c||await get(name);
      if(side)return {side,top:b||side,bottom:c||side};
    };
  }catch{/* Optional reference pack is absent or incomplete. */}
}
const packs=new Map<string,ReturnType<typeof packFaces>>();
export async function atlas(folder:string,names:string[],version?:string) {
  check(Array.isArray(names)&&names.length<=512,'palette');
  const out:Atlas=Object.create(null);
  const cache=new Map<string,Promise<string>>();
  const image=async (base:string)=>{
    if(!safeName(base)||!/^[a-z0-9_]+$/.test(base))return '';
    if(!cache.has(base))cache.set(base,(async()=>{
      try{
        const buf=await readBytes(path.join(folder,base+'.png'),128<<10);
        const {width,height}=pngSize(buf);
        if(width<=256&&height<=4096&&width>0&&height>=width)return 'data:image/png;base64,'+buf.toString('base64');
      }catch{/* Missing faces use the next texture candidate. */}
      return '';
    })());
    return cache.get(base)!;
  };
  let total=0;
  for(const id of new Set(names)){
    if(!/^minecraft:[a-z0-9_]{1,100}$/.test(id)||id==='minecraft:air')continue;
    const original=id.slice(10);
    const special=await storageTexture(id,version).catch(()=>undefined);
    if(special){
      total+=JSON.stringify(special).length;
      check(total<=32<<20,'texture budget');
      out[id]=special;continue;
    }
    let base=Object.hasOwn(aliases,original)?aliases[original]:javaBlockName(original);
    base=base.replace(/_standing_sign$/,'_sign');
    if(base.startsWith('waxed_'))base=base.slice(6);
    if(base.includes('double_')&&base.endsWith('slab'))base=base.replace('double_','');
    if(/^(un)?powered_(comparator|repeater)$/.test(base))base=base.split('_').pop()!;
    if(/^lit_(smoker|blast_furnace)$/.test(base))base=base.slice(4);
    if(original==='unlit_redstone_torch')base='redstone_torch_off';
    let elements:Element[]|undefined;
    try{elements=geometry(base);}catch{/* A malformed reference cannot prevent the rest of the world loading. */}
    const images:Record<string,string>=Object.create(null);
    if(elements){
      const keys=new Set(elements.flatMap(e=>Object.values(e.faces).map(f=>f.texture)));
      if(keys.size<=24)await Promise.all([...keys].map(async key=>{images[key]=await image(key);}));
      if(!Object.values(images).some(Boolean))elements=undefined;
    }
    let scene=sceneModels(base,source,!elements);
    if(scene){
      const keys=new Set(Object.values(scene.parts).flat().flatMap(p=>Object.values(p.faces).map(f=>f.texture)));
      await Promise.all([...keys].map(async key=>{images[key]??=await image(key);}));
      if([...keys].some(k=>!images[k]))scene=undefined;
    }
    const variants=base==='bed'||base==='straw_bed'?['red_wool','white_wool','oak_planks']:base==='barrel'?['barrel_top_open']:base==='redstone_wire'?['redstone_dust_dot','redstone_dust_line0','redstone_dust_line1']:
      /^(comparator|repeater)$/.test(base)?[base,base+'_on','redstone_torch','redstone_torch_off']:
      /^(furnace|blast_furnace|smoker)$/.test(base)?[base+'_front_on']:base==='observer'?['observer_back_on']:
      /_door$/.test(base)?[base+'_top',base+'_bottom']:base==='lever'?['cobblestone','lever']:
      base==='hopper'?['hopper_outside','hopper_top']:base==='rail'?['rail_corner','rail']:[];
    for(const key of variants)images[key]=await image(key);
    const shape=elements?.[0].faces;
    const surface=(s:Side)=>images[shape?.[s]?.texture??''];
    const grass=base==='grass_block';
    const fallback=base.replace(/_carpet$/,'_wool').replace(/^moss_wool$/,'moss_block').replace(/^snow_block$/,'snow');
    const pane=base.endsWith('glass_pane');
    const direct=pane?await image(base.slice(0,-5)):await image(original);
    const side=surface('east')||surface('south')||surface('north')||direct||await image(fallback+'_side')||await image(fallback)||await image(base+'_0');
    const top=surface('up')||await image(fallback+'_top')||side||Object.values(images).find(Boolean);
    if(!top){
      const sample=folder===defaultTextures&&version&&release(version)?.sample;
      if(sample){
        if(!packs.has(sample))packs.set(sample,packFaces(sample));
        const faces=await (await packs.get(sample))?.(original);
        if(faces){
          total+=JSON.stringify(faces).length;check(total<=32<<20,'texture budget');
          out[id]=faces;
        }
      }
      continue;
    }
    const bottom=pane?top:surface('down')||(['grass_block','mycelium','podzol','dirt_path'].includes(base)?await image('dirt'):await image(fallback+'_bottom'))||top;
    const overlay=grass?await image('grass_block_side_overlay'):undefined;
    if(grass)elements=undefined;
    out[id]={side:side||top,top,bottom,overlay,scene,...(elements?{elements}:{}),...(Object.keys(images).length?{images}:{})};
    total+=(scene?JSON.stringify(scene).length:0)+top.length+side.length+bottom.length+(overlay?.length??0)+Object.values(images).reduce((n,s)=>n+s.length,0);
    check(total<=32<<20,'texture budget');
  }
  return out;
}
