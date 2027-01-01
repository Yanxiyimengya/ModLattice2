import { read as readField } from '../../../serialization/values';
import {PNG} from 'pngjs';
import {failure,msg} from '../../../i18n';
import type {PackWarnings} from '../compatibility/report';
import {headerChannels,maxAssetBytes,pngSize,validDimensions} from '../../../texture';
import {isTextureName,textureLayers,layerCandidates} from './renderChecks';
export {headerChannels} from '../../../texture';
import {readTga} from './tga';

export function previewTga(raw:Buffer) {
  const {pixels,width,height,channels}=readTga(raw,true);
  const image=new PNG({width,height});
  image.data=Buffer.from(pixels!.buffer);
  return {width,height,channels,bytes:PNG.sync.write(image)};
}

export function textureChannels(name:string,raw:Uint8Array) {
  if (/\.tga$/i.test(name)) return readTga(raw).channels;
  if (!/\.png$/i.test(name) || raw.length>maxAssetBytes || !validDimensions(pngSize(raw))) throw failure('errors.png');
  // Decode and check CRCs too. A synthetic header alone isn't an image.
  const image=PNG.sync.read(Buffer.from(raw.buffer,raw.byteOffset,raw.byteLength));
  if(raw[25]===3)return image.data.some((v,i)=>i%4===3 && v!==255)?4:3;
  const channels=headerChannels(raw);
  if(!channels)throw failure('errors.png');
  return channels;
}

// Resolve within the exact RP being packaged. Texture Set definitions cannot
// rely on another pack's images or the project's source-asset cache.
export function validateTextureLayers(prefix:string,sets:Map<string,unknown>,files:Record<string,Uint8Array>,warnings:PackWarnings,
  locate?:(relative:string)=>string) {
  const images=new Map<string,number>();
  for (const [relative,body] of sets) {
    const folder=relative.slice(0,relative.lastIndexOf('/')+1);
    for (const [name,allowed] of Object.entries(textureLayers)) {
      const value=readField(body,name);
      if (!isTextureName(value)) continue;
      const path=locate?.(relative)??prefix+relative,field=['minecraft:texture_set',name];
      const stem=folder+value;
      const possible=layerCandidates(relative,value);
      const matches=possible.filter(key=>Object.hasOwn(files,key));
      const reject=(reason:ReturnType<typeof msg>)=>{
        if (!warnings.review) throw failure('errors.file',{path:path+' · '+name,reason});
        warnings.block({path,field,code:'texture',message:reason});
      };
      if (!matches.length) reject(msg('native.textureImage',{file:stem}));
      if (matches.length>1) warnings.add({path,field,code:'reference',message:msg('native.textureChoices')});
      for (const file of matches) {
        let actual=images.get(file);
        if (!actual) {
          try {actual=textureChannels(file,files[file]);}
          catch {reject(msg('native.textureImage',{file:locate?.(file)??file}));continue;}
          images.set(file,actual);
        }
        if ((allowed as readonly number[]).includes(actual)) continue;
        if (name==='metalness_emissive_roughness_subsurface' && actual===3 && /\.tga$/i.test(file)) {
          warnings.add({path,field,code:'native',message:msg('native.mersRGB',{file})});
        } else {
          const reason=msg('native.textureChannels',{file:locate?.(file)??file,actual,allowed:allowed.join(' / ')});
          reject(reason);
        }
      }
    }
  }
}
