import {
  BufferAttribute,
  BufferGeometry,
  DoubleSide,
  FrontSide,
  Group,
  Mesh,
  MeshStandardMaterial,
  Vector3,
  type Material,
  type Texture,
} from 'three';
import { readPacket, type Joint, type Point } from './renderer/packet';
import { pixelMap, surface, type lighting, type Surface } from './renderer/surface';
import { rigidBatch } from './renderer/rigidBatch';
import type { Shape } from './renderer/pose';
import type { HandTransforms } from '../../electron/platforms/bedrock/blocks/materials';

export interface Appearance {
  slots?: Map<string, Surface>;
  visibility?: Record<string, boolean>;
  shape?: Shape;
  handTransforms?: HandTransforms;
  transform?: {
    rotation?: Point;
    translation?: Point;
    scale?: Point;
    rotationPivot?: Point;
    scalePivot?: Point;
  };
}
export function unpack(
  data: Uint8Array,
  image: HTMLImageElement | undefined,
  style: Appearance,
  light: ReturnType<typeof lighting>,
  vertexUniforms = 0
) {
  const { layout, start } = readPacket(data);
  const fallback: Surface = { image, method: 'alpha_test' };
  const maps = new Map<HTMLImageElement | ImageBitmap, Texture>();
  const specs = new Map<Surface, [Material, Material]>();
  const meshes: { mesh: Mesh; studio: Material | Material[]; reference: Material | Material[] }[] = [];
  const root = new Group();
  const bones: { node: Group; info: Joint }[] = [];
  const sockets = new Map<string, Group>();
  let bytes = data.byteLength,
    at = start + data.byteOffset;
  function materials(spec: Surface) {
    let pair = specs.get(spec);
    if (!pair) {
      let tex = null;
      if (spec.image) {
        if (!maps.has(spec.image)) {
          maps.set(spec.image, pixelMap(spec.image));
          bytes += spec.image.width * spec.image.height * 4;
        }
        tex = maps.get(spec.image)!;
      }
      const mapping = layout.sprite ? 'item' : style.shape === 'block' ? 'block' : 'entity';
      pair = [surface(tex, spec, light, true, mapping), surface(tex, spec, light, false, mapping)];
      specs.set(spec, pair);
    }
    return pair;
  }
  for (const info of layout.nodes) {
    const { vertices: n, parent, slots } = info;
    const node = new Group();
    node.name = info.name;
    node.position.set(...info.pivot);
    if (parent >= 0) node.position.sub(new Vector3(...layout.nodes[parent].pivot));
    node.rotation.set(...info.rotation, 'ZYX');
    node.visible = style.visibility?.[info.name] !== false;
    (bones[parent]?.node ?? root).add(node);
    bones.push({ node, info });
    for (const marker of info.locators) {
      const socket = new Group();
      socket.name = marker.name;
      socket.position.set(...marker.offset);
      socket.rotation.set(...marker.rotation, 'ZYX');
      node.add(socket);
      sockets.set(info.name + '/' + marker.name, socket);
    }
    if (!n) continue;
    const geo = new BufferGeometry();
    // Texture extrusions don't use the 24-vertex cube layout.
    geo.userData.extruded = slots.some(([slot])=>slot==='*');
    const bytes = data.buffer;
    geo.setAttribute('position', new BufferAttribute(new Float32Array(bytes, at, 3 * n), 3));
    geo.setAttribute('normal', new BufferAttribute(new Float32Array(bytes, at + 12 * n, 3 * n), 3));
    geo.setAttribute('uv', new BufferAttribute(new Float32Array(bytes, at + 24 * n, 2 * n), 2));
    at += 32 * n;
    const pairs: [Material, Material][] = [];
    let count = 0;
    for (const [slot, size] of slots) {
      const pair = materials(style.slots?.get(slot) ?? style.slots?.get('*') ?? fallback);
      let index = pairs.indexOf(pair);
      if (index < 0) index = pairs.push(pair) - 1;
      const last = geo.groups.at(-1);
      if (last && last.materialIndex === index) last.count += size;
      else geo.addGroup(count, size, index);
      count += size;
    }
    geo.setIndex(new BufferAttribute(new Uint32Array(bytes, at, count), 1));
    at += 4 * count;
    const studio = pairs.length === 1 ? pairs[0][0] : pairs.map((p) => p[0]);
    const reference = pairs.length === 1 ? pairs[0][1] : pairs.map((p) => p[1]);
    const mesh = new Mesh(geo, studio);
    mesh.castShadow = mesh.receiveShadow = true;
    node.add(mesh);
    meshes.push({ mesh, studio, reference });
  }
  const { transform } = style;
  if (transform) {
    const [x, y, z] = transform.rotation ?? [0, 0, 0];
    root.rotation.set((x * Math.PI) / 180, (y * Math.PI) / 180, (z * Math.PI) / 180, 'ZYX');
    const [a, b, c] = transform.translation ?? [0, 0, 0];
    root.position.set(16 * a, 16 * b, 16 * c);
    root.scale.fromArray(transform.scale ?? [1, 1, 1]);
    // In block space pivots are offsets from the centre (Y = 8 pixels).
    const pivot = ([x, y, z] = [0, 0, 0]) => new Vector3(16 * x, 8 + 16 * y, 16 * z);
    const rotateAt = pivot(transform.rotationPivot),
      scaleAt = pivot(transform.scalePivot);
    const scaledOrigin = scaleAt.clone().sub(scaleAt.multiply(root.scale));
    root.position.add(rotateAt).add(scaledOrigin.sub(rotateAt).applyQuaternion(root.quaternion));
  }
  const batch = vertexUniforms && !layout.sprite && style.shape!=='block' && !style.visibility && !style.transform
    ? rigidBatch(root,meshes,vertexUniforms) : undefined;
  bytes += batch?.bytes ?? 0;
  let wearing = false, studioMode:boolean|undefined, wireframe=false;
  function configure(studio: boolean, flat: number, wear: boolean, wire=false) {
    if (wire!==wireframe) {
      wireframe=wire;
      for (const pair of specs.values()) for (const material of pair)
        if ('wireframe' in material) material.wireframe=wire;
      batch?.wireframe(wire);
    }
    // A mirrored bone needs its own front-face winding.
    batch?.enable(studio && !bones.some(({node:{scale:s}})=>s.x<0 || s.y<0 || s.z<0));
    if (!layout.sprite && wearing===wear && studio===studioMode) return;
    studioMode=studio;
    if (wearing !== wear) {
      wearing = wear;
      for (const [spec, [, material]] of specs) {
        // The Java armor cutout pipeline lights both sides. Reset this when
        // reusing the same model as an attachable outside the armor slot.
        if (spec.method !== 'alpha_test') continue;
        material.side = wear ? DoubleSide : FrontSide;
        material.needsUpdate = true;
      }
    }
    for (const item of meshes) {
      item.mesh.material = studio ? item.studio : item.reference;
      // Keep depth ties at the grip independent of whether the player's
      // opaque skin material was created before or after this item.
      if (layout.sprite) item.mesh.renderOrder = flat > 0 ? 0 : -1;
    }
    if (layout.sprite) {
      // Only blend soft texels during the animated return to the original PNG.
      const blend = layout.sprite.translucent && flat > 0;
      for (const pair of specs.values()) {
        const mat = pair[studio ? 0 : 1];
        if (mat.transparent !== blend) {
          mat.transparent = blend;
          mat.needsUpdate = true;
        }
        if (mat instanceof MeshStandardMaterial) {
          mat.color.setScalar(1 - flat);
          mat.emissive.setScalar(flat);
        }
      }
    }
  }
  function dispose() {
    root.removeFromParent();
    batch?.dispose();
    for (const item of meshes) item.mesh.geometry.dispose();
    for (const pair of specs.values()) for (const mat of pair) mat.dispose();
    for (const map of maps.values()) map.dispose();
  }
  return { root, bones, sockets, configure, dispose, bytes, shape: style.shape ?? 'generated',
    sprite: layout.sprite, handTransforms: style.handTransforms };
}
