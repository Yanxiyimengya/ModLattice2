import {RunWork,emptyActivity} from '../activity';
import type {Tool,Invocation,Reviewer,Identity,Outcome,ToolSpec} from '../core/protocol';
import {shape,choice,str,validate} from '../core/schema';
import type {EditorId} from '../editor/contract';
import type {EditorService,SessionRequest} from '../editor/service';
import {taskAssetRequest} from '../local/assets';
import type {ReferenceFolder} from '../local/external';
import {alive,check,digest,Fault,object,ToolReplyError,uid,type Dict,type Json} from '../node/data';
import {Catalog,Harness} from '../node/runtime';
import type {Attachment,Profile} from '../protocol';
import {budgets} from '../providers/budget';
import {visualContext} from '../providers/image';
import {remoteModel} from '../providers/remote';
import type {Workspace} from './live';
import {RelayedResult} from './live';
import {withMedia} from './bindings';
const rights=['edit','delete','export','assets','system','delegate','runtime'];

export interface DesktopTasks {
  revision():Promise<number>;
  targets():Promise<{selected?:string;targets:{id:string;platform:string;version:string;configured:boolean}[];state?:object}>;
  execute(action:'build'|'run'|'deploy'|'select',target:string,check:()=>Promise<void>):Promise<unknown>;
}
interface Host<P extends EditorId> extends Pick<SessionRequest<P>,'session'|'current'|'document'|'documents'|'renderUI'|'afterDeletion'|'locale'> {
  policy:EditorService<P>;
  key:string;
  root:string;
  folder?:ReferenceFolder;
  profile?:Profile;
  credential(profile:Profile):Promise<string>;
  lock(key:string):void;
  release(key:string):void;
  external():Tool[];
  outcome(outcome:Outcome):void;
  desktop:DesktopTasks;
}

function offered(t:Tool){
  return ['read','external','command','network','mcp','delete','undoCreate','export','import','draft','batch','create','save'].includes(t.access);
}

function retain(t:Tool,task:string,history:{name:string;value:Json}[]):Tool{
  function adapt(ctx:Invocation):Invocation{
    return {...ctx,task,latest(names,predicate){
      for(const item of history){
        if(typeof names==='string'?item.name!==names:!names.includes(item.name))continue;
        const value=structuredClone(item.value);
        if(!predicate||predicate(value))return value;
      }
    }};
  }
  if(t.access==='read')return {...t,run:(x,c)=>t.run(x,adapt(c))};
  return {...t,preview:(x,c)=>t.preview(x,adapt(c)),run:(x,c)=>t.run(x,adapt(c))};
}

