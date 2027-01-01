import { failure } from '../../../electron/i18n';
// One mesh per rigid node, in pivot space. Slots only reference names, never paths.
// Numeric arrays are 4-byte aligned so cached packets can be uploaded without copying.
export type Point = [number, number, number];
export type Socket = { name: string; offset: Point; rotation: Point };
export interface Joint {
  name: string;
  parent: number;
  pivot: Point;
  rotation: Point;
  binding?: string;
  locators: Socket[];
}
export interface Part extends Joint {
  vertices: number;
  slots: [string, number][]; // count in indices, consecutive within this node
}
export interface Layout {
  nodes: Part[];
  sprite?: { width: number; height: number; translucent: boolean; edges: number; flat: boolean };
}
const magic = 0x4d4c3201;
export const meshVersion = 'bedrock-rig-4';
export const spriteMeshVersion = 'bedrock-rig-1-sprite-2';
export const blockMeshVersion = 'bedrock-rig-1-world-3';
export function allocate(layout: Layout, size: number) {
  const bytes = new TextEncoder().encode(JSON.stringify(layout));
  const start = 8 + ((bytes.length + 3) & ~3);
  if (start > 2 * 1024 * 1024 || start + size > 48 * 1024 * 1024) throw failure('preview.meshSize');
  const data = new Uint8Array(start + size);
  new Uint32Array(data.buffer, 0, 2).set([magic, bytes.length]);
  data.set(bytes, 8);
  return { data, start };
}
const validated = new WeakMap<Uint8Array, { layout: Layout; start: number }>();
function valid(value: unknown): asserts value {
  if (!value) throw failure('preview.invalidMesh');
}
const vector = (v: Point) => Array.isArray(v) && v.length === 3 && v.every(Number.isFinite);
export function readPacket(data: Uint8Array) {
  const hit = validated.get(data);
  if (hit) return hit;
  valid(data.byteLength >= 12 && data.byteLength <= 48 * 1024 * 1024 && data.byteOffset % 4 === 0);
  const [tag, length] = new Uint32Array(data.buffer, data.byteOffset, 2);
  valid(tag === magic && length <= 2 * 1024 * 1024 && 8 + length <= data.length);
  const layout: Layout = JSON.parse(new TextDecoder().decode(data.subarray(8, 8 + length)));
  const { nodes, sprite } = layout;
  valid(Array.isArray(nodes) && nodes.length > 0 && nodes.length <= 512);
  if (sprite)
    valid([sprite.width, sprite.height].every((v) => Number.isInteger(v) && v > 0 && v <= 4096) && nodes.length === 1);
  const start = 8 + ((length + 3) & ~3);
  let at = start,
    faces = 0;
  for (const [i, node] of nodes.entries()) {
    valid(
      typeof node.name === 'string' &&
        Number.isInteger(node.parent) &&
        node.parent >= -1 &&
        node.parent < i &&
        vector(node.pivot) &&
        vector(node.rotation) &&
        (!node.binding || typeof node.binding === 'string') &&
        Array.isArray(node.locators) &&
        node.locators.every((s) => typeof s.name === 'string' && vector(s.offset) && vector(s.rotation))
    );
    const n = node.vertices;
    valid(Number.isInteger(n) && n >= 0 && n <= 810000 && Array.isArray(node.slots));
    let count = 0;
    for (const [slot, k] of node.slots) {
      valid(typeof slot === 'string' && Number.isInteger(k) && k > 0 && k % 6 === 0);
      count += k;
    }
    valid(at + 32 * n + 4 * count <= data.length);
    const attrs = new Float32Array(data.buffer, data.byteOffset + at, n * 8);
    for (let j = 0; j < attrs.length; j++) valid(Number.isFinite(attrs[j]));
    at += 32 * n;
    const index = new Uint32Array(data.buffer, data.byteOffset + at, count);
    for (let j = 0; j < count; j++) valid(index[j] < n);
    at += 4 * count;
    faces += count;
  }
  valid(faces && at === data.length);
  const packet = { layout, start };
  validated.set(data, packet);
  return packet;
}
