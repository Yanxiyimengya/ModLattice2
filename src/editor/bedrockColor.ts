export type Color = string | number[];
export const byte = (n: number) => Math.round(n * 255).toString(16).padStart(2,'0');

// Lattice uses CSS #RRGGBBAA. Keep the Bedrock representation at the boundary.
export function rgba(value: unknown) {
  if (typeof value === 'string' && /^#[0-9a-f]{6}([0-9a-f]{2})?$/i.test(value)) {
    return value.length === 7 ? value + 'ff' : '#' + value.slice(3) + value.slice(1,3);
  }
  if (Array.isArray(value) && [3,4].includes(value.length)
    && value.every(v => Number.isFinite(v) && v >= 0 && v <= 1))
    return '#' + value.map(byte).join('') + (value.length === 3 ? 'ff' : '');
}
export function nativeColor(hex: string, before: Color): Color {
  const opaque = hex.slice(7).toLowerCase() === 'ff';
  if (typeof before === 'string') return before.length === 7 && opaque ? hex.slice(0,7) : '#' + hex.slice(7) + hex.slice(1,7);
  const channels = [1,3,5,7].map((i,j) => {
    const channel = hex.slice(i,i+2);
    if (before[j] !== undefined && byte(before[j]) === channel.toLowerCase()) return before[j];
    return Number((parseInt(channel,16) / 255).toFixed(6));
  });
  if (before.length === 3 && opaque) channels.pop();
  return channels;
}
