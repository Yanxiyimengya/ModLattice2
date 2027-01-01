import { read } from '../../../electron/serialization/values';
import type {GraphState} from '../nodes/types';
import {computed,reactive,ref,shallowRef,watch,type Ref} from 'vue';
import {documentJson,plugin,resourceDecision,type Catalog,type Entry} from '../../../electron/platforms/bedrock/bedrock';
import {diagnostic,display,failure,t,type Text} from '../../../electron/i18n';
import {inspectNative} from '../../../electron/platforms/bedrock/compatibility/inspect';
import {isNative,profile,namedIds,rootKey,type NativeKind} from '../../../electron/platforms/bedrock/native/registry';
import {writeSequence} from '../../../electron/platforms/bedrock/native/quest';
import {replaceScene,type SceneToken} from '../../../electron/platforms/bedrock/native/dialogue';
import {nativeSummary} from '../../../electron/platforms/bedrock/native/preview';
import {nativeLinks,biomeId} from '../../../electron/platforms/bedrock/native/links';
import {changeLayout,type LayoutAction} from '../../../electron/platforms/bedrock/native/structureLayout';
import {voxelPlan,type BoxEdit} from '../../../electron/platforms/bedrock/native/voxel';
import {replacementPlan,type ReplacementEdit} from '../../../electron/platforms/bedrock/native/biomeReplacement';
import {dimensionPlan,type DimensionEdit} from '../../../electron/platforms/bedrock/native/dimension';
import {useLayerChecks} from './layerChecks';
import {inspectorOnly} from './presentation';
import {stockFog} from '../world/projectEnvironment';
import {moveElement} from '../../../electron/platforms/bedrock/native/featureSource';
import {hasRenderFields} from '../../../electron/platforms/bedrock/native/renderFields';
import {localLightPlan,renderPlan,type RenderEdit,type LocalLightEdit} from '../../../electron/platforms/bedrock/native/renderTrack';
import {editWorldRule,type RuleChange} from '../../../electron/platforms/bedrock/native/worldRule';
import {editFeatureField,type FeatureChange} from '../../../electron/platforms/bedrock/native/featureFields';
import {catalogPlan,blockEventPlan,type CatalogEdit,type EventEdit} from '../../../electron/platforms/bedrock/blocks/catalog';
import {editPlacement,type PlacementEdit} from '../../../electron/platforms/bedrock/native/placement';
import {splitBiome,type Side} from '../../../electron/platforms/bedrock/native/biomeDocument';
import {editOre,type OreEdit} from '../../../electron/platforms/bedrock/native/ore';
import {editScatter,scatterInfo,type ScatterEdit} from '../../../electron/platforms/bedrock/native/scatter';
import {visualPlan,musicPlan,type VisualEdit,type MusicEdit} from '../../../electron/platforms/bedrock/native/clientBiome';
import {structureText,type StructureView} from '../../../electron/platforms/bedrock/native/structureView';
import {patchRendering,renderingHint,renderingKind} from '../../../electron/platforms/bedrock/native/renderManifest';
import type {Field,ReferenceReport} from '../../../electron/platforms/bedrock/references/graph';
import type {Project} from '../../start/projects';
import type {Document,useDocuments} from '../documents';

