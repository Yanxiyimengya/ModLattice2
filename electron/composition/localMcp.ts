import {mkdirSync,renameSync,writeFileSync,rmSync,realpathSync,statSync} from 'node:fs';
import {basename,dirname,join,resolve} from 'node:path';
import {digest,uid} from '../agent/node/data';
import type {LiveServer} from '../agent/mcp/live';
import type {ProjectSession} from '../api';
import {platforms} from '../composition';
import type {nativeWorkspace} from '../workspace';

export interface Launch {path:string;create?:boolean;namespace?:string;parent:number;request:string;data:string;headless:boolean}
export function openRequested(projects:ReturnType<typeof nativeWorkspace>,roots:Set<string>,approved:Set<string>,launch:Launch){
  const path=resolve(launch.path);
  if(!launch.create){
    approved.add(path);
    return projects.api.openProject(path);
  }
  const folder=dirname(path);
  roots.add(folder);
  const template=platforms.require().template?.('addon');
  if(!template)throw Error('No addon template');
  return projects.api.createProject(folder,{...template,name:basename(path),defaultScope:'common',namespace:launch.namespace??template.namespace});
}

export function registry(data:string){
  const dir=join(data,'global-mcp');
  mkdirSync(dir,{recursive:true,mode:0o700});
  return dir;
}
export function publish(file:string,value:unknown){
  const tmp=file+'.'+uid();
  writeFileSync(tmp,JSON.stringify(value),{flag:'wx',mode:0o600});
  try{renameSync(tmp,file);}finally{rmSync(tmp,{force:true});}
}

// The gateway retains projectId across editor restarts. instanceId and credentials
// live for just one attachment, even when the same window opens a different project.
export class LocalProject {
  private current?:{file:string;server:LiveServer};
  private epoch=0;
  close(){
    this.epoch++;
    const prev=this.current;
    this.current=undefined;
    if(prev){
      prev.server.stop();
      try{rmSync(prev.file,{force:true});}catch{/* discovery ignores dead processes */}
    }
  }
  async attach(data:string,session:ProjectSession,create:()=>Promise<LiveServer>,launch?:Launch){
    this.close();
    const epoch=this.epoch;
    const server=await create();
    if(epoch!==this.epoch){server.stop();return;}
    const instanceId=uid();
    const file=join(registry(data),'instance-'+instanceId+'.json');
    this.current={file,server};
    try{
      await server.start();
      if(this.epoch!==epoch)return;
      const path=realpathSync.native(session.project.path);
      const info=statSync(path,{bigint:true});
      const projectId=digest([process.platform==='win32'?path.toLowerCase():path,info.dev,info.ino,info.birthtimeNs].join('|')).slice(0,32);
      const endpoint=server.localEndpoint(()=>{
        if(this.epoch!==epoch)return;
        try{publish(file,{...record,catalog:uid()});}catch{/* existing connection remains usable */}
      });
      const record={...endpoint,projectId,instanceId,path,name:session.project.name,
        pid:process.pid,headless:!!launch?.headless,request:launch?.request};
      publish(file,record);
    }catch(e){
      if(epoch===this.epoch){this.close();throw e;}
    }
  }
}
