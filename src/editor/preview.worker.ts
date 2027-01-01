import { failure, diagnostic } from '../../electron/i18n';
import { pngSize, validDimensions } from '../../electron/texture';
import { extrude } from './renderer/extrude';
import { modelNodes, pack } from './renderer/model';
import { renderIcon, type IconScene } from './renderer/icon';

export type PreviewJob = {
  type: 'mesh' | 'thumb' | 'preview';
  model: boolean;
  id: string;
  source: string;
  meshImage?:string;
  edge?: number;
  block?: boolean;
  scene?: IconScene;
};

function decode(source: string, texture = false) {
  const binary = atob(source.slice(source.indexOf(',') + 1));
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < bytes.length; i++) bytes[i] = binary.charCodeAt(i);
  if (!validDimensions(pngSize(bytes))) throw failure('preview.oversize');
  // WebGL ignores UNPACK_FLIP_Y_WEBGL for ImageBitmap. Flip exactly once.
  return createImageBitmap(
    new Blob([bytes], { type: 'image/png' }),
    texture ? { imageOrientation: 'flipY', premultiplyAlpha: 'none' } : {}
  );
}

async function raster(url:string) {
  const bitmap=await decode(url);
  const canvas=new OffscreenCanvas(bitmap.width,bitmap.height);
  try {
    const ctx=canvas.getContext('2d')!;
    ctx.drawImage(bitmap,0,0);
    return ctx.getImageData(0,0,bitmap.width,bitmap.height);
  } finally {bitmap.close();canvas.width=canvas.height=0;}
}
async function generate({ type, source, model, id, edge = 32, block, scene,meshImage }: PreviewJob) {
  if (model) {
    const packet = pack(modelNodes(source, id, block, meshImage?await raster(meshImage):undefined));
    if (type === 'mesh') return packet;
    const blob = await renderIcon(packet, scene!, edge, (url) => decode(url, true));
    return new Uint8Array(await blob.arrayBuffer());
  }
  const bitmap = await decode(source);
  const { width, height } = bitmap;
  const scale =
    type === 'mesh'
      ? 1
      : (type === 'thumb' ? edge : Math.min(edge, Math.max(width, height))) / Math.max(width, height);
  const w = Math.max(1, Math.round(width * scale)),
    h = Math.max(1, Math.round(height * scale));
  const canvas = new OffscreenCanvas(type === 'thumb' ? edge : w, type === 'thumb' ? edge : h);
  try {
    const ctx = canvas.getContext('2d')!;
    ctx.imageSmoothingEnabled = false;
    ctx.drawImage(bitmap, Math.floor((canvas.width - w) / 2), Math.floor((canvas.height - h) / 2), w, h);
    if (type === 'mesh') return extrude(ctx.getImageData(0, 0, width, height).data, width, height);
    return new Uint8Array(await (await canvas.convertToBlob()).arrayBuffer());
  } finally {
    bitmap.close();
    canvas.width = canvas.height = 0;
  }
}

self.onmessage = async ({ data }) => {
  try {
    const result = await generate(data);
    self.postMessage({ result }, { transfer: [result.buffer] });
  } catch (e) {
    self.postMessage({ error: diagnostic(e) });
  }
};
