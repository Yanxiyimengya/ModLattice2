import { object } from '../../../../electron/platforms/bedrock/bedrock';
import {byte,rgba,nativeColor,type Color} from '../../bedrockColor';
export {rgba,nativeColor,type Color} from '../../bedrockColor';
export type Gradient = Record<string, Color> | Color[];
export interface Stop { id: string; position: number; color: Color; hex: string }
export function stops(gradient: unknown): Stop[] {
  if (!object(gradient) && !Array.isArray(gradient)) return [];
  const entries = Object.entries(gradient);
  if (entries.length < 2 || entries.length > 64) return [];
  const seen = new Set<number>();
  const ordered: Stop[] = [];
  for (const [id,color] of entries) {
    const hex = rgba(color);
    const position = Array.isArray(gradient) ? Number(id) / (entries.length - 1) : Number(id);
    if (!hex || !id.trim() || !Number.isFinite(position) || position < 0 || position > 1 || seen.has(position)) return [];
    seen.add(position);
    ordered.push({ id,position,color,hex });
  }
  return ordered.sort((a,b) => a.position - b.position);
}
export function blend(left: Stop, right: Stop, at: number) {
  const t = left === right ? 0 : (at - left.position) / (right.position - left.position);
  const hex = '#' + [1,3,5,7].map(i => {
    const a = parseInt(left.hex.slice(i,i+2),16), b = parseInt(right.hex.slice(i,i+2),16);
    return byte((a * (1-t) + b * t) / 255);
  }).join('');
  return nativeColor(hex,left.color);
}
