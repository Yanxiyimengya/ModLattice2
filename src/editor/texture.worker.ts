import { failure, diagnostic } from '../../electron/i18n';
import { maxAssetBytes, type Algorithm, type Dimensions } from '../../electron/texture';

// Pixel-centred bilinear and Catmull-Rom interpolation. Clamp to the image
// edge so a transparent border is never implicitly added to an opaque image.
function axis(input: number, output: number, cubic: boolean) {
  return Array.from({ length: output }, (_, i) => {
    const at = (i + .5) * input / output - .5;
    const left = Math.floor(at);
    const t = at - left, t2 = t * t, t3 = t2 * t;
    const weights = cubic ? [
      -.5*t + t2 - .5*t3, 1 - 2.5*t2 + 1.5*t3, .5*t + 2*t2 - 1.5*t3, -.5*t2 + .5*t3,
    ] : [1 - t, t];
    return weights.map((weight, j) => ({
      weight, index: Math.min(input - 1, Math.max(0, left + j - Number(cubic))),
    }));
  });
}

function interpolate(src: ImageData, dest: ImageData, cubic: boolean) {
  const xs = axis(src.width, dest.width, cubic);
  const ys = axis(src.height, dest.height, cubic);
  // Keep at most four horizontally filtered scanlines, in premultiplied
  // floating-point RGBA. Unpremultiply only after both passes are complete.
  const rows = Array.from({ length: cubic ? 4 : 2 }, () => ({ y: -1, pixels: new Float32Array(dest.width * 4) }));
  const sum = new Float32Array(dest.width * 4);
  for (let y = 0; y < dest.height; y++) {
    sum.fill(0);
    for (const { index, weight } of ys[y]) {
      const row = rows[index % rows.length];
      const pixels = row.pixels;
      if (row.y !== index) {
        row.y = index;
        pixels.fill(0);
        for (let x = 0; x < dest.width; x++) {
          for (const tap of xs[x]) {
            const p = (src.width * index + tap.index) * 4;
            const alpha = tap.weight * src.data[p + 3];
            for (let c = 0; c < 3; c++) pixels[4*x + c] += alpha * src.data[p + c];
            pixels[4*x + 3] += alpha;
          }
        }
      }
      for (let p = 0; p < sum.length; p++) sum[p] += pixels[p] * weight;
    }
    for (let p = 0; p < sum.length; p += 4) {
      const out = y * sum.length + p, alpha = sum[p + 3];
      dest.data[out + 3] = alpha;
      if (dest.data[out + 3]) {
        for (let c = 0; c < 3; c++) dest.data[out + c] = sum[p + c] / alpha;
      }
    }
  }
}

interface Job extends Dimensions { bitmap: ImageBitmap; algorithm: Algorithm }
self.onmessage = async ({ data: { bitmap, width, height, algorithm } }: MessageEvent<Job>) => {
  try {
    const canvas = new OffscreenCanvas(width, height);
    const ctx = canvas.getContext('2d', { willReadFrequently: true })!;
    if (algorithm === 'nearest' || (bitmap.width === width && bitmap.height === height)) {
      ctx.imageSmoothingEnabled = false;
      ctx.drawImage(bitmap, 0, 0, width, height);
    } else {
      canvas.width = bitmap.width;
      canvas.height = bitmap.height;
      ctx.drawImage(bitmap, 0, 0);
      const src = ctx.getImageData(0, 0, bitmap.width, bitmap.height);
      canvas.width = width;
      canvas.height = height;
      const dest = ctx.createImageData(width, height);
      interpolate(src, dest, algorithm === 'bicubic');
      ctx.putImageData(dest, 0, 0);
    }
    const png = await canvas.convertToBlob({ type: 'image/png' });
    if (png.size > maxAssetBytes) throw failure('assets.pngSize');
    self.postMessage({ png });
  } catch (error) {
    self.postMessage({ error: diagnostic(error) });
  } finally { bitmap.close(); }
};
