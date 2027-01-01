import type {Sprite} from '../../../electron/design2d/scene';
import type {PaintJob,TextureInput} from '../../../electron/platforms/bedrock/native/uiData';
import {renderBitmap} from '../design2d/paint';

export async function decodeSprites(inputs:TextureInput[],current:()=>boolean=()=>true){
  const images=new Map<string,Sprite>();
  let pixels=0;
  for(const {key,image,...settings} of inputs){
    if(!current()||pixels>=24*1024*1024)break;
    if(!image.startsWith('data:image/png;base64,'))continue;
    const img=new Image();
    img.src=image;
    try{
      await img.decode();
      const width=img.naturalWidth,height=img.naturalHeight;
      pixels+=width*height;
      images.set(key,{source:img,width,height,...settings});
    }catch{/* Canvas displays an unresolved asset explicitly. */}
  }
  return images;
}
export async function uiBitmap(job:PaintJob){
  const images=await decodeSprites(job.textures);
  for(let scale=Math.min(2,900/Math.max(job.width,job.height));scale>=.08;scale*=.65){
    const url=renderBitmap(job.width,job.height,job.layers,images,scale,'#29333e').toDataURL('image/png');
    if(url.length<300000)return url;
  }
  throw Error();
}
