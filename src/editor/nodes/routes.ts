import { bounds } from './geometry';
import type { Box, GraphEdge, GraphNode, GraphPort, Point, Rect } from './types';

export function portsFor(nodes: GraphNode[], edges: GraphEdge[]) {
  const from = new Set(edges.map(e => e.from)), to = new Set(edges.map(e => e.to));
  return new Map(nodes.map(n => {
    const ports: GraphPort[] = [];
    if (to.has(n.id)) ports.push({id: 'in', side: 'in'});
    if (from.has(n.id)) ports.push({id: 'out', side: 'out'});
    return [n.id, n.ports ?? ports];
  }));
}
export function anchor(node: Box, port: GraphPort): Point {
  return { x: node.x + (port.side === 'in' ? 0 : node.w), y: node.y + (port.y ?? node.h / 2) };
}
export function curve(a: Point, b: Point) {
  const dx = Math.max(24, Math.abs(b.x - a.x) * .48);
  return `M${a.x},${a.y} C${a.x+dx},${a.y} ${b.x-dx},${b.y} ${b.x},${b.y}`;
}
export interface Route<E extends GraphEdge = GraphEdge> extends Rect {
  edge: E;
  d: string;
  label: Point;
}

// Group equal endpoints without changing native priority. Parallel, backwards
// and self edges get separate lanes. The SVG hit stroke follows this same path.
export function routeEdges<E extends GraphEdge>(nodes: Box[], edges: E[], ports: Map<string,GraphPort[]>): Route<E>[] {
  const byId = new Map(nodes.map(n => [n.id,n]));
  const byX = [...nodes].sort((a,b) => a.x - b.x);
  const maxW = nodes.reduce((w,n) => Math.max(w,n.w), 0);
  const used = new Map<string,number>(), lanes = new Map<number,number>();
  const routes: Route<E>[] = [];
  for (const edge of edges) {
    const from = byId.get(edge.from), to = byId.get(edge.to);
    const out = ports.get(edge.from)?.find(p => p.side === 'out' && p.id === (edge.out ?? 'out'));
    const input = ports.get(edge.to)?.find(p => p.side === 'in' && p.id === (edge.input ?? 'in'));
    if (!from || !to || !out || !input) continue;
    const a = anchor(from,out), b = anchor(to,input);
    const pair = JSON.stringify([from.id,out.id,to.id,input.id]);
    const parallel = used.get(pair) ?? 0;
    used.set(pair,parallel+1);
    const extent = bounds([from,to]);
    let high = extent.y, low = extent.y + extent.h;
    let clear = b.x - a.x >= 36 && !parallel;
    // Restrict obstacle checks to columns crossed by this edge.
    let lo = 0, hi = byX.length;
    while (lo < hi) {
      const mid = (lo + hi) >>> 1;
      if (byX[mid].x < extent.x - maxW) lo = mid + 1;
      else hi = mid;
    }
    for (let i = lo; i < byX.length && byX[i].x < extent.x + extent.w; i++) {
      const n = byX[i];
      if (n === from || n === to || n.x + n.w <= extent.x || n.y > extent.y + extent.h || n.y + n.h < extent.y) continue;
      if (n.x < b.x && n.x + n.w > a.x && n.y <= Math.max(a.y,b.y) && n.y + n.h >= Math.min(a.y,b.y)) clear = false;
      high = Math.min(high,n.y);
      low = Math.max(low,n.y+n.h);
    }
    let d = curve(a,b);
    let label = { x: (a.x + b.x)/2, y: (a.y + b.y)/2 - 9 };
    let rect = extent;
    if (!clear) {
      const above = from === to || a.x < b.x;
      const gap = Math.max(to.y - from.y - from.h, from.y - to.y - to.h);
      const between = gap > 50 && gap <= 120;
      const base = between ? Math.max(from.y,to.y) - gap / 2 : above ? high - 24 : low + 24;
      const band = Math.round(base / 16);
      const count = lanes.get(band) ?? 0;
      lanes.set(band,count+1);
      const y = base + (between ? (count % 3 - 1) * 9 : (above ? -1 : 1) * (count % 6) * 11);
      const offset = 18 + (count % 4) * 5;
      const x1 = a.x + offset, x2 = b.x - offset;
      const sign = Math.sign(x2 - x1), dy1 = Math.sign(y - a.y), dy2 = Math.sign(b.y - y);
      const r = Math.min(14, Math.abs(y-a.y)/2, Math.abs(y-b.y)/2, Math.abs(x2-x1)/2);
      d = `M${a.x},${a.y} Q${x1},${a.y} ${x1},${a.y+dy1*r} V${y-dy1*r} Q${x1},${y} ${x1+sign*r},${y} ` +
        `H${x2-sign*r} Q${x2},${y} ${x2},${y+dy2*r} V${b.y-dy2*r} Q${x2},${b.y} ${b.x},${b.y}`;
      label = { x: (x1 + x2)/2, y: y - 9 };
      rect = bounds([extent, { x: Math.min(x1,x2), y: y - 14, w: Math.abs(x1-x2), h: 14 }]);
    }
    routes.push({edge, d, label, ...rect});
  }
  return routes;
}
