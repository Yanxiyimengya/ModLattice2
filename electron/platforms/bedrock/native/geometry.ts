import { array, read as readField } from '../../../serialization/values';
import {failure} from '../../../i18n';

type Data=Record<string,unknown>;
const record=(v:unknown):v is Data=>v!==null && typeof v==='object' && !Array.isArray(v);
// Recent vanilla block models prefix modern geometry IDs with minecraft:.
export const geometryIdentifier=(id:unknown):id is string=>
  typeof id==='string' && /^(?:minecraft:)?geometry\.[\w.'-]+$/.test(id);
export const legacyName=/^(geometry\.[a-zA-Z0-9_.'-]+)(?::(geometry\.[a-zA-Z0-9_.'-]+))?$/;
export interface GeometryRecord {
  id:string;
  key?:string;
  base?:string;
  index:number;
  body:Data;
}

// Keep original keys for definitions, diagnostics, references and pointer edits.
// No preview normalization is ever serialized back into the resource.
export function geometryRecords(doc:unknown):GeometryRecord[] {
  if (!record(doc)) throw failure('errors.geometryArray');
  const names=Object.keys(doc).filter(k=>k.startsWith('geometry.'));
  const modern=doc['minecraft:geometry'];
  if (Array.isArray(modern) && !names.length) {
    return modern.map((body,index)=>({body,index,id:body?.description?.identifier}));
  }
  if (!names.length || modern!==undefined || typeof doc.format_version!=='string' || !['1.8.0','1.10.0'].includes(doc.format_version))
    throw failure('errors.geometryArray');
  const seen=new Set<string>();
  return names.map((key,index)=>{
    const match=legacyName.exec(key), body=doc[key];
    if (!match || !record(body) || (body.bones!==undefined && !Array.isArray(body.bones))) throw failure('errors.geometryArray');
    const [,id,base]=match;
    if (seen.has(id)) throw failure('errors.duplicateId',{id});
    seen.add(id);
    return {id,base,key,index,body};
  });
}

export const geometryIds=(doc:unknown)=>geometryRecords(doc).map(g=>g.id).filter((id)=>typeof id==='string');

// This intermediate object is consumed only by the model summary and preview.
// Missing dimensions use a 64x32 preview canvas. A child inherits real dimensions
// before this fallback is applied. Bind-pose angles are a fallback, never summed.
export function geometryBody(row:GeometryRecord) {
  if (!row.key) return row.body;
  const body=row.body;
  return {
    description:{identifier:row.id,texture_width:body.texturewidth??64,texture_height:body.textureheight??32},
    bones:array(body.bones).map((b:unknown)=>{
      if (!record(b)) return b;
      return {...b,rotation:b.rotation??b.bind_pose_rotation,cubes:b.neverRender ? [] : Array.isArray(b.cubes)
        ? b.cubes.map((c:unknown)=>record(c) && c.uv===undefined ? {...c,uv:[0,0]} : c) : b.cubes};
    }),
  };
}

// Resolve the projected model in memory. Parents are looked up by declared
// geometry identifier, never by turning an untrusted key into a file path.
export async function geometryPreview(doc:Data,id:string,lookup?:(id:string)=>Promise<Data|undefined>) {
  let rows=geometryRecords(doc);
  let child=id?rows.find(row=>row.id===id):rows[0];
  if (!child) throw failure('preview.definition');
  if (!child.key) return child.body;
  const chain:GeometryRecord[]=[];
  const visited=new Set<string>();
  while (child) {
    if (visited.has(child.id)) throw failure('native.geometryLoop',{id:child.id});
    if (chain.length>=32) throw failure('preview.unsupported');
    visited.add(child.id);
    chain.push(child);
    const parent:string|undefined=child.base;
    if (!parent) break;
    if (!rows.some(r=>r.id===parent)) {
      const found=await lookup?.(parent);
      if (!found) throw failure('native.geometryBase',{id:parent});
      rows=geometryRecords(found);
    }
    const matches:GeometryRecord[]=rows.filter(r=>r.id===parent);
    if (matches.length!==1) throw failure('native.geometryBase',{id:parent});
    child=matches[0];
  }
  let texturewidth,textureheight;
  const bones=new Map<string,Data>();
  for (const row of chain.reverse()) {
    const g=row.body;
    texturewidth=(row.key?g.texturewidth:readField(g.description,'texture_width'))??texturewidth;
    textureheight=(row.key?g.textureheight:readField(g.description,'texture_height'))??textureheight;
    const names=new Set<string>();
    if (g.bones!==undefined && !Array.isArray(g.bones)) throw failure('preview.unsupported');
    for (const bone of g.bones??[]) {
      if (!record(bone) || typeof bone.name!=='string' || !bone.name) throw failure('preview.missingBone');
      if (names.has(bone.name)) throw failure('preview.duplicateBone');
      names.add(bone.name);
      bones.set(bone.name,{...bones.get(bone.name),...bone});
      if (bones.size>512) throw failure('preview.unsupported');
    }
  }
  return geometryBody({...chain.at(-1)!,body:{texturewidth,textureheight,bones:[...bones.values()]}});
}
