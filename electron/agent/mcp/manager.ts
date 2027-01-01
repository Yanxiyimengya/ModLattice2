import {check,codeOf,data,deadline,digest,Fault,record,uid,type Code} from '../node/data';
import {classic} from './channel';
import {McpClient} from './client';
import {configure,editable,importServers,type McpRequest,type ServerConfig,type ServerView} from './config';
import {launchSpec,stdio} from './stdio';
import {HttpChannel} from './http';
import type {Entry} from './bindings';
import type {Reply} from '../protocol';

export interface ServerStore {
  read():ServerConfig[];
  write(configs:ServerConfig[]):void;
  assertCurrent():void;
}
interface Connection {
  abort:AbortController;
  client?:McpClient;
  entries:Entry[];
  busy:boolean;
  revision:string;
  timer?:NodeJS.Timeout;
}
const artworkArgument=(a:string)=>/^\{artwork\.(workspace|deliveries|cache)\}$/.test(a);
export class ServerManager{
  private active=new Map<string,Connection>();
  private errors=new Map<string,Code>();
  private disconnected=new Set<string>();
  private configs:ServerConfig[];
  constructor(private store:ServerStore,private notify:()=>void,
    private paths?:()=>Promise<{workspace:string;deliveries:string;cache:string}>){
    this.configs=store.read();
  }
  list():ServerView[]{
    return this.configs.map(({id,name,transport,disabled})=>{
      const link=this.active.get(id),error=this.errors.get(id);
      return {id,name,transport,error,status:error?'error':!link?'offline':link.busy?'connecting':'connected',
        tools:(link?.entries??[]).map(({tool,name,description})=>({
          name,alias:tool.name,description,enabled:!disabled.includes(name),
          parameters:Object.entries(tool.input.properties).map(([key,field])=>
            key+(tool.input.required.includes(key)?'':'?')+'  '+field.type).join('\n'),
        }))};
    });
  }
  private selected(){
    return this.configs.flatMap(({id,disabled})=>{
      const link=this.active.get(id);
      if(!link||link.busy)return [];
      return link.entries.filter(e=>!disabled.includes(e.name)).map(e=>e.tool);
    });
  }
  snapshot(){
    const tools=this.selected();
    return {tools,key:tools.length?digest(JSON.stringify(tools.map(t=>[t.name,t.version]))):''};
  }
  private close(id:string,error?:Code){
    const link=this.active.get(id);
    this.active.delete(id);
    if(error)this.errors.set(id,error);
    else this.errors.delete(id);
    if(link){
      clearTimeout(link.timer);
      link.abort.abort();
      link.client?.close();
    }
  }
  reset(){
    for(const id of this.active.keys())this.close(id);
    this.errors.clear();
    this.disconnected.clear();
  }
  private commit(configs:ServerConfig[]){
    check(configs.length<=24,'limit');
    check(new Set(configs.map(c=>c.name.toLowerCase())).size===configs.length,'conflict');
    this.store.write(configs);
    this.configs=configs;
  }
  // Keep each model catalogue within the host's immutable snapshot budget.
  private capacity(){
    const tools=this.selected();
    check(tools.length<=256,'limit');
    data(tools.map(t=>({name:t.name,version:t.version,input:t.input,description:t.description,access:t.access})),512*1024);
  }
  private async refresh(c:ServerConfig,link:Connection){
    const {id}=c;
    const revision=link.revision=uid();
    link.busy=true;
    link.entries=[];
    try{
      const entries=await deadline(link.abort.signal,30000,s=>link.client!.services(c,s));
      if(link.revision!==revision||this.active.get(id)!==link)return;
      link.entries=entries;
      link.busy=false;
      this.capacity();
    }catch(e){
      if(link.revision===revision&&this.active.get(id)===link)this.close(id,codeOf(e,'protocol'));
    }
    this.notify();
  }
  // Concurrent starts must all wait for the same initial service catalogue.
  private connecting?: Promise<void>;
  autoConnect(projectReady=true){
    const pending=this.configs.filter(c=>!this.active.has(c.id)&&!this.errors.has(c.id)&&!this.disconnected.has(c.id)&&
      (projectReady||c.transport!=='stdio'||!c.args?.some(artworkArgument)));
    if(!pending.length)return this.connecting??Promise.resolve();
    const work=Promise.all([this.connecting,...pending.map(c=>this.connect(c))]).then(()=>{}).finally(()=>{
      if(this.connecting===work)this.connecting=undefined;
    });
    return this.connecting=work;
  }
  private async connect(c:ServerConfig){
    const {id}=c;
    this.close(id);
    const link:Connection={abort:new AbortController(),entries:[],busy:true,revision:uid()};
    this.active.set(id,link);
    this.notify();
    const current=()=>this.active.get(id)===link;
    try{
      // Only complete argv elements are substituted. Never expand shell, executable or environment.
      let config=c;
      if(c.transport==='stdio'&&c.args?.some(artworkArgument)){
        check(this.paths,'not_ready');
        const paths=await this.paths();
        if(!current())return;
        config={...c,args:c.args.map(a=>a==='{artwork.workspace}'?paths.workspace:
          a==='{artwork.deliveries}'?paths.deliveries:a==='{artwork.cache}'?paths.cache:a)};
      }
      const spec=c.transport==='stdio'?launchSpec(config):undefined;
      if(!current())return;
      this.store.assertCurrent();
      const channel=spec?stdio(spec):new HttpChannel(c);
      link.client=new McpClient(channel,'mcp-'+id,classic,{
        closed:e=>{
          if(!current())return;
          this.close(id,e.code);
          this.notify();
        },
        changed:()=>{
          if(!current())return;
          link.entries=[];
          link.busy=true;
          link.revision=uid();
          clearTimeout(link.timer);
          link.timer=setTimeout(()=>{if(current())void this.refresh(c,link);},250);
        },
      });
      await this.refresh(c,link);
    }catch(e){
      if(current())this.close(id,codeOf(e,'not_ready'));
      this.notify();
    }
  }
  async handle(req:McpRequest):Promise<Reply>{
    const c='id' in req?this.configs.find(s=>s.id===req.id):undefined;
    if(req.action==='edit'){
      check(c,'not_found');
      return {serverDraft:editable(c)};
    }
    if(req.action==='list')return {servers:this.list()};
    if(req.action==='import'){
      const incoming=importServers(record(req.json,262144));
      this.commit([...this.configs,...incoming]);
    }else if(req.action==='save'){
      check(req.id===undefined||c,'not_found');
      const next=configure(req.draft,c);
      this.commit(c?this.configs.map(row=>row===c?next:row):[...this.configs,next]);
      if(c)this.close(c.id);
    }else{
      check(c,'not_found');
      const link=this.active.get(c.id);
      switch(req.action){
        case 'remove':
          this.commit(this.configs.filter(row=>row!==c));
          this.close(c.id);
          this.disconnected.delete(c.id);
          break;
        case 'connect':this.disconnected.delete(c.id);await this.connect(c);break;
        case 'disconnect':this.disconnected.add(c.id);this.close(c.id);break;
        case 'refresh':
          check(link?.client&&!link.busy,'not_ready');
          await this.refresh(c,link);
          break;
        case 'toggle':{
          check(link&&!link.busy&&typeof req.enabled==='boolean'&&link.entries.some(e=>e.name===req.tool),'bad_args');
          const disabled=c.disabled.filter(name=>name!==req.tool);
          if(!req.enabled)disabled.push(req.tool);
          const before=c.disabled;
          c.disabled=disabled;
          try{this.capacity();this.commit(this.configs);}catch(e){c.disabled=before;throw e;}
          break;
        }
        default:throw new Fault('bad_args');
      }
    }
    this.notify();
    return {servers:this.list()};
  }
}
