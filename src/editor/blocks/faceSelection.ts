import { EdgesGeometry, Group, LineBasicMaterial, LineSegments, Mesh, MeshBasicMaterial, PlaneGeometry, Raycaster, Vector2, Vector3, type Camera } from 'three';
import { faces, type Face } from '../../../electron/platforms/bedrock/blocks/materials';
import type { FaceHighlight } from './faceEditing';

const normals: Record<Face, Vector3> = {
  up: new Vector3(0,1,0), down: new Vector3(0,-1,0),
  north: new Vector3(0,0,-1), south: new Vector3(0,0,1),
  east: new Vector3(1,0,0), west: new Vector3(-1,0,0),
};

export function faceSelection() {
  const ray = new Raycaster();
  const selection = new Group();
  const plane = new PlaneGeometry(15.94,15.94);
  const fill = new MeshBasicMaterial({ color: 0x54bbff, transparent: true, opacity: .13, depthWrite: false });
  const border = new LineBasicMaterial({ color: 0x77d6ff, transparent: true, depthWrite: false });
  const edges = new EdgesGeometry(plane);
  // One set of reusable helpers for the entire viewport, excluded from picking.
  const panels = faces.map(face => {
    const panel = new Mesh(plane,fill);
    const frame = new LineSegments(edges,border);
    panel.renderOrder = 10;
    frame.renderOrder = 11;
    panel.add(frame);
    panel.position.copy(normals[face]).multiplyScalar(8.025);
    panel.position.y += 8;
    panel.quaternion.setFromUnitVectors(normals.south,normals[face]);
    selection.add(panel);
    return { face, panel, frame };
  });
  function highlight(root?: Group, selected?: FaceHighlight) {
    if (!root || !selected) { selection.removeFromParent(); return; }
    if (selection.parent !== root) root.add(selection);
    fill.opacity = selected.dragging ? .25 : .13;
    for (const { face, panel, frame } of panels) {
      panel.visible = selected.group.includes(face);
      frame.visible = selected.dragging || selected.face === face;
    }
  }
  function pick(canvas: HTMLCanvasElement, camera: Camera, root: Group, x: number, y: number) {
    const rect = canvas.getBoundingClientRect();
    if (!rect.width || !rect.height || x < rect.left || y < rect.top || x >= rect.right || y >= rect.bottom) return;
    // Event coordinates and the bounding rect are both in CSS pixels at any DPI.
    ray.setFromCamera(new Vector2((x-rect.left) / rect.width * 2 - 1, 1 - (y-rect.top) / rect.height * 2), camera);
    const hit = ray.intersectObjects(root.children.filter(child => child !== selection),true)[0];
    // Only the built-in cube is pickable. Its local normal remains the material
    // face even after a permutation rotates or scales the block in world space.
    if (hit?.face) return faces.find(key => normals[key].dot(hit.face!.normal) > .999);
  }
  function dispose() {
    selection.removeFromParent();
    for (const resource of [plane,fill,border,edges]) resource.dispose();
  }
  return { highlight, pick, dispose };
}
