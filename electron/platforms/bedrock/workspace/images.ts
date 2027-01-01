import { PNG } from 'pngjs';
import { readShared, type ResourceRecord } from '../../../kernel';
import { algorithms, maxAssetBytes, pngSize, textureOutput, type Algorithm } from '../../../texture';
import { checkPng, ensure } from '../schema';

function samples(n: number, count: number, method: Algorithm) {
  return Array.from({ length: count }, (_, i) => {
    const coordinate = (i + 0.5) * n / count - 0.5;
    const left = Math.floor(coordinate);
    const t = coordinate - left;
    const clamp = (v: number) => Math.max(0, Math.min(n - 1, v));
    if (method === 'nearest') return [{ index: clamp(Math.round(coordinate)), weight: 1 }];
    const cubic = method === 'bicubic';
    const weights = cubic ? [
      -0.5 * t * (1 - t) ** 2, 1 - 2.5 * t ** 2 + 1.5 * t ** 3,
      0.5 * t + 2 * t ** 2 - 1.5 * t ** 3, -0.5 * t ** 2 * (1 - t)
    ] : [1 - t, t];
    return weights.map((weight, j) => ({ weight, index: clamp(left + j - Number(cubic)) }));
  });
}

// Always resample the immutable original. At unity scale we can keep even the
// original encoder's ancillary chunks, palette, bit depth, filters and CRCs.
export function texture(bytes: Uint8Array, record: ResourceRecord, path: string) {
  const scale = readShared(record, 'texture', 'scale') ?? 1;
  const algorithm = readShared(record, 'texture', 'algorithm') ?? 'nearest';
  const method = algorithms.find(name => name === algorithm);
  ensure(typeof scale === 'number' && method, 'sampling', path);
  if (scale === 1) return bytes;
  ensure(path.toLowerCase().endsWith('.png'), 'sampling', path);
  const size = textureOutput(pngSize(bytes), scale, method, 'stored');
  const source = checkPng(bytes, path);
  const target = new PNG(size);
  const columns = samples(source.width, size.width, method);
  const lines = samples(source.height, size.height, method);
  const pixels = new Uint8ClampedArray(target.data.buffer, target.data.byteOffset, target.data.byteLength);
  for (let y = 0; y < size.height; y++) for (let x = 0; x < size.width; x++) {
    const offset = (y * size.width + x) * 4;
    let alpha = 0, red = 0, green = 0, blue = 0;
    for (const row of lines[y]) for (const col of columns[x]) {
      const i = (row.index * source.width + col.index) * 4;
      const w = row.weight * col.weight * source.data[i + 3];
      red += source.data[i] * w;
      green += source.data[i + 1] * w;
      blue += source.data[i + 2] * w;
      alpha += w;
    }
    pixels[offset + 3] = alpha;
    if (pixels[offset + 3]) {
      pixels[offset] = red / alpha;
      pixels[offset + 1] = green / alpha;
      pixels[offset + 2] = blue / alpha;
    }
  }
  const result = PNG.sync.write(target);
  ensure(result.byteLength <= maxAssetBytes, 'imageSize', path);
  return result;
}
