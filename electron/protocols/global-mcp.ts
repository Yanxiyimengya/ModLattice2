// Installed alongside the static tool catalog. The client owns one process per STDIO
// connection. Never use the foreground window or a shared "current project".
import {createInterface} from 'node:readline';
import {readFileSync,readdirSync,existsSync,realpathSync,rmSync,writeFileSync,mkdirSync} from 'node:fs';
import {basename,dirname,join,resolve,relative,isAbsolute,sep} from 'node:path';
import {homedir} from 'node:os';
import {spawn} from 'node:child_process';
import {randomUUID,createHash} from 'node:crypto';
import {setTimeout as delay} from 'node:timers/promises';
import {parseArgs} from 'node:util';
import {entryPoints} from './entryPoints';
import type {Launch} from '../composition/localMcp';

interface Instance {
  projectId:string;instanceId:string;path:string;name:string;pid:number;headless:boolean;
  request?:string;catalog?:string;url:string;token:string;
}
type Args=Record<string,unknown>;
type Result={content?:unknown[];structuredContent?:unknown;isError?:boolean;tools?:unknown[]};
type Tool={name:string;description:string;inputSchema:object};
const string={type:'string'},headless={type:'boolean'};
const tools:Tool[]=[];
function define(name:string,description:string,properties:Args={},required:string[]=[]){
  tools.push({name,description,inputSchema:{type:'object',properties,required,additionalProperties:false}});
}
define('project_list','List open ModLattice projects and instance IDs. Does not change the selection.');
define('project_current','Show this connection’s binding, including an offline project.');
define('project_select','Bind this connection only. Pass projectId from project_list, or instanceId for a specific window.',{projectId:string,instanceId:string});
define('project_open','Attach to an open project or open its absolute directory. Set headless=true for background editing.',{path:string,headless},['path']);
define('project_create','Create and select a cross-platform ModLattice 2 mod with common scope in a new absolute project directory.',{path:string,namespace:string,headless},['path']);
define('editor_launch','Open an existing project in the editor or attach to it.',{path:string},['path']);
tools.push(...entryPoints);
const instructions='One project per connection. Select or open first. Call studio_sync before edits. Common scope means one shared mod. Use project_tools to find operations and request schemas by names. Execute via project_call or project_batch. Validate before export.';
const modern='2026-07-28';
const serverInfo={name:'modlattice',version:'1.0.0'};
const supported=['2025-11-25','2025-06-18','2025-03-26'];
function info({projectId,instanceId,path,name,pid,headless}:Instance){
  return {projectId,instanceId,path,name,pid,headless};
}
function result(value:unknown):Result{
  return {structuredContent:value,content:[{type:'text',text:JSON.stringify(value)}]};
}
function alive(pid:number){
  if(!Number.isSafeInteger(pid)||pid<1)return false;
  try{process.kill(pid,0);return true;}catch{return false;}
}
const key=(path:string)=>process.platform==='win32'?resolve(path).toLowerCase():resolve(path);
function discover(dir:string){
  const found:Instance[]=[];
  if(!existsSync(dir))return found;
  for(const name of readdirSync(dir)){
    if(!/^instance-[a-f0-9-]{36}\.json$/.test(name))continue;
    const file=join(dir,name);
    try{
      const i:Instance=JSON.parse(readFileSync(file,'utf8'));
      if(!alive(i.pid)){rmSync(file,{force:true});continue;}
      if(!/^http:\/\/127\.0\.0\.1:\d+\/mcp$/.test(i.url)||!isAbsolute(i.path)||name!=='instance-'+i.instanceId+'.json')continue;
      found.push(i);
    }catch{/* concurrent detach */}
  }
  return found;
}
class Link {
  private headers:Record<string,string>;
  private seq=0;
  constructor(readonly instance:Instance){
    this.headers={'Content-Type':'application/json',Accept:'application/json, text/event-stream',Authorization:'Bearer '+instance.token};
  }
  async rpc(method:string,params:Args={},signal?:AbortSignal,reconnect=true):Promise<Result>{
    const id=method.startsWith('notifications/')?undefined:++this.seq;
    const timeout=AbortSignal.timeout(method==='tools/call'?185000:15000);
    const r=await fetch(this.instance.url,{method:'POST',redirect:'error',headers:this.headers,
      signal:signal?AbortSignal.any([signal,timeout]):timeout,body:JSON.stringify({jsonrpc:'2.0',id,method,params})});
    if(reconnect&&r.status===404&&this.headers['Mcp-Session-Id']){
      // Rejected before dispatch (expired session). Never retry an ambiguous write.
      delete this.headers['Mcp-Session-Id'];
      await this.open();
      return this.rpc(method,params,signal,false);
    }
    if(!r.ok)throw Error('Project MCP returned '+r.status);
    if(r.status===202)return {};
    const response=await r.json() as {result:Result;error?:{message:string}};
    if(response.error)throw Error(response.error.message);
    if(method==='initialize')this.headers['Mcp-Session-Id']=r.headers.get('mcp-session-id')!;
    return response.result;
  }
  async open(){
    await this.rpc('initialize',{protocolVersion:supported[0],capabilities:{},clientInfo:{name:'modlattice-gateway',version:'1'}});
    await this.rpc('notifications/initialized');
  }
  async close(){
    if(this.headers['Mcp-Session-Id'])await fetch(this.instance.url,{method:'DELETE',headers:this.headers,
      redirect:'error',signal:AbortSignal.timeout(1200)}).catch(()=>{});
  }
}
function fallbackData(){
  if(basename(__dirname)==='global-mcp')return dirname(__dirname);
  const base=process.platform==='darwin'?join(homedir(),'Library/Application Support'):
    process.platform==='win32'?process.env.APPDATA:process.env.XDG_CONFIG_HOME;
  return join(base??join(homedir(),'.config'),'modlattice2');
}
function runtime(dir:string){
  const file=join(dir,'runtime.json');
  if(existsSync(file))return JSON.parse(readFileSync(file,'utf8')) as {editor:string;app?:string;worker:string};
  const app=resolve(__dirname,'../..');
  const editor=join(app,'node_modules/electron/dist',process.platform==='win32'?'electron.exe':'electron');
  return {app,editor,worker:join(__dirname,'headless.js')};
}

