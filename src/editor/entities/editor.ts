import {read,record,array,finite,text as asText,isObject} from '../../../electron/serialization/values';
import {computed,reactive,ref,shallowReactive,shallowRef,watch,type Ref} from 'vue';
import {documentJson,strictJson,type Entry,type Catalog} from '../../../electron/platforms/bedrock/bedrock';
import {msg,diagnostic,t,type SimpleKey,type Text} from '../../../electron/i18n';
import {seedEntity} from '../../../electron/platforms/bedrock/discovery/entityForms';
import {title,inventory,message} from '../../../electron/platforms/bedrock/discovery/native';
import {context} from '../../../electron/platforms/bedrock/compatibility/target';
import {inspectNative} from '../../../electron/platforms/bedrock/compatibility/inspect';
import {inspectEntity} from '../../../electron/platforms/bedrock/entities/diagnostics';
import {root,client,spawn,property,type SideFile,type Path,type Data} from '../../../electron/platforms/bedrock/entities/schema';
import {actions,assignMotion,animate,batch,changeName,put,type Edit} from '../../../electron/platforms/bedrock/entities/edit';
import {motions,aliasFor} from '../../../electron/platforms/bedrock/controllers/binding';
import {entries} from '../../../electron/platforms/bedrock/controllers/model';
import {motionPicker} from '../animation/resources';
import type {useDocuments} from '../documents';
import type {LogEntry} from '../consoleMessages';
import {useAppearance,type ActorContext} from './appearance';
import {sourceAction} from '../previewDiagnostics';
import {validAlias} from '../../../electron/platforms/bedrock/animationLinks';
import {zh} from '../../../electron/i18n/entity';

