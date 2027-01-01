import { Euler, Matrix4, MathUtils, Vector3 } from 'three';
import type { HandTransforms } from '../../../electron/platforms/bedrock/blocks/materials';
import type { Point } from './packet';

export type Hand = 'right' | 'left';
export type Shape = 'generated' | 'handheld' | 'block';
export type Preset = 'studio' | 'inventory' | 'world' | 'first' | 'third' | 'wear';
export interface Presentation {
  preset: Preset;
  glint: boolean;
  time: number;
  hand?: Hand;
  slim?: boolean;
  skin?: HTMLImageElement;
  outer?: boolean;
  swing?: number;
}
const rad = Math.PI / 180;
const translate = (x: number, y: number, z: number) => new Matrix4().makeTranslation(x, y, z);
export const rotation = (x: number, y: number, z: number) =>
  new Matrix4().makeRotationFromEuler(new Euler(x * rad, y * rad, z * rad));
const sign = (hand: Hand) => (hand === 'right' ? 1 : -1);
// Java 26.3 calibration convention. The inputs are in a unit cube, before centering.
// Bedrock previews opt into these approximate poses only through the view controls.
export function display(shape: Shape, preset: 'inventory' | 'first' | 'third', hand: Hand, poses?: HandTransforms) {
  const s = sign(hand);
  const block = shape === 'block';
  let r: Point = [0, 0, 0],
    t: Point = [0, 0, 0],
    scale = 1;
  if (preset === 'first') {
    r = block ? [0, s === 1 ? 45 : -225, 0] : shape === 'handheld' ? [0, -90, 25] : [0, -90 * s, 25 * s];
    t = block ? [0, 0, 0] : [1.13 * s, 3.2, 1.13];
    scale = block ? 0.4 : 0.68;
  } else if (preset === 'third') {
    if (block) {
      r = [75, 45 * s, 0];
      t = [0, 2.5, 0];
      scale = 0.375;
    } else if (shape === 'handheld') {
      r = [0, -90, 55];
      t = [0, 4, 0.5];
      scale = 0.85;
    } else {
      t = [0, 3, 1];
      scale = 0.55;
    }
  } else if (block) {
    r = [30, 225, 0];
    scale = 0.625;
  }
  const pose = block && preset !== 'inventory' ? poses?.[`${preset}person_${hand}hand`] : undefined;
  // Bedrock display offsets and pivots use sixteenths about the block centre.
  // Mirror the local grip axes on the left, keeping the actual UVs intact.
  if (pose?.translation) {
    const [x, y, z] = pose.translation;
    t = [s * x, y, z];
  }
  if (pose?.rotation) {
    const [x, y, z] = pose.rotation;
    r = [x, s * y, s * z];
  }
  const matrix = new Matrix4().setPosition(new Vector3(...t).divideScalar(16));
  function pivot(point?: Point, direction = 1) {
    if (!point) return;
    const [x, y, z] = point, unit = direction / 16;
    matrix.multiply(translate(s * x * unit, y * unit, z * unit));
  }
  pivot(pose?.rotation_pivot);
  matrix.multiply(rotation(...r));
  pivot(pose?.rotation_pivot, -1);
  pivot(pose?.scale_pivot);
  // Zero is a legal scale. Leave a subpixel thickness so the shoulder
  // transition can still decompose both transforms into rotations and scales.
  matrix.scale(pose?.scale ? new Vector3(...pose.scale).clampScalar(1e-7, 4) : new Vector3(scale, scale, scale));
  pivot(pose?.scale_pivot, -1);
  return matrix.multiply(translate(-0.5, -0.5, -0.5));
}
export function firstGrip(hand: Hand, swing = 0, swap = 0) {
  const s = sign(hand),
    p = MathUtils.clamp(swing, 0, 1);
  const a = Math.sin(Math.PI * Math.sqrt(p)),
    b = Math.sin(2 * Math.PI * Math.sqrt(p));
  const c = Math.sin(Math.PI * p),
    d = Math.sin(Math.PI * p * p);
  return translate(0.56 * s, -0.52 - 0.6 * swap, -0.72)
    .multiply(translate(-0.4 * s * a, 0.2 * b, -0.2 * c))
    .multiply(rotation(0, s * (45 - 20 * d), -20 * s * a))
    .multiply(rotation(-80 * a, -45 * s, 0));
}
export function armPose(hand: Hand, active: Hand | undefined, swing = 0) {
  const s = sign(hand),
    p = MathUtils.clamp(swing, 0, 1);
  const yaw = active ? 0.2 * sign(active) * Math.sin(2 * Math.PI * Math.sqrt(p)) : 0;
  const strike = active === hand;
  const pitch =
    (hand === 'left' ? yaw : 0) -
    (strike ? Math.PI / 10 + 1.2 * Math.sin(Math.PI * (1 - (1 - p) ** 4)) + 0.525 * Math.sin(Math.PI * p) : 0);
  const pivot = new Vector3(-5 * s * Math.cos(yaw), 2, 5 * s * Math.sin(yaw));
  const angles = new Euler(pitch, yaw * (strike ? 3 : 1), strike ? -0.4 * Math.sin(Math.PI * p) : 0, 'ZYX');
  return { pivot, angles, yaw };
}
export function thirdGrip(hand: Hand, slim = false, swing = 0) {
  const s = sign(hand),
    { pivot, angles } = armPose(hand, hand, swing);
  if (slim) pivot.x += 0.5 * s;
  return new Matrix4()
    .makeRotationFromEuler(angles)
    .setPosition(pivot.divideScalar(16))
    .multiply(rotation(-90, 180, 0))
    .multiply(translate(s / 16, 2 / 16, -10 / 16));
}

export const lights = {
  front: [
    [-0.222519, 0.171499, 0.959726],
    [-0.215012, 0.971825, 0.096568],
  ],
  side: [
    [-0.933439, 0.262695, -0.2443],
    [-0.103571, 0.976607, 0.188446],
  ],
  entity: [
    [0.2, 1, 1],
    [-0.2, 1, 0],
  ],
  world: [
    [0.2, 1, -0.7],
    [-0.2, 1, 0.7],
  ],
} as const;
export function lightPair(mode: keyof typeof lights) {
  return lights[mode].map((d) => new Vector3(...d).normalize());
}
