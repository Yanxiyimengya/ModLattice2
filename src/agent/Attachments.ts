import type { Attachment } from '../../electron/agent/protocol';
import {imageSize} from 'image-size';
import {validDimensions} from '../../electron/texture';

// Never follow a resource URI. Only decode the explicitly supplied raster in
// the sandbox, then re-encode pixels as a bounded PNG for the main process.
export async function mcpRaster(source:string){
  const match=/^data:image\/(jpeg|webp|gif);base64,/.exec(source);
  if(!match||source.length>16*1024*1024)return;
  const raw=Uint8Array.from(atob(source.slice(match[0].length)),c=>c.charCodeAt(0));
  const size=imageSize(raw);
  if(!validDimensions(size)||size.type!==(match[1]==='jpeg'?'jpg':match[1]))return;
  const picture=await createImageBitmap(new Blob([raw],{type:'image/'+match[1]}));
  try{return (await raster('preview.png',picture)).image;}
  finally{picture.close();}
}
import { packageFileName, publicName, textLimit, textTypes } from '../../electron/platforms/bedrock/agent/content';

// Decode and resample user-picked rasters in the sandbox. Only bounded PNG
// pixels reach the host, with no original path, metadata or external URL.
async function raster(name: string, source: ImageBitmap | HTMLCanvasElement | HTMLImageElement): Promise<Attachment> {
  const canvas = document.createElement('canvas');
  if (!source.width || !source.height) throw Error();
  for (const bound of [768, 512, 320, 224]) {
    const scale = Math.min(1, bound / Math.max(source.width, source.height));
    canvas.width = Math.max(1, Math.round(source.width * scale));
    canvas.height = Math.max(1, Math.round(source.height * scale));
    canvas.getContext('2d')!.drawImage(source, 0, 0, canvas.width, canvas.height);
    const image = canvas.toDataURL('image/png');
    if (image.length <= 360000) return { image, name };
  }
  throw Error();
}
export async function picked(file: File) {
  if (!publicName(file.name)) throw Error('denied');
  if (file.size > 8 * 1024 * 1024) throw Error('too_large');
  if (/\.(tga|mcstructure)$/i.test(file.name)||packageFileName.test(file.name)) {
    if (!file.size) throw Error('invalid_resource');
    const nativeData=await new Promise<string>((resolve,reject)=>{
      const reader=new FileReader();
      reader.onload=()=>resolve(String(reader.result).split(',')[1]);
      reader.onerror=()=>reject(Error('invalid_resource'));
      reader.readAsDataURL(file);
    });
    return {name:file.name,nativeData};
  }
  // Preserve PNG bytes for the native texture import. The trusted host
  // generates independent bounded previews before any pixels leave the app.
  if (/\.png$/i.test(file.name)) {
    if(file.type&&file.type!=='image/png')throw Error('invalid_resource');
    const image=await new Promise<string>((resolve,reject)=>{
      const reader=new FileReader();
      reader.onload=()=>resolve('data:image/png;base64,'+String(reader.result).split(',')[1]);
      reader.onerror=()=>reject(Error('invalid_resource'));
      reader.readAsDataURL(file);
    });
    return {name:file.name,image};
  }
  if (/\.(jpe?g|webp)$/i.test(file.name)) {
    if (file.type && !['image/png', 'image/jpeg', 'image/webp'].includes(file.type)) throw Error();
    const picture = await createImageBitmap(file);
    try {
      return await raster(file.name, picture);
    } finally {
      picture.close();
    }
  }
  if (!textTypes.test(file.name)) throw Error('unsupported');
  if (file.size > textLimit) throw Error('too_large');
  const text = new TextDecoder('utf-8', { fatal: true,ignoreBOM:/\.json$/i.test(file.name) }).decode(await file.arrayBuffer());
  if (text.includes('\0')) throw Error('invalid_resource');
  return { name: file.name, text };
}
export async function preview(data?: string) {
  if (data?.startsWith('data:image/png;base64,')) {
    const img = new Image();
    img.src = data;
    await img.decode();
    return raster('preview.png', img);
  }
  const canvas = document.querySelector<HTMLCanvasElement>('[data-panel="editor"] .preview canvas');
  if (canvas) return raster('preview.png', canvas);
  throw Error();
}
