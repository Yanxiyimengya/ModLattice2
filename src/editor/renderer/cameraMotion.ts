import { Group, MathUtils, Matrix4, Quaternion, Vector3, type PerspectiveCamera } from 'three';
import { smooth, type View } from '../previewCamera';

// The model pivot can be far outside the mesh (e.g. a socket at a wrist).
// Interpolate the bounds centre, rotation and scale instead of matrix entries.
export function itemMotion() {
  const centre = new Matrix4(), world = new Matrix4(), inverse = new Matrix4();
  const a = new Vector3(), b = new Vector3(), sa = new Vector3(), sb = new Vector3();
  const qa = new Quaternion(), qb = new Quaternion();
  const destination = new Group();
  function move(object: Group, fit: Matrix4, target: Matrix4, fraction: number) {
    const parent = object.parent!;
    parent.updateWorldMatrix(true, false);
    inverse.copy(parent.matrixWorld).invert();
    centre.copy(fit).invert();
    world.multiplyMatrices(parent.matrixWorld, object.matrix).multiply(centre).decompose(a, qa, sa);
    world.multiplyMatrices(target, centre).decompose(b, qb, sb);
    world.compose(a.lerp(b, fraction), qa.slerp(qb, fraction), sa.lerp(sb, fraction));
    object.matrix.multiplyMatrices(inverse, world).multiply(fit);
    object.matrixWorldNeedsUpdate = true;
  }
  return { move, destination };
}

// Travel over the nearest shoulder, then settle at eye height. Use the same
// path in reverse so changing direction during the move never resets the orbit.
export function approachEyes(
  camera: PerspectiveCamera, view: View, t: number, distance: number, halfHeight: number, firstTan: number
) {
  const heading = Math.atan2(Math.sin(view.yaw), Math.cos(view.yaw));
  const back = heading < 0 ? -Math.PI : Math.PI;
  const turn = smooth(0, .73, t);
  const travel = smooth(0, .88, t);
  const slope = MathUtils.lerp(halfHeight / distance, firstTan, smooth(.12, .85, t));
  camera.fov = 2 * MathUtils.radToDeg(Math.atan(slope));
  camera.rotation.set(-view.pitch * (1 - turn), MathUtils.lerp(heading, back, turn), 0, 'YXZ');
  camera.position.set(0, 0, distance * (1 - travel)).applyQuaternion(camera.quaternion);
  camera.position.y += .78 * smooth(0, .7, t);
  camera.near = Math.max(.05, distance - 45);
  camera.far = distance + 90;
  camera.updateMatrixWorld();
}
