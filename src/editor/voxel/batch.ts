import { Box3, BoxGeometry, BufferAttribute, BufferGeometry, DynamicDrawUsage, Matrix4, Mesh, MeshStandardMaterial,
  DoubleSide, FrontSide, Quaternion, Raycaster, Sphere, Vector2, Vector3, type Camera, type Texture } from 'three';
import { entityFaces, mapCube, orientation } from '../renderer/model';
import { pixelMap, type Method } from '../renderer/surface';
import { center, cubeAt, keyOf, slot, zero, type Bone, type Cube, type Draft, type ModelIndex, type Part, type Point } from './model';

export const xyz=([x,y,z]:Point=zero)=>new Vector3(x,y,-z);
export const angles=(v?:Point)=>new Quaternion().setFromEuler(orientation(v));
export const bindMatrix=(b:Bone,parent?:Matrix4)=>{
  const pivot=xyz(b.pivot), rot=new Matrix4().makeRotationFromEuler(orientation(b.rotation));
  rot.setPosition(pivot.clone().sub(pivot.clone().applyMatrix4(rot)));
  return parent?rot.premultiply(parent):rot;
};
export function centerOf(c:Cube) {
  const mid=xyz(center(c));
  if (!c.pivot||!c.rotation)return mid;
  const pivot=xyz(c.pivot);
  return mid.sub(pivot).applyQuaternion(angles(c.rotation)).add(pivot);
}

