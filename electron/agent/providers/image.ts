import { PNG } from 'pngjs';
import { createHash } from 'node:crypto';
import { inflateSync } from 'node:zlib';
import { maxAssetBytes, pngSize, validDimensions } from '../../texture';
import { inputBudget, wireBytesFor } from '../core/budget';
import type { Limits } from '../core/protocol';
import { check, fail, Fault } from '../core/data';

const prefix = 'data:image/png;base64,';
const maxImageChars = 390000;
export const maxPngBytes = Math.floor((maxImageChars - prefix.length) / 4) * 3;

// The API may return a small inline PNG. Discard metadata, paths and external
// references. Bound dimensions before allocating pixels or invoking inflate.
export function picture(url: unknown) {
  check(typeof url !== 'string' || url.length <= maxImageChars, 'too_large');
  check(
    typeof url === 'string' && /^data:image\/png;base64,[a-zA-Z0-9+/]+=*$/.test(url),
    'bad_args'
  );
  const data = Buffer.from(url.slice(prefix.length), 'base64');
  check(data.length >= 33 && data.readUInt32BE(8) === 13 && data.toString('ascii', 12, 16) === 'IHDR', 'bad_args');
  check(data.readUInt32BE(16) <= 1024 && data.readUInt32BE(20) <= 1024 && data[28] === 0, 'too_large');
  for (let pos = 33; pos < data.length; ) {
    check(pos + 12 <= data.length && data.toString('ascii', pos + 4, pos + 8) !== 'IHDR', 'bad_args');
    pos += data.readUInt32BE(pos) + 12;
    check(pos <= data.length, 'bad_args');
  }
  try {
    const png = PNG.sync.read(data);
    const out = prefix + PNG.sync.write(png).toString('base64');
    check(out.length <= maxImageChars, 'too_large');
    return out;
  } catch (error) {
    if (error instanceof Fault) throw error;
    return fail('output_rejected');
  }
}

// One-based image positions are stable throughout a task, including recovery.
// Bytes live only in the encrypted media row and the model request.
export function includeImage(images: string[], source: string) {
  const png = picture(source);
  const existing = images.indexOf(png);
  if (existing >= 0) return existing + 1;
  // Initial attachment count is limited by prepareAttachments; tool previews
  // never append here in a bound editor task.
  return images.push(png);
}

