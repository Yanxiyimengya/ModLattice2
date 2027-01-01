import { object } from '../../../../electron/platforms/bedrock/bedrock';
export type CurveKind = 'linear' | 'catmull_rom' | 'bezier';
export interface Curve { type: CurveKind; nodes: number[] }

export function available(type: CurveKind, length: number) {
  return length >= 2 && length <= 64 &&
    (type === 'linear' || (type === 'bezier' && length === 4) || (type === 'catmull_rom' && length >= 4));
}
export function chart(data: unknown): Curve | undefined {
  if (!object(data) || !Array.isArray(data.nodes) || !data.nodes.every(v => Number.isFinite(v) && Math.abs(v) <= Number.MAX_SAFE_INTEGER)) return;
  const type = data.type === undefined ? 'linear' : data.type;
  if ((type==='linear'||type==='catmull_rom'||type==='bezier') && available(type,data.nodes.length)) return { type, nodes: data.nodes };
}

// Draw a cubic as an SVG path. For Catmull-Rom the first and last nodes
// determine the endpoint derivatives and do not lie on the interpolated line.
export function curvePath(type: CurveKind, heights: number[]) {
  const gap = 100 / (heights.length-1);
  const point = (i: number) => (i*gap) + ' ' + heights[i];
  if (type === 'bezier') return 'M' + point(0) + ' C' + point(1) + ' ' + point(2) + ' ' + point(3);
  if (type === 'linear') return 'M' + heights.map((_,i) => point(i)).join(' L');
  let result = 'M' + point(1);
  for (let i=1; i<heights.length-2; i++) {
    const [a,b,c,d] = heights.slice(i-1,i+3);
    result += ' C' + (i + 1/3) * gap + ' ' + (b + (c-a)/6)
      + ' ' + (i + 2/3) * gap + ' ' + (c - (d-b)/6) + ' ' + point(i+1);
  }
  return result;
}
