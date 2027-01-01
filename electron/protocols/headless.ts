// No visible window. The Electron host can render particle boards on demand.
import {join} from 'node:path';
import {mkdirSync} from 'node:fs';
import {nativeWorkspace} from '../workspace';
import {LocalProject,openRequested,type Launch} from '../composition/localMcp';
import {projectTasks} from '../composition/projectTasks';
import {bedrockEditor} from '../platforms/bedrock/agent/editor';
import {liveWorkspace} from '../agent/mcp/workspace';
import {compactWorkspace} from '../agent/mcp/operations';
import {LiveServer} from '../agent/mcp/live';
import {ServerManager} from '../agent/mcp/manager';
import {artworkPaths} from '../artwork/workspace';
import {check,Fault,uid,digest} from '../agent/node/data';
import {diagnosticWaitMs,type LiveDocument} from '../agent/protocol';
import type {Diagnostic,Publication} from '../language/protocol';
import type {AgentPlatform} from '../api';

export async function headless(launch:Launch,exit:()=>void,encrypted=false){
  const data=join(launch.data,'mcp-workers',digest(launch.path).slice(0,32));
  mkdirSync(data,{recursive:true,mode:0o700});
  const roots=new Set<string>(),approved=new Set<string>();
  // LiveServer serializes project calls. Open only the proposed text in the
  // language server, then release it before another session can observe it.
  let publication:((event:Publication)=>void)|undefined,version=0;
  const projects=nativeWorkspace(data,roots,approved,()=>{},event=>publication?.(event),undefined,undefined,()=>undefined);
  const visible=await openRequested(projects,roots,approved,launch);
  const session=visible.id,root=visible.project.path;
  async function diagnose(path:string,text:string){
    const revision=++version;
    const language=/\.ts$/i.test(path)?'typescript':/\.[cm]?js$/i.test(path)?'javascript':'json';
    let timer:NodeJS.Timeout|undefined;
    const pending=new Promise<Diagnostic[]|undefined>(resolve=>{
      publication=event=>{
        if(event.type==='diagnostics'&&event.session===session&&event.version===revision&&event.path===path)resolve(event.diagnostics);
        if(event.type==='failed'||event.type==='restart')resolve(undefined);
      };
      timer=setTimeout(()=>resolve(undefined),diagnosticWaitMs);
    });
    try{
      await projects.api.language(session,{type:'open',path,language,version:revision,text});
      const issues=await pending;
      check(issues,'not_ready');
      const errors=issues.filter(i=>i.severity===1).length,warnings=issues.filter(i=>i.severity===2).length;
      return {errors,warnings,other:issues.length-errors-warnings,lines:issues.slice(0,12).map(i=>i.range.start.line+1)};
    }finally{
      clearTimeout(timer);publication=undefined;
      await projects.api.language(session,{type:'close',path}).catch(()=>{});
    }
  }
  const local=new LocalProject();
  let services:ServerManager|undefined;
  if(encrypted){
    try{
      const store=(await import('../composition/agent/mcp')).desktopServers(()=>projects.active());
      services=new ServerManager(store,()=>server.refresh(),()=>artworkPaths(root));
    }catch{console.warn('Saved services unavailable. Continuing with native tools.');}
  }
  const external=()=>services?.snapshot().tools??[];
  const policy=bedrockEditor({...projects,current:projects.view},{
    renderParticles:process.versions.electron?(await import('../composition/agent/particleRender')).renderParticles:undefined,
    chooseDirectory:async()=>undefined,webTools:()=>[],
  });
  const desktop=projectTasks(projects,session);
  const server=new LiveServer(life=>{
    const drafts=new Map<string,LiveDocument>();
    let readback:LiveDocument|undefined;
    const documents=async()=>({documents:[...drafts.values()]});
    const current=()=>check(!life.aborted&&projects.view()?.id===session,'scope_changed');
    const work=liveWorkspace<AgentPlatform>({
      session,root,desktop,policy,current,external,key:digest(root),locale:'zh-CN',
      lock:current,release:()=>{},outcome:()=>{},documents,
      afterDeletion:async paths=>{for(const path of paths)drafts.delete(path);return documents();},
      async document(path,commit){
        if(!path)return;
        if(!commit)return drafts.get(path)??(readback?.path===path?readback:undefined);
        const {before,replacement,expires,resources}=commit;
        const prior=drafts.get(path);
        current();
        check(before.path===path&&Date.now()<expires&&(!prior||prior.handle===before.handle&&prior.revision===before.revision),'conflict');
        const text=replacement.replace(/^\uFEFF/,'');
        const diagnostics=await diagnose(path,text);
        current();
        check(Date.now()<expires,'interrupted');
        const doc={...before,text,diagnostics,handle:before.handle||uid(),revision:before.revision+Number(before.text!==text),dirty:true};
        if(commit.save||commit.applyAndSave){
          check(!diagnostics.errors,'verification_failed');
          const result=await projects.api.saveDocument(session,path,replacement,before.disk,resources??true);
          check(result.status==='saved','conflict');
          drafts.delete(path);
          return readback={...doc,dirty:false,disk:result.hash};
        }
        drafts.set(path,doc);
        return doc;
      },
      async credential(){throw new Fault('not_ready');},
      async renderUI(){throw new Fault('unsupported');},
    },life);
    return compactWorkspace({
      async list(signal){
        return [...await work.list(signal),{name:'project_build',description:'Build the saved projection. Optional profile ID.',
          inputSchema:{type:'object',properties:{profile:{type:'string'}},additionalProperties:false}}];
      },
      async call(name,args,signal){
        readback=undefined;
        if(name==='project_build'){
          current();
          check(!drafts.size,'not_ready');
          return projects.api.projectBuild(session,{type:'build',profile:typeof args.profile==='string'?args.profile:undefined});
        }
        return work.call(name,args,signal);
      }
    });
  },external);
  await services?.autoConnect();
  await local.attach(launch.data,visible,async()=>server,launch);
  let done=false;
  const close=async()=>{
    if(done)return;
    done=true;
    local.close();
    services?.reset();
    projects.stopRuntime();
    await projects.api.closeProject(session).catch(()=>{});
    setTimeout(exit,300);
  };
  // A worker stays alive for other attached clients even if its launcher exits.
  let idle=Date.now(),used=false;
  setInterval(()=>{
    if(server.connected){used=true;idle=Date.now();return;}
    if(used&&Date.now()-idle>5000||Date.now()-idle>90000)void close();
    try{process.kill(launch.parent,0);}catch{void close();}
  },1000);
  process.once('SIGTERM',()=>void close());
}

if(require.main===module){
  const launch=JSON.parse(process.env.ML_PROJECT_LAUNCH!);
  delete process.env.ML_PROJECT_LAUNCH;
  void headless(launch,()=>process.exit()).catch(e=>{console.error(e);process.exit(1);});
}
