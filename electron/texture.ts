import { failure } from './i18n';
// Shared by the inspector, browser image decoder and native write checks.
export interface Dimensions { width: number; height: number }
export const algorithms = ['nearest', 'bilinear', 'bicubic'] as const;
export type Algorithm = typeof algorithms[number];
export const textureDefaults = { scale: 1, algorithm: 'nearest' } as const;
export const minScale = 0.1;
export const maxScale = 4;
// Older projects can contain larger factors. Only reading a saved rule or
// restoring its exact missing output may use the old range.
const storedMaxScale = 10;
export const maxEdge = 4096;
export const maxAssetBytes = 16 * 1024 * 1024;

// Extensionless material and atlas references are relative to a pack. Keep
// explicit suffixes exact. When both files exist the caller can flag ambiguity.
export function textureFile(value:string,has?:(file:string)=>boolean) {
  if (/\.(png|tga)$/i.test(value)) return value;
  return has && !has(value+'.png') && has(value+'.tga') ? value+'.tga' : value+'.png';
}

export function pngSize(data: Uint8Array): Dimensions {
  const header = new DataView(data.buffer, data.byteOffset, data.byteLength);
  if (data.length < 33 || header.getUint32(0) !== 0x89504e47 || header.getUint32(4) !== 0x0d0a1a0a
    || header.getUint32(8) !== 13 || header.getUint32(12) !== 0x49484452) throw failure('errors.png');
  return { width: header.getUint32(16), height: header.getUint32(20) };
}

export function validDimensions(size?: unknown): size is Dimensions {
  return !!size && typeof size === 'object' && 'width' in size && 'height' in size &&
    [size.width,size.height].every(n => typeof n === 'number' && Number.isInteger(n) && n > 0 && n <= maxEdge);
}

export function scaledSize(original: Dimensions, scale: number): Dimensions {
  // Decimal factors such as 1.005 can land just below the half-pixel boundary.
  const pixels = (n: number) => Math.max(1, Math.round(n * scale + Number.EPSILON * n * scale));
  return { width: pixels(original.width), height: pixels(original.height) };
}

export function textureOutput(original: Dimensions, scale: number, algorithm: Algorithm, mode: 'import' | 'stored' = 'import') {
  const limit = mode === 'stored' ? storedMaxScale : maxScale;
  if (!Number.isFinite(scale) || scale < minScale || scale > limit || !algorithms.includes(algorithm)) {
    throw failure('errors.sampling');
  }
  if (!validDimensions(original)) throw failure('errors.sourceSize', { maxEdge });
  const size = scaledSize(original, scale);
  if (!validDimensions(size)) throw failure('errors.outputSize', { maxEdge });
  return size;
}

// Indexed PNGs need decoded pixels to determine whether the palette actually uses alpha.
export function headerChannels(bytes:Uint8Array) {
  switch(bytes[25]){
    case 0:return 1;
    case 2:return 3;
    case 4:return 2;
    case 6:return 4;
  }
}
