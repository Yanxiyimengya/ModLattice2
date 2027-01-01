import {lookup} from 'node:dns/promises';
import {isIP,type Socket} from 'node:net';
import {request as http,type IncomingMessage} from 'node:http';
import {request as https} from 'node:https';
import {connect as tls} from 'node:tls';
import {createGunzip,createBrotliDecompress,createInflate} from 'node:zlib';
import {Transform} from 'node:stream';
import {pipeline} from 'node:stream/promises';
import ipaddr from 'ipaddr.js';
import {webAddress} from '../content';
import {alive,check,fail,Fault,noSecrets,record,object} from '../core/data';

export const bodyLimit=2*1024*1024;
export type WebConfig={
  proxy?:string;
  systemProxy?:(url:string)=>Promise<string>;
  dns?:'cloudflare';
};
export function publicIP(ip:string) {
  if (!isIP(ip)) return false;
  const parsed=ipaddr.parse(ip);
  return parsed.range()==='unicast' && (parsed.kind()==='ipv4' ||
    ipaddr.IPv6.parse(ip).match(ipaddr.IPv6.parse('2000::'),3));
}
const host=(url:URL)=>url.hostname.replace(/^\[|\]$/g,'');
export function pageUrl(raw:string) {
  const url=webAddress(raw);
  check(url && !url.port && url.hostname.length<=246,'denied');
  noSecrets(url.href);
  const h=host(url);
  check(isIP(h)?publicIP(h):/^[a-z0-9-]+(?:\.[a-z0-9-]+)*\.[a-z][a-z0-9-]+$/i.test(h) &&
    !/\.(localhost|local|internal|home|lan|onion|arpa|test|invalid)$/i.test(h),'denied');
  url.hash='';
  return url;
}

// Proxy choice is desktop-owned. Never expose a proxy, cookies or credentials
// to the model. Unsupported configurations must not silently go direct.
async function route(url:URL,config:WebConfig) {
  let address=config.proxy;
  if (!address && config.systemProxy) {
    const first=(await config.systemProxy(url.href)).split(';')[0].trim();
    if (first==='DIRECT') return;
    const match=/^PROXY ([^/\s]+)$/.exec(first);
    check(match,'unsupported');
    address='http://'+match[1];
  }
  if (!address || address==='direct') return;
  const proxy=webAddress(address);
  check(proxy && proxy.protocol==='http:' && proxy.pathname==='/' && !proxy.search && !proxy.hash,'unsupported');
  return proxy;
}
function tunnel(proxy:URL,ip:string,secure:boolean,signal:AbortSignal) {
  const dest=(isIP(ip)===6?'['+ip+']':ip)+(secure?':443':':80');
  return new Promise<Socket>((resolve,reject)=>{
    const req=http({hostname:host(proxy),port:proxy.port||80,method:'CONNECT',path:dest,
      headers:{host:dest},signal,agent:false});
    req.once('connect',(res,socket,extra)=>{
      if (res.statusCode!==200 || extra.length) {socket.destroy();reject(Error('Proxy refused'));return;}
      socket.once('error',reject);
      resolve(socket);
    });
    req.once('error',reject);
    req.end();
  });
}
async function get(url:URL,ip:string,signal:AbortSignal,config:WebConfig,accept:string) {
  check(publicIP(ip),'denied');
  const proxy=await route(url,config);
  const secure=url.protocol==='https:';
  alive(signal);
  const socket=proxy && await tunnel(proxy,ip,secure,signal);
  if (signal.aborted) socket?.destroy();
  alive(signal);
  const hostname=host(url);
  return new Promise<IncomingMessage>((resolve,reject)=>{
    const send=secure?https:http;
    const request=send({
      hostname:ip,port:secure?443:80,path:url.pathname+url.search,method:'GET',signal,
      ...(secure && !isIP(hostname)?{servername:hostname}:{}),
      ...(socket ? {createConnection:()=>secure ? tls({socket,host:hostname,
        ...(isIP(hostname)?{}:{servername:hostname}),rejectUnauthorized:true}) : socket} : {agent:false as const}),
      headers:{host:url.host,accept,'accept-encoding':'gzip, deflate, br',
        'user-agent':'ModLattice/2 (+documentation reader)',connection:'close'}
    },resolve);
    request.once('error',err=>{socket?.destroy();reject(err);});
    request.once('upgrade',(_,s)=>{s.destroy();reject(Error('Unsupported upgrade'));});
    request.end();
  });
}

