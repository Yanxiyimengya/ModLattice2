import {parentPort} from 'node:worker_threads';
import {unzipSync,zipSync} from 'fflate';
import {readBytes,resources,projectFile,maxProjectEntries,nativePart,digest} from '../../../files';
import {check,type Files} from './level';
import {BedrockWorld} from './bedrock';
import {extract} from './codec';
import type {SceneRequest} from './types';
import {atlas,defaultTextures,hotbarSprites} from './atlas';

const limit=256<<20;
async function load(file:string,archive:boolean){
  let length=0;
  const files:Files=Object.create(null);
  if(archive){
    const seen=new Set<string>();
    const source=await readBytes(file,limit);
    const zip=unzipSync(source,{filter:entry=>{
      const {name,originalSize}=entry;
      if(name.endsWith('/'))return false;
      const key=name.toLowerCase();
      check(!seen.has(key)&&seen.size<maxProjectEntries&&name.split('/').every(nativePart),'world path');
      seen.add(key);length+=originalSize;
      check(length<=limit,'world size (256 MiB)');
      return true;
    }});
    const root=Object.keys(zip).filter(k=>/(^|\/)level\.dat$/.test(k));
    check(root.length===1,'level.dat');
    const prefix=root[0].slice(0,-9);
    for(const [name,buf] of Object.entries(zip)){
      check(name.startsWith(prefix),'world root');
      files[name.slice(prefix.length)]=buf;
    }
  }else{
    const list=async()=> (await resources(file,true)).filter(e=>!e.folder).map(e=>e.path);
    const paths=await list();
    for(const name of paths){
      const buf=await readBytes(await projectFile(file,name),limit-length);
      files[name]=buf;length+=buf.length;
    }
    check(paths.join('\n')===(await list()).join('\n'),'changing world');
    for(const name of paths){
      if(!name.startsWith('db/')&&name!=='level.dat')continue;
      const buf=await readBytes(await projectFile(file,name),limit);
      check(digest(buf)===digest(Buffer.from(files[name])),'changing database');
    }
  }
  return new BedrockWorld(files);
}
let world:BedrockWorld|undefined,texturePath=defaultTextures;
async function run(r:SceneRequest,file:string,version?:string){
  switch(r.type){
    case 'project':case 'folder':case 'archive':{
      const next=await load(file,r.type==='archive');
      const map=next.region();
      world=next;
      return {map};
    }
    case 'region': check(world,'session');return {map:world.region(r.region)};
    case 'copy':{
      check(world&&world.id===r.id,'snapshot');
      const files=world.copy(r.edits);
      return {bytes:zipSync(files,{level:4}),extension:files['manifest.json']?'mctemplate':'mcworld'};
    }
    case 'structure':return {bytes:extract(r.volume),extension:'mcstructure'};
    case 'atlas':return {atlas:await atlas(texturePath,r.names,version)};
    case 'hotbar':return {hotbar:await hotbarSprites()};
    case 'textures':texturePath=file;return {};
    default:throw Error('Unknown scene operation');
  }
}
parentPort?.on('message',async ({seq,r,file,version})=>{
  try{parentPort!.postMessage({seq,result:await run(r,file,version)});}
  catch(e){parentPort!.postMessage({seq,error:e instanceof Error?e.message:String(e)});}
});
