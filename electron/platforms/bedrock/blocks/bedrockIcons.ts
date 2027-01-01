import { read as readField, record, text } from '../../../serialization/values';
import { createHash } from 'node:crypto';
import path from 'node:path';
import { parse } from 'jsonc-parser';
import { projectFile, readBytes, readDisk } from '../../../files';
import { terrainFile } from './materials';
import { decodeBlockTexture, iconCache } from './stockIcons';
import { blockIconSize, projectIcon, type Element, type Pixels } from './projectIcon';

// blocks.json supplies the faces, not the shape. Only project known static
// families. Other blocks use their local inventory model or an item sprite.
function shape(id:string):Element[]|undefined {
  const box=(x:number,y:number,z:number,w:number,h:number,d:number):Element=>({
    from:[x,y,z],to:[x+w,y+h,z+d],
    faces:{north:{texture:'front'},up:{texture:'top'},east:{texture:'side'}},
  });
  if (id.endsWith('_button')) return [box(5,6,6,6,4,4)];
  if (id.endsWith('_fence')) return [box(6,0,0,4,16,4),box(6,0,12,4,16,4),box(7,6,4,2,3,8),box(7,12,4,2,3,8)];
  if (id.endsWith('_fence_gate')||id==='fence_gate') return [box(0,5,7,2,11,2),box(14,5,7,2,11,2),
    box(2,6,7,12,3,2),box(2,12,7,12,3,2),box(6,9,7,4,3,2)];
  if (id.endsWith('_slab')) return [box(0,0,0,16,8,16)];
  if (id.endsWith('_stairs')) return [box(0,0,0,16,8,16),box(0,8,8,16,8,8)];
  if (id==='grass_path'||id==='farmland') return [box(0,0,0,16,15,16)];
  if (id.endsWith('_pressure_plate')) return [box(1,0,1,14,1,14)];
  if (/^(?:allow|deny|border_block|frosted_ice|glass|sand|red_sand|gravel|dirt|stone|granite|diorite|andesite|obsidian|cobblestone|bedrock|deepslate|netherrack|terracotta|ice|clay|bricks|end_stone|furnace|blast_furnace|smoker|crafting_table|smithing_table|cartography_table|fletching_table|bookshelf|tnt|snow)$/.test(id) ||
    /_(?:planks|wood|log|hyphae|ore|wool|concrete|concrete_powder|terracotta|bricks|stained_glass|obsidian|cobblestone|sandstone|deepslate)$/.test(id) ||
    /^(?:iron|diamond|coal|gold|emerald|copper|redstone|lapis|netherite|quartz|amethyst|bone|raw_iron|raw_gold|raw_copper)_block$/.test(id))
    return [box(0,0,0,16,16,16)];
}

async function readJson(root:string, file:string) {
  return parse((await readDisk(await projectFile(root,file))).content);
}
export async function bedrockIcons(folder?:string, version?:string) {
  const name=(target:string)=>'bedrock-'+blockIconSize+'-'+target;
  if (!folder) return version ? iconCache(name(version)) : undefined;
  const root=path.join(folder,'resource_pack');
  const sourceVersion=await readJson(folder,'version.json').catch(()=>undefined);
  const target=/^\d+\.\d+\.\d+/.exec(sourceVersion?.latest?.version)?.[0]??version;
  if (!target || version && version!==target) return;
  const blocks=await readJson(root,'blocks.json');
  const atlas=(await readJson(root,'textures/terrain_texture.json')).texture_data;
  const plan=new Map<string,{elements:Element[];files:Record<string,string>}>();
  const images=new Map<string,Uint8Array>();
  const hash=createHash('sha256').update('bedrock-faces-1');
  for (const [id,block] of Object.entries<unknown>(blocks)) {
    if (!/^[a-z0-9_]+$/.test(id)) continue;
    const elements=shape(id), labels=readField(block,'textures');
    if (!elements || !labels) continue;
    const file=(key:unknown)=>typeof key==='string'?terrainFile(atlas[key]):undefined;
    const all=text(labels), face=record(labels);
    const front=file(all??face.south??face.north??face.side);
    const side=file(all??face.east??face.west??face.side);
    const top=file(all??face.up??face.side);
    if (!front || !side || !top) continue;
    const files={front,side,top};
    for (const f of new Set(Object.values(files))) {
      if (images.has(f) || !/^textures\/blocks\/[\w/-]+\.png$/.test(f)) continue;
      try {
        const bytes=await readBytes(await projectFile(root,f),128*1024);
        images.set(f,bytes);
        hash.update(f).update(bytes);
      } catch { /* Optional texture not installed. */ }
    }
    plan.set(id,{files,elements});
    hash.update(JSON.stringify([id,files]));
  }
  return iconCache(name(target),hash.digest('hex'),()=>{
    const icons:Record<string,Uint8Array>={};
    const decoded=new Map<string,Pixels|undefined>();
    for (const [id,{files,elements}] of plan) {
      try {
        const bytes=projectIcon(elements,key=>{
          const file=files[key], data=images.get(file);
          if (data && !decoded.has(file)) decoded.set(file,decodeBlockTexture(data));
          return decoded.get(file);
        });
        if (bytes) icons[id+'.png']=bytes;
      } catch { /* Fall back to the client model or original sprite. */ }
    }
    return icons;
  });
}