export type ByteBudget={encoded:number;decoded:number};
export async function readLimited(res:IncomingMessage,signal:AbortSignal,max=bodyLimit,budget?:ByteBudget) {
  const encoding=(res.headers['content-encoding']||'identity').toLowerCase();
  const decode=encoding==='gzip'?createGunzip():encoding==='br'?createBrotliDecompress():
    encoding==='deflate'?createInflate():undefined;
  const chunks:Buffer[]=[];
  let raw=0,size=0;
  try {
    check(decode || encoding==='identity','unsupported');
    check(Number(res.headers['content-length']??0)<=max,'too_large');
    const meter=new Transform({transform(chunk,_,done){
      raw+=chunk.length;
      if (raw>max || budget && (budget.encoded-=chunk.length)<0) {done(new Fault('too_large'));return;}
      done(null,chunk);
    }});
    const consume=async (stream:AsyncIterable<Buffer>)=>{
      for await (const chunk of stream) {
        check((size+=chunk.length)<=max && (!budget || (budget.decoded-=chunk.length)>=0),'too_large');
        chunks.push(chunk);
      }
    };
    if (decode) await pipeline(res,meter,decode,consume,{signal});
    else await pipeline(res,meter,consume,{signal});
    check(size>0 && res.complete,'incomplete');
    return Buffer.concat(chunks);
  } finally {res.destroy();}
}

async function resolve(hostname:string,config:WebConfig,signal:AbortSignal) {
  if (isIP(hostname)) return [hostname];
  if (config.dns==='cloudflare') {
    // Explicit user setting for networks that return synthetic proxy DNS.
    const resolver=new URL('https://1.1.1.1/dns-query?name='+encodeURIComponent(hostname)+'&type=A');
    const response=await get(resolver,'1.1.1.1',signal,config,'application/dns-json');
    if (response.statusCode!==200) {response.destroy();fail('incomplete');}
    const answer=record((await readLimited(response,signal,65536)).toString(),65536);
    check(answer.Status===0 && Array.isArray(answer.Answer),'not_found');
    return answer.Answer.filter(object).filter(a=>a.type===1).map(a=>String(a.data));
  }
  return (await lookup(hostname,{all:true,order:'ipv4first'})).map(a=>a.address);
}
export interface Page { url:URL; mime:string; bytes:Buffer; charset:string; redirects:number }
export async function download(start:URL,config:WebConfig,signal:AbortSignal,max=bodyLimit,assets?:ByteBudget|'search'):Promise<Page> {
  let url=pageUrl(start.href);
  for (let redirects=0;redirects<=3;redirects++) {
    alive(signal);
    const addresses=await resolve(host(url),config,signal);
    check(addresses.length && addresses.every(publicIP),'denied');
    // Both direct sockets and CONNECT use the verified numeric destination.
    // TLS still checks the original hostname. Redirects repeat every check.
    const res=await get(url,addresses[0],signal,config,assets==='search'?'application/json':
      assets?'*/*':'text/html, application/xhtml+xml, text/plain, text/markdown');
    try {
      if ([301,302,303,307,308].includes(res.statusCode??0)) {
        check(res.headers.location && redirects<3,'limit');
        const next=pageUrl(new URL(res.headers.location,url).href);
        check(next.origin===url.origin || !assets && url.protocol==='http:' && next.protocol==='https:' && url.hostname===next.hostname,'denied');
        url=next;
        continue;
      }
      check(res.statusCode===200,'incomplete');
      const type=(res.headers['content-type']??'').toLowerCase();
      const mime=type.split(';')[0].trim();
      check(assets==='search' ? mime==='application/json' :
        assets ? /^(?:text|application)\/(?:javascript|x-javascript|json|plain)$/.test(mime) :
        ['text/html','application/xhtml+xml','text/markdown','text/plain'].includes(mime),'unsupported');
      const charset=/charset=["']?([\w-]+)/.exec(type)?.[1]??'utf-8';
      const bytes=await readLimited(res,signal,max,assets==='search'?undefined:assets);
      return {url,bytes,mime,charset,redirects};
    } finally {res.destroy();}
  }
  return fail('limit');
}