// Fixed slices keep ray hits stable even when a face is absent or an entire
// branch is hidden. No per-cube meshes, material groups or BVH rebuilds.
const unit=new BoxGeometry();
const corners=unit.getAttribute('position'), normals=unit.getAttribute('normal');
function attribute(count:number,size:number) {
  return new BufferAttribute(new Float32Array(count*size),size).setUsage(DynamicDrawUsage);
}
function buffers(count:number) {
  const geometry=new BufferGeometry(), n=count*24;
  const position=attribute(n,3),normal=attribute(n,3),uv=attribute(n,2);
  const index=new BufferAttribute(new Uint16Array(count*36),1).setUsage(DynamicDrawUsage);
  geometry.setAttribute('position',position);
  geometry.setAttribute('normal',normal);
  geometry.setAttribute('uv',uv);
  geometry.setIndex(index);
  // The viewport already frames this single draw explicitly. Three also
  // consults the sphere for sorting, even if frustum culling is off.
  geometry.boundingSphere=new Sphere(new Vector3(),Infinity);
  return {geometry,position,normal,uv,index};
}
export function editableBatch() {
  let data=buffers(1), capacity=1;
  const material=new MeshStandardMaterial({roughness:.85,alphaTest:.1,color:0x9ba5ad});
  const mesh=new Mesh(data.geometry,material);
  mesh.frustumCulled=false;
  mesh.castShadow=mesh.receiveShadow=true;
  let texture:Texture|undefined;
  const matrices:Matrix4[]=[], hidden:boolean[]=[];
  const temp=new Vector3(), transform=new Matrix4(), size=new Vector3(), origin=new Vector3();
  const bounds=new Box3(),ray=new Raycaster();
  let prior:ModelIndex|undefined, mask:Set<string>|undefined, draft:Draft|undefined;
  let method:Method|undefined;
  function setImage(image?:HTMLImageElement,mode:Method='alpha_test') {
    if (texture?.image===image && method===mode) return;
    if(texture?.image!==image) {
      texture?.dispose();
      texture=image?pixelMap(image):undefined;
    }
    method=mode;
    material.side=mode==='double_sided'?DoubleSide:FrontSide;
    material.transparent=mode==='blend';
    material.alphaTest=mode==='opaque'?0:.1;
    material.map=texture??null;
    material.color.setHex(texture?0xffffff:0x9ba5ad);
    material.needsUpdate=true;
  }
  function bone(i:number){return draft?.bones.get(i)??prior!.bones[i];}
  function cube(p:Part){return draft?.cubes.get(slot(prior!,p))??bone(p.bone).cubes![p.cube!];}
  function invisible(p:Part) {return hidden[p.bone]||!!mask?.has(keyOf(p));}
  const pos=1, norm=2, tex=4, idx=8, full=pos|norm|tex|idx;
  function write(i:number,flags=full) {
    const m=prior!, p=m.cubes[i], b=bone(p.bone), c=cube(p), start=i*24, triangle=i*36;
    const {position,normal,uv,index}=data;
    if(flags&idx)index.array.fill(0,triangle,triangle+36);
    const {texture_width:w=64,texture_height:h=32}=m.geometry.description;
    if ((flags&tex) && !invisible(p)) mapCube(c,b,w,h,false,uv,start,face=>{
      if(!(flags&idx))return;
      const at=face*6;
      for(let j=0;j<6;++j) index.setX(triangle+at+j,start+unit.index!.getX(at+j));
    });
    if(!(flags&pos))return;
    const pad=(c.inflate??b.inflate??0)*2;
    size.fromArray(c.size).addScalar(pad);
    transform.makeRotationFromEuler(orientation(c.rotation)).setPosition(centerOf(c)).premultiply(matrices[p.bone]);
    for(let v=0;v<24;v++) {
      temp.fromBufferAttribute(corners,v).multiply(size).applyMatrix4(transform);
      position.setXYZ(start+v,temp.x,temp.y,temp.z);
      if(flags&norm) {
        temp.fromBufferAttribute(normals,v).transformDirection(transform);
        normal.setXYZ(start+v,temp.x,temp.y,temp.z);
      }
    }
  }
  function update(m:ModelIndex, nextMask:Set<string>, next?:Draft) {
    const all=prior!==m||mask!==nextMask;
    if(!all && next===draft)return false;
    const old=draft;
    prior=m;mask=nextMask;draft=next;
    const count=m.cubes.length;
    if(count>capacity||capacity>Math.max(64,count*4)) {
      data.geometry.dispose();
      capacity=2**Math.ceil(Math.log2(Math.max(1,count)));
      data=buffers(capacity);
      mesh.geometry=data.geometry;
    }
    data.geometry.setDrawRange(0,count*36);
    const affected=new Set<number>();
    if(all||old?.bones.size||next?.bones.size) {
      for(const i of m.order) {
        const parent=m.parents[i];
        if(!all&&!old?.bones.has(i)&&!next?.bones.has(i)&&!affected.has(parent))continue;
        affected.add(i);
        matrices[i]=bindMatrix(bone(i),matrices[parent]);
        hidden[i]=!!hidden[parent]||mask.has(keyOf({bone:i}));
      }
    }
    const attrs=[data.position,data.normal,data.uv,data.index];
    let dirty=all?full:0;
    if(all) {
      for(let i=0;i<count;i++)write(i);
      for(const a of attrs)a.clearUpdateRanges();
    } else {
      const touched=new Set([...(old?.cubes.keys()??[]),...(next?.cubes.keys()??[])]);
      for(const i of affected) for(let j=0;j<(m.bones[i].cubes?.length??0);j++)touched.add(m.offsets[i]+j);
      for(const i of touched) {
        let flags=full;
        if(!affected.has(m.cubes[i].bone)) {
          const before=old?.cubes.get(i)??cubeAt(m,m.cubes[i])!,after=cube(m.cubes[i]);
          flags=0;
          if(before.origin!==after.origin||before.pivot!==after.pivot||before.inflate!==after.inflate)flags|=pos;
          if(before.rotation!==after.rotation)flags|=pos|norm;
          if(before.size!==after.size)flags|=pos|tex;
          if(before.uv!==after.uv||before.mirror!==after.mirror)flags|=tex|idx;
        }
        dirty|=flags;
        write(i,flags);
        for(const [j,a] of attrs.entries()){
          if(!(flags&(1<<j)))continue;
          const length=a===data.index?36:24*a.itemSize;
          a.addUpdateRange(i*length,length);
        }
      }
    }
    for(const [j,a] of attrs.entries())if(dirty&(1<<j))a.needsUpdate=true;
    if(dirty&pos)data.geometry.boundingSphere!.radius=Infinity;
    return !!dirty;
  }
  function fit(parts?:Part[]) {
    const m=prior!;
    bounds.makeEmpty();
    for (const p of parts??m.cubes) {
      if (invisible(p))continue;
      if(p.cube===undefined) {
        bounds.expandByPoint(xyz(bone(p.bone).pivot).applyMatrix4(matrices[p.bone]));
        continue;
      }
      const start=slot(m,p)*24;
      for(let j=0;j<24;j++)bounds.expandByPoint(temp.fromBufferAttribute(data.position,start+j));
    }
    if(bounds.isEmpty())bounds.set(new Vector3(-8,0,-8),new Vector3(8,16,8));
    bounds.getCenter(origin);
    const scale=2/Math.max(parts?2:8,...bounds.getSize(size).toArray());
    return {scale,offset:origin.clone().multiplyScalar(-scale)};
  }
  function pick(camera:Camera,point:Vector2) {
    if(!prior)return;
    if(data.geometry.boundingSphere!.radius===Infinity)data.geometry.computeBoundingSphere();
    ray.setFromCamera(point,camera);
    const hit=ray.intersectObject(mesh,false)[0];
    if(hit?.faceIndex==null)return;
    const p=prior.cubes[Math.floor(hit.faceIndex/12)];
    if(!p||invisible(p))return;
    const c=cubeAt(prior,p)!;
    const face=Math.floor(hit.faceIndex%12/2),mirror=c.mirror??bone(p.bone).mirror;
    return {part:p,face:entityFaces[mirror&&face<2?1-face:face]};
  }
  function dispose() {
    mesh.removeFromParent();
    data.geometry.dispose();
    texture?.dispose();
    material.dispose();
  }
  return {mesh,matrices,bone,cube,invisible,fit,update,pick,setImage,dispose};
}
export type Batch=ReturnType<typeof editableBatch>;
