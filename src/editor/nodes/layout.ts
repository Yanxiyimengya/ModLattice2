import { bounds, finite, intersects, snap } from './geometry';
import type { Arrangement, Box, GraphEdge, GraphNode, Point, Positions, Rect } from './types';

// Multi-source BFS. A component made entirely of cycles starts at its first
// node. Explicit depths from an assembly report take precedence when supplied.
function levels(nodes: GraphNode[], edges: GraphEdge[]) {
  const links = new Map(nodes.map(n => [n.id, [] as string[]]));
  const targets = new Set<string>();
  for (const {from, to} of edges) {
    if (from === to || !links.has(from) || !links.has(to)) continue;
    targets.add(to);
    links.get(from)!.push(to);
  }
  const depth = new Map<string, number>();
  function visit(queue: string[]) {
    for (const id of queue) depth.set(id, 0);
    for (const id of queue) {
      for (const next of links.get(id)!) if (!depth.has(next)) {
        depth.set(next, depth.get(id)! + 1);
        queue.push(next);
      }
    }
  }
  visit(nodes.filter(n => !targets.has(n.id)).map(n => n.id));
  for (const n of nodes) if (!depth.has(n.id)) visit([n.id]);
  return depth;
}

function layers<T extends GraphNode>(nodes: T[], edges: GraphEdge[], origin?: Point) {
  const columns = new Map<number, T[]>(), depths = levels(nodes, edges);
  for (const n of nodes) {
    const depth = n.depth ?? depths.get(n.id)!;
    if (!columns.has(depth)) columns.set(depth, []);
    columns.get(depth)!.push(n);
  }
  const gap = 42;
  const positions = new Map<string, Point>();
  let x = origin?.x ?? 0;
  for (const d of [...columns.keys()].sort((a,b) => a - b)) {
    const col = columns.get(d)!;
    let y = -(col.reduce((sum,n) => sum + n.h + gap, 0) - gap) / 2;
    let width = 0;
    for (const n of col) {
      positions.set(n.id, {x, y});
      y += n.h + gap;
      width = Math.max(width, n.w);
    }
    x += width + 84;
  }
  const result = nodes.map(n => ({...n, ...positions.get(n.id)!}));
  if (origin) {
    const dy = origin.y - bounds(result).y;
    for (const n of result) n.y += dy;
  }
  return result;
}

export function layout<T extends GraphNode>(nodes: T[], edges: GraphEdge[], saved?: Positions, tiled = false): (T & Point)[] {
  const step = nodes.reduce((s,n) => Math.max(s, n.h + 86), 182);
  const width = nodes.reduce((s,n) => Math.max(s, n.w + 70), 0);
  const boxes = tiled ? nodes.map((n,i) => ({...n, x: i % 3 * width, y: Math.floor(i / 3) * step})) : layers(nodes, edges);
  for (const n of boxes) {
    const p = saved?.[n.id];
    if (finite(p)) { n.x = p.x; n.y = p.y; }
  }
  return boxes;
}
export function positions(nodes: Box[]): Positions {
  return Object.fromEntries(nodes.map(({id, x, y}) => [id, {x,y}]));
}
export function arrange(nodes: Box[], edges: GraphEdge[], mode: Arrangement): Positions {
  const area = bounds(nodes);
  if (mode === 'layers') return positions(layers(nodes, edges, area));
  const horizontal = mode === 'row' || mode === 'spaceX';
  const axis = horizontal ? 'x' : 'y', size = horizontal ? 'w' : 'h';
  const ordered = [...nodes].sort((a,b) => a[axis] - b[axis]);
  const gap = (area[size] - nodes.reduce((s,n) => s + n[size], 0)) / Math.max(1, nodes.length - 1);
  let offset = area[axis];
  return Object.fromEntries(ordered.map(n => {
    let {x,y} = n;
    switch (mode) {
      case 'left': x = area.x; break;
      case 'centerX': x = area.x + (area.w - n.w) / 2; break;
      case 'right': x = area.x + area.w - n.w; break;
      case 'top': y = area.y; break;
      case 'centerY': y = area.y + (area.h - n.h) / 2; break;
      case 'bottom': y = area.y + area.h - n.h; break;
      case 'row': x = offset; y = area.y; break;
      case 'column': x = area.x; y = offset; break;
      case 'spaceX': x = offset; break;
      case 'spaceY': y = offset; break;
    }
    offset += n[size] + (mode === 'row' ? 84 : mode === 'column' ? 42 : Math.max(0, gap));
    return [n.id, {x,y}];
  }));
}

export function insertion(boxes: Box[], w: number, h: number, area: Rect, step: number, near?: Point) {
  const stride = boxes.reduce((s,n) => Math.max(s, n.h + 86), 182);
  const available = (x: number, y: number) => !boxes.some(n =>
    intersects(n, {x: x - 18, y: y - 14, w: w + 36, h: h + 28}));
  if (near) {
    const x = snap(Math.max(area.x + 14, Math.min(near.x - 18, area.x + area.w - w - 18)), step);
    const y = snap(Math.max(area.y + 14, Math.min(near.y - 17, area.y + area.h - h - 14)), step);
    if (available(x,y)) return {x,y};
  }
  for (let i = 0; ; i++) {
    const x = snap((i % 3) * (w + 70), step), y = snap(Math.floor(i / 3) * stride, step);
    if (available(x,y)) return {x,y};
  }
}
