import {failure} from '../../i18n';
import {createHash} from 'node:crypto';

// Pre-JarJar FML expects @Mod and its metadata in the same archive. Give each
// project a private package, including all descriptors, lambdas and inner classes.
// Edit only constant-pool Utf8 bytes, preserving Java's modified UTF-8 verbatim.
const portable='org/modlattice/portable';
const scripted='org/modlattice/items';
const sizes:Record<number,number>={3:4,4:4,5:8,6:8,7:2,8:2,9:4,10:4,11:4,12:4,15:3,16:2,17:4,18:4,19:2,20:2};
function relocate(bytes:Buffer,prefix:string,ns:string,java:number,index?:number){
  if(bytes.length<10||bytes.readUInt32BE(0)!==0xcafebabe||bytes.readUInt16BE(6)!==java+44)throw failure('native.outputChanged');
  const count=bytes.readUInt16BE(8),parts:Buffer[]=[];
  let pos=10,last=0;
  for(let i=1;i<count;i++){
    const tag=bytes[pos++];
    if(tag===1){
      const size=bytes.readUInt16BE(pos),end=pos+2+size;
      const value=bytes.toString('latin1',pos+2,end);
      const raw=index===undefined?value:value.replaceAll('$Species','$Species'+index).replace(/^Species$/,'Species'+index);
      const changed=raw==='ml_channel_anchor'?'ml'+createHash('sha256').update(ns).digest('hex').slice(0,16)
        :raw.replaceAll('ml_project_anchor',ns).replaceAll(prefix,prefix+'/p_'+ns);
      if(value!==changed){
        const len=Buffer.alloc(2);
        len.writeUInt16BE(changed.length);
        parts.push(bytes.subarray(last,pos),len,Buffer.from(changed,'latin1'));
        last=end;
      }
      pos=end;
    }else{
      if(!sizes[tag])throw failure('native.outputChanged');
      pos+=sizes[tag];
      if(tag===5||tag===6)i++;
    }
    if(pos>bytes.length)throw failure('native.outputChanged');
  }
  return Buffer.concat([...parts,bytes.subarray(last)]);
}
export function legacyClasses(data:Record<string,string>,ns:string,java:number,entities:number){
  const prefix=portable;
  if(!/^[a-z][a-z0-9_]{1,63}$/.test(ns)||!data[prefix+'/ForgeContent.class'])throw failure('native.outputChanged');
  const files:Record<string,Uint8Array>={};
  for(const [name,base64] of Object.entries(data)){
    if(!/^org\/modlattice\/portable\/[\w$]+\.class$/.test(name))throw failure('native.outputChanged');
    const path=name.replace(prefix,prefix+'/p_'+ns),bytes=Buffer.from(base64,'base64');
    if(path.endsWith('$Species.class')){
      // The classic registry identifies an entity by its Java class.
      for(let i=0;i<entities;i++)files[path.replace('$Species','$Species'+i)]=relocate(bytes,prefix,ns,java,i);
    }else files[path]=relocate(bytes,prefix,ns,java);
  }
  return files;
}

export function privateRuntime(files:Record<string,Uint8Array>,ns:string,java:number){
  if(!/^[a-z][a-z0-9_]{1,63}$/.test(ns))throw failure('native.outputChanged');
  for(const [path,body] of Object.entries(files)){
    if(!path.startsWith(scripted+'/')||!path.endsWith('.class'))continue;
    files[path.replace(scripted,scripted+'/p_'+ns)]=relocate(Buffer.from(body),scripted,ns,java);
    delete files[path];
  }
}
