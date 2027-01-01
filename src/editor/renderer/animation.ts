import {
  Box3, BoxGeometry, BufferGeometry, EdgesGeometry, Float32BufferAttribute, Group, LineBasicMaterial,
  LineSegments, Mesh, Points, PointsMaterial, Raycaster, Vector2, type Camera,
} from 'three';
import type { Pose } from '../../../electron/platforms/bedrock/animation';
import type { unpack } from '../geometry';
import type { player } from './player';
import { anatomy } from './skin';
import { entityRadians } from './bedrockSpace';

type Asset = ReturnType<typeof unpack>;
type Player = ReturnType<typeof player>;
export interface PreviewBone { name: string; parent?: string }

// The reference skin uses a separate, flat rig for the calibrated hand poses.
// Give its existing meshes a hierarchy only while editing a player animation.
const referenceBones: PreviewBone[] = [
  { name: 'root' }, { name: 'waist', parent: 'root' }, { name: 'body', parent: 'waist' },
  ...anatomy.filter(part => part.name !== 'body').map(({ name }) => ({
    name, parent: name.endsWith('Leg') ? 'root' : 'body',
  })),
];

export function boneList(asset?: Asset): PreviewBone[] {
  if (!asset) return referenceBones;
  return asset.bones.map(({ info }) => ({ name: info.name, parent: asset.bones[info.parent]?.info.name }));
}

function referenceSkeleton(rig: Player) {
  const root = new Group(), waist = new Group();
  root.name = 'root';
  waist.name = 'waist';
  const nodes = new Map<string, Group>(rig.joints);
  nodes.set(root.name, root);
  nodes.set(waist.name, waist);
  // Skin coordinates point down from the collar, at 16 pixels per block.
  root.position.y = 24 / 16;
  waist.position.y = 12 / 16;
  const original = Array.from(rig.joints.values(), node => ({ node, position: node.position.clone() }));
  // Convert children first while each parent still has its absolute pivot.
  for (const { name, parent } of [...referenceBones].reverse()) {
    const node = nodes.get(name)!;
    const owner = parent ? nodes.get(parent)! : rig.root;
    if (parent) node.position.sub(owner.position);
    owner.add(node);
  }
  return {
    nodes,
    detach() {
      root.removeFromParent();
      for (const { node, position } of original) {
        rig.root.add(node);
        node.position.copy(position);
      }
    },
  };
}

// Capture the local bind pose after mounting. In wear mode a bone may have
// been moved onto a limb, so its position can differ from its geometry pivot.
export function bindPose(asset?: Asset, rig?: Player) {
  const reference = !asset && rig ? referenceSkeleton(rig) : undefined;
  const nodes = reference?.nodes ?? new Map(asset?.bones.map(({ node }) => [node.name, node]));
  const joints = Array.from(nodes, ([name, node]) => {
    const rotation = node.rotation.clone();
    // Some reference joints have a small rest rotation in Three's XYZ order.
    const angles = rotation.order === 'ZYX' ? rotation : rotation.clone().reorder('ZYX');
    return { name, node, position: node.position.clone(), rotation, angles, scale: node.scale.clone() };
  });
  const meshes = joints.flatMap(({ node }) => node.children.filter((child): child is Mesh => child instanceof Mesh));
  const unit = reference ? 1 / 16 : 1;
  const sign = reference ? -1 : 1;
  const radians = Math.PI / 180;
  // The built-in player is a separate, downward-facing reference rig.
  const [pitch, yaw, roll] = reference ? [-radians, radians, -radians] : entityRadians;
  let last: Pose | undefined;
  const same = (a:number[],b:number[]) => a[0]===b[0] && a[1]===b[1] && a[2]===b[2];
  function apply(pose?: Pose) {
    if (pose === last) return false;
    let changed=false;
    for (const { name, node, position, rotation, angles, scale } of joints) {
      const delta = pose && Object.hasOwn(pose, name) ? pose[name] : undefined;
      const previous = last && Object.hasOwn(last,name) ? last[name] : undefined;
      if (delta===previous || delta && previous && same(delta.position,previous.position) &&
          same(delta.rotation,previous.rotation) && same(delta.scale,previous.scale)) continue;
      changed=true;
      if (!delta) {
        node.position.copy(position);
        node.rotation.copy(rotation);
        node.scale.copy(scale);
        continue;
      }
      // Add the channels to the local bind angles before constructing a
      // single rotation. Never rotate the pivot offset or the previous sample.
      const [x, y, z] = delta.position;
      node.position.set(position.x + x * unit, position.y + y * unit * sign, position.z - z * unit * sign);
      const [rx, ry, rz] = delta.rotation;
      if (rx || ry || rz) node.rotation.set(angles.x + rx * pitch, angles.y + ry * yaw,
        angles.z + rz * roll, 'ZYX');
      else node.rotation.copy(rotation);
      node.scale.fromArray(delta.scale).multiply(scale);
    }
    last=pose;
    return changed;
  }
  return {
    nodes, meshes, apply,
    detach() {
      apply();
      reference?.detach();
    },
  };
}

// Reuse a single local-space outline and pivot even while scrubbing and
// selecting different joints. These helpers never become raycast targets.
export function boneSelection() {
  const ray = new Raycaster(), bounds = new Box3(), part = new Box3();
  ray.layers.enable(1); // Original pick meshes behind a rigid draw batch.
  const marker = new Group();
  const cube = new BoxGeometry();
  const style = { depthTest: false, depthWrite: false, transparent: true, color: 0x53ddff, toneMapped: false };
  const outline = new LineSegments(new EdgesGeometry(cube), new LineBasicMaterial({ ...style, opacity: .88 }));
  cube.dispose();
  const point = new BufferGeometry().setAttribute('position', new Float32BufferAttribute([0, 0, 0], 3));
  const pivot = new Points(point, new PointsMaterial({ ...style, size: 7, sizeAttenuation: false }));
  outline.renderOrder = 10;
  pivot.renderOrder = 11;
  marker.add(outline, pivot);
  function highlight(node?: Group) {
    if (marker.parent === (node ?? null)) return;
    marker.removeFromParent();
    if (!node) return;
    bounds.makeEmpty();
    for (const mesh of node.children) {
      if (!(mesh instanceof Mesh) || !mesh.visible) continue;
      if (!mesh.geometry.boundingBox) mesh.geometry.computeBoundingBox();
      mesh.updateMatrix();
      bounds.union(part.copy(mesh.geometry.boundingBox).applyMatrix4(mesh.matrix));
    }
    outline.visible = !bounds.isEmpty();
    bounds.getSize(outline.scale).multiplyScalar(1.018);
    bounds.getCenter(outline.position);
    node.add(marker);
  }
  function pick(canvas: HTMLCanvasElement, camera: Camera, meshes: Mesh[], x: number, y: number) {
    const rect = canvas.getBoundingClientRect();
    if (!rect.width || !rect.height || x < rect.left || y < rect.top || x >= rect.right || y >= rect.bottom) return;
    ray.setFromCamera(new Vector2((x - rect.left) / rect.width * 2 - 1, 1 - (y - rect.top) / rect.height * 2), camera);
    for (const { object } of ray.intersectObjects(meshes, false)) {
      let visible = true;
      object.traverseAncestors(parent => { if (!parent.visible) visible = false; });
      if (visible && object.visible) return object.parent?.name;
    }
  }
  function dispose() {
    marker.removeFromParent();
    for (const item of [outline, pivot]) {
      item.geometry.dispose();
      item.material.dispose();
    }
  }
  return { highlight, pick, dispose };
}
