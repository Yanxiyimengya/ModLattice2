import {join} from 'node:path';
import type {WebContentsView} from 'electron';
import {alive,check,deadline,digest,Fault} from '../../agent/node/data';
import type {ParticleRender,ParticleResult} from '../../platforms/bedrock/particles/observation';

// One isolated, lazily created WebGL context per host. No preload, desktop
// bridge or remote URLs. Only bounded particle data and local sprite bytes.
let view:WebContentsView|undefined;
let idle:NodeJS.Timeout|undefined;
let tail=Promise.resolve();
let cache:{key:string;value:ParticleResult}|undefined;
function release(){
  const old=view;
  view=undefined;
  cache=undefined;
  clearTimeout(idle);
  if(old&&!old.webContents.isDestroyed())old.webContents.close({waitForBeforeUnload:false});
}
export const renderParticles:ParticleRender=async(job,signal)=>{
  alive(signal);
  const run=tail.then(()=>deadline(signal,30000,async token=>{
    const payload=JSON.stringify(job),key=digest(payload);
    if(cache?.key===key)return cache.value;
    clearTimeout(idle);
    token.addEventListener('abort',release,{once:true});
    try{
      if(!view||view.webContents.isDestroyed()){
        const {WebContentsView}=await import('electron');
        alive(token);
        view=new WebContentsView({webPreferences:{
          partition:'particles',nodeIntegration:false,contextIsolation:true,sandbox:true,
          backgroundThrottling:false,devTools:false,
        }});
        const page=view.webContents;
        page.setWindowOpenHandler(()=>({action:'deny'}));
        page.on('will-navigate',event=>event.preventDefault());
        await page.loadFile(join(__dirname,'../../../dist/particle-preview.html'));
      }
      alive(token);
      // A single JSON string literal, parsed as data (including "__proto__").
      const value:ParticleResult=await view.webContents.executeJavaScript(
        'window.renderParticles(JSON.parse('+JSON.stringify(payload)+'))');
      alive(token);
      check(typeof value.report==='string'&&value.report.length<32768&&typeof value.png==='string'&&
        value.png.length<4000000&&value.png.startsWith('data:image/png;base64,'),'output_rejected');
      cache={key,value};
      idle=setTimeout(release,30000);
      return value;
    }catch(error){
      alive(token);
      release();
      if(error instanceof Fault)throw error;
      throw new Fault('not_ready',true,'Particle preview failed. Check WebGL support and the installed renderer build.');
    }finally{token.removeEventListener('abort',release);}
  }));
  tail=run.then(()=>{},()=>{});
  return run;
};
