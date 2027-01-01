import {bytes,check,codeOf,Fault,object,own,record,type Dict} from '../node/data';
import {endpoint,type ServerConfig} from './config';
import type {Channel} from './channel';

import {serviceBytes as limit} from './channel';
async function stream(res:Response,signal:AbortSignal,emit?:(event:string,value:string)=>boolean) {
  check(res.body,'incomplete');
  const reader=res.body.getReader(),utf8=new TextDecoder('utf8',{fatal:true});
  let pending='',event='',value='',received=0;
  try{
    while(!signal.aborted){
      const frame=await reader.read();
      if(!emit)check((received+=frame.value?.byteLength??0)<=limit,'too_large');
      const offset=pending.length;
      pending+=utf8.decode(frame.value,{stream:!frame.done});
      if(emit){
        // Do not rescan a multi-megabyte data line on every network chunk.
        if(!frame.done&&pending.indexOf('\n',offset)<0){
          check(pending.length+value.length<=limit,'too_large');continue;
        }
        const lines=pending.split(/\r?\n/);
        pending=lines.pop()!;
        for(const line of lines){
          if(!line){
            if(value&&emit(event||'message',value.slice(0,-1)))return '';
            value=event='';
          }else if(line.startsWith('data:'))value+=line.slice(5).replace(/^ /,'')+'\n';
          else if(line.startsWith('event:'))event=line.slice(6).trim();
          check(value.length+event.length<=limit,'too_large');
        }
      }
      check(pending.length<=limit,'too_large');
      if(frame.done)break;
    }
    check(!emit&&bytes(pending)<=limit,'incomplete');
    return pending;
  }finally{await reader.cancel().catch(()=>{});}
}

export class HttpChannel implements Channel{
  private endpoint:URL;
  private target?:URL;
  private session?:string;
  private version?:string;
  private controller=new AbortController();
  private requests=new Map<string,AbortController>();
  private receive?:(value:Dict)=>void;
  private ended?:(error:Fault)=>void;
  private ready:Promise<void>=Promise.resolve();
  constructor(private cfg:ServerConfig){
    this.endpoint=endpoint(cfg.url!);
  }
  listen(receive:(packet:Dict)=>void,closed:(err:Fault)=>void){
    this.receive=receive;
    this.ended=closed;
    if(this.cfg.transport==='sse'){
      this.ready=new Promise<void>((resolve,reject)=>{
        this.controller.signal.addEventListener('abort',()=>reject(new Fault('incomplete')),{once:true});
        void this.events(resolve).catch(e=>this.close(new Fault(codeOf(e,'provider_network'))));
      });
      void this.ready.catch(()=>{});
    }
  }
  negotiated(version:string){this.version=version;}
  private headers(){
    const h=new Headers(this.cfg.headers);
    if(this.session)h.set('Mcp-Session-Id',this.session);
    if(this.version)h.set('MCP-Protocol-Version',this.version);
    return h;
  }
  private async fetch(url:URL,method:string,signal:AbortSignal,body?:string){
    const headers=this.headers();
    headers.set('accept',method==='GET'?'text/event-stream':'application/json, text/event-stream');
    if(body)headers.set('content-type','application/json');
    const res=await fetch(url,{method,headers,body,signal,redirect:'error',credentials:'omit',cache:'no-store'});
    if(!res.ok&&!(res.status===405&&method==='GET'&&this.cfg.transport==='http')){
      await res.body?.cancel();
      throw new Fault([401,403].includes(res.status)?'provider_auth':res.status===404?'not_found':'protocol');
    }
    return res;
  }
  private packet(raw:string,id?:string){
    const p=record(raw,limit);
    check(p.jsonrpc==='2.0','protocol');
    const reply=!own(p,'method');
    if(reply&&this.cfg.transport==='http')check(id&&p.id===id,'protocol');
    this.receive!(p);
    return reply&&id!==undefined;
  }
  private async events(connected?:()=>void){
    const signal=this.controller.signal;
    const res=await this.fetch(this.endpoint,'GET',signal);
    if(res.status===405){await res.body?.cancel();return;}
    check(res.headers.get('content-type')?.toLowerCase().startsWith('text/event-stream'),'protocol');
    await stream(res,signal,(event,value)=>{
      if(event==='endpoint'&&connected){
        const url=endpoint(new URL(value,this.endpoint).href);
        check(url.origin===this.endpoint.origin&&!this.target,'denied');
        this.target=url;
        connected();
      }else if(event==='message'&&value)this.packet(value);
      return false;
    });
  }
  async send(message:Dict){
    // Failed startup already closed the channel and rejected every pending RPC.
    try{await this.ready;}catch{return;}
    if(this.controller.signal.aborted)return;
    const legacy=this.cfg.transport==='sse';
    const id=typeof message.method==='string'&&typeof message.id==='string'?message.id:undefined;
    const abort=new AbortController();
    const signal=AbortSignal.any([this.controller.signal,abort.signal,AbortSignal.timeout(id?120000:12000)]);
    if(id)this.requests.set(id,abort);
    const cancelled=message.method==='notifications/cancelled'&&object(message.params)?message.params.requestId:undefined;
    if(typeof cancelled==='string')this.requests.get(cancelled)?.abort();
    try{
      const res=await this.fetch(this.target??this.endpoint,'POST',signal,JSON.stringify(message));
      const sid=res.headers.get('mcp-session-id');
      if(!legacy&&sid){
        check(/^[\x21-\x7e]{1,512}$/.test(sid)&&(this.session===sid||!this.session&&message.method==='initialize'),'protocol');
        this.session=sid;
      }
      if(!id||legacy){
        await res.body?.cancel();
        if(message.method==='notifications/initialized'&&!legacy&&this.session)
          void this.events().catch(e=>{
            // Standalone event streams are optional. POST streams are authoritative.
            if(codeOf(e,'incomplete')==='protocol')this.close(new Fault('protocol'));
          });
        return;
      }
      const type=res.headers.get('content-type')?.split(';')[0].trim().toLowerCase();
      if(type==='text/event-stream')
        await stream(res,signal,(event,value)=>event==='message'&&!!value&&this.packet(value,id));
      else {
        check(type==='application/json','protocol');
        check(this.packet(await stream(res,signal),id),'protocol');
      }
    }catch(e){
      if(!abort.signal.aborted)this.close(new Fault(codeOf(e,signal.aborted?'timeout':'provider_network')));
    }finally{if(id)this.requests.delete(id);}
  }
  close(err=new Fault('interrupted')){
    if(this.controller.signal.aborted)return;
    this.controller.abort();
    if(this.session)void this.fetch(this.endpoint,'DELETE',AbortSignal.timeout(3000))
      .then(res=>res.body?.cancel()).catch(()=>{});
    this.ended?.(err);
  }
}