const related:Partial<Record<NativeKind,NativeKind[]>>={
  feature:['featureRule'],structure:['templatePool'],templatePool:['jigsaw'],jigsaw:['structureSet'],
  biome:['clientBiome'],clientBiome:['biome'],fog:['clientBiome'],function:['tick'],soundDefinitions:['soundEvents','musicDefinitions'],
  aimCategories:['aimPreset'],
};
export function useNativeEditor(session:string,project:Project,docs:ReturnType<typeof useDocuments>,
  catalog:Ref<Catalog>,entry:Ref<Entry|undefined>,onOpen:()=>void,
  override?:{doc:Ref<Document|undefined>;entry:Ref<Entry|undefined>}) {
  const model=override?.doc??docs.current;
  const targetEntry=override?.entry??entry;
  const biome=computed(()=>model.value?.biome);
  const biomeSide=ref<Side>('biome');
  watch(()=>model.value?.path,()=>{biomeSide.value=biome.value?.biome?'biome':'clientBiome';},{immediate:true});
  const subpack=computed(()=>targetEntry.value?.subpack);
  const kind=computed(()=>{
    if(biome.value)return biomeSide.value;
    const k=subpack.value?.kind??targetEntry.value?.kind;
    return isNative(k) && model.value?.model?k:undefined;
  });
  const scoped=computed(()=>{
    const folder=subpack.value?.folder;
    if (!folder) return catalog.value;
    const files=catalog.value.objects.filter(e=>e.subpack?.folder===folder);
    const replaced=new Set(files.map(e=>e.subpack!.base));
    const objects=catalog.value.objects.filter(e=>!e.subpack && !replaced.has(e.path));
    for (const entry of files) {
      const {kind,ids}=entry.subpack!;
      if (kind) objects.push({...entry,kind,id:ids?.[0],nativeIds:ids,soundIds:kind==='soundDefinitions'?ids?.filter(id=>id!=='sounds/sound_definitions.json'):undefined,
        namedSoundIds:kind==='soundEvents'?ids?.filter(id=>id!=='sounds.json'):undefined});
    }
    return {...catalog.value,objects};
  });
  const active=computed(()=>override?!!kind.value:!!kind.value && !model.value?.sourceMode);
  // Resolve display text only after a path has been chosen by the native index.
  const namesByPath=computed(()=>new Map(scoped.value.objects.flatMap(row=>
    row.editorName || row.gameName && row.gameName!==row.id ? [[row.path,row.label] as const] : [])));
  const visual=computed(()=>override?false:active.value && !inspectorOnly(kind.value) &&
    (kind.value!=='camera'||data.value?.body?.inherit_from==='minecraft:free'));
  const path=computed(()=>active.value?(biome.value?.[biomeSide.value]??model.value!.path):'');
  const locked=computed(()=>!active.value || !!(model.value?.external || model.value?.saving || model.value?.readOnly) ||
    kind.value==='voxelShape' && id.value.startsWith('minecraft:'));
  const state=computed(()=>{
    if (!active.value || !kind.value || !model.value?.model) return;
    const k=kind.value;
    const version=model.value.revision;
    const relative=subpack.value?.relative??path.value.slice(catalog.value.roots[profile(k).pack]?.length??0);
    try {
      const source=model.value.model.getValue();
      const raw=biome.value?splitBiome(source).texts[biomeSide.value]!:source;
      const data=k==='function'?raw:documentJson(path.value,raw);
      const root=rootKey(k,data);
      const ids=namedIds(k,data,relative);
      const links=nativeLinks(k,data,relative);
      return {version,kind:k,relative,root,data,ids,links,body:root?data?.[root]:data,summary:nativeSummary(k,data),
        issues:inspectNative(k,data,project,catalog.value.behaviorEngine,relative,catalog.value.objects),error:undefined};
    } catch (e) {return {error:diagnostic(e),version,kind:k,relative}}
  });
  const data=computed(()=>state.value?.summary?state.value:undefined);
  // Share one verified stock definition between the resource row and the
  // preview. Unresolved IDs and broken project overrides stay diagnosable.
  const vanillaFog=shallowRef<{id:string;settings:NonNullable<Awaited<ReturnType<typeof stockFog>>>}>();
  watch([()=>kind.value==='clientBiome'?data.value?.body?.components?.['minecraft:fog_appearance']?.fog_identifier:undefined,scoped],
    async([id,scope],_,cleanup)=>{
      vanillaFog.value=undefined;
      if(typeof id!=='string')return;
      let stale=false;
      cleanup(()=>stale=true);
      const settings=await stockFog(session,scope,data.value?.body);
      if(settings&&!stale)vanillaFog.value={id,settings};
    },{immediate:true});
  const id=computed(()=>data.value?.ids?.[0]??targetEntry.value?.id??targetEntry.value?.path.split('/').at(-1)??'');
  const next=computed(()=>kind.value && !subpack.value?(related[kind.value]??[]).flatMap(k=>{
    const dest=profile(k);
    const key=dest.file && catalog.value.roots[dest.pack]+dest.file;
    if (!resourceDecision(project,k).allowed || catalog.value.roots[dest.pack]===undefined ||
      key && catalog.value.objects.some(e=>e.path===key)) return [];
    const pair = k==='biome'||k==='clientBiome';
    // A fog can create just the client side. Offer its missing behavior side
    // until both outputs are bound to the same source.
    if(pair&&biome.value?.[k])return [];
    if (k==='biome' && biomeId(id.value).startsWith('minecraft:')) return [];
    const matches=pair?catalog.value.objects.filter(row=>row.kind===k &&
      row.nativeIds?.some(name=>biomeId(name)===biomeId(id.value))):[];
    if (matches.length>1) return [];
    const existing=matches[0]?.path;
    if (kind.value==='soundDefinitions' && !targetEntry.value?.soundIds?.length) return [];
    const target=kind.value==='soundDefinitions'?targetEntry.value?.soundIds?.[0]:id.value;
    return target?[{kind:k,target,existing,label:existing?namesByPath.value.get(existing)??plugin(k).label:t('studio.new',{kind:plugin(k).label})}]:[];
  }):[]);
  const sound=ref(''),lightPreview=ref(''),renderDraft=shallowRef<{key:string;value:unknown;time?:number}>();
  const lightBlock=ref('');
  const skyControls=(hour:number)=>reactive({hour,chunks:16,water:false,underwater:false,canDive:false,baseline:false});
  const regular=skyControls(15.5),lighting=skyControls(21);
  const worldPreview=computed(()=>kind.value==='localLights'?lighting:regular);
  const cameraDraft=shallowRef<import('./cameraTransform').CameraDraft>();
  const previewField=shallowRef<{path:Field;value:unknown}>();
  const focus=ref<Field>([]);
  const portRequest=ref<{path:string;index:number}>();
  const selection=ref(0);
  const voxel=reactive<{mode:'original'|'collision';resize?:import('../../../electron/platforms/bedrock/native/voxel').Box;draft?:import('../../../electron/platforms/bedrock/native/voxel').Box}>({mode:'original'});
  // Session-only workspace state follows the open document, including across
  // source view and tab changes. Closing it releases the graph and camera.
  const newWorkspace=(kind:string)=>reactive({
    mode:kind==='structureSet'?'spread':'perspective',seed:1,lockSeed:false,limit:20,region:undefined as number|undefined,
    selected:0,solo:false,expanded:true,depthCap:'0',issuesOnly:false,selectedIds:[path.value],
    history:undefined as {owner:number;target:string;revision:number}|undefined,
    graph:{} as GraphState,selection:0,linked:'',
  });
  const workspaces=new WeakMap<Document,ReturnType<typeof newWorkspace>>();
  const generation=computed(()=>{
    const doc=model.value,k=kind.value;
    if(!doc||!active.value||!k||!['templatePool','jigsaw','structureSet','feature','featureRule','dialogue'].includes(k))return;
    if(!workspaces.has(doc))workspaces.set(doc,newWorkspace(k));
    return workspaces.get(doc);
  });
  const linkedPath=ref('');
  const linkedError=shallowRef<Text>();
  const linkedDoc=computed(()=>linkedPath.value?docs.files.find(d=>d.path===linkedPath.value):undefined);
  // Restore keyboard undo only while both documents are still at the edit
  // seen here. An edit made in a different tab must not be undone by surprise.
  const linkedHistory=computed(()=>{
    const ticket=generation.value?.history;
    return !!ticket&&ticket.target===linkedPath.value&&ticket.owner===model.value?.revision&&ticket.revision===linkedDoc.value?.revision;
  });
  function rememberEdit(doc:Document){
    if(generation.value&&model.value)generation.value.history={owner:model.value.revision,target:doc.path,revision:doc.revision};
  }
  function inspectLinked(targetPath?:string){
    if(generation.value&&targetPath!==linkedPath.value)generation.value.history=undefined;
    linkedError.value=undefined;
    if(!targetPath||targetPath===path.value){linkedPath.value='';return;}
    linkedPath.value=targetPath;
  }
  function isDirtyPath(targetPath:string){
    return docs.files.some(d=>(d.path===targetPath||d.biome?.clientBiome===targetPath)&&d.dirty);
  }
  watch([linkedPath,()=>linkedDoc.value?.revision],async([target],_,cleanup)=>{
    if(!target){linkedError.value=undefined;return;}
    if(linkedDoc.value?.model)return;
    let stale=false;cleanup(()=>{stale=true;});
    try{
      await docs.ensureDocument(target,true);
    }catch(err){if(!stale)linkedError.value=diagnostic(err);}
  },{immediate:true});
  const linked=computed(()=>{
    const target=linkedPath.value;
    if(!target)return;
    const row=scoped.value.objects.find(o=>o.path===target);
    const k=row?.subpack?.kind??row?.kind;
    if(!isNative(k))return;
    const doc=linkedDoc.value;
    const text=doc?.model?.getValue();
    const version=doc?.revision??0;
    const isLocked=!!(doc?.external||doc?.saving||doc?.readOnly);
    const identity={path:target,kind:k,id:row?.id??target,dirty:!!doc?.dirty,external:!!doc?.external,locked:isLocked,version,
      data:undefined,root:undefined,body:undefined,canUndo:false,canRedo:false};
    if(text===undefined)return {...identity,loading:!linkedError.value,error:linkedError.value};
    try{
      const data=k==='function'?text:k==='structure'?JSON.parse(text):documentJson(target,text);
      const root=rootKey(k,data);
      const body=root?data?.[root]:data;
      return {...identity,loading:false,data,root,body,canUndo:doc?.model?.canUndo(),canRedo:doc?.model?.canRedo(),error:linkedError.value};
    }catch(err){
      return {...identity,loading:false,error:diagnostic(err)};
    }
  });
  // Load the same document before enabling controls. The first change and
  // Ctrl+S in the same turn must observe the same undoable model.
  function editLinked(field:Field,value:unknown){
    editLinkedMany([{keys:field,value}]);
  }
  function editLinkedMany(changes:{keys:Field;value:unknown}[]){
    const doc=linkedDoc.value;
    if(!doc||!changes.length)return;
    linkedError.value=undefined;
    try{
      if(doc.external||doc.readOnly||doc.saving||!doc.model)throw failure('documents.changed');
      const revision=doc.revision;
      docs.editMany(changes,doc);
      if(doc.revision!==revision)rememberEdit(doc);
    }catch(err){linkedError.value=diagnostic(err);}
  }
  const commitAction=shallowRef<()=>void>();
  function editFunction(lines:string[],revision:number,related=false){
    const doc=related?linkedDoc.value:model.value;
    if(!doc?.model||doc.external||doc.readOnly||doc.saving||doc.revision!==revision||
      (related?linked.value?.kind:kind.value)!=='function')return;
    const before=doc.model.getValue();
    docs.replaceJson(doc,before,writeSequence(before,lines));
    if(related&&revision!==doc.revision)rememberEdit(doc);
  }
  function undoLinked(direction:'undo'|'redo'='undo'){
    const doc=linkedDoc.value;
    if(doc&&docs.undoDocument(doc,direction)){rememberEdit(doc);linkedError.value=undefined;}
  }
  watch([path,generation],([,workspace],[,previous])=>{
    if(previous){previous.selection=selection.value;previous.linked=linkedPath.value;}
    selection.value=workspace?.selection??0;focus.value=[];sound.value='';lightPreview.value='';
    lightBlock.value='';worldPreview.value.baseline=false;worldPreview.value.underwater=false;
    previewField.value=undefined;renderDraft.value=undefined;cameraDraft.value=undefined;
    voxel.mode='original';voxel.draft=voxel.resize=undefined;
    linkedPath.value=workspace?.linked??'';linkedError.value=undefined;
  });
  function selectScene(id:string) {
    const index=data.value?.body?.scenes?.findIndex((s:unknown)=>read(s,'scene_tag')===id);
    if(index>=0) selection.value=index;
  }
  const report=shallowRef<ReferenceReport>();
  const issue=shallowRef<Text>();
  const pending=shallowRef(false);
  watch(path,p=>{if (p) onOpen()},{immediate:true});
  watch([path,catalog,()=>path.value && docs.files.filter(d=>d.model && d.dirty)
    .map(d=>d.path+'@'+d.revision).join('\n')],([file],[previous],cleanup)=>{
    if(!generation.value||file!==previous)report.value=undefined;
    issue.value=undefined;
    pending.value=!!file;
    if (!file) return;
    let stale=false;
    const timer=setTimeout(async()=>{
      try {
        const drafts=docs.files.filter(d=>d.model && d.dirty && !d.readOnly).map(d=>({path:d.path,text:d.model!.getValue()}));
        const value=await window.desktop.references(session,{paths:[file],drafts,assembly:true});
        if (!stale) report.value=value;
      } catch(e) {if (!stale) {report.value=undefined;issue.value=diagnostic(e)}}
      finally {if (!stale) pending.value=false}
    },130);
    cleanup(()=>{stale=true;clearTimeout(timer)});
  },{immediate:true});
  function reorder(field:Field,from:number,to:number,revision:number) {
    if(from===to)return;
    transform(raw=>{
      const bom=Number(raw.startsWith('\uFEFF'));
      return raw.slice(0,bom)+moveElement(raw.slice(bom),biome.value?[biomeSide.value,...field]:field,from,to);
    },revision);
  }
  function transform(apply:(raw:string)=>string,revision:number) {
    const doc=model.value;
    if(locked.value || !data.value || !doc?.model || revision!==doc.revision || kind.value==='structure') return;
    const before=doc.model.getValue();
    try {
      const after=apply(before);
      if(after!==before) docs.replaceJson(doc,before,after);
    } catch(error) {issue.value=diagnostic(error)}
  }
  function sceneTarget(field:Field,command:string,token:SceneToken,next:string,revision:number) {
    if(kind.value==='dialogue')transform(raw=>replaceScene(raw,field,command,token,next),revision);
  }
  function edit(field:Field,value:unknown,revision?:number) {
    if (locked.value || !data.value || revision!==undefined && revision!==model.value?.revision) return;
    if(biome.value){
      if(field.at(-1)==='identifier'&&field.length===3)return;
      return docs.editJson([biomeSide.value,...field],value,model.value);
    }
    docs.editJson(field,value,model.value);
  }
  function renameBiome(value:string){
    if(biome.value?.biome&&data.value&&!locked.value&&value!==id.value)docs.editJson(['identifier'],value,model.value);
  }
  function sideChanges(changes:{keys:Field;value:unknown}[]){
    docs.editMany(biome.value?changes.map(c=>({...c,keys:[biomeSide.value,...c.keys]})):changes,model.value);
  }
  function changeBox(edit:BoxEdit,revision?:number) {
    if (locked.value || kind.value!=='voxelShape' || !data.value || revision!==model.value?.revision)
      throw failure('documents.changed');
    docs.editMany(voxelPlan(data.value.data,edit),model.value);
  }
  function changeReplacement(edit:ReplacementEdit,revision?:number) {
    if (locked.value || kind.value!=='biome' || !data.value || revision!==model.value?.revision)
      throw failure('documents.changed');
    sideChanges(replacementPlan(data.value.data,project,edit));
  }
  function changeDimension(edit:DimensionEdit,revision?:number) {
    if (locked.value || kind.value!=='dimension' || !data.value || revision!==model.value?.revision)
      throw failure('documents.changed');
    docs.editMany(dimensionPlan(data.value.data,project,edit,catalog.value.platforms?.find(r=>r.path===path.value)?.scope??'bedrock'),model.value);
  }
  function changeRendering(edit:RenderEdit|LocalLightEdit,revision?:number) {
    if (locked.value || !data.value || revision!==model.value?.revision) throw failure('documents.changed');
    if ('block' in edit && kind.value==='localLights') docs.editMany(localLightPlan(data.value.data,project,edit),model.value);
    else if ('field' in edit && hasRenderFields(kind.value)) docs.editMany(renderPlan(kind.value,data.value.data,project,edit),model.value);
    else throw failure('documents.changed');
  }
  function changeWorldRule(edit:RuleChange,revision?:number) {
    const current=kind.value;
    if (current!=='jigsaw' && current!=='featureRule') throw failure('documents.changed');
    featureChange(raw=>editWorldRule(raw,current,project,edit),revision,false,current);
  }
  function changeFeatureField(edit:FeatureChange,revision?:number) {
    if (locked.value || kind.value!=='feature' || !data.value || revision!==model.value?.revision)
      throw failure('documents.changed');
    featureChange(raw=>editFeatureField(raw,project,edit),revision);
  }
  function patchBlockCatalog(edit:CatalogEdit|EventEdit,revision?:number) {
    const events='group' in edit;
    if (locked.value || kind.value!==(events?'soundEvents':'blockCatalog') || !data.value || revision!==model.value?.revision)
      throw failure('documents.changed');
    docs.editMany(events?blockEventPlan(data.value.data,project,edit):catalogPlan(data.value.data,edit),model.value);
  }
  function editVisual(edit:VisualEdit|MusicEdit,revision?:number) {
    if (locked.value || kind.value!=='clientBiome' || !data.value || revision!==model.value?.revision)
      throw failure('documents.changed');
    sideChanges('mode' in edit?musicPlan(data.value.data,project,edit):visualPlan(data.value.data,project,edit));
  }
  const scatter=computed(()=>kind.value==='feature'||kind.value==='featureRule'?scatterInfo(data.value?.data,project):undefined);
  function featureChange(apply:(raw:string)=>string,revision:number|undefined,preview=false,resource?:'jigsaw'|'featureRule') {
    const doc=model.value;
    if (locked.value || (resource?kind.value!==resource:kind.value!=='feature' && kind.value!=='featureRule') || !doc?.model || revision!==doc.revision || !data.value)
      throw failure('documents.changed');
    const before=doc.model.getValue();
    const output=apply(before);
    if (!preview) docs.replaceJson(doc,before,output);
    return output;
  }
  const oreChange=(action:OreEdit,revision:number|undefined,preview=false)=>
    featureChange(raw=>editOre(raw,action),revision,preview);
  const scatterChange=(action:ScatterEdit,revision:number|undefined,preview=false)=>
    featureChange(raw=>editScatter(raw,project,action),revision,preview);
  const placementChange=(action:PlacementEdit,revision:number|undefined,preview=false)=>
    featureChange(raw=>editPlacement(raw,project,action,catalog.value.objects),revision,preview);
  function structureEdit(action:LayoutAction,revision?:number) {
    if(!data.value)throw failure('documents.changed');
    applyScene(changeLayout(data.value.data,action,{target:project,source:scoped.value.objects}),revision);
  }
  function applyScene(output:StructureView,revision?:number) {
    const doc=model.value;
    if (locked.value || kind.value!=='structure' || !doc?.model || revision!==doc.revision || !data.value)
      throw failure('documents.changed');
    docs.replaceJson(doc,doc.model.getValue(),structureText(output));
  }
  const check=useLayerChecks(session,()=>kind.value==='textureSet'&&data.value?{
    body:data.value.body,relative:data.value.relative,catalog:scoped.value,variant:!!subpack.value
  }:undefined);
  const errors=computed(()=>[
    ...(data.value?.issues?.map(f=>({level:f.level,finding:f,keys:f.path,path:f.path.join('.'),message:display(f.message)}))??[]),
    ...(kind.value==='textureSet'?check.errors.value.map(f=>({...f,finding:undefined,keys:f.path.split('.')})):[])
  ]);
  const rendering=computed(()=>{
    const info=catalog.value.rendering;
    if (!info || !renderingKind(kind.value)) return;
    const doc=docs.files.find(d=>d.path===info.path);
    return {...info,hint:renderingHint(info),dirty:!!(doc?.dirty||doc?.external||doc?.saving)};
  });
  const renderError=shallowRef<Text>();
  const preparing=ref(false);
  watch(path,()=>{renderError.value=undefined;});
  const upgrade=computed(()=>kind.value==='pointLights' && !subpack.value && targetEntry.value?.hash && !model.value?.dirty &&
    resourceDecision(project,'localLights').allowed && !catalog.value.objects.some(o=>o.kind==='localLights'));
  async function upgradeLights() {
    if (!upgrade.value || !targetEntry.value?.hash || preparing.value || locked.value) return;
    preparing.value=true;
    renderError.value=undefined;
    try {
      const dest=await window.desktop.createContent(session,{kind:'localLights',id:'localLights',name:'',language:'js',
        migratePointLights:targetEntry.value.hash});
      await docs.open(dest);
    } catch(error) {renderError.value=diagnostic(error);}
    finally {preparing.value=false;}
  }
  async function configurePbr(enable:boolean,raise:boolean) {
    const info=rendering.value;
    if (locked.value || !info || info.dirty || preparing.value) return;
    preparing.value=true;
    renderError.value=undefined;
    try {
      const doc=await docs.relatedDocument(info.path,info.hash);
      if (doc.dirty || doc.saving || doc.external || !doc.model || !rendering.value) throw failure('documents.changed');
      const text=doc.model.getValue();
      docs.replaceJson(doc,text,patchRendering(text,project,enable,raise));
      await docs.open(info.path);
    } catch (error) {renderError.value=diagnostic(error);}
    finally {preparing.value=false;}
  }
  const defaultMap=shallowRef<import('../../../electron/platforms/bedrock/world/types').Snapshot>();
  const localMap=shallowRef<import('../../../electron/platforms/bedrock/world/types').Snapshot>();
  const previewMap=computed({
    get:()=>kind.value==='localLights'?localMap.value:defaultMap.value,
    set:v=>{(kind.value==='localLights'?localMap:defaultMap).value=v;},
  });
  const referencedRevision=computed(()=>docs.files.filter(d=>d.dirty).map(d=>d.path+'@'+d.revision).join('\n'));
  async function readText(file:string) {
    const owner=docs.files.find(d=>d.biome&&(d.biome.biome===file||d.biome.clientBiome===file));
    if(owner?.model)return splitBiome(owner.model.getValue()).texts[owner.biome!.biome===file?'biome':'clientBiome']!;
    const draft=docs.files.find(d=>d.path===file)?.model;
    return draft?.getValue()??(await window.desktop.readDocument(session,file)).content;
  }
  return reactive({entry:targetEntry,namesByPath,cameraDraft,commitAction,editFunction,generation,portRequest,biome,biomeSide,renameBiome,voxel,linkedPath,linked,linkedHistory,inspectLinked,editLinked,editLinkedMany,undoLinked,isDirtyPath,layers:check.layers,session,previewMap,worldPreview,vanillaFog,sound,lightBlock,lightPreview,renderDraft,referencedRevision,readText,previewField,focus,reorder,selection,selectScene,transform,sceneTarget,active,visual,path,locked,kind,catalog:scoped,subpack,id,state,data,next,pending,issue,report,errors,edit,sideChanges,changeBox,patchBlockCatalog,structureEdit,applyScene,editVisual,oreChange,scatter,scatterChange,placementChange,
    rendering,renderError,preparing,configurePbr,upgrade,upgradeLights,changeRendering,changeReplacement,changeDimension,changeFeatureField,changeWorldRule,target:project});
}
export type NativeEditor=ReturnType<typeof useNativeEditor>;
