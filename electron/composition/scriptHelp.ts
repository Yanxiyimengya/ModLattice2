import { Worker } from 'node:worker_threads';
import { readdir } from 'node:fs/promises';
import path from 'node:path';
import { checkEntry, digest, missing, projectFile, readBytes, safeName, writeDisk } from '../files';
import { failure } from '../i18n';
import {lessonId,lessonLimit,type Lesson,type ManualRequest,type ManualResult,type ReferenceTarget,type ScriptReference} from '../application/scriptHelp';

// Parse the bundled .d.ts files off the main thread and share the last request.
export function referenceReader() {
  let last:{key:string; task:Promise<ScriptReference>}|undefined;
  return (target:ReferenceTarget)=>{
    const key=JSON.stringify(target);
    if(last?.key===key)return last.task;
    const task=new Promise<ScriptReference>((resolve,reject)=>{
      const worker=new Worker(path.join(__dirname,'../platforms/bedrock/language/reference.js'),{workerData:target,execArgv:[]});
      worker.once('message',resolve);
      worker.once('error',reject);
      worker.once('exit',()=>reject(failure('errors.failed')));
    });
    last={key,task};
    void task.catch(()=>{if(last?.task===task)last=undefined;});
    return task;
  };
}

const valid=(id:string)=>lessonId.test(id)&&safeName(id+'.md');
const maxPages=128, maxTotal=4*1024*1024;
const slot='script-docs/';
export function manualStore(userData:string,open:(folder:string)=>Promise<string>,
  bundled=path.resolve(__dirname,'../../docs/script-api')) {
  let queue=Promise.resolve();
  let cache=new Map<string,{revision:string;page:Lesson}>();
  async function request(input:ManualRequest):Promise<ManualResult|null>{
    const {locale}=input;
    const root=path.join(userData,slot,locale);
    if(input.action==='folder'){
      await projectFile(userData,slot+locale+'/page.md',true);
      if(await open(root))throw failure('errors.failed');
      return null;
    }
    const pages=new Map<string,Lesson>(),skipped:string[]=[],nextCache=new Map<string,{revision:string;page:Lesson}>();
    let size=0;
    // User pages shadow the built-in Markdown. No renderer-supplied paths.
    for(const [folder,local] of [[path.join(bundled,locale),false],[root,true]] as const){
      try{
        if(local)await projectFile(userData,slot+locale+'/page.md');
        await checkEntry(folder,true);
      }catch(e){if(missing(e)&&local)continue;throw e;}
      const names=(await readdir(folder)).filter(name=>name.endsWith('.md')).sort();
      for(const name of names){
        const id=name.slice(0,-3),file=path.join(folder,name);
        if(!valid(id)||(!pages.has(id)&&pages.size>=maxPages)){skipped.push(name);continue;}
        try{
          const stat=await checkEntry(file,false);
          if(stat.nlink!==1||stat.size>lessonLimit)throw failure('errors.links');
          // Avoid rereading unchanged content on every polling interval. Manual
          // refresh and saves always compare fresh contents, including the hash.
          const revision=[stat.ino,stat.size,stat.mtimeMs,stat.ctimeMs].join(':');
          const cached=input.action==='load'&&input.stamp?cache.get(file):undefined;
          let page=cached?.revision===revision?cached.page:undefined;
          if(!page){
            const bytes=await readBytes(file,lessonLimit);
            const text=new TextDecoder('utf-8',{fatal:true}).decode(bytes);
            if(!text.trim()||text.includes('\0'))throw failure('errors.contentType');
            page={id,text,local,hash:digest(bytes)};
          }
          const next=size+Buffer.byteLength(page.text)-Buffer.byteLength(pages.get(id)?.text??'');
          if(next>maxTotal)throw failure('errors.contentType');
          size=next;
          pages.set(id,page);
          nextCache.set(file,{revision,page});
        }catch{skipped.push(name);}
      }
    }
    if(input.action==='save'){
      const {id,text,expected}=input;
      const page=pages.get(id);
      const bytes=Buffer.from(text);
      if(!valid(id)||!text.trim()||text.includes('\0')||bytes.length>lessonLimit||
        (!page&&pages.size>=maxPages)||size+bytes.length-Buffer.byteLength(page?.text??'')>maxTotal)
        throw failure('reference.invalid');
      if((page?.hash??null)!==expected||skipped.includes(id+'.md'))throw failure('errors.conflict');
      const file=await projectFile(userData,slot+locale+'/'+id+'.md',true);
      const result=await writeDisk(file,bytes,page?.local?page.hash:null);
      if(result.status!=='saved')throw failure('errors.conflict');
      pages.set(id,{id,text,local:true,hash:result.hash});
    }
    cache=nextCache;
    const lessons=[...pages.values()];
    const stamp=digest(Buffer.from(JSON.stringify([lessons.map(p=>[p.id,p.hash,p.local]),skipped])));
    return input.action==='load'&&stamp===input.stamp?null:{stamp,lessons,skipped};
  }
  return (input:ManualRequest)=>{
    const task=queue.then(()=>request(input));
    queue=task.then(()=>{},()=>{});
    return task;
  };
}