export const forms=['overview','components','properties','appearance','motions','spawn'] as const;
export type Page=typeof forms[number]|'groups'|'events';
export function label(key:string){
  if(key.startsWith('minecraft:')&&Object.hasOwn(inventory.entity,key.slice(10)))return title('entity',key);
  if(!Object.hasOwn(zh,'mob.'+key)&&message('components.discovery.'+key,'zh-CN'))return t(('components.discovery.'+key) as SimpleKey);
  const id='mob.'+key.replace(/^minecraft:/,'');
  return Object.hasOwn(zh,id)?t(id as SimpleKey):key;
}
export const options=(values:string[])=>values.map(value=>({value,label:value}));
export const input=(ev:Event)=>(ev.target as HTMLInputElement).value;
export const pieces=(s:string)=>s.split(/[,，\s]+/).filter(Boolean);
function parse(text?:string,file=''){try{return text?documentJson(file,text) as Data:undefined;}catch{return;}}
export function useEntityEditor(session:string,docs:ReturnType<typeof useDocuments>,catalog:Ref<Catalog>,entry:Ref<Entry|undefined>,
  refresh:()=>Promise<void>,notify:(message:Text)=>void,reveal:()=>void){
  const active=computed(()=>entry.value?.kind==='entity'&&!!docs.current.value?.model&&!docs.current.value.sourceMode);
  const path=computed(()=>active.value?docs.selected.value:'');
  const docText=(p:string)=>{
    const d=docs.files.find(f=>f.path===p);
    return d?.revision&&d.model?d.model.getValue():undefined;
  };
  const source=computed(()=>path.value?parse(docText(path.value),path.value):undefined);
  const body=computed<Data>(()=>record(source.value?.[root]));
  const id=computed<string>(()=>asText(read(body.value,'description','identifier'))??'');
  const objects=computed(()=>catalog.value.objects);
  const ctx=computed(()=>context(catalog.value.target??'',asText(source.value?.format_version)));
  const page=ref<Page>('overview'),side=ref<'rp'|'bp'>('bp'),branch=ref(0),condition=ref(0);
  const selection=reactive({events:'',properties:'',groups:'',components:'',inGroup:''});
  const namespace=computed(()=>id.value.split(':')[0]);
  const busy=ref(false);
  const locked=computed(()=>busy.value||!active.value||!id.value||!!docs.current.value?.external||!!docs.current.value?.readOnly);
  function related(kind:SideFile,key:string){
    const matches=computed(()=>id.value?objects.value.filter(o=>o.entityPart?.kind===kind && o.entityPart.id===id.value):[]);
    const file=computed(()=>matches.value.length===1?matches.value[0]:undefined);
    const text=shallowRef<string>();
    let pending=Promise.resolve();
    watch([()=>file.value?.path,()=>file.value?.hash],([p,h],_,cleanup)=>{
      text.value=undefined;
      if(!p||!h){pending=Promise.resolve();return;}
      let stopped=false;cleanup(()=>{stopped=true;});
      pending=window.desktop.readDocument(session,p).then(disk=>{
        if(!stopped&&disk.hash===h&&disk.kind==='text')text.value=disk.content;
      }).catch(error=>{if(!stopped)notify(diagnostic(error));});
    },{immediate:true});
    const doc=computed(()=>docs.files.find(f=>f.path===file.value?.path));
    const raw=computed(()=>file.value?docText(file.value.path)??text.value:undefined);
    const json=computed(()=>parse(raw.value,file.value?.path));
    const ready=computed(()=>!!file.value&&read(json.value,key,'description','identifier')===id.value&&!doc.value?.external);
    return reactive({file,doc,raw,json,ready,whenRead:()=>pending,duplicate:computed(()=>matches.value.length>1)});
  }
  const rp=related('client',client),rules=related('spawn',spawn);
  const desc=computed<Data>(()=>record(read(rp.json,client,'description')));
  const spawns=computed<Data>(()=>record(rules.json?.[spawn]));
  const part=computed<SideFile|undefined>(()=>page.value==='spawn'?'spawn':page.value==='appearance'||page.value==='motions'&&side.value==='rp'?'client':undefined);
  const linked=computed(()=>part.value==='spawn'?rules:part.value==='client'?rp:undefined);
  const history=computed(()=>linked.value?linked.value.doc:docs.current.value);
  function run(action:string){
    if(!linked.value||!['undo','redo'].includes(action))return false;
    const model=history.value?.model;
    if(model&&!locked.value&&!history.value?.external)void (model as typeof model&{undo():Promise<void>;redo():Promise<void>})[action as 'undo'|'redo']();
    return true;
  }
  async function createPart(which:SideFile){
    if(locked.value||!entry.value?.hash)return;
    busy.value=true;
    try{
      await window.desktop.createContent(session,{kind:'entity',id:id.value,name:'',language:'js',entityPart:which,parentHash:entry.value.hash});
      await refresh();
    }catch(error){notify(diagnostic(error));}finally{busy.value=false;}
  }
  function edit(fn:Edit){
    if(locked.value)return;
    const doc=docs.current.value;
    if(!doc?.model)return;
    try{
      if(linked.value){
        const target=linked.value;
        if(!target.ready||!target.file?.hash)return notify(msg('mob.cannotLink'));
        const expected=id.value,key=part.value==='client'?client:spawn;
        busy.value=true;
        const file=target.file.path;
        void docs.editRelated(file,target.file.hash,text=>{
          if(documentJson(file,text)?.[key]?.description?.identifier!==expected)throw new Error(t('mob.cannotLink'));
          const next=fn(text,file);documentJson(file,next);return next;
        }).catch(error=>notify(diagnostic(error))).finally(()=>{busy.value=false;});
      }else{
        const before=doc.model.getValue(),after=fn(before,doc.path);
        documentJson(doc.path,after);docs.replaceJson(doc,before,after);
      }
      return true;
    }catch(error){notify(diagnostic(error));return false;}
  }
  function set(at:Path,value:unknown){return edit(put(at,value));}
  const data=computed<Record<string,Data>>(()=>({events:record(body.value.events),groups:record(body.value.component_groups),
    properties:record(read(body.value,'description','properties')),components:record(body.value.components)}));
  const keys=(name:keyof typeof selection)=>Object.keys(data.value[name]??{});
  function selected(name:'events'|'groups'|'properties'){return computed(()=>keys(name).includes(selection[name])?selection[name]:keys(name)[0]??'');}
  const group=selected('groups'),event=selected('events'),prop=selected('properties');
  const picking=ref(false);
  watch([page,path],()=>{picking.value=false});
  const groupMode=computed(()=>page.value==='groups');
  const components=computed<Data>(()=>groupMode.value?record(data.value.groups[group.value]):data.value.components);
  const component=computed(()=>{const k=groupMode.value?selection.inGroup:selection.components;return Object.hasOwn(components.value,k)?k:Object.keys(components.value)[0]??'';});
  const componentsPath=computed<Path>(()=>groupMode.value?[root,'component_groups',group.value]:[root,'components']);
  const actionTree=computed(()=>{
    const selected=data.value.events[event.value];
    return isObject(selected)?actions(selected,[root,'events',event.value]):[];
  });
  const action=computed(()=>actionTree.value[branch.value]??actionTree.value[0]);
  const propertyPath=computed(()=>[root,'description','properties',prop.value]);
  const inspection=computed(()=>source.value?inspectEntity(source.value,ctx.value):undefined);
  const entityMap=computed<Data>(()=>side.value==='rp'?desc.value:record(body.value.description));
  const maps=computed(()=>Object.fromEntries(Object.entries(record(entityMap.value.animations))
    .filter((pair):pair is [string,string]=>typeof pair[1]==='string')));
  const picker=computed(()=>motionPicker(motions(objects.value,side.value)));
  const aliasUse=computed(()=>{
    const ids=new Set(Object.values(maps.value));
    return new Set(objects.value.filter(o=>o.kind===(side.value==='bp'?'behaviorController':'controller'))
      .flatMap(o=>Object.entries(o.controllerAliases??{}).flatMap(([key,refs])=>ids.has(key)?refs:[])));
  });
  const alias=(id:string)=>aliasFor(id,maps.value,entries(read(entityMap.value,'scripts','animate')).map(r=>r.name));
  function choose(name:keyof typeof selection,value:string){
    selection[name]=value;
    if(name==='groups')selection.inGroup='';
    if(name==='events')branch.value=0;
    reveal();
  }
  const filter=shallowRef<{path:Path;subject:string}>();
  const filterValue=computed(()=>filter.value?read(linked.value?.json??source.value,...filter.value.path):undefined);
  watch([page,side,group,event,component,branch,condition],()=>{filter.value=undefined;});
  function open(key:Page){filter.value=undefined;page.value=key;reveal();}
  const collision=computed(()=>{
    const box=record(data.value.components['minecraft:collision_box']);
    if(typeof box.width==='number'&&typeof box.height==='number'&&Number.isFinite(box.width)&&Number.isFinite(box.height)&&box.width>0&&box.height>0)
      return {width:box.width,height:box.height};
  });
  watch(path,()=>{page.value='overview';side.value='bp';branch.value=condition.value=0;
    for(const k of Object.keys(selection) as (keyof typeof selection)[])selection[k]='';});
  watch(event,()=>{branch.value=0;});
  function addComponent(name:string,localEvent=''){
    if(locked.value||(groupMode.value&&!group.value)||Object.hasOwn(components.value,name))return;
    const value=seedEntity(ctx.value,name,id.value,localEvent);
    if(!value)return;
    if(name==='minecraft:addrider'){
      const ride=components.value['minecraft:rideable']??data.value.components['minecraft:rideable'];
      const families=array(read(ride,'family_types'));
      if((finite(read(ride,'seat_count'))??0)<1||families.length&&!families.includes('chicken')&&!families.includes('mob'))
        return notify(msg('components.discovery.needsSeat'));
    }
    if((value.time_down_event||name==='minecraft:environment_sensor')&&!event.value)return notify(msg('components.discovery.needsEvent'));
    if(isObject(value.time_down_event))value.time_down_event.event=event.value;
    const trigger=read(value,'triggers',0);
    if(name==='minecraft:environment_sensor'&&isObject(trigger))trigger.event=event.value;
    if(set([...componentsPath.value,name],value))choose(groupMode.value?'inGroup':'components',name);
  }
  function namedAt(type:'events'|'groups'|'properties',name:string):Path{
    return type==='properties'?[root,'description','properties',name]:[root,type==='groups'?'component_groups':'events',name];
  }
  function addNamed(type:'events'|'groups'|'properties',kind='bool'){
    const base=namespace.value+':'+({events:'event',groups:'group',properties:'state'}[type]);
    let name=base;
    for(let i=2;keys(type).includes(name);i++)name=base+'_'+i;
    if(set(namedAt(type,name),type==='properties'?property(kind):{}))choose(type,name);
  }
  function rename(type:'events'|'groups'|'properties',old:string,next:string|null){
    const used=[...inspection.value?.refs[type]??[]];
    if(type==='properties'){
      const pattern=/\b(?:query|q)\.(?:has_)?property\s*\(\s*'([^']+)'/gi;
      for(const doc of [source.value,rp.json]){
        if(!doc)continue;
        for(const [,key] of JSON.stringify(doc).matchAll(pattern))used.push(key);
      }
    }
    if(type==='events'){
      const ids=new Set(Object.values(record(read(body.value,'description','animations'))));
      for(const o of objects.value)for(const [k,names] of Object.entries(o.animationEvents??{}))if(ids.has(k))used.push(...names);
    }
    if(edit(changeName(namedAt(type,old),next,used)))choose(type,next??'');
  }
  const appearance=useAppearance(desc,catalog,docText,()=>rp.file?.path);
  // RP files read for the inspector need not have a Monaco tab. Remember
  // successful external lookups while their on-disk version is still current.
  const externalRefs=shallowReactive(new Map<string,{hash?:string;ids:string[];text:string}>());
  watch(objects,files=>{
    for(const [path,ref] of externalRefs)if(!files.some(f=>f.path===path&&f.hash===ref.hash))externalRefs.delete(path);
  });
  watch([()=>rp.file,()=>rp.raw,appearance.external],([file,raw,local])=>{
    if(!file||!raw||!local)return;
    const ids:string[]=[];
    if(local.geometry)ids.push(appearance.look.value.id);
    const skin=read(desc.value,'textures','default');
    if(local.texture&&typeof skin==='string')ids.push(skin);
    if(ids.length)externalRefs.set(file.path,{hash:file.hash,ids,text:raw});
    else externalRefs.delete(file.path);
  });
  function actor(alias:string):ActorContext {
    const properties=Object.keys(data.value.properties).filter(k=>side.value==='bp'||read(data.value.properties,k,'client_sync'));
    return {path:path.value,id:id.value,side:side.value,alias,properties,events:Object.keys(data.value.events),
      refs:{...maps.value},owner:side.value==='rp'?rp.file?.path??'':path.value,look:appearance.look.value};
  }
  async function bindNew(file:string,alias:string,play=false){
    const row=picker.value.exact(file);
    if(!row||locked.value||page.value!=='motions')return notify(msg('mob.cannotLink'));
    const reserved=entries(read(entityMap.value,'scripts','animate')).map(r=>r.name);
    const key=alias||aliasFor(row.id,maps.value,reserved);
    if(!validAlias(key))return notify(msg('assets.invalidAlias'));
    if(Object.hasOwn(maps.value,key)||reserved.includes(key))return notify(msg('assets.aliasTaken'));
    const binding=assignMotion(side.value,key,row.id);
    const change=play?batch(binding,animate(side.value,key,'')):binding;
    if(side.value==='bp'){if(!edit(change))return;}
    else{
      if(!rp.ready||!rp.file?.hash)return notify(msg('mob.cannotLink'));
      busy.value=true;
      try{
        const expected=id.value;
        await docs.editRelated(rp.file.path,rp.file.hash,text=>{
          if(strictJson(text)?.[client]?.description?.identifier!==expected)throw new Error(t('mob.cannotLink'));
          return change(text);
        });
      }finally{busy.value=false;}
    }
    return {key,id:row.id};
  }
  const renders=computed(()=>[...new Set(['controller.render.default',...objects.value.flatMap(e=>e.renderIds??[])])]);
  const problems=computed<LogEntry[]>(()=>{
    if(!active.value)return [];
    const result:LogEntry[]=[];
    for(const [file,json,kind] of [[path.value,source.value,'entity'],[rp.file?.path,rp.json,'appearance'],[rules.file?.path,rules.json,'appearance']] as const){
      if(!file||!json)continue;
      for(const issue of inspectNative(kind,json,catalog.value.target??''))if(issue.code!=='unverified')
        result.push({id:String(result.length),path:file,message:issue.message,location:issue.path.join('.'),level:issue.level,source:'Bedrock',
          action:sourceAction(docs,file,issue.path)});
      const side=kind==='entity'?'bp':'rp';
      const refs=motions(objects.value,side);
      for(const [key,id] of Object.entries(record(read(json,side==='bp'?root:client,'description','animations'))))
        if(typeof id==='string'&&refs.filter(r=>r.id===id&&!r.issue).length!==1)
          result.push({id:String(result.length),path:file,message:msg('ac.resource',{id}),location:key,level:'warning',source:'Bedrock',
            action:sourceAction(docs,file,[side==='bp'?root:client,'description','animations',key])});
    }
    const local=appearance.external.value,look=appearance.look.value,file=rp.file?.path;
    if(file && local){
      function missing(key:string,value:string){
        result.push({id:String(result.length),path:file,message:msg('mob.missing',{name:value}),location:key+'.default',
          level:'warning',source:'Bedrock',action:sourceAction(docs,file!,[client,'description',key,'default'])});
      }
      if(look.invalidModel)missing('geometry',look.id);
      const skin=asText(read(desc.value,'textures','default'))??'';
      if(look.invalidTexture)missing('textures',skin);
    }
    return result;
  });
  return reactive({active,path,session,entry,source,body,id,objects,catalog,page,side,locked,busy,ctx,rp,rules,part,linked,history,run,createPart,
    desc,spawns,condition,branch,actionTree,action,propertyPath,selection,picking,components,component,componentsPath,groupMode,group,event,prop,data,
    aliasUse,picker,entityMap,maps,alias,choose,open,addComponent,addNamed,rename,set,edit,...appearance,renders,filter,filterValue,collision,actor,bindNew,docText,externalRefs,
    hasRP:computed(()=>catalog.value.roots.rp!==undefined),problems,notify});
}
export type EntityEditor=ReturnType<typeof useEntityEditor>;
