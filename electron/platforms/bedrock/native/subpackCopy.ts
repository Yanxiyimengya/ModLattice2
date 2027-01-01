import { read as readField } from '../../../serialization/values';
import type {ProjectInfo} from '../../../api';
import {documentJson,type Catalog} from '../bedrock';
import {conflict,type Change} from '../../../changes';
import {validateDocument} from '../compatibility/write';
import {resourceDecision} from '../compatibility/resources';
import {digest,projectFile,readBytes,readDisk} from '../../../files';
import {failure} from '../../../i18n';
import {maxAssetBytes} from '../../../texture';
import {declarations,folderName,overrideSource,variantRoot} from './subpacks';
import {textureChannels} from './textureLayers';

// Copy exactly one saved RP file to the same relative path. The declaration
// and source are dependencies of the write, even for PNGs outside the atlas.
export async function planOverride(project:ProjectInfo,catalog:Catalog,source:string,folder:string) {
  const rp=catalog.roots.rp;
  const entry=catalog.objects.find(e=>e.path===source);
  if (rp===undefined || catalog.roots.world || !folderName(folder) || !entry || entry.subpack ||
      !source.startsWith(rp) || !overrideSource(source.slice(rp.length)) ||
      !resourceDecision(project,entry.kind).allowed) throw failure('native.subpackEditDenied');
  const relative=source.slice(rp.length);
  const path=variantRoot(rp,folder)+relative;
  if (Object.hasOwn(catalog.imports,path) || catalog.objects.some(e=>e.path.toLowerCase()===path.toLowerCase()))
    throw conflict();
  const manifest=rp+'manifest.json';
  const disk=await readDisk(await projectFile(project.path,manifest));
  const doc=documentJson(manifest,disk.content);
  if (doc.format_version!==2 || !Array.isArray(doc.modules) || !doc.modules.some((m:unknown)=>readField(m,'type')==='resources') ||
      !declarations(doc).some(d=>d.folder_name===folder)) throw failure('native.subpackEditDenied');
  validateDocument('manifest',doc,project);
  const file=await projectFile(project.path,source);
  let data:Buffer;
  if (entry.kind==='texture') {
    data=await readBytes(file,maxAssetBytes);
    textureChannels(relative,data);
  } else {
    const raw=await readDisk(file);
    if (raw.kind!=='text' || entry.hash && entry.hash!==raw.hash) throw conflict();
    validateDocument(entry.kind,documentJson(relative,raw.content),project,undefined,catalog.behaviorEngine,relative);
    data=Buffer.from(raw.content,'utf8');
    if (digest(data)!==raw.hash) throw conflict();
  }
  const reads=new Map([[source,digest(data)],[manifest,disk.hash]]);
  const changes:Change[]=[{file:await projectFile(project.path,path,'plan'),hash:null,data}];
  const verifyInputs=async()=>{
    for (const [name,hash] of reads)
      if (digest(await readBytes(await projectFile(project.path,name),maxAssetBytes))!==hash) throw conflict();
  };
  return {path,manifest,reads,changes,verifyInputs,resource:variantRoot('RP/',folder)+relative};
}
