import {read,text} from '../../../electron/serialization/values';
import { computed, reactive, ref, watch, onBeforeUnmount, type Ref } from 'vue';
import { object, patch, resourceJson, validAnimationId, type Catalog, type Entry } from '../../../electron/platforms/bedrock/bedrock';
import { diagnostic, msg, type Text } from '../../../electron/i18n';
import { renameKey, type Data } from '../../../electron/platforms/bedrock/controllers/model';
import { editTimeline, keyframes, keyTime, templates, type ActionType } from '../../../electron/platforms/bedrock/controllers/timeline';
import { controllerFindings } from '../../../electron/platforms/bedrock/controllers/diagnostics';
import { context } from '../../../electron/platforms/bedrock/compatibility/target';
import type { useDocuments } from '../documents';
import type { LogEntry } from '../consoleMessages';
import type { ActorContext } from '../entities/appearance';
import { sourceAction } from '../previewDiagnostics';

export function useBehaviorEditor(project:string,docs:ReturnType<typeof useDocuments>,catalog:Ref<Catalog>,
  entry:Ref<Entry|undefined>,notify:(text:Text)=>void,reveal:()=>void,actor:Ref<ActorContext|undefined>) {
  const active=computed(()=>entry.value?.kind==='behaviorAnimation' && !!docs.current.value?.model && !docs.current.value.sourceMode);
  const path=computed(()=>active.value ? docs.selected.value : '');
  const locked=computed(()=>!active.value || !!docs.current.value?.external || !!docs.current.value?.readOnly);
  const source=computed<Data|undefined>(()=>{
    const doc=docs.current.value;
    if (!active.value || !doc?.revision || !doc.model) return;
    try {return resourceJson(doc.model.getValue());} catch { /* Show the source repair action */ }
  });
  const ids=computed(()=>Object.keys(source.value?.animations??{}).filter(k=>object(read(source.value,'animations',k))));
  const choice=ref('');
  const id=computed(()=>ids.value.includes(choice.value)?choice.value:ids.value[0]??'');
  const clip=computed(()=>{
    const row=read(source.value,'animations',id.value);
    return object(row)?row:undefined;
  });
  const points=computed(()=>keyframes(clip.value));
  const end=computed(()=>points.value.at(-1)?.time??0);
  const duration=computed(()=>{
    const seconds=clip.value?.animation_length;
    return typeof seconds==='number' && Number.isFinite(seconds) && seconds>0 ? seconds : end.value || 1;
  });
  const range=computed(()=>Math.max(.05,end.value,duration.value));
  const loop=computed(()=>clip.value?.loop===true);
  const time=ref(0),playing=ref(false),snap=ref(true);
  const selected=ref<string[]>([]);
  const selection=computed(()=>points.value.filter(p=>selected.value.includes(p.key)));
  const point=computed(()=>selection.value.length===1 ? selection.value[0] : undefined);
  const problems=computed<LogEntry[]>(()=>source.value ? controllerFindings('behaviorAnimation',source.value,
    context(catalog.value.target??'',text(source.value.format_version)),catalog.value.behaviorEngine)
      .map((i,n)=>({id:String(n),level:i.level,location:i.path.join('.'),message:i.message,source:'Bedrock',
        action:sourceAction(docs,path.value,i.path)})) : []);
  const store=(file:string)=>'modlattice.behavior.choice.'+JSON.stringify([project,file]);
  watch(path,file=>{
    choice.value=catalog.value.imports[file]?.preview??'';
    try {choice.value=localStorage.getItem(store(file))||choice.value;} catch {}
  },{immediate:true,flush:'sync'});
  watch([path,id],([file,key])=>{
    pause();time.value=0;selected.value=[];
    if (file && key) try {localStorage.setItem(store(file),key);} catch {}
  });
  watch(clip,()=>{pause();time.value=Math.min(time.value,range.value);});
  let raf=0,last=0;
  function pause(){playing.value=false;cancelAnimationFrame(raf);}
  function seek(value:number){pause();time.value=keyTime(Math.min(range.value,Math.max(0,value)));}
  function tick(now:number) {
    if (!active.value || !playing.value || document.hidden) return pause();
    const next=time.value+Math.min((now-last)/1000,.1);
    if (next>=duration.value && !loop.value) return seek(duration.value);
    time.value=next%duration.value;
    last=now;raf=requestAnimationFrame(tick);
  }
  function toggle(){
    if (playing.value) return pause();
    if (time.value>=duration.value) time.value=0;
    last=performance.now();playing.value=true;raf=requestAnimationFrame(tick);
  }
  function hide(){if (document.hidden) pause();}
  document.addEventListener('visibilitychange',hide);
  onBeforeUnmount(()=>{pause();document.removeEventListener('visibilitychange',hide);});
  function update(edit:(text:string)=>string){
    const doc=docs.current.value;
    if (!doc?.model || locked.value) return false;
    try {
      const before=doc.model.getValue(),after=edit(before);
      resourceJson(after);
      docs.replaceJson(doc,before,after);
      return true;
    } catch (error){notify(diagnostic(error));return false;}
  }
  function field(key:'loop'|'animation_length',value:number|boolean) {
    if (key==='animation_length' && (!(Number(value)>0) || Number(value)<end.value)) return notify(msg('ac.timeRange'));
    update(text=>patch(text,['animations',id.value,key],value));
  }
  function define(next?:string|null) {
    const old=id.value;
    if (next===old) return;
    const used=(key:string)=>ids.value.includes(key) || catalog.value.objects.some(o=>o.kind==='behaviorAnimation' && o.path!==path.value && o.animations?.includes(key));
    if (next!==undefined && catalog.value.objects.some(o=>{
      if (o.kind!=='entity') return false;
      const draft=docs.files.find(doc=>doc.path===o.path && doc.dirty);
      if (draft?.model) try {return Object.values(resourceJson(draft.model.getValue())['minecraft:entity']?.description?.animations??{}).includes(old);} catch {return true;}
      return Object.values(o.animationRefs??{}).includes(old);
    })) return notify(msg('ac.inUse'));
    if (next===null) {
      if (ids.value.length>1) update(text=>patch(text,['animations',old],undefined));
      return;
    }
    const prefix=old.slice(0,old.lastIndexOf('.')+1)+'action';
    let name=next??prefix;
    if (next===undefined) for(let n=2;used(name);n++) name=prefix+n;
    if (!validAnimationId(name) || used(name)) return notify(msg('ac.motionIdError'));
    if (update(text=>next===undefined ? patch(text,['animations',name],{animation_length:1,timeline:{}}) :
      renameKey(text,['animations',old],name))) choice.value=name;
  }
  function select(key:string,multiple=false,extend=false){
    const row=points.value.find(p=>p.key===key);
    if (!row) return;
    if (extend && selection.value.length) {
      const from=selection.value[0].time;
      selected.value=points.value.filter(p=>p.time>=Math.min(from,row.time) && p.time<=Math.max(from,row.time)).map(p=>p.key);
    } else if (multiple) selected.value=selected.value.includes(key)?selected.value.filter(k=>k!==key):[...selected.value,key];
    else selected.value=[key];
    seek(row.time);reveal();
  }
  function add(type:ActionType='eventKind',at=time.value){
    const event=actor.value?.events[0];
    const value=type==='eventKind'&&event?'@s '+event:templates[type];
    if (update(text=>editTimeline(text,id.value,{op:'add',time:at,value}))){
      const row=points.value.find(p=>p.time===keyTime(at));if(row) select(row.key);
    }
  }
  function move(delta:number){
    const before=selection.value;
    if (!delta || !before.length) return;
    if (update(text=>editTimeline(text,id.value,{op:'move',delta,keys:before.map(p=>p.key)}))){
      const times=before.map(p=>keyTime(p.time+delta));
      selected.value=points.value.filter(p=>times.includes(p.time)).map(p=>p.key);
      seek(times[0]);
    }
  }
  function action(index:number,value?:string,move?:1|-1){
    const row=point.value;
    if (!row) return;
    update(text=>editTimeline(text,id.value,{op:'action',key:row.key,index,value,move}));
  }
  function remove(){
    const keys=selection.value.map(p=>p.key);
    if (keys.length && update(text=>editTimeline(text,id.value,{op:'delete',keys}))) selected.value=[];
  }
  function command(key:string) {
    if (key==='delete') remove();
    else if (key==='selectAll') selected.value=points.value.map(p=>p.key);
    else return false;
    return true;
  }
  return reactive({active,path,locked,choice,id,ids,clip,points,range,duration,loop,time,playing,snap,selected,selection,point,problems,
    seek,toggle,pause,field,define,select,add,move,action,remove,command,actor});
}
export type BehaviorEditor=ReturnType<typeof useBehaviorEditor>;
