import {readFile,rename,stat,unlink,writeFile,mkdir} from 'node:fs/promises';
import {dirname,join} from 'node:path';
import {randomUUID} from 'node:crypto';
import {capabilities,routeFor,type Match,type Vendor} from './controls';

// Public metadata only. No settings, credentials, user URLs or model names are sent.
// The network and disk formats are untrusted. Only normalized scalar capabilities
// leave this module. In particular, never consume remote SDKs, headers or options.
const url='https://models.dev/experimental/v2.0/api.json';
const maxBytes=32*1024*1024, day=86400000;
const record=(x:unknown):x is Record<string,unknown>=>!!x&&typeof x==='object'&&!Array.isArray(x);
type Entry={source:string;model:Record<string,unknown>};
const validId=/^[\w./:-]{1,128}$/;
function base(url:string){
  const u=new URL(url);
  return {host:u.hostname,path:u.pathname.replace(/\/(chat\/completions|responses|messages)\/?$/,'').replace(/\/$/,''),
    protocol:u.protocol,port:u.port};
}
function rank(a:ReturnType<typeof base>,b:ReturnType<typeof base>){
  if(a.protocol!==b.protocol||a.port!==b.port)return 0;
  if(a.host===b.host){
    if(a.path===b.path)return 3;
    if(a.path.replace(/\/v1$/,'')===b.path.replace(/\/v1$/,''))return 2;
  }
  // Workspace subdomains sometimes differ from the public hostname. Require
  // a shared domain, identical nontrivial deployment path and unambiguous match.
  const suffix=b.host.split('.').slice(-2).join('.');
  return a.path===b.path&&a.path.length>4&&suffix.length>6&&a.host.endsWith('.'+suffix)?1:0;
}

export class CatalogIndex {
  private models=new Map<string,Entry[]>();
  private matches=new Map<string,Match|null>();
  constructor(data:unknown){
    if(!record(data))throw Error('invalid catalog');
    for(const [source,p] of Object.entries(data)){
      if(!validId.test(source)||!record(p)||!record(p.models))continue;
      for(const [id,model] of Object.entries(p.models)){
        if(!validId.test(id)||!record(model)||model.type!=='chat'||!record(model.api))continue;
        const key=id.toLowerCase(),list=this.models.get(key)??[];
        list.push({source,model});this.models.set(key,list);
      }
    }
    if(!this.models.size)throw Error('empty catalog');
  }
  lookup(vendor:Vendor,endpoint:string,modelId:string):Match|undefined{
    const key=JSON.stringify([vendor,endpoint,modelId]);
    if(this.matches.has(key))return this.matches.get(key)??undefined;
    let target;
    try{target=base(endpoint);}catch{return;}
    let best=0,match:Match|undefined;
    for(const {model,source} of this.models.get(modelId.toLowerCase())??[]){
      const route=record(model.api)&&model.api[routeFor(vendor)];
      if(!record(route)||typeof route.base_url!=='string')continue;
      let score;
      try{score=rank(target,base(route.base_url));}catch{continue;}
      if(score===0||score<best)continue;
      if(score===best){
        // Several regions can advertise the same model on different hosts.
        // Accept only identical controls and limits, never pick by JSON order.
        if(match){
          const {source:_,...prior}=match;
          match=JSON.stringify(prior)===JSON.stringify(capabilities(model,vendor))
            ?{source:'models.dev',...prior}:undefined;
        }
        continue;
      }
      best=score;
      match={source,...capabilities(model,vendor)};
    }
    if(this.matches.size>8192)this.matches.clear();
    this.matches.set(key,match??null);
    return match;
  }
}

export interface CatalogStatus {updated?:number;offline?:boolean}
export class ModelCatalog {
  private file:string;
  private loaded=false;
  private pending?:Promise<void>;
  private retry=0;
  private etag?:string;
  private index?:CatalogIndex;
  status:CatalogStatus={};
  constructor(folder:string,private get:typeof fetch=fetch){
    this.file=join(folder,'models-v2.json');
  }
  lookup(vendor:Vendor,endpoint:string,model:string){
    return this.index?.lookup(vendor,endpoint,model);
  }
  refresh(force=false){
    if(this.pending)return this.pending;
    if(!force&&this.retry>Date.now())return;
    this.pending=this.update(force).catch(()=>{
      this.status={...this.status,offline:true};
      this.retry=Date.now()+15*60_000;
    }).finally(()=>{this.pending=undefined;});
    return this.pending;
  }
  private async update(force:boolean){
    if(!this.loaded){
      this.loaded=true;
      try{
        if((await stat(this.file)).size<=maxBytes+2048){
          const cached=JSON.parse(await readFile(this.file,'utf8'));
          if(cached.version===2&&Number.isSafeInteger(cached.at)&&cached.at<=Date.now()){
            this.index=new CatalogIndex(cached.data);
            this.status={updated:cached.at};
            if(typeof cached.etag==='string'&&/^(W\/)?"[\w.-]{1,128}"$/.test(cached.etag))this.etag=cached.etag;
            this.retry=cached.at+day;
          }
        }
      }catch{/* Offline start with built-ins if cache is missing or damaged. */}
    }
    if(!force&&this.retry>Date.now())return;
    const response=await this.get(url,{headers:this.etag?{'If-None-Match':this.etag}:{},credentials:'omit',
      redirect:'error',signal:AbortSignal.timeout(25000)});
    const at=Date.now();
    let data:unknown,index:CatalogIndex,etag=this.etag;
    if(response.status===304&&this.index){
      data=JSON.parse(await readFile(this.file,'utf8')).data;
      index=new CatalogIndex(data);
    }else{
      if(response.status!==200||!response.body||Number(response.headers.get('content-length'))>maxBytes){
        await response.body?.cancel();throw Error('catalog response');
      }
      const chunks:Uint8Array[]=[];let size=0;
      const reader=response.body.getReader();
      try{
        for(;;){
          const {value,done}=await reader.read();
          if(done)break;
          if((size+=value.byteLength)>maxBytes)throw Error('catalog too large');
          chunks.push(value);
        }
      }finally{await reader.cancel().catch(()=>{});}
      data=JSON.parse(Buffer.concat(chunks).toString('utf8'));
      index=new CatalogIndex(data);
      etag=response.headers.get('etag')??undefined;
    }
    const tmp=this.file+'.'+randomUUID();
    await mkdir(dirname(this.file),{recursive:true});
    try{
      await writeFile(tmp,JSON.stringify({version:2,at,etag,data}),{flag:'wx',mode:0o600});
      await rename(tmp,this.file);
    }finally{await unlink(tmp).catch(()=>{});}
    this.index=index;this.etag=etag;this.status={updated:at};this.retry=at+day;
  }
}
