import type { Box, Camera, GraphOptions, Point, Positions, Rect } from './types';

export const minZoom = .025, maxZoom = 3;
export function options(value?: GraphOptions): GraphOptions {
  const grid = value?.grid;
  return { grid: grid === 'off' || grid === 'lines' ? grid : 'dots',
    step: value && Number.isFinite(value.step) ? Math.max(4, Math.min(128, Math.round(value.step))) : 16,
    snap: value?.snap === true, minimap: value?.minimap };
}
export function finite(p?: Point): p is Point {
  return !!p && Number.isFinite(p.x) && Number.isFinite(p.y);
}
export function bounds(boxes: Rect[]): Rect {
  let x = Infinity, y = Infinity, right = -Infinity, bottom = -Infinity;
  for (const box of boxes) {
    x = Math.min(x, box.x);
    y = Math.min(y, box.y);
    right = Math.max(right, box.x + box.w);
    bottom = Math.max(bottom, box.y + box.h);
  }
  return boxes.length ? { x, y, w: right - x, h: bottom - y } : { x: 0, y: 0, w: 0, h: 0 };
}
export const contains = (a: Rect, p: Point) => p.x >= a.x && p.y >= a.y && p.x <= a.x + a.w && p.y <= a.y + a.h;
export const intersects = (a: Rect, b: Rect) =>
  b.x <= a.x + a.w && b.x + b.w >= a.x && b.y <= a.y + a.h && b.y + b.h >= a.y;
export const world = (v: Camera, p: Point) => ({ x: (p.x - v.x) / v.scale, y: (p.y - v.y) / v.scale });
export const project = (v: Camera, p: Point) => ({ x: p.x * v.scale + v.x, y: p.y * v.scale + v.y });
export function viewport(v: Camera): Rect {
  return { ...world(v, {x: 0, y: 0}), w: (v.width ?? 0) / v.scale, h: (v.height ?? 0) / v.scale };
}
export function zoomAt(v: Camera, anchor: Point, factor: number) {
  const p = world(v, anchor);
  const scale = Math.min(maxZoom, Math.max(Math.min(v.scale,minZoom), v.scale * factor));
  return { scale, x: anchor.x - p.x * scale, y: anchor.y - p.y * scale, fitted: false };
}
export function fit(area: Rect, box: Rect, max = 1): Camera {
  // Fit is allowed to go below the manual zoom floor for very large graphs.
  const scale = Math.min(max, Math.max(1, area.w) / Math.max(1, box.w), Math.max(1, area.h) / Math.max(1, box.h));
  return { scale, x: area.x + area.w / 2 - (box.x + box.w / 2) * scale,
    y: area.y + area.h / 2 - (box.y + box.h / 2) * scale };
}
export const mapWidth = (width: number, height: number) =>
  height < 260 ? 100 : Math.max(88,Math.min(width * .26,160));

export function fitGraph(width: number, height: number, rect: Rect, focus: boolean, minimap: boolean) {
  const margin = Math.min(26, height * .11, width * .1);
  const area = {x:margin, y:margin, w:width-2*margin, h:height-2*margin};
  const max = focus ? 1.25 : 1;
  const next = fit(area, rect, max);
  if (!minimap) return next;
  // Reserve space only if the projected graph would touch the minimap.
  const map = mapWidth(width,height);
  if ((height - rect.h*next.scale)/2 >= map*.6+12 || (width - rect.w*next.scale)/2 >= map+12) return next;
  const below = fit({...area, h:area.h-map*.6}, rect, max);
  const beside = fit({...area, w:area.w-map}, rect, max);
  return below.scale > beside.scale ? below : beside;
}
export const snap = (n: number, step: number) => step ? Math.round(n / step) * step : n;
export function moveGroup(nodes: Box[], anchor: Box, delta: Point, step: number): Positions {
  // Only snap the grabbed node. A previously free-form group keeps its offsets.
  const dx = snap(anchor.x + delta.x, step) - anchor.x;
  const dy = snap(anchor.y + delta.y, step) - anchor.y;
  return Object.fromEntries(nodes.map(n => [n.id, { x: n.x + dx, y: n.y + dy }]));
}
export function gridStyle(v: Camera, settings: GraphOptions) {
  let pitch = settings.step * v.scale;
  // At low zoom draw major lines at integral multiples of the world grid.
  while (pitch > 0 && pitch < 10) pitch *= 2;
  const offset = settings.grid === 'dots' ? pitch / 2 : .5;
  return { backgroundSize: pitch + 'px ' + pitch + 'px',
    backgroundPosition: (v.x - offset) + 'px ' + (v.y - offset) + 'px' };
}
