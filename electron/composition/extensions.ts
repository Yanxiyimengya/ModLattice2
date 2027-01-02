import {utilityProcess} from 'electron';
import {randomUUID} from 'node:crypto';
import {join} from 'node:path';
import type {PluginJob,PluginAction,PluginReply} from '../application/extensions';
import type {nativeWorkspace} from '../workspace';
import {failure} from '../i18n';
import {pluginManager} from '../extensions/manager';
import {patchStack,readItem} from '../platforms/bedrock/agent/editor/bedrock';

function launch(job:PluginJob) {
  const child=utilityProcess.fork(join(__dirname,'../extensions/runner.js'),[],{
    serviceName:'ModLattice plugin',stdio:'ignore',env:{},
  });
  const result=new Promise<number|null>((resolve,reject)=>{
    const fail=()=>reject(failure('plugins.failed'));
    child.once('exit',fail);
    child.once('error',fail);
    const timer=setTimeout(()=>{reject(failure('plugins.timeout'));child.kill();},4000);
    child.once('exit',()=>clearTimeout(timer));
    child.once('message',(message:unknown)=>{
      clearTimeout(timer);
      try {
        if(typeof message!=='string'||message.length>1024)return fail();
        const proposal=JSON.parse(message);
        if(proposal===null)return resolve(null);
        if(proposal.kind!=='item.setMaxStackSize'||Object.keys(proposal).length!==2||
          !Number.isInteger(proposal.value)||proposal.value<1||proposal.value>64)return fail();
        resolve(proposal.value);
      }catch{fail();}
    });
    child.postMessage(job);
  }).finally(()=>child.kill());
  return {child,result};
}

export function desktopPlugins(folder:string,workspace:ReturnType<typeof nativeWorkspace>,pick:()=>Promise<string|undefined>){
  const manager=pluginManager(folder);
  type Catalog=Awaited<ReturnType<typeof manager.current>>;
  type Target={session:string;path:string;owner:string;hash:string;revision:number;catalog:Catalog};
  let pending:(Target&{ticket:string;expires:number;text:string})|undefined;
  let expiry:ReturnType<typeof setTimeout>|undefined;
  function discard(){
    clearTimeout(expiry);
    pending=undefined;
  }
  let running:ReturnType<typeof launch>|undefined;
  function reset(){
    discard();
    running?.child.kill();
  }
  async function verify(target:Target){
    const {session,path,hash,revision,owner,catalog}=target;
    const disk=await workspace.api.readDocument(session,path);
    const history=await workspace.api.projectHistory(session,'status');
    if(disk.hash!==hash||history.revision!==revision||workspace.locations(session).get(path)?.owner!==owner||
      await manager.current()!==catalog)throw failure('documents.changed');
  }
  async function pluginAction(session:string,request:PluginAction):Promise<PluginReply>{
    const project=workspace.current();
    if(!project||project.id!==session)throw failure('errors.closed');
    if(request.type!=='run'){
      const item=pending;
      if(request.type==='cancel'){
        if(item?.ticket===request.ticket&&item.session===session)discard();
        return null;
      }
      if(!item||item.ticket!==request.ticket||item.session!==session)throw failure('documents.changed');
      discard();
      if(item.expires<Date.now())throw failure('documents.changed');
      await verify(item);
      return item.text;
    }
    const {hash,revision,text,command}=request;
    const path=workspace.vfs(session).resolve(request.path);
    const catalog=await manager.current();
    const history=await workspace.api.projectHistory(session,'status');
    const owner=workspace.locations(session).get(path)?.owner;
    const entry=(await workspace.api.catalog(session)).objects.find(item=>item.path===path);
    if(!owner||entry?.kind!=='item')throw failure('plugins.unsupported');
    const target={session,path,hash,owner,catalog,revision:history.revision};
    await verify(target);
    const snapshot={resource:path,revision,dirty:true,text};
    let stack;
    try{stack=readItem(snapshot,project.project).stack;}catch{throw failure('plugins.unsupported');}
    if(typeof stack!=='number')throw failure('plugins.unsupported');
    const job=catalog.job(command,stack);
    if(running)throw failure('errors.conflict');
    discard();
    running=launch(job);
    let next;
    try{next=await running.result;}finally{running=undefined;}
    if(next===null||next===stack)return null;
    await verify(target);
    let replacement;
    try{replacement=patchStack(snapshot,project.project,next).replacement;}catch{throw failure('plugins.unsupported');}
    const ticket=randomUUID();
    discard();
    pending={...target,ticket,expires:Date.now()+120000,text:replacement};
    expiry=setTimeout(discard,120000);
    return {ticket,before:stack,after:next};
  }
  return {
    reset,pluginAction,
    async plugins(request:import('../application/extensions').PluginUpdate){
      const result=await manager.update(request,pick);
      if(request.type!=='list')reset();
      return result;
    },
  };
}