export function liveWorkspace<P extends EditorId>(host:Host<P>,life:AbortSignal):Workspace{
  const thread=uid(),identity:Identity={actor:'editor',session:thread,project:host.key};
  const receipts=new Map<string,Dict>(),history:{name:string;value:Json}[]=[];
  const work=new RunWork(thread,emptyActivity(),life,()=>{});
  life.addEventListener('abort',()=>{void work.close('cancelled');},{once:true});
  const assetRequest=taskAssetRequest('',host.root,thread);
  const boundFolder=host.folder,profile=host.profile;
  let attachments:Attachment[]=[],stamp='';
  async function snapshot(){
    const [version,list]=await Promise.all([host.desktop.revision(),host.documents()]);
    host.current();
    const files=list.documents.map(d=>[d.handle,d.revision,d.disk,d.dirty,d.saving,d.external,d.active]);
    const revision=digest(JSON.stringify([version,files,list.pending,list.inspected]));
    const clean=!list.busy&&!Object.values(list.pending??{}).some(Boolean)&&list.documents.every(d=>!d.dirty&&!d.saving&&!d.external);
    return {revision,clean};
  }
  const extra:ToolSpec[]=[
    {name:'studio_sync',description:'Read the project authoring mode, default scope, build targets and current selection. Accept latest project revision. Re-read resources after conflicts.',input:shape()},
  ];
  extra.push({name:'item_undo_create',description:'Undo an unchanged item created in this session using its returned operation.',input:shape({operation:str(36)})});
  extra.push({name:'studio_attach',description:'Replace session uploads. Use text, image data URL or nativeData base64 per file. Refresh tools/list after upload.',
    input:shape({files:{type:'array',minItems:0,maxItems:8,items:shape({name:str(255),text:str(2097152),image:str(10485760),nativeData:str(10485760)},['name'])}})});
  extra.push({name:'studio_targets',description:'Inspect available game targets and run state.',input:shape()},
    {name:'studio_run',description:'Select a configured target, or build, run or deploy a saved project on the selected target. Use exact IDs from studio_targets. Check studio_targets for completion.',input:shape({action:choice('select','build','run','deploy'),target:str(240)})});

  async function dispatch(signal:AbortSignal,name?:string,args:Dict={}){
    const key=uid();
    host.lock(key);
    try{
      const current=()=>{alive(signal);alive(life);host.current();};
      current();
      const extension=extra.find(t=>t.name===name);
      if(extension)validate(extension.input,args);
      const undo=name==='item_undo_create';
      if(undo)check(extension&&typeof args.operation==='string'&&receipts.has(args.operation),'denied');
      const goal=undo?'/undo-create '+args.operation:'ModLattice live workspace';
      const selected=await host.document();
      current();
      const changed=name==='studio_attach';
      if(changed)check(extension,'denied');
      const files=changed?args.files as unknown as Attachment[]:attachments;
      const editor=await host.policy.bind({
        session:host.session,identity,selected,receipts,current,locale:host.locale,assetRequest,
        direct:undo,liveWorkspace:true,permission:'full',document:host.document,documents:host.documents,
        afterDeletion:host.afterDeletion,renderUI:host.renderUI,
        input:{type:'start',session:host.session,thread,goal,mode:'react',profile:'',attachments:undo?[]:files}
      });
      current();
      const state=await snapshot();
      if(stamp!==state.revision){
        history.length=0;
        stamp=state.revision;
      }
      if(name==='studio_sync')return {...state,project:editor.summary(),active:editor.active,rights};
      const verify=async()=>{
        current();const state=await snapshot();current();
        check(state.revision===stamp,'conflict');
        return state;
      };
      const review:Reviewer=async(r)=>{
        await verify();
        return {id:r.id,fingerprint:r.fingerprint,choice:'approve'};
      };
      if(changed){
        attachments=files;history.length=0;return {files:editor.attachments?.names??[]};
      }
      if(name==='studio_targets'||name==='studio_run'){
        check(extension,'denied');
        const info=await host.desktop.targets();
        if(name==='studio_targets')return info;
        const target=info.targets.find(t=>t.id===args.target);
        check(target?.configured&&state.clean&&(args.action==='select'||info.selected===target.id),'not_ready');
        return await host.desktop.execute(args.action as 'build'|'run'|'deploy'|'select',target.id,async()=>{
          check((await verify()).clean,'conflict');
        });
      }
      const external=host.external();
      const folder=boundFolder===host.folder?boundFolder:undefined;
      const authority=editor.authority(identity,{read:true,assetRequest:assetRequest?.grant,externalRoot:folder?.grant,
        endpoints:profile?[profile.endpoint]:[],mcp:external.map(t=>t.name)},review,uid());
      const images=editor.attachments?.images??[];
      const visual=visualContext(images);
      const all=await editor.tools({goal,workspace:!undo,files:editor.attachments?.files,images,visual,
        baseline:selected?.revision},work);
      let forwarded:{content:Dict[];structured?:Dict}|undefined;
      if(!undo){
        all.push(...external.map(tool=>withMedia(tool,{sendImages:false,relay:(content,structured)=>{
          forwarded={content,structured};
        }})));
        if(folder)all.push(host.policy.external(folder));
      }
      const allowed=(t:Tool)=>authority.allows(t.access,t.name)&&offered(t);
      const tools=all.filter(allowed);
      if(!undo)tools.push(...work.tools(profile?{
        identity,domain:host.policy.domain,accepts:host.policy.delegate,focus:host.policy.investigator,
        budget:budgets(profile),project:editor.summary(),endpoint:profile.endpoint,tools,
        model:()=>remoteModel({...profile,replay:[],credential:async()=>{current();return host.credential(profile);}})
      }:undefined).filter(allowed));
      current();
      const domain=host.policy.domain;
      if(!name)return [...extra,...tools,new Catalog(tools,domain).discovery()].map(t=>({
        name:t.name,description:t.description,inputSchema:t.input,...('tags' in t?{tags:t.tags}:{})
      }));
      const tool=tools.find(t=>t.name===name);
      check(tool||name==='find_tools','denied');
      const effect=tool&&tool.access!=='read';
      if(effect)await verify();
      const harness=new Harness({domain,authority,tools:tools.map(t=>retain(t,thread,history)),hint:host.policy.hint,
        limits:{approvalMs:120000,toolMs:45000}});
      const report=await harness.start({mode:'direct',goal,tool:name,input:undo?{}:args},
        {signal,onOutcome:o=>{if(effect)host.outcome(o);}});
      const out=report.turns[0]?.outcomes[0];
      if(out&&!out.result.ok&&out.result.hint){
        const {error,hint}=out.result;
        throw new ToolReplyError(tool?.access==='mcp'?hint:error+' '+hint);
      }
      if(report.status!=='succeeded'||!out?.result.ok)throw new Fault(report.reason??(out&&!out.result.ok?out.result.error:'tool_error'));
      current();
      const value=out.result.value;
      history.unshift({name,value});
      history.length=Math.min(history.length,48);
      if(['artwork_inspect','artwork_animation_preview','particle_preview','particle_compare','particle_tune'].includes(name)&&object(value)&&typeof value.imageIndex==='number'){
        const frame=visual.frames.find(f=>f.id===value.imageIndex)?.image;
        if(frame?.startsWith('data:image/png;base64,'))return new RelayedResult([
          {type:'text',text:JSON.stringify(value)},{type:'image',mimeType:'image/png',data:frame.split(',')[1]}
        ],value);
      }
      if(effect){
        stamp=(await snapshot()).revision;
        const receipt={operation:out.operation,revision:stamp,value};
        if(forwarded)return new RelayedResult(forwarded.content,forwarded.structured??receipt);
        return receipt;
      }
      return value;
    }finally{host.release(key);}
  }
  return {list:signal=>dispatch(signal) as Promise<unknown[]>,call:(name,args,signal)=>dispatch(signal,name,args)};
}
