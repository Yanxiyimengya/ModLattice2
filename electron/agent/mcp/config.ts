import {isAbsolute} from 'node:path';
import {check,clean,data,noSecrets,object,own,safeKey,uid,type Code} from '../node/data';

export type Transport='stdio'|'http'|'sse';
export interface ServerDraft {
  name:string;
  transport:Transport;
  command?:string;
  args?:string[];
  cwd?:string;
  url?:string;
  env?:Record<string,string|null>;
  headers?:Record<string,string|null>;
}
export interface ServerConfig extends ServerDraft {
  id:string;
  disabled:string[];
  env:Record<string,string>;
  headers:Record<string,string>;
}
export type ServerView={
  id:string;name:string;transport:Transport;status:'offline'|'connecting'|'connected'|'error';
  error?:Code;
  tools:{name:string;description:string;enabled:boolean;alias:string;parameters:string}[];
};
export type McpRequest={type:'mcp'}&(
  | {action:'list'}
  | {action:'save';id?:string;draft:ServerDraft}
  | {action:'import';json:string}
  | {action:'edit'|'remove'|'connect'|'disconnect'|'refresh';id:string}
  | {action:'toggle';id:string;tool:string;enabled:boolean}
);
export function endpoint(value:string){
  let url:URL|undefined;
  try{url=new URL(value);}catch{}
  check(url&&!url.hash&&!url.username&&!url.password&&
    (url.protocol==='https:'||url.protocol==='http:'&&['localhost','127.0.0.1','[::1]'].includes(url.hostname)),'bad_args');
  return url;
}

function text(value:unknown,max:number,empty=false):string{
  check(typeof value==='string'&&value.length<=max&&(empty||value.trim())&&clean(value)===value&&!/[\r\n\t]/.test(value),'bad_args');
  return value;
}
export function configure(raw:unknown,prior?:ServerConfig):ServerConfig{
  const v=data(raw,65536);
  check(object(v)&&Object.keys(v).every(k=>['name','transport','command','args','cwd','url','headers','env'].includes(k)),'bad_args');
  const name=text(v.name,48).trim();
  check(/^[\p{L}\p{N}_. -]+$/u.test(name),'bad_args');
  noSecrets(name);
  const transport=v.transport;
  check(transport==='stdio'||transport==='http'||transport==='sse','bad_args');
  const cfg:ServerConfig={id:prior?.id??uid(),name,transport,env:{},headers:{},disabled:prior?.disabled??[]};
  if(transport==='stdio'){
    check(!own(v,'url')&&!own(v,'headers'),'bad_args');
    cfg.command=text(v.command,2048).trim();
    check(isAbsolute(cfg.command)||/^[\w.-]+$/u.test(cfg.command),'bad_args');
    const args=v.args??[];
    check(Array.isArray(args)&&args.length<=128,'bad_args');
    cfg.args=args.map(a=>text(a,4096,true));
    if(v.cwd!==undefined&&v.cwd!==''){
      cfg.cwd=text(v.cwd,2048);
      check(isAbsolute(cfg.cwd),'bad_args');
    }
  }else{
    check(!['command','args','cwd','env'].some(k=>own(v,k)),'bad_args');
    cfg.url=endpoint(text(v.url,4096)).href;
  }
  const same=prior&&prior.transport===transport&&prior.command===cfg.command&&prior.cwd===cfg.cwd&&
    JSON.stringify(prior.args)===JSON.stringify(cfg.args)&&prior.url===cfg.url;
  const field=transport==='stdio'?'env':'headers';
  const values=v[field]??{};
  check(object(values)&&Object.keys(values).length<=64,'bad_args');
  const keys=new Set<string>();
  for(const [key,value] of Object.entries(values)){
    const lower=key.toLowerCase();
    check(safeKey(key)&&!keys.has(lower)&&key.length<=128,'bad_args');
    keys.add(lower);
    if(field==='headers'){
      check(/^[A-Za-z0-9_-]+$/.test(key)&&!/^(?:accept|host|connection|content-.*|transfer-encoding|upgrade|expect|origin|referer|proxy-.*|mcp-.*|last-event-id|sec-.*)$/i.test(key),'bad_args');
    }else check(/^[a-zA-Z_][a-zA-Z0-9_]*$/.test(key),'bad_args');
    // Never re-use an unseen secret against a different destination or command.
    if(value===null)check(same&&own(prior[field],key),'denied');
    const resolved=value===null?prior![field][key]:text(value,8192,true);
    check(field!=='headers'||/^[\x20-\x7e]+$/.test(resolved),'bad_args');
    cfg[field][key]=resolved;
  }
  return cfg;
}
export function editable(cfg:ServerConfig):ServerDraft{
  const {name,transport,command,args,cwd,url,headers,env}=cfg;
  const mask=(o:Record<string,string>)=>Object.fromEntries(Object.keys(o).map(k=>[k,null]));
  return transport==='stdio'?{name,transport,command,args,...(cwd?{cwd}:{}),env:mask(env)}:{name,transport,url,headers:mask(headers)};
}
export function importServers(value:unknown){
  check(object(value)&&object(value.mcpServers)&&Object.keys(value.mcpServers).length>0,'bad_args');
  return Object.entries(value.mcpServers).map(([name,server])=>{
    check(object(server)&&!own(server,'name')&&!own(server,'transport'),'bad_args');
    const {type,...rest}=server;
    return configure({...rest,name,transport:type==='streamable-http'?'http':type??(server.url?'http':'stdio')});
  });
}
