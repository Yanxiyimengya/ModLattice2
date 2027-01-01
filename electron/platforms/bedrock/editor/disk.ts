import type { DiskFile } from '../../../api';
import { digest, readBytes, readDisk as readCommon } from '../../../files';
import { maxAssetBytes } from '../../../texture';
import { previewTga } from '../native/textureLayers';
import { readStructure, updateStructure } from '../native/structure';
import { structurePath, structureBytes, type StructureView } from '../native/structureView';

export async function readDisk(file:string):Promise<DiskFile> {
  if(structurePath(file)) {
    const data=await readBytes(file,structureBytes);
    return {bytes:data.length,hash:digest(data),kind:'text',content:readStructure(data).text};
  }
  if(/\.tga$/i.test(file)) {
    const data=await readBytes(file,maxAssetBytes);
    const {width,height,channels,bytes}=previewTga(data);
    return {bytes:data.length,hash:digest(data),kind:'png',dimensions:{width,height},sourceChannels:channels,
      content:'data:image/png;base64,'+bytes.toString('base64')};
  }
  return readCommon(file);
}

export async function structureChange(file:string,hash:string,view:StructureView,rules?:import('../world/stateRules').StateContext) {
  const raw=await readBytes(file,structureBytes);
  return digest(raw)===hash ? updateStructure(raw,view,rules) : undefined;
}
