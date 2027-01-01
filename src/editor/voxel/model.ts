import { object } from '../../../electron/platforms/bedrock/bedrock';
import type { Bone, Cube, Face, Geometry } from '../renderer/model';
import type { Point } from '../renderer/packet';

export type { Bone, Cube, Face, Geometry, Point };
export type Tool = 'select' | 'position' | 'rotation' | 'scale' | 'pivot';
export type Part = { bone:number; cube?:number };
export type Change = {keys:(string|number)[];value:unknown};
export const axes=['X','Y','Z'] as const;
export const faceNames:Face[]=['north','south','east','west','up','down'];
export const zero:Point=[0,0,0];
export const round=(v:number)=>+v.toFixed(6);
export const sum=(a:Point,b:Point,k=1)=>a.map((v,i)=>round(v+b[i]*k)) as Point;
export const center=(cube:Cube)=>sum(cube.origin,cube.size,.5);
export const keyOf=({bone,cube}:Part)=>bone+'/'+(cube??'');
export const bonePath=(i:number)=>(['bones',i]);
export function partPath(p:Part) {
  return p.cube===undefined ? bonePath(p.bone) : [...bonePath(p.bone),'cubes',p.cube];
}
export const point=(p:unknown):p is Point=>Array.isArray(p)&&p.length===3&&p.every(Number.isFinite);
const pair=(v:unknown)=>Array.isArray(v)&&v.length===2&&v.every(Number.isFinite);
function supported(c:Cube) {
  if (!c || !point(c.origin) || !point(c.size) || !point(c.pivot??zero) || !point(c.rotation??zero) ||
      !Number.isFinite(c.inflate??0)) return false;
  const uv=c.uv;
  if (uv===undefined || pair(uv)) return true;
  if (Array.isArray(uv) || !object(uv)) return false;
  return faceNames.every(name=>{
    const f=uv[name];
    return f===undefined || !!f && pair(f.uv) && (f.uv_size===undefined || pair(f.uv_size)) &&
      (f.uv_rotation??0)%90===0 && (f.material_instance===undefined || typeof f.material_instance==='string');
  });
}

// Preserve source indices even when children appear before their parent in the file.
export function indexModel(geometry:Geometry) {
  const bones=geometry?.bones, d=geometry?.description;
  if (!Array.isArray(bones) || bones.length>512 || !d || typeof d.identifier!=='string' ||
      ![d.texture_width??64,d.texture_height??32].every(v=>Number.isFinite(v)&&v>0)) return;
  const names=new Map<string,number>(), cubes:Part[]=[], offsets:number[]=[];
  const children=bones.map(()=>[] as number[]), roots:number[]=[];
  for (const [i,b] of bones.entries()) {
    if (!b || typeof b.name!=='string' || !b.name || names.has(b.name) || !point(b.pivot??zero) ||
        !point(b.rotation??zero) || !Number.isFinite(b.inflate??0) || !Array.isArray(b.cubes??[]) ||
        b.texture_meshes?.length || 'poly_mesh' in b || (b.locators!==undefined && !object(b.locators))) return;
    for (const loc of Object.values(b.locators??{})) {
      if (!point(loc) && (!object(loc) || !point(loc.offset??zero) || !point(loc.rotation??zero))) return;
    }
    names.set(b.name,i);
    offsets.push(cubes.length);
    for (const [j,c] of (b.cubes??[]).entries()) {
      if (!supported(c) || cubes.length>=2048) return;
      cubes.push({bone:i,cube:j});
    }
  }
  const parents=bones.map((b,i)=>{
    const parent=b.parent?names.get(b.parent):-1;
    if (parent===-1) roots.push(i);
    else if (parent!==undefined) children[parent].push(i);
    return parent??-2;
  });
  const order:number[]=[],depth:number[]=[];
  function visit(i:number,level:number) {
    order.push(i);
    depth[i]=level;
    for (const j of children[i]) visit(j,level+1);
  }
  for (const i of roots) visit(i,0);
  if (order.length!==bones.length) return;
  function branch(i:number) {
    const start=order.indexOf(i);
    let end=start+1;
    while (end<order.length && depth[order[end]]>depth[i]) end++;
    return order.slice(start,end);
  }
  return {geometry,bones,parents,children,roots,order,depth,names,cubes,offsets,branch};
}
export type ModelIndex=NonNullable<ReturnType<typeof indexModel>>;

export function nextName(names:Iterable<string>,base:string) {
  const used=new Set(names);
  if (!used.has(base)) return base;
  const stem=base.replace(/\d+$/,'');
  for(let i=2;;i++) if(!used.has(stem+i)) return stem+i;
}

export function translateCube(cube:Cube,delta:Point):Cube {
  const moved={...cube,origin:sum(cube.origin,delta)};
  if (cube.pivot) moved.pivot=sum(cube.pivot,delta);
  return moved;
}

