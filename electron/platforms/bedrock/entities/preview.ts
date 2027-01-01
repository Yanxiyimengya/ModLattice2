import { readdir } from 'node:fs/promises';
import path from 'node:path';
import { strictJson } from '../bedrock';
import { geometryIds, geometryPreview } from '../native/geometry';
import { previewTga } from '../native/textureLayers';
import { checkEntry, digest, projectFile, readBytes } from '../../../files';
import { sampleFolders } from '../compatibility/sampleFolders';
import { release } from '../compatibility/target';
import { pngSize } from '../../../texture';

export interface LocalAppearance { geometry?:string; texture?:{content:string;hash:string} }
const directories = new Map<string,{stamp:number;data:Promise<Map<string,string|null>>}>();

// Only index identifiers from unpacked Bedrock geometry. Never resolve an
// arbitrary path from an entity, or copy reference assets into its project.
// Loose read-only installations can predate format_version. Keep this
// preview-only fallback out of editable pack validation.
function reference(text:string) {
  const doc=strictJson(text);
  return doc?.format_version===undefined && Object.keys(doc??{}).some(k=>k.startsWith('geometry.'))
    ? {...doc,format_version:'1.8.0'}:doc;
}
async function index(root:string) {
  const files=new Map<string,string|null>();
  const folders=['models'];
  const names:string[]=[];
  const specific=new Set<string>();
  for(const folder of folders) {
    const dir=path.join(root,folder);
    await checkEntry(dir,true);
    for(const entry of await readdir(dir,{withFileTypes:true})){
      const name=folder+'/'+entry.name;
      if(entry.isDirectory() && folders.length<128)folders.push(name);
      if(entry.isFile() && /\.json$/i.test(entry.name))names.push(name);
      if(names.length===2048)break;
    }
    if(names.length===2048)break;
  }
  for(const name of names) {
    try {
      const text=(await readBytes(await projectFile(root,name),4*1024*1024)).toString('utf8');
      // Samples can contain both a legacy mobs.json and its modern replacements.
      // A conflict between two definitions of equal precedence stays ambiguous.
      const doc=reference(text), modern=Array.isArray(doc?.['minecraft:geometry']);
      for(const id of geometryIds(doc)) {
        if (!modern && specific.has(id)) continue;
        files.set(id,files.has(id) && (!modern || specific.has(id)) ? null : name);
        if(modern)specific.add(id);
      }
    } catch { /* Skip unreadable reference files independently. */ }
  }
  return files;
}
async function model(root:string,id:string) {
  const stamp=(await checkEntry(path.join(root,'models'),true)).mtimeMs +
    await checkEntry(path.join(root,'models','entity'),true).then(s=>s.mtimeMs,()=>0);
  let cached=directories.get(root);
  if(cached?.stamp!==stamp){
    cached={stamp,data:index(root).catch(()=>{directories.delete(root);return new Map();})};
    directories.set(root,cached);
  }
  const files=await cached.data;
  const load=async (id:string)=>{
    const file=files.get(id);
    if (file) return reference((await readBytes(await projectFile(root,file),4*1024*1024)).toString('utf8'));
  };
  const doc=await load(id);
  if (!doc) return;
  const geometry=await geometryPreview(doc,id,load);
  return JSON.stringify({'minecraft:geometry':[geometry]});
}
async function texture(root:string,name:string) {
  for (const file of /\.(png|tga)$/i.test(name)?[name]:[name+'.png',name+'.tga']) {
    const bytes=await projectFile(root,file).then(p=>readBytes(p,4*1024*1024)).catch(()=>undefined);
    if (!bytes) continue;
    const size=/\.tga$/i.test(file)?previewTga(bytes):{...pngSize(bytes),bytes};
    if (size.width*size.height<=4194304)return {content:'data:image/png;base64,'+size.bytes.toString('base64'),hash:digest(bytes)};
  }
}

export async function localAppearance(id:string,skin:string,version=''):Promise<LocalAppearance> {
  if(!/^geometry\.[a-zA-Z0-9_.-]{1,200}$/.test(id))id='';
  if(!/^textures\/[a-zA-Z0-9_./-]{1,220}$/.test(skin) || skin.includes('..'))skin='';
  const profile=release(version), configured=process.env.MODLATTICE_BEDROCK_SAMPLES;
  const folders=profile ? [...sampleFolders(profile.sample)] : configured?[configured]:[];
  const roots=[process.env.MODLATTICE_BEDROCK_RP,...folders.map(dir=>path.join(dir,'resource_pack')),
    process.platform==='win32' && path.join(process.env.SystemDrive || 'C:', '/XboxGames/Minecraft for Windows/Content/data/resource_packs/vanilla')];
  const result:LocalAppearance={};
  for(const root of roots){
    if(!root || !path.isAbsolute(root) || (!id&&!skin))continue;
    if (!await checkEntry(root,true).catch(()=>undefined)) continue;
    if(id && !result.geometry)result.geometry=await model(root,id).catch(()=>undefined);
    if(skin && !result.texture)result.texture=await texture(root,skin).catch(()=>undefined);
  }
  return result;
}
