import { failure } from '../../../electron/i18n';
import { allocate, type Point } from './packet';

// Ordinary Bedrock held sprites use the same coverage for caps and walls.
export const spriteMinAlpha = 2;

// Trace both sides of each scanline. Adjacent, equally oriented edges share a
// quad even across colour changes: UVs still span the original row or column.
export function extrude(pixels: Uint8ClampedArray, w: number, h: number) {
  if (![w, h].every((n) => Number.isInteger(n) && n > 0 && n <= 4096) || pixels.length !== w * h * 4)
    throw failure('preview.textureSize');
  const runs: number[] = [];
  let edges = 0,
    translucent = false,
    flat = false;
  function run(side: number, row: number, from: number, to: number) {
    if (runs.length >= 4 * 200000) {
      flat = true;
      runs.length = 0;
    }
    if (!flat) runs.push(side, row, from, to);
  }
  // Each grid line separates the current texel from its upper/left neighbour.
  // +1 starts a top/left wall, -1 a bottom/right wall. A change of sign
  // closes the previous wall even if two pixels touch at a corner.
  const above = new Uint8Array(w + 1);
  const vertical = new Int8Array(w + 1);
  const starts = new Uint16Array(w + 1);
  for (let y = 0; y <= h; y++) {
    let left = 0,
      horizontal = 0,
      from = 0;
    for (let x = 0; x <= w; x++) {
      // The empty last column and row close runs on the canvas boundary.
      const alpha = x < w && y < h ? pixels[4 * (y * w + x) + 3] : 0;
      const solid = alpha >= spriteMinAlpha ? 1 : 0;
      if (solid && alpha < 255) translucent = true;
      const dy = solid - above[x];
      const dx = solid - left;
      above[x] = solid;
      left = solid;
      edges += Math.abs(dy) + Math.abs(dx);
      if (flat) continue;
      if (dy !== horizontal) {
        if (horizontal > 0) run(0, y, from, x);
        if (horizontal < 0) run(1, y - 1, from, x);
        horizontal = dy;
        from = x;
      }
      if (dx !== vertical[x]) {
        if (vertical[x] > 0) run(2, x, starts[x], y);
        if (vertical[x] < 0) run(3, x - 1, starts[x], y);
        vertical[x] = dx;
        starts[x] = y;
      }
    }
  }
  if (!edges) throw failure('preview.transparent');
  const n = 8 + runs.length,
    count = (n / 4) * 6;
  const { data, start } = allocate(
    {
      sprite: { width: w, height: h, translucent, edges, flat },
      nodes: [
        { name: 'icon', pivot: [0, 0, 0], rotation: [0, 0, 0], parent: -1, locators: [], vertices: n, slots: [['*', count]] },
      ],
    },
    32 * n + 4 * count
  );
  const floats = new Float32Array(data.buffer, start, n * 8);
  const indices = new Uint32Array(data.buffer, start + n * 32, count);
  let p = 0,
    i = 0;
  const z = flat ? 0 : Math.max(w, h) / 32;
  function vertex(x: number, y: number, depth: number, normal: Point, u = x, v = y) {
    floats[p * 3] = x;
    floats[p * 3 + 1] = h - y;
    floats[p * 3 + 2] = depth;
    floats.set(normal, n * 3 + p * 3);
    floats[n * 6 + p * 2] = u / w;
    floats[n * 6 + p * 2 + 1] = 1 - v / h;
    p++;
  }
  function quad() {
    indices.set([p, p + 1, p + 2, p, p + 2, p + 3], i);
    i += 6;
  }
  for (const sign of [1, -1]) {
    const a = sign > 0 ? 0 : w,
      b = w - a,
      normal: Point = [0, 0, sign];
    quad();
    vertex(a, 0, z * sign, normal);
    vertex(a, h, z * sign, normal);
    vertex(b, h, z * sign, normal);
    vertex(b, 0, z * sign, normal);
  }
  const normals: Point[] = [
    [0, 1, 0],
    [0, -1, 0],
    [-1, 0, 0],
    [1, 0, 0],
  ];
  if (!flat)
    for (let j = 0; j < runs.length; j += 4) {
      const side = runs[j],
        row = runs[j + 1],
        reverse = side === 0 || side === 3;
      const a = runs[j + (reverse ? 3 : 2)],
        b = runs[j + (reverse ? 2 : 3)];
      const border = row + (side & 1),
        normal = normals[side];
      quad();
      if (side < 2) {
        vertex(a, border, z, normal, a, row + 0.1);
        vertex(a, border, -z, normal, a, row + 0.9);
        vertex(b, border, -z, normal, b, row + 0.9);
        vertex(b, border, z, normal, b, row + 0.1);
      } else {
        vertex(border, a, z, normal, row + 0.1, a);
        vertex(border, a, -z, normal, row + 0.9, a);
        vertex(border, b, -z, normal, row + 0.9, b);
        vertex(border, b, z, normal, row + 0.1, b);
      }
    }
  return data;
}