// Bedrock pivots, child pivots, locator offsets and cube origins are absolute
// bind coordinates. Moving a whole branch must advance each of them once.
export function translateBone(b:Bone,delta:Point):Bone {
  const next={...b,pivot:sum(b.pivot??zero,delta)};
  if(b.cubes) next.cubes=b.cubes.map(c=>translateCube(c,delta));
  if(b.locators) next.locators=Object.fromEntries(Object.entries(b.locators).map(([name,l])=>
    [name,Array.isArray(l)?sum(l,delta):{...l,offset:sum(l.offset??zero,delta)}]));
  return next;
}
export function mirrored(c:Cube,inherit=false,axis=0):Cube {
  const reflect=(p:Point,angles=false)=>p.map((v,i)=>(i===axis)!==angles?-v:v) as Point;
  const origin=reflect(c.origin);
  origin[axis]=round(origin[axis]-c.size[axis]);
  const next={...c,origin,mirror:!(c.mirror??inherit)};
  if(c.pivot) next.pivot=reflect(c.pivot);
  if(c.rotation) next.rotation=reflect(c.rotation,true);
  return next;
}

export function boxFaces(c:Cube) {
  const [w,h,d]=c.size,[u,v]=Array.isArray(c.uv)?c.uv:[0,0];
  const face=(x:number,y:number,s:number,t:number)=>({uv:[u+x,v+y],uv_size:[s,t]});
  return {west:face(d+w,d,d,h),east:face(0,d,d,h),up:face(d,0,w,d),
    down:face(d+w,d,w,-d),north:face(d,d,w,h),south:face(2*d+w,d,w,h)};
}

export type Draft = { bones:Map<number,Bone>; cubes:Map<number,Cube> };
export const emptyDraft=():Draft=>({bones:new Map(),cubes:new Map()});
export const cubeAt=(m:ModelIndex,p:Part)=>p.cube===undefined?undefined:m.bones[p.bone]?.cubes?.[p.cube];
export const slot=(m:ModelIndex,p:Part)=>m.offsets[p.bone]+p.cube!;

// The skyline needs one value per texture column, independent of its height.
// Reserve the existing faces of unselected cubes. Never repack a custom unwrap.
export function packBoxes(m:ModelIndex,parts:Part[]) {
  const {texture_width:w=64,texture_height:h=32}=m.geometry.description;
  if(!Number.isInteger(w)||w>65536)return;
  const skyline=new Uint32Array(w),queue=new Uint32Array(w),draft=emptyDraft();
  const selected=new Set(parts.map(p=>slot(m,p)));
  const boxes:{id:number;c:Cube;width:number;height:number}[]=[];
  for(const [id,p] of m.cubes.entries()){
    const c=cubeAt(m,p)!,uv=c.uv;
    if(selected.has(id)&&(!uv||Array.isArray(uv))) {
      const [x,y,z]=c.size;
      const width=Math.ceil(2*(x+z)),height=Math.ceil(y+z);
      if(width<1||width>w||height<1||height>h)return;
      boxes.push({id,c,width,height});
      continue;
    }
    const defaults=boxFaces(c);
    for(const name of faceNames) {
      const f=!uv||Array.isArray(uv)?defaults[name]:uv[name];
      if(!f)continue;
      const [u,v]=f.uv,[x,y]=f.uv_size??defaults[name].uv_size.map(Math.abs);
      if(Math.min(v,v+y)>=h||Math.max(v,v+y)<=0)continue;
      const bottom=Math.min(h,Math.ceil(Math.max(v,v+y)));
      for(let i=Math.max(0,Math.floor(Math.min(u,u+x)));i<Math.min(w,Math.max(u,u+x));i++)
        skyline[i]=Math.max(skyline[i],bottom);
    }
  }
  for(const {id,c,width,height} of boxes.sort((a,b)=>b.height-a.height||b.width-a.width)) {
    // Sliding maximum over the candidate row, linear in texture width.
    let first=0,end=0,best=h,left=0;
    for(let x=0;x<w;x++) {
      while(first<end&&queue[first]<=x-width)first++;
      while(first<end&&skyline[queue[end-1]]<=skyline[x])end--;
      queue[end++]=x;
      if(x+1>=width&&skyline[queue[first]]<best) {
        best=skyline[queue[first]];left=x+1-width;
        if(!best)break;
      }
    }
    if(best+height>h)return;
    skyline.fill(best+height,left,left+width);
    draft.cubes.set(id,{...c,uv:[left,best]});
  }
  return draft;
}

// One gesture is one native document edit. Patch individual fields for single
// objects and avoid reparsing the document once per vertex on a group move.
export function changes(m:ModelIndex,draft:Draft):Change[] {
  const edits:Change[]=[];
  function fields(keys:(string|number)[],a:Bone|Cube,b:Bone|Cube) {
    for (const [field,value] of Object.entries(b))
      if (Reflect.get(a,field)!==value) edits.push({keys:[...keys,field],value});
  }
  for (const [i,b] of draft.bones) fields(bonePath(i),m.bones[i],b);
  for (const [i,c] of draft.cubes) fields(partPath(m.cubes[i]),cubeAt(m,m.cubes[i])!,c);
  if (edits.length<=8) return edits;
  const bones=m.bones.slice();
  for (const [i,b] of draft.bones) bones[i]=b;
  for (const [i,c] of draft.cubes) {
    const p=m.cubes[i];
    if(bones[p.bone]===m.bones[p.bone]) bones[p.bone]={...bones[p.bone],cubes:bones[p.bone].cubes!.slice()};
    bones[p.bone].cubes![p.cube!]=c;
  }
  return [{keys:['bones'],value:bones}];
}

