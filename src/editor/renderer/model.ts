import { failure } from '../../../electron/i18n';
import { BoxGeometry, Euler, Matrix4, Vector3, type BufferGeometry } from 'three';
import {makeTexturePart,type MeshPixels,type TextureMesh} from './textureMesh';
import { strictJson } from '../../../electron/platforms/bedrock/bedrock';
import { uvSlot } from '../../../electron/platforms/bedrock/blocks/materials';

import { allocate, type Point, type Joint, type Part } from './packet';
import { entityRadians } from './bedrockSpace';
export type Face = 'east' | 'west' | 'up' | 'down' | 'north' | 'south';
export interface Cube {
  origin: Point;
  size: Point;
  pivot?: Point;
  rotation?: Point;
  mirror?: boolean;
  inflate?: number;
  uv:
    | [number, number]
    | Partial<Record<Face, { uv: number[]; uv_size?: number[]; uv_rotation?: number; material_instance?: string }>>;
}
export interface Bone {
  name: string;
  parent?: string;
  pivot?: Point;
  rotation?: Point;
  mirror?: boolean;
  inflate?: number;
  cubes?: Cube[];
  texture_meshes?:TextureMesh[];
  binding?: string;
  locators?: Record<string, Point | { offset?: Point; rotation?: Point }>;
}
export interface Geometry {
  description: { identifier: string; texture_width: number; texture_height: number };
  bones: Bone[];
}

const point = (p: Point = [0, 0, 0]) => {
  if (!Array.isArray(p) || p.length !== 3 || !p.every(Number.isFinite)) throw failure('preview.coords');
  return new Vector3(p[0], p[1], -p[2]);
};
export function orientation(angles: Point = [0, 0, 0], block = false) {
  point(angles);
  const rad = Math.PI / 180;
  const [x, y, z] = block ? [rad, rad, rad] : entityRadians;
  return new Euler(angles[0] * x, angles[1] * y, angles[2] * z, 'ZYX');
}
function box(cube: Cube, bone: Bone, width: number, height: number, block: boolean) {
  point(cube.size);
  const [w, h, d] = cube.size;
  const pad = 2 * (cube.inflate ?? bone.inflate ?? 0);
  const geo = new BoxGeometry(w + pad, h + pad, d + pad);
  const coords = geo.getAttribute('uv');
  const slots: string[] = [];
  const triangles: number[] = [];
  mapCube(cube,bone,width,height,block,coords,0,(i,slot)=>{
    slots.push(slot);
    for (let j = 0; j < 6; j++) triangles.push(geo.index!.getX(i * 6 + j));
  });
  geo.clearGroups();
  geo.setIndex(triangles);
  return { geo, slots };
}

export const entityFaces: Face[] = ['west','east','up','down','north','south'];
const faces: Face[] = ['east', 'west', 'up', 'down', 'north', 'south'];
// The editable batch and the worker's packed mesh use identical face order,
// reflection, UV rotation and missing-face rules.
export function mapCube(cube:Cube, bone:Bone, width:number, height:number, block:boolean,
  coords:{setXY(i:number,x:number,y:number):unknown}, start:number, faceSlot:(i:number,slot:string)=>void) {
  const mirror = cube.mirror ?? bone.mirror;
  const [w,h,d] = cube.size;
  const rects = [[d+w,d,d,h],[0,d,d,h],[d,0,w,d],[d+w,d,w,-d],[d,d,w,h],[2*d+w,d,w,h]];
  for (let i = 0; i < 6; i++) {
    const face = block && i >= 4 ? 9 - i : mirror && i < 2 ? 1 - i : i;
    let [x, y, s, t] = rects[face];
    let rotation = 0;
    let slot: string = block ? uvSlot() : faces[face];
    if (Array.isArray(cube.uv) || cube.uv===undefined) {
      x += cube.uv?.[0] ?? 0;
      y += cube.uv?.[1] ?? 0;
    } else {
      // Entity per-face names are in the actor's frame. In the front view
      // native west occupies +X, at the third rectangle of a box unwrap.
      // Block faces remain in world space. Mirror was already applied above.
      const name = faces[!block && face < 2 ? 1 - face : face];
      const def = cube.uv?.[name];
      if (!def) continue;
      if (def.material_instance !== undefined && typeof def.material_instance !== 'string') throw failure('preview.face');
      slot = block ? uvSlot(def.material_instance) : def.material_instance ?? name;
      if (!Array.isArray(def.uv) || (def.uv_size !== undefined && !Array.isArray(def.uv_size))) throw failure('preview.uv');
      [x, y] = def.uv;
      [s, t] = def.uv_size ?? [s, Math.abs(t)];
      rotation = (((def.uv_rotation ?? 0) / 90) % 4 + 4) % 4;
    }
    if (!Number.isInteger(rotation) || typeof slot !== 'string') throw failure('preview.face');
    faceSlot(i,slot);
    if (![x, y, s, t].every(Number.isFinite)) throw failure('preview.uv');
    for (let j = 0; j < 4; j++) {
      let u = j % 2,
        v = Math.floor(j / 2);
      if (mirror) u = 1 - u;
      for (let k = 0; k < rotation; k++) [u, v] = [v, 1 - u];
      coords.setXY(start + i * 4 + j, (x + u * s) / width, 1 - (y + v * t) / height);
    }
  }
}

type Node = { joint: Joint; parts: {geo:BufferGeometry; slots:string[]}[] };

