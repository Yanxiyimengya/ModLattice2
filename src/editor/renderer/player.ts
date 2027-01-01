import { BoxGeometry, Group, Mesh, type Material } from 'three';
import { anatomy, type Limb } from './skin';
import { armPose, thirdGrip, type Hand } from './pose';

// Construct in +Y up / +Z front for intuitive UV orientation, then change to
// player space (Y down / nose -Z) exactly once. Inflation never enlarges UVs.
export function skinBox(part: (typeof anatomy)[number], slim: boolean, outer: boolean) {
  const thin = slim && part.name.endsWith('Arm');
  const w = thin ? 3 : part.extent[0],
    [, h, d] = part.extent;
  const [u, v] = outer ? part.overlay : part.base;
  const pad = outer ? (part.name === 'head' ? 1 : 0.5) : 0;
  const geo = new BoxGeometry(w + pad, h + pad, d + pad);
  const uv = geo.attributes.uv;
  const faces = [
    [w + d, d, d, h],
    [0, d, d, h],
    [d, 0, w, d],
    [d + w, d, w, -d],
    [d, d, w, h],
    [w + d * 2, d, w, h],
  ];
  faces.forEach(([x, y, s, t], i) => {
    for (let j = 0; j < 4; j++) uv.setXY(i * 4 + j, (u + x + (j % 2) * s) / 64, 1 - (v + y + (j >> 1) * t) / 64);
  });
  const [x, y, z] = part.origin;
  geo.clearGroups();
  geo.rotateX(Math.PI);
  geo.translate(x + w / 2 + Number(thin && part.name === 'rightArm'), y + h / 2, z + d / 2);
  return geo;
}
export function player(slim: boolean, material: Material) {
  const root = new Group(),
    overlay: Mesh[] = [],
    joints = new Map<Limb, Group>();
  const grip = new Group();
  root.name = 'player';
  root.rotation.x = Math.PI;
  root.position.y = 0.5;
  root.add(grip);
  for (const part of anatomy) {
    const bone = new Group();
    bone.name = part.name;
    bone.position.fromArray(part.pivot).divideScalar(16);
    if (part.name.endsWith('Leg')) bone.rotation.y = bone.rotation.z = part.name === 'rightLeg' ? 0.005 : -0.005;
    for (const outer of [false, true]) {
      const layer = new Mesh(skinBox(part, slim, outer), material);
      layer.scale.setScalar(1 / 16);
      bone.add(layer);
      if (outer) overlay.push(layer);
    }
    joints.set(part.name, bone);
    root.add(bone);
  }
  function pose(hand: Hand | undefined, outer = true, swing = 0) {
    for (const side of ['right', 'left'] as const) {
      const arm = joints.get(`${side}Arm`)!;
      const { pivot, angles, yaw } = armPose(side, hand, swing);
      arm.position.copy(pivot).divideScalar(16);
      arm.rotation.copy(angles);
      joints.get('body')!.rotation.y = yaw;
    }
    if (hand) thirdGrip(hand, slim, swing).decompose(grip.position, grip.quaternion, grip.scale);
    for (const layer of overlay) layer.visible = outer;
  }
  function dispose() {
    root.removeFromParent();
    for (const node of joints.values())
      for (const layer of node.children) if (layer instanceof Mesh) layer.geometry.dispose();
    material.dispose();
  }
  return { root, joints, grip, material, pose, dispose };
}
