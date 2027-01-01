// Default Java 26.3 sprite size histograms, including missingno and trim
// permutations. No atlas pixels or game names are required. Bedrock images
// have no Java sprite ID. Place one virtual sprite last among equal sizes.
const items = [
  [32, 32, 7],
  [16, 16, 889],
];
const blocks = [
  [64, 64, 1],
  [64, 32, 3],
  [32, 32, 48],
  [32, 16, 2],
  [16, 16, 1256],
];
type Slot = { x: number; y: number; width: number; height: number };
type Rect = [number, number, number, number];
const cached = new Map<string, Rect>();
const power = (n: number) => 2 ** Math.ceil(Math.log2(n));

// Reproduce the padded power-of-two layout with a flat list of available
// rectangles. Only the extra sprite's bounds survive, in top-left UV space.
export function atlasRect(block: boolean, width: number, height: number): Rect {
  const key = [block, width, height].join(':');
  const known = cached.get(key);
  if (known) return known;
  const pad = block ? Math.min(16, width & -width, height & -height) : 1;
  const align = (n: number) => (Math.ceil(n / pad) + 2) * pad;
  const groups = [...(block ? blocks : items), [width, height, 1]]
    .map(([w, h, count], i, all) => ({ w: align(w), h: align(h), count, target: i === all.length - 1 }))
    .sort((a, b) => b.h - a.h || b.w - a.w);
  const free: Slot[] = [];
  let right = 0,
    bottom = 0,
    u = 0,
    v = 0;
  for (const { w, h, count, target } of groups) {
    for (let i = 0; i < count; i++) {
      let index = free.findIndex((slot) => slot.width >= w && slot.height >= h);
      if (index < 0) {
        index = free.length;
        if (right <= bottom || w > right) {
          bottom ||= power(h);
          const next = power(right + w);
          free.push({ x: right, y: 0, width: next - right, height: bottom });
          right = next;
        } else {
          const next = power(bottom + h);
          free.push({ x: 0, y: bottom, width: right, height: next - bottom });
          bottom = next;
        }
      }
      const { x, y, width: a, height: b } = free[index];
      if (target) {
        u = x + pad;
        v = y + pad;
      }
      const rest: Slot[] = [];
      const across = a > b;
      if (b > h) rest.push({ x, y: y + h, width: across ? a : w, height: b - h });
      if (a > w) {
        const column = { x: x + w, y, width: a - w, height: across ? h : b };
        if (across) rest.unshift(column);
        else rest.push(column);
      }
      free.splice(index, 1, ...rest);
    }
  }
  const rect: Rect = [u / right, v / bottom, width / right, height / bottom];
  if (cached.size >= 128) cached.clear();
  cached.set(key, rect);
  return rect;
}
