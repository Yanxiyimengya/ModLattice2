import { read, record } from '../../../electron/serialization/values';
import {documentJson} from '../../../electron/platforms/bedrock/bedrock';
import {logicalTexture,spriteInput,textureMatch,type TextureInput} from '../../../electron/platforms/bedrock/native/uiData';
import {uiLibrary} from '../../../electron/platforms/bedrock/native/uiScene';

// A browser-selected folder is scoped to this workbench. Neither the paths nor
// file handles are persisted or forwarded to the agent or project services.
interface LocalTexture {png:File;config?:File}
export type ReferenceTextures=Map<string,LocalTexture>;
export async function referencePack(files:FileList){
  const entries=new Map<string,File>();
  for(const file of files){
    const path=file.webkitRelativePath.split('/').slice(1).join('/');
    if(!/\.(png|json)$/i.test(path)||!path.split('/').every(k=>k&&k!=='.'&&k!=='..')||/[\\:\x00-\x1f]/.test(path))continue;
    if(entries.size>=24000)break;
    entries.set(path,file);
  }
  const result:ReferenceTextures=new Map();
  const pack=entries.has('ui/_ui_defs.json')||[...entries.keys()].some(p=>p.startsWith('textures/ui/'));
  for(const [path,png] of entries){
    if(!/\.png$/i.test(path)||png.size>4*1024*1024||(pack&&!path.startsWith('textures/')))continue;
    const stem=logicalTexture(path);
    result.set(pack?stem:'textures/ui/'+stem,{png,config:entries.get(stem+'.json')});
  }
  const docs=new Map<string,unknown>();
  let bytes=0;
  if(pack)for(const [path,json] of entries){
    if(!/^ui\/.+\.json$/i.test(path)||json.size>2*1024*1024)continue;
    if(docs.size>=512||(bytes+=json.size)>12*1024*1024)break;
    try{docs.set(path,documentJson('RP/'+path,await json.text()))}catch{/* Invalid optional template. */}
  }
  const order=read(docs.get('ui/_ui_defs.json'),'ui_defs');
  const names=Array.isArray(order)?new Set(order):new Set();
  const sorted=[...[...docs.keys()].filter(k=>!names.has(k)),...names];
  const library=uiLibrary(sorted.map(k=>docs.get(k)),record(docs.get('ui/_global_variables.json')));
  return {textures:result,library};
}
export async function localImage(png:File):Promise<string>{
  const header=new DataView(await png.slice(0,24).arrayBuffer());
  if(header.byteLength<24||header.getUint32(0)!==0x89504e47||header.getUint32(4)!==0x0d0a1a0a||
     header.getUint32(12)!==0x49484452||header.getUint32(16)*header.getUint32(20)>4096*1024)throw Error();
  return new Promise((resolve,reject)=>{
    const reader=new FileReader();
    reader.onload=()=>resolve(String(reader.result).replace(/^data:[^;]*;/,'data:image/png;'));
    reader.onerror=()=>reject(reader.error);
    reader.readAsDataURL(png);
  });
}
export async function fillReferenceTextures(data:TextureInput[],keys:string[],reference:ReferenceTextures,
    project:Map<string,unknown>,stale:()=>boolean,config?:(id:string)=>Promise<unknown>){
  let bytes=data.reduce((total,item)=>total+item.image.length,0);
  for(const key of keys.slice(0,64)){
    if(stale())break;
    const logical=logicalTexture(key);
    const match=textureMatch(reference,logical);
    if(!match||textureMatch(project,logical))continue;
    try{
      const image=await localImage(match.png);
      if((bytes+=image.length)>24*1024*1024)break;
      let settings;
      try{settings=await config?.(logical)}catch{/* Keep the image if the draft is invalid. */}
      if(!settings&&match.config&&match.config.size<=256*1024){
        try{settings=documentJson(logical+'.json',await match.config.text())}catch{/* Fall back to the original. */}
      }
      data.push(spriteInput(key,image,settings));
    }catch{/* Surface an invalid or expired file as unresolved. */}
  }
}
