import {computed,nextTick,reactive,ref,shallowRef,watch,type Ref} from 'vue';
import {useUIMarks} from './uiMarks';
import {changeLine} from '../../../electron/platforms/bedrock/native/quest';
import {documentJson,type Entry} from '../../../electron/platforms/bedrock/bedrock';
import {diagnostic,failure,type Text} from '../../../electron/i18n';
import {buildUI,frameEdit,uiLibrary,type UILayer} from '../../../electron/platforms/bedrock/native/uiScene';
import {parseSample,previewScreens,type ScenePreset} from '../../../electron/platforms/bedrock/native/uiPreviewData';
import {editUI,isUI,previewUISet,type UIEdit,type UIKind} from '../../../electron/platforms/bedrock/native/uiEdit';
import {logicalTexture,readUILibrary,readUITextures,textureKeys,textureMatch,uiAssets} from '../../../electron/platforms/bedrock/native/uiData';
import type {Camera,Point,Rect,Sprite} from '../../../electron/design2d/scene';
import type {Document,useDocuments} from '../documents';
import {resourceType} from '../drag';
import type {NativeEditor} from './editor';
import {decodeSprites} from './uiImages';
import {fillReferenceTextures,type ReferenceTextures} from './uiReference';

export function useUIEditor(session:string,docs:ReturnType<typeof useDocuments>,e:NativeEditor,
    notify:(text:Text)=>void,inspect:()=>void,project:string,docOverride?:Ref<Document|undefined>){
  const activeDoc=docOverride??docs.current;
  const path=computed(()=>isUI(e.kind)&&e.active?e.path:'');
  const marks=useUIMarks(project,path);
  const screen=computed(()=>!!path.value&&e.kind==='uiScreen');
  const revision=computed(()=>activeDoc.value?.revision??0);
  const defaults={id:'',root:'',width:320,height:180,camera:undefined as Camera|undefined,preset:'auto' as ScenePreset,sampleJson:''};
  const positions=new Map<string,typeof defaults>();
  const state=reactive({...defaults});
  // The Monaco model owns the edits. Store only the two selections at an
  // edit boundary so undo can return to a renamed, moved or deleted control.
  type Selection=Pick<typeof defaults,'id'|'root'>;
  type Transition={from:number;before:Selection;after:Selection;transfer?:(undo:boolean)=>void};
  const transitions=new WeakMap<object,Map<number,Transition>>();
  // Registration edits the load list without changing the active screen.
  // Route just this undo step to its owning model while both versions match.
  const registration=shallowRef<{list:Document;at:number;before:number;after:number}>();
  const selection=():Selection=>({id:state.id,root:state.root});
  watch([()=>activeDoc.value,()=>e.kind],([doc,kind],_,cleanup)=>{
    const model=doc?.model;
    if(!model||!isUI(kind))return;
    let last=model.getAlternativeVersionId();
    const listener=model.onDidChangeContent(event=>{
      const current=model.getAlternativeVersionId();
      const history=transitions.get(model);
      if(event.isFlush)history?.clear();
      const linked=registration.value;
      if(linked&&(event.isFlush||(!event.isUndoing&&!event.isRedoing&&
        linked.list.model?.getAlternativeVersionId()!==linked.after)))registration.value=undefined;
      const change=history?.get(event.isUndoing?last:current);
      const target=event.isUndoing&&change?.from===current?change.before:
        event.isRedoing&&change?.from===last?change.after:undefined;
      last=current;
      if(target&&doc===activeDoc.value){
        if(doc.path===path.value)change?.transfer?.(event.isUndoing);
        const view=path.value===doc.path?state:positions.get(doc.path);
        if(view)Object.assign(view,target);
      }
    });
    cleanup(()=>listener.dispose());
  },{immediate:true});
  const sources=shallowRef<Awaited<ReturnType<typeof readUILibrary>>>();
  const images=shallowRef(new Map<string,Sprite>());
  const reference=shallowRef<ReferenceTextures>(new Map());
  const library=shallowRef(uiLibrary([]));
  const loading=ref(false);
  const defs=computed(()=>e.catalog.objects.find(r=>r.kind==='uiDefs'));
  const globals=computed(()=>e.catalog.objects.find(r=>r.kind==='uiVariables'));
  const assets=computed(()=>uiAssets(e.catalog));
  const textures=computed(()=>[...assets.value.textures.keys()].sort());
  const screenNames=computed(()=>e.catalog.objects.filter(r=>r.kind==='uiScreen').map(r=>r.subpack?.relative??r.path.slice(e.catalog.roots.rp?.length??0)));
  const registered=computed(()=>sources.value?.files.includes(e.data?.relative??''));
  function render(data:unknown){
    const lib=uiLibrary([data],{...library.value.globals,...sources.value?.library.globals});
    if(sources.value)for(const [name,def] of sources.value.external.definitions)
      if(!lib.definitions.has(name))lib.definitions.set(name,def);
    for(const [name,def] of library.value.definitions)if(!lib.definitions.has(name))lib.definitions.set(name,def);
    return buildUI(data,state.width,state.height,lib,{focus:state.root,preset:state.preset,
      sample:parseSample(state.sampleJson)});
  }
  const scene=computed(()=>render(screen.value?e.data?.body:undefined));
  const preview=shallowRef<ReturnType<typeof previewUISet>>();
  const previewName=ref<string>();
  function clearPreview(){preview.value=undefined;previewName.value=undefined}
  watch([path,revision,()=>state.id,()=>e.locked],clearPreview,{flush:'sync'});
  function previewSet(values:Record<string,unknown>){
    if(!screen.value||e.locked||!selected.value||selected.value.readOnly)return;
    try{preview.value=previewUISet(e.data?.body,state.id,values)}
    catch{clearPreview()} // Partial input, e.g. an unfinished texture path.
  }
  function previewBinding(edit:UIEdit){
    const doc=activeDoc.value;
    if(!screen.value||!doc?.model||e.locked||edit.node!==state.id||selected.value?.readOnly)return;
    try{
      const result=editUI('uiScreen',path.value,doc.model.getValue(),edit);
      preview.value=documentJson(path.value,result.text);
    }catch{clearPreview()}
  }
  const displayed=computed(()=>preview.value?render(preview.value):scene.value);
  const viewSelection=computed(()=>displayed.value.nodes.get(state.id));
  const root=computed(()=>scene.value.primary);
  const sceneNamespace=computed(()=>e.data?.body.namespace??'');
  const templates=computed(()=>{
    const names=new Set(scene.value.roots.map(r=>e.data?.body.namespace+'.'+r.name));
    for(const name of previewScreens)if(library.value.definitions.has(name))names.add(name);
    for(const entry of e.catalog.objects)if(entry.kind==='uiScreen'&&entry.path!==path.value)
      for(const id of entry.uiControls??[])names.add(id);
    return [...names].sort();
  });
  const roots=computed(()=>displayed.value.primary?[displayed.value.primary]:[]);
  const selected=computed(()=>scene.value.nodes.get(state.id));
  async function locateTemplate(ref:string){
    const find=()=>scene.value.roots.find(n=>sceneNamespace.value+'.'+n.name===ref);
    if(!find()){
      const entry=e.catalog.objects.find(r=>r.kind==='uiScreen'&&r.uiControls?.includes(ref));
      if(!entry)return;
      await docs.open(entry.path);
      await nextTick();
      if(path.value!==entry.path)return;
    }
    const node=find();
    if(node)select(node.id);
  }
  function canToggleVisibility(id:string){
    const n=scene.value.nodes.get(id);
    return n&&!e.locked&&!n.readOnly&&!n.boundFields.includes('visible')&&
      typeof (n.declared.visible??n.inherited?.visible??true)==='boolean';
  }
  function toggleVisibility(id:string){
    const n=scene.value.nodes.get(id);
    if(n&&canToggleVisibility(id))set({visible:!(n.attributes.visible??true)},id);
  }
  function select(id:string,reveal=true){
    state.id=id;
    let n=scene.value.nodes.get(id);
    while(n?.parent)n=scene.value.nodes.get(n.parent);
    if(n)state.root=n.id;
    if(reveal&&id)inspect();
  }
  watch(path,(next,old)=>{
    registration.value=undefined;
    if(old)positions.set(old,{...state});
    for(const key of positions.keys())if(!docs.files.some(d=>d.path===key))positions.delete(key);
    Object.assign(state,defaults,positions.get(next));
    sources.value=undefined;images.value=new Map();
    if(screen.value&&!scene.value.nodes.has(state.id))select(root.value?.id??'',false);
  },{immediate:true,flush:'sync'});
  watch(scene,s=>{
    if(state.id&&!s.nodes.has(state.id))select(root.value?.id??'',false);
    if(!state.root&&root.value)state.root=root.value.id;
  });
  const drafts=computed(()=>path.value?docs.files.filter(d=>d.path!==path.value&&d.model&&/(\bui\/).*\.json$/.test(d.path))
    .map(d=>d.path+':'+d.revision).join('|'):'');
  const cache=new Map<string,Promise<string>>();
  watch(()=>e.catalog,()=>cache.clear());
  function reader(stale:()=>boolean){
    return async (entry:Entry)=>{
      if(stale())throw failure('documents.changed');
      const doc=docs.files.find(d=>d.path===entry.path);
      if(doc?.external)throw failure('documents.changed');
      if(doc?.model)return doc.model.getValue();
      const key=entry.path+'#'+entry.hash;
      let value=cache.get(key);
      if(!value){
        value=window.desktop.readDocument(session,entry.path).then(file=>{
          if(entry.hash&&entry.hash!==file.hash)throw failure('documents.changed');
          return file.content;
        });
        if(cache.size>=64)cache.delete(cache.keys().next().value!);
        if(entry.kind!=='texture')cache.set(key,value);
        value.catch(()=>cache.delete(key));
      }
      return value;
    };
  }
  const links=computed(()=>screen.value?e.data?.links.filter(l=>l.type==='uiControl').map(l=>l.id).join('|'):'');
  watch([path,()=>e.catalog,drafts,links],(_,__,cleanup)=>{
    loading.value=false;
    if(!screen.value||!e.data)return;
    let stale=false;cleanup(()=>{stale=true});
    loading.value=true;
    void readUILibrary(e.catalog,path.value,e.data.body,reader(()=>stale)).then(value=>{
      if(!stale)sources.value=value;
    }).catch(err=>{if(!stale)notify(diagnostic(err))}).finally(()=>{if(!stale)loading.value=false});
  },{immediate:true});
  const keys=computed(()=>{
    if(!path.value)return [];
    if(e.kind==='uiTexture')return [logicalTexture(e.data?.relative?.replace(/\.json$/,'')??'')];
    return textureKeys(roots.value);
  });
  const missing=computed(()=>keys.value.filter(key=>!images.value.has(key)));
  watch([path,()=>JSON.stringify(keys.value),()=>e.catalog,drafts,reference,()=>e.kind==='uiTexture'?revision.value:0],(_,__,cleanup)=>{
    if(!keys.value.length){images.value=new Map();return}
    let stale=false;
    const timer=setTimeout(async()=>{
      try{
        const read=reader(()=>stale);
        const data=await readUITextures(e.catalog,keys.value,read);
        if(screen.value&&reference.value.size)await fillReferenceTextures(data,keys.value,reference.value,assets.value.textures,()=>stale,async id=>{
          const config=textureMatch(assets.value.configs,id);
          if(config)return documentJson(config.path,await read(config));
        });
        if(stale)return;
        const next=await decodeSprites(data,()=>!stale);
        if(!stale)images.value=next;
      }catch(err){if(!stale)notify(diagnostic(err))}
    },35);
    cleanup(()=>{stale=true;clearTimeout(timer)});
  },{immediate:true});

  function commit(edit:UIEdit,rev=revision.value){
    const doc=activeDoc.value;
    if(e.locked||!e.data||!isUI(e.kind)||!doc?.model||doc.path!==path.value||doc.revision!==rev)throw failure('documents.changed');
    const model=doc.model,from=model.getAlternativeVersionId(),before=selection();
    const raw=model.getValue(),result=editUI(e.kind,doc.path,raw,edit);
    if(result.text===raw)return;
    docs.replaceJson(doc,raw,result.text);
    if(result.select!==undefined){
      if(!result.select)state.root='';
      select(result.select||root.value?.id||'',false);
    }
    if(!screen.value)return;
    const history=transitions.get(model)??new Map<number,Transition>();
    const transfer=edit.node&&['move','rename','remove'].includes(edit.action)?
      marks.transition(edit.node,edit.action==='remove'?undefined:result.select):undefined;
    history.set(model.getAlternativeVersionId(),{from,before,after:selection(),transfer});
    if(history.size>500)history.delete(history.keys().next().value!);
    transitions.set(model,history);
  }
  function apply(edit:UIEdit,rev=revision.value){
    try{commit(edit,rev);return true}
    catch(err){notify(diagnostic(err));return false}
  }
  async function rename(id:string,name:string,rev:number){
    if(scene.value.nodes.get(id)?.readOnly)throw failure('ui.invalid');
    commit({action:'rename',node:id,name},rev);
  }
  const editable=computed(()=>!!path.value&&!e.locked&&activeDoc.value?.path===path.value);
  function historyTarget(action:'undo'|'redo'){
    const current=activeDoc.value;
    if(!editable.value||!current?.model||!current.revision)return;
    const entry=registration.value;
    let target=current;
    if(entry&&current.model.getAlternativeVersionId()===entry.at&&docs.files.includes(entry.list)&&
      entry.list.revision&&entry.list.model?.getAlternativeVersionId()===(action==='undo'?entry.after:entry.before))
      target=entry.list;
    if(!target.model||target.readOnly||target.external||target.saving)return;
    if(action==='undo'?target.model.canUndo():target.model.canRedo())return target.model;
  }
  const canUndo=computed(()=>!!historyTarget('undo'));
  const canRedo=computed(()=>!!historyTarget('redo'));
  const dirty=computed(()=>!!path.value&&!!activeDoc.value?.dirty);
  async function history(action:'undo'|'redo'){
    const model=historyTarget(action);
    if(!model)return false;
    try{
      await model[action]();
      return true;
    }catch(err){notify(diagnostic(err));return false}
  }
  async function save(){
    const doc=activeDoc.value;
    docs.commitInspector();
    if(!editable.value||!doc||activeDoc.value!==doc)return false;
    return docs.save(doc);
  }
  function set(values:Record<string,unknown>,id=state.id){
    return apply({action:'set',node:id,valueJson:JSON.stringify(values)});
  }
  function frame(id:string,rect:Rect,rev:number){
    if(marks.locked(id))return;
    const n=scene.value.nodes.get(id);
    const change=n&&frameEdit(n,rect,scene.value.nodes.get(n.parent));
    if(change)apply(change,rev);
  }
  function add(kind:string,top=false,rev=revision.value){
    const n=selected.value;
    if(!top&&n?.readOnly)return;
    const parent=top?'':n?.container?n.id:n?.parent;
    const siblings=parent&&scene.value.nodes.get(parent)?.children;
    const index=siblings&&n&&!n.container?siblings.findIndex(s=>s.id===n.id)+1:undefined;
    const source=kind.startsWith('@')?{template:kind.slice(1)}:{kind};
    if(apply({action:'add',parent,index,...source},rev))inspect();
  }
  function chooseImage(texture:string){
    const n=selected.value;
    if(n?.readOnly)return false;
    if(n?.kind==='image')return set({texture});
    const parent=n?.container?n.id:n?.parent??root.value?.id;
    return apply({action:'add',parent,kind:'image',valueJson:JSON.stringify({texture})});
  }
  function command(action:'duplicate'|'remove'){
    if(selected.value&&!selected.value.readOnly)apply({action,node:state.id});
  }
  function reorder(by:number){
    const n=selected.value;if(!n||marks.locked(n.id))return;
    const parent=scene.value.nodes.get(n.parent);if(!parent)return;
    const index=parent.children.findIndex(k=>k.id===n.id)+by;
    if(index>=0&&index<parent.children.length)apply({action:'move',node:n.id,parent:n.parent,index});
  }
  function drop(transfer:DataTransfer,id:string|undefined,at:Point){
    const file=transfer.getData(resourceType);
    const texture=[...assets.value.textures].find(([,e])=>e.path===file)?.[0];
    if(!texture)return;
    const target=scene.value.nodes.get(id??'');
    if(target?.readOnly)return;
    if(target?.kind==='image'){set({texture},target.id);select(target.id);return}
    const parent=target?.container?target:scene.value.nodes.get(target?.parent??'')??root.value;
    if(!parent?.container||parent.readOnly)return;
    const offset=[Math.round(at.x-parent.x-parent.width/2),Math.round(at.y-parent.y-parent.height/2)];
    apply({action:'add',kind:'image',parent:parent.id,valueJson:JSON.stringify({texture,offset})});
  }
  // Text and binding must be one undoable native edit. Do not replace an
  // existing binding, template, expression or non-literal label implicitly.
  function bindTitle(){
    const n=selected.value,doc=activeDoc.value;
    if(!editable.value||!n||n.readOnly||n.kind!=='label'||n.template||n.declared.bindings!==undefined||
      typeof n.declared.text!=='string'||/^[#$@]/.test(n.declared.text)||!doc?.model)return;
    try{
      const raw=doc.model.getValue();
      const text=editUI('uiScreen',doc.path,raw,{action:'set',node:n.id,valueJson:JSON.stringify({text:'#text'})}).text;
      const binding={binding_type:'global',binding_name:'#hud_title_text_string',binding_name_override:'#text'};
      const after=editUI('uiScreen',doc.path,text,{action:'binding',node:n.id,valueJson:JSON.stringify(binding)}).text;
      const sample=parseSample(state.sampleJson);
      const preview=JSON.stringify({...sample,values:{...sample?.values,[binding.binding_name]:n.declared.text}});
      docs.replaceJson(doc,raw,after);
      if(parseSample(preview))state.sampleJson=preview;
    }catch(err){notify(diagnostic(err))}
  }
  async function appendNotice(file:string,line:string){
    const owner=activeDoc.value,rev=revision.value;
    if(!owner?.model||!editable.value||!screen.value||!e.catalog.objects.some(r=>r.kind==='function'&&r.path===file))return false;
    try{
      const doc=await docs.ensureDocument(file,true);
      if(owner!==activeDoc.value||rev!==revision.value||doc.saving||doc.external||doc.readOnly||!doc.model||!editable.value)
        throw failure('documents.changed');
      const raw=doc.model.getValue(),before=doc.model.getAlternativeVersionId();
      docs.replaceJson(doc,raw,changeLine(raw,line));
      const after=doc.model.getAlternativeVersionId();
      registration.value={list:doc,at:owner.model.getAlternativeVersionId(),before,after};
      return true;
    }catch(err){notify(diagnostic(err));return false}
  }
  async function register(){
    const file=defs.value,relative=e.data?.relative,screenPath=path.value;
    const owner=activeDoc.value,rev=revision.value;
    if(!owner?.model||!file?.hash||!relative||e.locked||!screen.value||e.subpack)return;
    try{
      const doc=await docs.relatedDocument(file.path,file.hash);
      if(path.value!==screenPath||owner!==activeDoc.value||rev!==revision.value||
        doc.saving||doc.external||doc.readOnly||e.locked||!doc.model)throw failure('documents.changed');
      const raw=doc.model.getValue(),before=doc.model.getAlternativeVersionId();
      docs.replaceJson(doc,raw,editUI('uiDefs',file.path,raw,{action:'register',name:relative}).text);
      const after=doc.model.getAlternativeVersionId();
      if(before!==after)registration.value={list:doc,at:owner.model.getAlternativeVersionId(),before,after};
    }catch(err){notify(diagnostic(err))}
  }
  const open=(kind:UIKind)=>{
    const file=kind==='uiVariables'?globals.value:defs.value;
    if(file)void docs.open(file.path);
  };
  return reactive({path,screen,state,revision,scene,sceneNamespace,roots,root,selected,images,missing,loading,sources,defs,globals,registered,
    marks,locateTemplate,canToggleVisibility,toggleVisibility,previewBinding,
    viewSelection,previewSet,previewName,clearPreview,rename,notify,canUndo,canRedo,dirty,undo:()=>history('undo'),redo:()=>history('redo'),save,
    assets,textures,screenNames,keys,reference,library,templates,chooseImage,select,set,apply,frame,add,command,reorder,drop,register,open,bindTitle,appendNotice});
}
export type UIEditor=ReturnType<typeof useUIEditor>;