export function modelNodes(source: string, identifier: string, block = false, pixels?:MeshPixels) {
  // Block previews use Bedrock world axes. Entity mounts retain their
  // established front-facing frame, including the reflected Z coordinate.
  const position = (p?: Point) => {
    const v = point(p);
    if (block) v.z *= -1;
    return v;
  };
  const models = strictJson(source)['minecraft:geometry'] as Geometry[];
  const model =
    Array.isArray(models) && (identifier ? models.find((m) => m.description?.identifier === identifier) : models[0]);
  if (!model) throw failure('preview.definition');
  const { texture_width: width=64, texture_height: height=32 } = model.description;
  if (
    !(width > 0 && height > 0 && Number.isFinite(width + height)) ||
    !Array.isArray(model.bones) ||
    model.bones.length > 512
  )
    throw failure('preview.unsupported');
  const bones = new Map(model.bones.map((b) => [b.name, b]));
  if (bones.size !== model.bones.length) throw failure('preview.duplicateBone');
  const folded=new Map<string,Bone|undefined>();
  for (const bone of model.bones) if (typeof bone.name==='string') {
    const key=bone.name.toLowerCase();
    folded.set(key,folded.has(key)?undefined:bone);
  }
  let makeMesh:ReturnType<typeof makeTexturePart>|undefined,alias:string|undefined;
  const nodes: Node[] = [],
    byName = new Map<string, number>(),
    visiting = new Set<string>();
  let count = 0;
  function add(bone: Bone): number {
    const { name } = bone;
    if (typeof name !== 'string' || !name) throw failure('preview.missingBone');
    if (visiting.has(name)) throw failure('preview.cycle');
    if (byName.has(name)) return byName.get(name)!;
    visiting.add(name);
    const owner = typeof bone.parent==='string' && bone.parent && (bones.get(bone.parent)??folded.get(bone.parent.toLowerCase()));
    if (bone.parent && !owner) throw failure('preview.noParent', { name: bone.parent });
    const parent = owner ? add(owner) : -1;
    const pivot = position(bone.pivot);
    const angles = orientation(bone.rotation, block);
    const locators = Object.entries(bone.locators ?? {}).map(([label, value]) => {
      const offset = position(Array.isArray(value) ? value : value.offset).sub(pivot);
      const r = orientation(Array.isArray(value) ? undefined : value.rotation, block);
      return { name: label, offset: offset.toArray(), rotation: [r.x, r.y, r.z] as Point };
    });
    const joint: Joint = {
      name,
      parent,
      pivot: pivot.toArray(),
      rotation: [angles.x, angles.y, angles.z],
      binding: typeof bone.binding === 'string' ? bone.binding : undefined,
      locators,
    };
    const parts = [];
    for (const cube of bone.cubes ?? []) {
      if (++count > 2048) throw failure('preview.cubes');
      const center = position(cube.origin).addScaledVector(position(cube.size), 0.5);
      const axis = cube.pivot ? position(cube.pivot) : center.clone();
      const rotation = new Matrix4().makeRotationFromEuler(orientation(cube.rotation, block));
      const offset = center.sub(axis).applyMatrix4(rotation).add(axis).sub(pivot);
      const part = box(cube.uv===undefined?{...cube,uv:[0,0]}:cube, bone, width, height, block);
      part.geo.applyMatrix4(rotation.setPosition(offset));
      if (part.slots.length) parts.push(part);
    }
    for (const mesh of bone.texture_meshes??[]) {
      if (++count>2048) throw failure('preview.cubes');
      if (typeof mesh?.texture!=='string'||!mesh.texture) throw failure('native.meshAlias');
      if (!pixels) throw failure('native.meshMissing',{name:mesh.texture});
      if (alias && alias!==mesh.texture) throw failure('native.meshMultiple');
      alias=mesh.texture;
      makeMesh??=makeTexturePart(pixels);
      parts.push(makeMesh(mesh,pivot,orientation(mesh.rotation,block),position(mesh.position)));
    }
    const index = nodes.push({ joint, parts }) - 1;
    byName.set(name, index);
    visiting.delete(name);
    return index;
  }
  model.bones.forEach(add);
  if (!count) throw failure('preview.cubeOnly');
  if (!nodes.some((n) => n.parts.length)) throw failure('preview.noFaces');
  return nodes;
}

export function pack(nodes: Node[]) {
  let size = 0;
  const entries = nodes.map(({ joint, parts }) => {
    const buckets = new Map<string, number[]>();
    let vertices = 0;
    for (const { geo, slots } of parts) {
      slots.forEach((slot, face) => {
        let bucket = buckets.get(slot);
        if (!bucket) buckets.set(slot, (bucket = []));
        for (let i = 0; i < 6; i++) bucket.push(vertices + geo.index!.getX(face * 6 + i));
      });
      vertices += geo.attributes.position.count;
      size += geo.index!.count * 4;
    }
    size += vertices * 32;
    const part: Part = { ...joint, vertices, slots: Array.from(buckets, ([key, indices]) => [key, indices.length]) };
    return { part, parts, buckets };
  });
  const { data, start } = allocate({ nodes: entries.map((e) => e.part) }, size);
  let at = start;
  for (const { part, parts, buckets } of entries) {
    const n = part.vertices;
    const attrs = new Float32Array(data.buffer, at, n * 8);
    let offset = 0;
    for (const { geo } of parts) {
      attrs.set(geo.attributes.position.array, offset * 3);
      attrs.set(geo.attributes.normal.array, n * 3 + offset * 3);
      attrs.set(geo.attributes.uv.array, n * 6 + offset * 2);
      offset += geo.attributes.position.count;
    }
    at += n * 32;
    for (const indices of buckets.values()) {
      new Uint32Array(data.buffer, at, indices.length).set(indices);
      at += 4 * indices.length;
    }
  }
  return data;
}