export async function gateway(argv:string[]){
  const {values:opts}=parseArgs({args:argv,options:{'data-dir':{type:'string'},headless:{type:'boolean'},project:{type:'string'},global:{type:'boolean'}}});
  const data=resolve(opts['data-dir']??fallbackData()),dir=join(data,'global-mcp');
  mkdirSync(dir,{recursive:true,mode:0o700});
  let binding:ReturnType<typeof info>|undefined,link:Link|undefined,ready=false;
  let initial=opts.project;
  const send=(value:unknown)=>process.stdout.write(JSON.stringify(value)+'\n');
  function find(list:Instance[]){
    if(binding){
      const matches=list.filter(i=>i.projectId===binding!.projectId);
      return matches.find(i=>i.instanceId===binding!.instanceId)??(matches.length===1?matches[0]:undefined);
    }
    const local=list.filter(i=>{
      const rel=relative(i.path,process.cwd());
      return !isAbsolute(rel)&&rel!=='..'&&!rel.startsWith('..'+sep);
    });
    return local.length===1?local[0]:list.length===1?list[0]:undefined;
  }
  async function bind(i:Instance){
    if(link?.instance.instanceId===i.instanceId)return link;
    const next=new Link(i);
    await next.open();
    initial=undefined;
    const old=link;
    link=next;
    binding=info(i);
    if(old)await old.close();
    return next;
  }
  async function launch(path:string,create:boolean,background:boolean,namespace?:string,visibleOnly=false){
    if(!isAbsolute(path))throw Error('Use an absolute project directory.');
    path=create?join(realpathSync(dirname(path)),basename(path)):realpathSync(path);
    if(!create&&!existsSync(join(path,'modlattice.json')))throw Error('Open a native ModLattice project directory.');
    const hash=createHash('sha256').update(key(path)).digest('hex');
    const lock=join(dir,'opening-'+hash);
    const request=randomUUID();
    let owns=false,ended=false;
    const deadline=Date.now()+55000;
    try{
      do{
        const list=discover(dir);
        const matches=list.filter(i=>key(i.path)===key(path)&&(!visibleOnly||!i.headless));
        const mine=matches.find(i=>i.request===request);
        if(mine)return mine;
        if(matches.length){
          if(create)throw Error('Project already exists');
          if(matches.length>1)throw Error('Multiple instances. Use project_select with instanceId.');
          return matches[0];
        }
        if(ended)throw Error('Project launch failed. Check the path, namespace and project format.');
        if(!owns){
          try{writeFileSync(lock,String(process.pid),{flag:'wx',mode:0o600});owns=true;}
          catch(e){
            if((e as NodeJS.ErrnoException).code!=='EEXIST')throw e;
            try{const pid=Number(readFileSync(lock));if(pid&&!alive(pid))rmSync(lock,{force:true});}catch{}
          }
          if(owns){
            if(create&&existsSync(path))throw Error('Choose a new project directory.');
            const run=runtime(dir);
            // Use the windowless desktop host when it can service visual tools.
            // Preserve the Node-only worker on servers without a display/runtime.
            const visual=existsSync(run.editor)&&existsSync(join(dirname(run.worker),'../../dist/particle-preview.html'))&&
              (process.platform!=='linux'||!!(process.env.DISPLAY||process.env.WAYLAND_DISPLAY));
            const plain=background&&!visual&&!existsSync(join(data,'agent','mcp.bin'));
            const spec:Launch={path,create,headless:background,namespace,parent:process.pid,request,data};
            const env={...process.env,ML_PROJECT_LAUNCH:JSON.stringify(spec)};
            const child=spawn(plain?process.execPath:run.editor,plain?[run.worker]:run.app?[run.app]:[],
              {env,stdio:'ignore',windowsHide:background,detached:!background,cwd:dirname(path)});
            child.once('error',()=>{ended=true;});
            child.once('exit',()=>{ended=true;});
            child.unref();
          }
        }
        await delay(150);
      }while(Date.now()<deadline);
      throw Error('Timed out waiting for project registration');
    }finally{if(owns)rmSync(lock,{force:true});}
  }
  async function selected(){
    if(initial){
      return bind(await launch(resolve(initial),false,!!opts.headless));
    }
    const all=discover(dir);
    const i=find(all);
    if(!i&&binding?.headless&&!all.some(item=>item.projectId===binding!.projectId)){
      const same=await launch(binding.path,false,true);
      if(same.projectId!==binding.projectId)throw Error('Project directory replaced. Select the new project explicitly.');
      return bind(same);
    }
    if(!i)throw Error(binding?'Bound project offline. Reopen it or use project_select.':'Use project_list and project_select or project_open first.');
    return bind(i);
  }
  async function call(name:string,args:Args,signal:AbortSignal):Promise<Result>{
    const all=discover(dir);
    if(name==='project_list')return result({projects:all.map(info),selected:binding??null});
    if(name==='project_current'){
      const i=initial?(await selected()).instance:find(all);
      if(i)await bind(i);
      return result({project:binding??null,online:!!i});
    }
    if(name==='project_select'){
      const matches=all.filter(i=>(args.instanceId||args.projectId)&&(!args.projectId||i.projectId===args.projectId)&&(!args.instanceId||i.instanceId===args.instanceId));
      if(matches.length!==1)throw Error('Choose a unique projectId or instanceId from project_list.');
      await bind(matches[0]);
      return result({project:binding});
    }
    if(['project_create','project_open','editor_launch'].includes(name)){
      if(typeof args.path!=='string')throw Error('Expected path');
      const i=await launch(args.path,name==='project_create',name!=='editor_launch'&&(args.headless===true||args.headless===undefined&&!!opts.headless),
        typeof args.namespace==='string'?args.namespace:undefined,name==='editor_launch');
      await bind(i);
      return result({project:binding});
    }
    if(!entryPoints.some(t=>t.name===name))throw Error('Unknown tool. Discover operations with project_tools, then use project_call.');
    const request={name,arguments:args};
    const active=await selected();
    try{return await active.rpc('tools/call',request,signal);}
    catch(e){
      link=undefined;await active.close();
      throw Error('Connection interrupted. Check studio_sync before repeating a write. '+(e as Error).message);
    }
  }

  // Serialize selection with calls so a later request cannot redirect a pending write.
  const pending=new Map<string|number,AbortController>();
  let tail=Promise.resolve();
  const lines=createInterface({input:process.stdin,crlfDelay:Infinity});
  try{
    for await(const line of lines){
      if(!line.trim())continue;
      let body:{id?:number|string;method:string;params?:Args};
      try{body=JSON.parse(line);if(!body||typeof body.method!=='string')throw Error();}
      catch{send({jsonrpc:'2.0',id:null,error:{code:-32700,message:'Invalid JSON-RPC'}});continue;}
      const {id,method,params={}}=body;
      if(id===undefined){
        if(method==='notifications/initialized'){ready=true;}
        if(method==='notifications/cancelled')pending.get(params?.requestId as number|string)?.abort();
        continue;
      }
      if(!params||typeof params!=='object'||Array.isArray(params)){
        send({jsonrpc:'2.0',id,error:{code:-32602,message:'Expected object parameters'}});continue;
      }
      const meta=params._meta as Args|undefined;
      const version=meta?.['io.modelcontextprotocol/protocolVersion'];
      const reply=(value:object)=>send({jsonrpc:'2.0',id,result:version===undefined?value:{
        resultType:'complete',_meta:{'io.modelcontextprotocol/serverInfo':serverInfo},...value}});
      if(version!==undefined){
        if(version!==modern){send({jsonrpc:'2.0',id,error:{code:-32022,message:'Unsupported version',data:{supported:[modern,...supported]}}});continue;}
        if(method==='server/discover'){
          reply({supportedVersions:[modern,...supported],capabilities:{tools:{listChanged:false}},instructions,ttlMs:0,cacheScope:'private'});continue;
        }
      }
      if(method==='initialize'){
        reply({protocolVersion:supported.find(v=>v===params.protocolVersion)??supported[0],
          capabilities:{tools:{listChanged:false}},serverInfo,instructions});continue;
      }
      if(method==='ping'){reply({});continue;}
      if(!ready&&version===undefined||!['tools/list','tools/call'].includes(method)){
        send({jsonrpc:'2.0',id,error:{code:-32601,message:'Initialize first or use tools/list and tools/call'}});continue;
      }
      const controller=new AbortController();
      pending.set(id,controller);
      tail=tail.then(async()=>{
        try{
          controller.signal.throwIfAborted();
          if(method==='tools/list')reply({tools,...version?{ttlMs:0,cacheScope:'private'}:{}});
          else reply(await call(String(params.name),(params.arguments??{}) as Args,controller.signal));
        }catch(e){reply({isError:true,content:[{type:'text',text:(e as Error).message}]});}
        finally{pending.delete(id);}
      });
    }
    await tail;
  }finally{await link?.close();}
}
if(require.main===module)void gateway(process.argv.slice(2)).catch(e=>{console.error(e);process.exitCode=1;});
