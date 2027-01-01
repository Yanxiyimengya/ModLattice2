// Native Bedrock texture imports accept these exact external material formats.
export const externalMaterialFormats=Object.freeze(['png','tga'] as const);

import {pngPreview,rasterPixels,type RasterPreview} from '../../../../agent/providers/image';
import {readTga} from '../../native/tga';
export function materialPreview(bytes:Buffer,extension:string):RasterPreview {
  if(extension.toLowerCase()==='.png')return pngPreview(bytes);
  try{
    const tga=readTga(bytes,true);
    return rasterPixels(tga.width,tga.height,tga.pixels!);
  }catch{return {previewStatus:'invalid_image'};}
}
