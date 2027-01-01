import {BrowserWindow,session} from 'electron';
import {setTimeout as delay} from 'node:timers/promises';
import {alive,check,uid} from '../../agent/node/data';
import {bodyLimit,download,pageUrl,type WebConfig} from '../../agent/web/transport';

// A new in-memory partition per render. Serve the already checked response
// and broker same-origin GETs through the exact same pinned transport.
export async function render(html:string,url:URL,config:WebConfig,signal:AbortSignal) {
  const ses=session.fromPartition('agent-web-'+uid(),{cache:false});
  ses.setPermissionRequestHandler((_,__,reply)=>reply(false));
  ses.setPermissionCheckHandler(()=>false);
  ses.on('will-download',event=>event.preventDefault());
  // Even a request that escapes interception must not have a direct route.
  await ses.setProxy({mode:'fixed_servers',proxyRules:'http://web-fetch.invalid:80',proxyBypassRules:'<-loopback>'});
  alive(signal);
  const controller=new AbortController();
  const active=AbortSignal.any([controller.signal,signal]);
  const scheme=url.protocol.slice(0,-1);
  let first=true,requests=0;
  const assets={encoded:bodyLimit,decoded:bodyLimit};
  const csp="default-src 'none'; script-src 'self' 'unsafe-inline'; connect-src 'self'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'; frame-src 'none'; worker-src 'none'";
  ses.webRequest.onBeforeRequest((details,reply)=>{
    let allowed=false;
    try {allowed=details.method==='GET' && new URL(details.url).origin===url.origin &&
      ['mainFrame','script','xhr','other'].includes(details.resourceType);} catch {}
    reply({cancel:!allowed});
  });
  ses.protocol.handle(scheme,async req=>{
    try {
      const u=pageUrl(req.url);
      check(!active.aborted && req.method==='GET' && u.origin===url.origin,'denied');
      if (first) {
        check(u.href===url.href,'denied');
        first=false;
        return new Response(html,{headers:{'content-type':'text/html; charset=utf-8','content-security-policy':csp,
          'x-dns-prefetch-control':'off','referrer-policy':'no-referrer'}});
      }
      check(++requests<=12 && assets.encoded>0 && assets.decoded>0,'limit');
      const data=await download(u,config,active,bodyLimit,assets);
      check(data.url.origin===url.origin,'denied');
      return new Response(new Uint8Array(data.bytes),{headers:{'content-type':data.mime,'x-content-type-options':'nosniff'}});
    } catch {return new Response(null,{status:403});}
  });
  const win=new BrowserWindow({show:false,webPreferences:{session:ses,sandbox:true,contextIsolation:true,
    nodeIntegration:false,nodeIntegrationInWorker:false,webviewTag:false,webSecurity:true,devTools:false,
    disableDialogs:true,backgroundThrottling:false}});
  const page=win.webContents;
  page.setAudioMuted(true);
  page.setWebRTCIPHandlingPolicy('disable_non_proxied_udp');
  page.setWindowOpenHandler(()=>({action:'deny'}));
  page.on('will-navigate',e=>e.preventDefault());
  page.on('will-attach-webview',e=>e.preventDefault());
  const close=()=>{controller.abort();if (!win.isDestroyed()) win.destroy();};
  signal.addEventListener('abort',close,{once:true});
  try {
    alive(signal);
    await win.loadURL(url.href);
    await delay(850,undefined,{signal});
    check(!first && page.getURL()===url.href,'denied');
    const result:unknown=await page.executeJavaScriptInIsolatedWorld(101,[{
      code:'document.documentElement.outerHTML.slice(0,2097153)'
    }]);
    check(typeof result==='string' && Buffer.byteLength(result)<=bodyLimit,'too_large');
    return result;
  } finally {
    close();
    signal.removeEventListener('abort',close);
    ses.protocol.unhandle(scheme);
    ses.webRequest.onBeforeRequest(null);
    void ses.clearStorageData().catch(()=>{});
  }
}