// Transport previews are independent of the original asset and its upload ID.
const frameChars=180000, cacheChars=1250000, cacheCount=10;
export const imageHash=(data:Uint8Array|string)=>createHash('sha256').update(data).digest('hex');
export interface RasterPreview {
  width?:number; height?:number; previewWidth?:number; previewHeight?:number;
  image?:string; previewStatus:'available'|'invalid_image'|'decode_limit'|'model_unsupported';
}
export interface VisualFrame {id:number;image:string;operation?:string}
export interface VisualContext {next:number;revision:number;frames:VisualFrame[];disabled?:boolean;visibleCap?:number}
export function visualContext(images:readonly string[]=[]):VisualContext {
  return {next:images.length,revision:0,frames:images.map((image,i)=>({id:i+1,image}))};
}
export function disableVisuals(state:VisualContext) {
  if(state.disabled)return false;
  state.disabled=true;state.frames=[];state.revision++;return true;
}
export function rasterPixels(width:number,height:number,pixels:Buffer|Uint8Array):RasterPreview {
  if(!validDimensions({width,height})||pixels.byteLength!==width*height*4)return {width,height,previewStatus:'invalid_image'};
  // Nearest-neighbor preserves exact sprite colors and alpha. Only the visual
  // representation is resampled, never the file used by texture_import.
  for(const edge of [768,512,384,256,192,128,96,64]){
    const scale=Math.min(1,edge/Math.max(width,height)),w=Math.max(1,Math.round(width*scale)),h=Math.max(1,Math.round(height*scale));
    const png=new PNG({width:w,height:h});
    if(w===width&&h===height)png.data=Buffer.from(pixels);
    else for(let y=0;y<h;y++)for(let x=0;x<w;x++){
      const src=(Math.min(height-1,Math.floor((y+.5)*height/h))*width+Math.min(width-1,Math.floor((x+.5)*width/w)))*4;
      const dst=(y*w+x)*4;
      png.data[dst]=pixels[src]!;png.data[dst+1]=pixels[src+1]!;png.data[dst+2]=pixels[src+2]!;png.data[dst+3]=pixels[src+3]!;
    }
    const image=prefix+PNG.sync.write(png).toString('base64');
    if(image.length<=frameChars)return {width,height,previewWidth:w,previewHeight:h,image,previewStatus:'available'};
  }
  return {width,height,previewStatus:'decode_limit'};
}
export function pngPreview(raw:Buffer):RasterPreview {
  let size:{width:number;height:number}|undefined;
  try{
    size=pngSize(raw);
    if(!validDimensions(size)||raw.length>maxAssetBytes)return {...size,previewStatus:'decode_limit'};
    // pngjs's interlaced path uses unbounded inflateSync. Preflight the same
    // IDAT stream with a decoded-size ceiling before invoking that decoder.
    const packed:Buffer[]=[];let ended=false;
    for(let pos=33;pos<raw.length;){
      const length=raw.readUInt32BE(pos),end=pos+12+length;
      check(end<=raw.length&&!ended,'invalid_resource');
      const name=raw.toString('ascii',pos+4,pos+8);
      check(name!=='IHDR','invalid_resource');
      if(name==='IDAT')packed.push(raw.subarray(pos+8,end-4));
      if(name==='IEND'){ended=true;break;}
      pos=end;
    }
    check(ended&&packed.length,'invalid_resource');
    if(raw[28]===1)inflateSync(Buffer.concat(packed),{maxOutputLength:(size.width*8+8)*size.height+1024});
    const png=PNG.sync.read(raw);
    return rasterPixels(png.width,png.height,png.data);
  }catch{return {...size,previewStatus:'invalid_image'};}
}
export function inlinePreview(source:unknown):RasterPreview {
  if(typeof source!=='string'||source.length>Math.ceil(maxAssetBytes/3)*4+prefix.length)return {previewStatus:'decode_limit'};
  if(!/^data:image\/png;base64,[a-zA-Z0-9+/]+=*$/.test(source))return {previewStatus:'invalid_image'};
  const bytes=Buffer.from(source.slice(prefix.length),'base64');
  if(prefix+bytes.toString('base64')!==source)return {previewStatus:'invalid_image'};
  return pngPreview(bytes);
}
export function rememberFrame(state:VisualContext,image:string,id?:number,operation?:string) {
  if(state.disabled)return undefined;
  const existing=state.frames.find(f=>f.image===image&&f.operation===operation);
  const ref=id??existing?.id??++state.next;
  state.frames=state.frames.filter(f=>f.id!==ref&&f!==existing);
  state.frames.push({id:ref,image,...(operation?{operation}:{})});state.next=Math.max(state.next,ref);state.revision++;
  while(state.frames.length>cacheCount||state.frames.reduce((n,f)=>n+f.image.length,0)>cacheChars)state.frames.shift();
  return ref;
}
export function previewReceipt(state:VisualContext|undefined,preview:RasterPreview,sourceHash:string,legacy?:string[],fixedId?:number) {
  const {image,...meta}=preview;
  const imageRef='sha256:'+sourceHash;
  if(!image)return {...meta,imageRef};
  if(state?.disabled)return {...meta,imageRef,previewStatus:'model_unsupported' as const};
  const imageIndex=state?rememberFrame(state,image,fixedId):legacy?includeImage(legacy,image):undefined;
  return {...meta,imageRef,...(imageIndex!==undefined?{imageIndex}:{})};
}
export function selectFrames(state:VisualContext,limits:Pick<Limits,'contextTokens'|'inputTokens'|'outputTokens'>) {
  if(state.disabled)return [];
  const budget=inputBudget(limits.contextTokens,limits.inputTokens,limits.outputTokens);
  const count=Math.min(state.visibleCap??6,Math.floor(Math.min(6144,budget*.22)/1024));
  const ceiling=Math.min(390000,Math.floor(wireBytesFor(limits.contextTokens)*.35));
  let chars=0;const result:VisualFrame[]=[];
  for(const frame of [...state.frames].reverse()){
    if(result.length>=count)break;
    if(chars+frame.image.length>ceiling)continue;
    result.push(frame);chars+=frame.image.length;
  }
  return result.sort((a,b)=>a.id-b.id);
}
