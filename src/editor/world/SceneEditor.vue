<script setup lang="ts">
import {stateKeys} from './labels';
import SceneToolbar from './SceneToolbar.vue';
import BlockLibrary from './BlockLibrary.vue';
import CellInspector from './CellInspector.vue';
import StorageEditor from '../native/StorageEditor.vue';
import {storageBlock,storageCatalog,storageId} from '../../../electron/platforms/bedrock/native/containers';
import StructureLayers from '../native/StructureLayers.vue';
import {resourceDecision} from '../../../electron/platforms/bedrock/compatibility/resources';
import {directions,jigsawBlock} from '../../../electron/platforms/bedrock/native/structureLayout';
import StructureSelection from '../native/StructureSelection.vue';
import type {NativeEditor} from '../native/editor';
import {propertyRejections} from '../inspectorFeedback';
import {computed,ref,shallowRef,reactive,onMounted,onBeforeUnmount,nextTick,watch,triggerRef} from 'vue';
import {LDockLayout,LToast,LIcon,LButton,LSwitch,LMenu,LDialog,LNumber,LSelect,LSegmentedControl,LPropertyInspector,LPropertyGroup,LPropertyRow} from 'lattice-ui';
import {diagnostic,display,t} from '../../../electron/i18n';
import type {StructureView} from '../../../electron/platforms/bedrock/native/structureView';
import {air,protectedId,signature as signatureOf,type Atlas,type Block,type Edit,type Volume,type Snapshot,type SceneRequest,type Vec} from '../../../electron/platforms/bedrock/world/types';
import {SceneModel,stock,structureVolume,idx,plus,minus,inside,bounds,count,sizeOf,segment,keyOf,vec,
  pos,type Box,type Brush,type Stroke,type Tool,type Shape} from './model';
import {Viewport,type Hit,type Mode} from './viewport';
import {resolvePlacement,type Placement} from './placement';
import {storageDirection} from '../../../electron/platforms/bedrock/world/placement';
import {defaultMoveSpeed} from './navigation';
import ViewGizmo from '../ViewGizmo.vue';
import {previewOrbit,type View} from '../previewCamera';
import WorldHotbar from './WorldHotbar.vue';
import type {Tiles} from './tiles';
import {labels,icons,shortcuts} from './labels';
import {flatWorld} from './flatWorld';
import {worldSources,worldTiles,attachWorldArt} from './worldAssets';
import {biomeOptions,projectEnvironment} from './projectEnvironment';
import {environmentFrame,type SampleSettings} from './environmentFrame';
import ChunkMap from './ChunkMap.vue';
import {isWater,traitsFor} from '../../../electron/platforms/bedrock/world/stateRules';
import {structurePosition} from '../../../electron/platforms/bedrock/native/structureView';
import {useLoot} from '../loot/editor';
import type {Catalog} from '../../../electron/platforms/bedrock/bedrock';
import {projectBlocks,projectTexture} from './addonBlocks';
import {initialBlock,stateOptions,stateLabel,changeState} from './blockState';
import {structuralKey} from '../../../electron/platforms/bedrock/world/stateRules';
import {declaredVanilla} from '../../../electron/platforms/bedrock/compatibility/vanilla';
import {actorKind,internal,education,partner,simpleRecord} from '../../../electron/platforms/bedrock/world/records';
import {facing,transform} from '../../../electron/platforms/bedrock/world/transform';
import {provideWorldProperties} from './properties';
import {useWorldLayout} from './layout';
const props=defineProps<{session:string;project:string;world:boolean;catalog:Catalog;structure?:StructureView;
  native?:NativeEditor;inspectorHost?:HTMLElement;canUndo?:boolean;canRedo?:boolean;projectDirty?:boolean}>();
const emit=defineEmits<{open:[path:string];close:[];history:[action:'undo'|'redo'];title:[title:string]}>();
const embedded=!!props.native;
const single=ref<Vec>(),actor=ref<number>();
const displayDirty=computed(()=>embedded?props.projectDirty:dirty.value);
const inventory=useLoot();
const {layout,tabs,reset:resetLayout,reveal}=useWorldLayout(embedded);
const stage=shallowRef<HTMLElement>();
// Retain the live WebGL canvas when a dock split is inserted or removed.
function mountStage(element:unknown){
  if(element)stage.value=element as HTMLElement;
}
const addOnBlocks=computed(()=>projectBlocks(props.catalog));
const light=reactive({hour:10,shadows:true,fog:28,brightness:100});
const biome=ref(''),environment=shallowRef<SampleSettings>();
const biomes=computed(()=>biomeOptions(props.catalog));
watch([biome,()=>props.catalog],async([id,catalog],_,cleanup)=>{
  let stale=false;
  cleanup(()=>stale=true);
  if(!id){environment.value=undefined;return;}
  if(!biomes.value.some(o=>o.value===id)){biome.value='';return;}
  try{
    const settings=await projectEnvironment(catalog,async file=>(await window.desktop.readDocument(props.session,file)).content,id,true,props.session);
    if(!stale)environment.value=settings;
  }catch(err){if(!stale){biome.value='';fail(err);}}
});
watch([light,environment],()=>{
  const frame=environment.value&&environmentFrame({settings:environment.value},light.hour);
  view?.light(light.hour,light.shadows,light.fog,light.brightness,frame??null);
});
const l=computed(labels),canvas=ref<HTMLCanvasElement>(),root=ref<HTMLElement>();
const model=shallowRef<SceneModel>(),map=shallowRef<Snapshot>(),tiles=shallowRef<Tiles>();
const busy=ref(false),note=ref(''),error=ref(false),dirty=ref(false);
const mode=ref<Mode>('perspective'),tool=ref<Tool>('select'),grid=ref(true),plane=ref(false);
const relief=ref(false),speed=ref(defaultMoveSpeed);
const orientation=reactive<View>({yaw:0,pitch:0,ortho:0,zoom:1,imageZoom:1,blend:0});
const {orbit,ignoreDragClick}=previewOrbit((x,y)=>view?.rig.rotate(x,y),()=>mode.value==='perspective');
function cameraChanged(next:View,rate:number){
  // Only ViewGizmo tracks these fields. Keep the inventory out of the frame loop.
  Object.assign(orientation,next);
  speed.value=Number(rate.toFixed(2));
}
const brush=reactive<Brush>({radius:0,power:2,level:0,cut:0,shape:'round'});
const focus=ref<Vec>(),selected=ref<Box>(),query=ref(''),material=ref(stock[0]),sample=ref(0),match=ref('0');
const clipboard=shallowRef<Volume>(),placing=ref(false),anchor=ref<Vec>([0,0,0]),turn=ref(0),mirror=ref(false),skipAir=ref(true);
const nav=reactive({x:0,z:0,dim:'0',radius:2}),showMap=ref(false);
const tools=Object.keys(icons) as Tool[],modes:Mode[]=['perspective','plan'];
const layerLocked=ref(false);
const terrain=computed(()=>['raise','lower','flatten','smooth'].includes(tool.value));
const painting=computed(()=>terrain.value||['place','paint','erase','line'].includes(tool.value));
const v=computed(()=>model.value?.v);
const origin=computed<Vec>(()=>v.value?.origin??[0,0,0]);
const size=computed<Vec>(()=>v.value?.size??[1,1,1]);
const local=(p:Vec)=>plus(p,origin.value);
const last=computed(()=>vec(k=>size.value[k]-1));
const showEditBounds=ref(true);
const editBounds=computed<Box|undefined>(()=>model.value?.structure?[[0,0,0],last.value]:undefined);
const worldMax=computed(()=>local(last.value));
const title=computed(()=>map.value?.chunks.length?map.value.name:l.value.flat);
const dimensions=computed(()=>(map.value?.dims??[]).map(n=>({value:String(n),label:[l.value.overworld,l.value.nether,l.value.end][n]??String(n)})));
const allowPort=computed(()=>!!props.structure?.layout&&!!props.native&&resourceDecision(props.native.target,'jigsaw').allowed);
const placingPort=computed(()=>allowPort.value&&material.value===jigsawBlock&&tool.value==='place');
const names=computed(()=>{
  const m=model.value;if(!m)return [];
  const list=m.v.palette.filter((b,i)=>!m.reserved.has(i+1)&&b.name!==air).map(b=>b.name);
  return Array.from(new Set([...stock,...containers.value,...(allowPort.value?[jigsawBlock]:[]),'minecraft:lava','minecraft:oak_fence','minecraft:oak_stairs',...list]));
});
const inventoryMode=ref<'recent'|'all'|'addons'>('recent');
const rules=computed(()=>props.catalog.target?{target:props.catalog.target,source:props.catalog.objects}:undefined);
const containers=computed(()=>rules.value?storageCatalog(rules.value):[]);
const storageFacing=ref('auto'),doubleChest=ref(false);
const autoOption=()=>({value:'auto',label:t('studio.scope.auto')});
const placingContainer=computed(()=>tool.value==='place'&&storageId(material.value));
const draftCell=computed(()=>{
  const m=model.value,p=single.value;
  if(!m||!p||embedded)return;
  void m.revision;
  const i=idx(m.v,p),records=m.v.blockEntities??[],r=records.find(b=>b.index===i);
  if(!r?.container)return;
  const loot:string[]=[],rows=records.filter(b=>b.index===i||b.index===partner(r)).map(({path,...b})=>{
    if(path!==undefined)b.loot=loot.push(path)-1;else delete b.loot;
    return b;
  });
  const layers:number[][]=[[],[]];
  for(const row of rows){layers[0][row.index]=m.v.cells[row.index]-1;layers[1][row.index]=(m.v.secondary?.[row.index]??0)-1;}
  return {layers,size:m.v.size,origin:m.v.origin,format_version:1,entities:0,palette:m.v.palette,protected:rows.map(b=>b.index),
    connectors:[],loot,blockEntities:rows,layout:true as const};
});
const storageEditor={
  get catalog(){return props.catalog;},get target(){return props.catalog.target!;},
  get locked(){return busy.value;},get state(){return {version:model.value!.revision};},
  applyScene(next:StructureView,revision?:number){
    const m=model.value,p=single.value;
    if(!m||!p||m.revision!==revision||busy.value)throw Error('protected');
    if(!next.blockEntities?.length){
      const j=partner(m.inspect(p).record);
      m.commit(m.fill([p,j===undefined?p:pos(m.v,j)],'remove',0));
    }
    else m.inventory(p,next.blockEntities.map(r=>({...r,path:r.loot===undefined?undefined:next.loot[r.loot]})));
    update(m.history.at(-1)?.map(row=>row[0])??[]);
  },
};
const addonIds=computed(()=>{
  const ids=new Set(addOnBlocks.value.keys());
  for(const e of props.catalog.objects)if(e.kind==='block'&&e.id&&!e.id.startsWith('minecraft:')&&
    e.blockStates?.length&&traitsFor(rules.value,e.id))ids.add(e.id);
  return ids;
});
const planTools=computed(()=>mode.value==='plan'&&!terrain.value);
const flatBrush=computed(()=>terrain.value||planTools.value&&layerLocked.value);
const workPlane=computed(()=>terrain.value?undefined:planTools.value?
  (layerLocked.value?brush.cut:undefined):(plane.value?brush.level:undefined));
watch(addonIds,blocks=>{if(!blocks.size&&inventoryMode.value==='addons')inventoryMode.value='recent';});
const extra=ref<string[]>([]);
const searchingPalette=computed(()=>!!query.value.trim());
const paletteList=computed(()=>{
  if(inventoryMode.value==='addons')return Array.from(addonIds.value);
  const list=new Set([...names.value,...extra.value].filter(name=>inventoryMode.value!=='all'||name.startsWith('minecraft:')));
  if(inventoryMode.value==='all'||searchingPalette.value){
    const target=props.catalog.target;
    if(target)for(const id of declaredVanilla(target.version,'block'))list.add(id);
  }
  return [...list];
});
const slots=ref<{name:string;id:number;override?:Block;pinned?:string[]}[]>([]),activeSlot=ref(0);
const traits=computed(()=>{
  const states=traitsFor(rules.value,material.value);
  return states??[];
});
const activeBlock=computed(()=>{
  if(!traits.value.length)return;
  return slots.value[activeSlot.value]?.override??v.value?.palette[sample.value-1]??initialBlock(material.value,traits.value);
});
const options=computed(()=>[{value:'0',label:'−1'},...(model.value?.v.palette??[]).map((b,i)=>({value:String(i+1),label:(i+1)+' '+short(b.name)}))]);
const hover=computed(()=>{
  const m=model.value,p=focus.value;
  if(!m||!p||!inside(m.v,p))return;
  const i=idx(m.v,p);return {wet:isWater(m.secondary(i)),locked:!m.portable(i),name:m.v.palette[m.v.cells[i]-1]?.name??'−1'};
});
const selectionSize=computed(()=>selected.value&&sizeOf(selected.value));
const pending=shallowRef<()=>void>();
let atlas:Atlas={},view:Viewport|undefined,hash:string|null=null,savedRevision=0,carried=false;
let edits=new Map<string,Edit>(),moveFrom:Box|undefined,stroke:Stroke|undefined,previous:Vec|undefined,start:Vec|undefined;
let dragging=false,invalid=false,disposed=false,timeout=0;
const short=(id:string)=>id.replace(/^minecraft:/,'');
const request=(r:SceneRequest)=>window.desktop.worldScene(props.session,r);
const inspector=provideWorldProperties();
const {groups,registry}=inspector;
const sources=computed(()=>worldSources(l.value,props.world));
function fromMenu(key:string){
  if(key==='project'||key==='archive'||key==='folder'||key==='flat')load(key);
}
const cameras=computed(()=>modes.map(k=>({value:k,label:l.value[k],attrs:{'data-world-mode':k}})));
inspector.register('lighting',{
  pane:'lighting',
  group:()=>({id:'lighting',label:l.value.lighting,fields:[
    ...(biomes.value.length?[{id:'biome',kind:'enum' as const,label:l.value.biomeView,value:biome.value,
      options:[{value:'',label:l.value.baseSky},...biomes.value]}]:[]),
    {id:'hour',kind:'world.time',label:l.value.sun,value:light.hour,defaultValue:10},
    {id:'shadows',kind:'boolean',label:l.value.shadows,value:light.shadows,defaultValue:true},
    {id:'brightness',kind:'range',label:l.value.brightness,value:light.brightness,min:30,max:180,step:1,unit:'%',defaultValue:100},
    {id:'fog',kind:'range',label:l.value.fog,value:light.fog,min:0,max:100,step:1,defaultValue:28},
  ]}),
  change:({id,value})=>{
    if(id==='biome')biome.value=String(value);
    else Object.assign(light,{[id]:value});
  },
});
inspector.register('container',{
  pane:'scene',
  group:()=>!placingContainer.value||placing.value?undefined:{
    id:'container',label:l.value.storage,fields:[
      {id:'face',kind:'enum',label:l.value.directionState,value:storageFacing.value,options:[autoOption(),...stateOptions({name:'@facing',values:
        ['Chest','Furnace','Smoker','BlastFurnace'].includes(placingContainer.value)?[2,3,4,5]:placingContainer.value==='Hopper'?[0,2,3,4,5]:[0,1,2,3,4,5]})]},
      ...(placingContainer.value==='Chest'?[{id:'pair',kind:'boolean' as const,label:l.value.bigChest,value:doubleChest.value}]:[]),
    ]},
  change:({id,value})=>{if(id==='pair')doubleChest.value=!!value;else storageFacing.value=String(value);},
});
inspector.register('brush',{
  pane:'scene',
  group:()=>!painting.value||placing.value||placingContainer.value||placingPort.value?undefined:{id:'brush',label:l.value.brush,fields:[
    {id:'shape',kind:'enum',label:l.value.brush,value:flatBrush.value&&brush.shape==='sphere'?'round':brush.shape,options:(['round','square','sphere'] as const).filter(k=>k!=='sphere'||!flatBrush.value).map(k=>({label:l.value[k],value:k}))},
    {id:'radius',kind:'range',label:l.value.radius,min:0,max:12,step:1,value:brush.radius,defaultValue:0},
    ...(terrain.value?[{id:'power',kind:'range' as const,label:l.value.power,min:1,max:12,step:1,value:brush.power,defaultValue:2}]:[]),
  ]},
  change:({id,value})=>Object.assign(brush,{[id]:value}),
});
const automaticStates=new Set(['pillar_axis','weirdo_direction','upside_down_bit','minecraft:vertical_half','top_slot_bit',
  'minecraft:corner','minecraft:block_face','minecraft:cardinal_direction','direction','door_hinge_bit','torch_facing_direction',
  'lever_direction','ground_sign_direction','facing_direction','minecraft:facing_direction','rail_direction','coral_direction']);
inspector.register('block',{
  pane:'scene',
  group:()=>{
    const block=activeBlock.value;
    if(!block||placing.value||terrain.value||tool.value==='single')return;
    const builtin=block.name.startsWith('minecraft:');
    const auto=builtin?undefined:props.catalog.objects.find(e=>e.kind==='block'&&e.id===block.name&&!e.issue)?.blockPlacement;
    const fields=traits.value.filter(s=>!structuralKey(s.name)&&!(placingContainer.value&&/direction/.test(s.name))).map(s=>{
      const {name,values}=s,value=block.states[name],label=stateLabel(name);
      const hanging=name==='hanging'&&/^minecraft:(?:pointed_dripstone|sulfur_spike|mangrove_propagule|(?:\w+_)?lantern|\w+_hanging_sign)$/.test(block.name);
      if(tool.value==='place'&&(builtin||auto?.states.includes(name))&&(automaticStates.has(name)||hanging)){
        const pinned=slots.value[activeSlot.value]?.pinned?.includes(name);
        const hinge=name==='door_hinge_bit',half=typeof values[0]==='boolean';
        const options=half&&!hanging?[{value:'false',label:hinge?l.value.hingeLeft:l.value.lowerHalf},
          {value:'true',label:hinge?l.value.hingeRight:l.value.upperHalf}]:stateOptions(s,material.value);
        return {id:name,kind:'enum' as const,label:hanging?label:hinge?l.value.hinge:half?l.value.half:label,
          value:pinned?String(half?!!value:value):'auto',options:[autoOption(),...options]};
      }
      if(typeof values[0]==='boolean')return {id:name,kind:'boolean' as const,label,value:!!value};
      return {id:name,kind:'enum' as const,label,value:String(value),options:stateOptions(s,material.value)};
    });
    if(fields.length)return {id:'block',label:short(block.name),fields};
  },
  change:({id,value})=>{
    const next=traits.value.find(s=>s.name===id)?.values.find(v=>String(v)===String(value));
    const cell=slots.value[activeSlot.value];
    if(cell&&value==='auto'&&(automaticStates.has(id)||id==='hanging')){
      cell.pinned=cell.pinned?.filter(k=>k!==id);
      return;
    }
    if(cell&&activeBlock.value&&next!==undefined){
      cell.override=changeState(activeBlock.value,id,next);
      cell.pinned=Array.from(new Set([...cell.pinned??[],id]));
    }
  },
});
inspector.register('bounds',{
  pane:'scene',
  group:()=>{
    if(!placing.value&&!selected.value)return;
    const points=placing.value?[anchor.value]:region();
    return {id:'bounds',label:placing.value?l.value.paste:l.value.choose,fields:points.map((p,k)=>({
      id:String(k),kind:'vector' as const,label:placing.value?l.value.anchor:k?'B':'A',value:local(p),precision:0,step:1,
    }))};
  },
  change:({id,value})=>{
    const p=minus(value as Vec,origin.value);
    const localPoint=vec(k=>Math.max(0,Math.min(last.value[k],Math.round(p[k]))));
    if(placing.value)anchor.value=localPoint;
    else region()[Number(id)]=localPoint;
  },
});
inspector.register('view',{
  pane:'scene',
  group:()=>({id:'view',label:l.value.options,fields:[
    ...(mode.value==='perspective'?[{id:'speed',kind:'number' as const,label:l.value.speed,min:.1,max:250,
      precision:2,step:.5,value:speed.value,defaultValue:defaultMoveSpeed}]:[]),
    ...(!planTools.value?[{id:'cut',kind:'range' as const,label:l.value.slice,min:origin.value[1],max:worldMax.value[1],step:1,precision:0,
      value:brush.cut+origin.value[1],defaultValue:worldMax.value[1],disabled:size.value[1]<=1}]:[]),
    ...(editBounds.value?[{id:'editBounds',kind:'boolean' as const,label:l.value.editBounds,value:showEditBounds.value}]:[]),
    ...(!terrain.value&&!planTools.value?[{id:'plane',kind:'boolean' as const,label:l.value.plane,value:plane.value}]:[]),
    ...(plane.value&&!planTools.value&&!terrain.value||tool.value==='flatten'?[{id:'height',kind:'number' as const,label:l.value.level,min:origin.value[1],max:worldMax.value[1],
      step:1,precision:0,value:brush.level+origin.value[1]}]:[]),
  ]}),
  change:({id,value})=>{
    if(id==='speed')view?.navigation.setSpeed(Number(value));
    if(id==='cut')setCut(Number(value),!terrain.value);
    if(id==='editBounds')showEditBounds.value=!!value;
    if(id==='plane')plane.value=!!value;
    if(id==='height')brush.level=Number(value)-origin.value[1];
  },
});
function message(text:string,bad=false){
  note.value=text;error.value=bad;
  window.clearTimeout(timeout);
  if(!bad)timeout=window.setTimeout(()=>note.value='',3600);
}
const vPropertyFeedback=propertyRejections((_,rows)=>{
  if(rows.length)message(rows.map(row=>[row.label,row.message].filter(Boolean).join(': ')).join('\n'));
});
function fail(e:unknown){
  const k=e instanceof Error?e.message:'';
  message(Object.hasOwn(l.value,k)?l.value[k as keyof typeof l.value]:l.value.failed+': '+display(diagnostic(e)).replace(/^Error invoking remote method .*?Error: /,''),true);
}
async function run(task:()=>Promise<void>){
  if(busy.value)return;
  busy.value=true;note.value='';
  try{await task();}catch(e){fail(e);}finally{busy.value=false;}
}
function replace(action:()=>void){
  if(busy.value)return;
  if(dirty.value)pending.value=action;else action();
}
function leave(){
  if(busy.value){message(t('close.worldBusy'));return false;}
  if(pending.value){focusScene();return false;}
  if(dirty.value){focusScene();replace(()=>emit('close'));return false;}
  return true;
}
const popup=()=>canvas.value?.ownerDocument.defaultView;
function focusScene(){popup()?.focus();}
watch([title,dirty,l],()=>emit('title',(dirty.value?'● ':'')+title.value+' - '+l.value.title),{immediate:true});
function listen(host:Window,add:boolean){
  if(add){
    host.addEventListener('keydown',key,true);host.addEventListener('blur',blur);
  }else{
    host.removeEventListener('keydown',key,true);host.removeEventListener('blur',blur);
  }
}
async function loadDocument(){
  if(props.structure)await setup(fromStructure(props.structure));
  else if(props.world){
    try{await openSource('project');}
    catch(e){await openSource('flat');fail(e);}
  }else await openSource('flat');
}
const selectedRecord=computed(()=>single.value&&model.value?model.value.v.cells[idx(model.value.v,single.value)]-1:undefined);
defineExpose({leave,locate,locateActor,actor,selectedRecord});
async function bakeTiles(rebuild=true){
  const ids=Array.from(new Set([material.value,...(v.value?.palette.map(b=>b.name)??[]),...names.value,...extra.value,...(clipboard.value?.palette.map(b=>b.name)??[])]));
  const t=await worldTiles(props.session,addOnBlocks.value,ids,names=>request({type:'atlas',names}),atlas);
  if(disposed){t.texture.dispose();return;}
  warming.clear();waiting.clear();
  tiles.value=t;view?.setTiles(t,rebuild);
}
let documentRevision:number|undefined;
function fromStructure(s:StructureView){
  documentRevision=props.native?.data?.version;
  return new SceneModel(structureVolume(s),s,undefined,0,rules.value);
}
// The project document is authoritative, including edits by the agent, raw
// projection, inspector and Monaco history. Never write this watcher back.
watch([()=>props.structure,rules],([s])=>{
  if(!s||!view||!model.value)return;
  cancelStroke();
  try{
    const changed=props.native?.data?.version!==documentRevision;
    const previous=model.value,m=fromStructure(s),resize=m.v.size.some((n,k)=>n!==size.value[k]);
    for(const slot of slots.value)if(slot.id)slot.id=m.names.get(signatureOf(model.value.v.palette[slot.id-1]))??0;
    sample.value=slots.value[activeSlot.value]?.id??0;
    model.value=m;
    if(changed&&error.value)message('');
    if(actor.value!==undefined&&!s.actors?.[actor.value])actor.value=undefined;
    if(resize){
      chooseTool('single');brush.cut=m.v.size[1]-1;brush.level=Math.min(brush.level,brush.cut);
      view.load(m,brush.cut,true,mode.value);
    }else view.sync(m,m.changedFrom(previous));
    for(const {name} of m.v.palette)if(!tiles.value?.uv.has(name))warm(name,true);
    mark();
  }catch(e){fail(e);}
});
function showSelection(){
  reveal('scene');
  nextTick(()=>{
    const dock=root.value?.querySelector('[data-panel=scene]>.params');
    if(dock)dock.scrollTop=0;
    const panel=props.inspectorHost?.closest('[data-native-inspector]');
    if(panel)panel.scrollTop=0;
  });
}
function goCell(p:Vec){
  if(!model.value||!inside(model.value.v,p))return;
  if(tool.value!=='single')chooseTool('single');
  if(p[1]>brush.cut||planTools.value&&layerLocked.value)setCut(p[1]+origin.value[1]);
  single.value=[...p] as Vec;
}
function selectRegion(box:Box){
  if(tool.value!=='select')chooseTool('select');
  selected.value=box;
  const top=Math.max(box[0][1],box[1][1]);
  if(top>brush.cut)setCut(top+origin.value[1]);
}
function selectCell(p?:Vec){
  single.value=p;actor.value=undefined;
  if(p)showSelection();
  mark();
}
function locate(index:number){
  if(!model.value)return;
  chooseTool('single');
  const p=structurePosition(size.value,index) as Vec;
  if(p[1]>brush.cut||planTools.value&&layerLocked.value)setCut(p[1]+origin.value[1]);
  selectCell(p);view?.focus([p,p]);
}
function locateActor(id:number,frame=true){
  chooseTool('single');actor.value=id;showSelection();
  const s=props.structure,a=s?.actors?.[id];
  if(!s||!a?.position||!frame)return;
  const p=vec(k=>Math.floor(a.position![k]-s.origin[k]));
  if(!inside(model.value!.v,p))return;
  if(p[1]>brush.cut)setCut(p[1]+origin.value[1]);
  view?.focus([p,p]);
}
watch([editBounds,showEditBounds],([box,show])=>view?.setEditBounds(show?box:undefined));
watch(actor,id=>view?.selectActor(id));
function frameSelection(){
  const p=single.value;
  view?.focus(selected.value??(p?[p,p]:undefined));
}
function setState(key:string,value:string|number|boolean){
  try{commit(model.value!.state(single.value!,key,value));}catch(e){fail(e);}
}
function removeCell(){
  if(!single.value||!model.value)return;
  try{commit(model.value.fill([single.value,single.value],'remove',0));}catch(err){fail(err);}
}
function turnCurrent(mirrorX=false){
  try{
    const m=model.value!;
    if(placing.value){if(mirrorX)mirror.value=!mirror.value;else turn.value=(turn.value+1)%4;return;}
    if(single.value&&tool.value==='single')return commit(m.rotate(single.value));
    if(selected.value&&tool.value==='select'){
      const box=bounds(selected.value),clip=m.crop(box),size=clip.size;
      commit(m.paste(clip,box[0],mirrorX?0:1,mirrorX,false,box));
      selected.value=[box[0],plus(box[0],vec(k=>size[mirrorX?k:2-k]-1))];return;
    }
    if(placingContainer.value){
      const n=storageFacing.value==='auto'?2:+storageFacing.value;
      storageFacing.value=String(n<2?2:facing(n,1));return;
    }
    const b=focus.value&&aim?.block?.name===material.value?aim.block:activeBlock.value,cell=slots.value[activeSlot.value];
    if(b&&cell){
      cell.override=transform(b,1,false,rules.value);
      cell.pinned=Array.from(new Set([...cell.pinned??[],...Object.keys(b.states).filter(k=>/axis|direction|facing|block_face/.test(k))]));
      if(aim&&focus.value){aim.block=cell.override;mark();}
    }
  }catch(e){fail(e);}
}
function setWater(value:boolean){
  try{commit(model.value!.water(single.value!,value));}catch(e){fail(e);}
}
function changeMode(next:Mode){
  cancelStroke();focus.value=undefined;mark();
  mode.value=next;view?.setMode(next);
}
function chooseTool(next:Tool){
  cancelStroke();placing.value=false;moveFrom=undefined;
  tool.value=next;
  single.value=undefined;actor.value=undefined;
  if(next!=='select')selected.value=undefined;
  if(next==='single'||next==='select')reveal('scene');
  if(terrain.value&&brush.shape==='sphere')brush.shape='round';
  if(terrain.value&&brush.radius===0)brush.radius=3;
  if(['place','line'].includes(next))brush.radius=0;
  focus.value=undefined;
  mark();
}
async function setup(m:SceneModel,s?:Snapshot,shift=false){
  if(disposed)return;
  model.value=m;map.value=s;
  selected.value=undefined;focus.value=undefined;sample.value=0;query.value='';
  if(!shift){
    clipboard.value=undefined;
    extra.value=[];inventoryMode.value='recent';
    material.value=names.value[0]||stock[0];
    slots.value=names.value.slice(0,9).map(name=>({name,id:0}));activeSlot.value=0;
    plane.value=layerLocked.value=false;showMap.value=!!s?.chunks.length;
    carried=false;mode.value='perspective';
  }
  // Region jumps can assign a different index to the same palette row.
  if(shift)for(const slot of slots.value)slot.id=0;
  savedRevision=m.revision;dirty.value=carried;
  if(s)Object.assign(nav,{x:s.x,z:s.z,dim:String(s.dim),radius:s.radius});
  brush.cut=m.v.size[1]-1;
  brush.level=Math.max(0,m.surface(Math.floor(m.v.size[0]/2),Math.floor(m.v.size[2]/2)));
  chooseTool('single');
  await nextTick();
  await bakeTiles(false);
  view?.load(model.value!,brush.cut,embedded,mode.value);
}
async function openSource(source:'project'|'folder'|'archive'|'flat'){
  const s=source==='flat'?flatWorld():(await request({type:source})).map;
  if(!s)return;
  const draft=await request({type:'draft',id:s.id});
  const changes=new Map((draft.edits??[]).map(e=>[keyOf(e),e]));
  const m=new SceneModel(s.volume,undefined,changes,s.dim,rules.value);
  edits=changes;hash=draft.hash??null;
  await setup(m,s);
  if(changes.size)message(l.value.restore+' ('+changes.size+')');
}
function load(source:Parameters<typeof openSource>[0]){replace(()=>run(()=>openSource(source)));}
function jump(x=nav.x,z=nav.z){
  run(async()=>{
    const s=(await request({type:'region',region:{x,z,dim:Number(nav.dim),radius:nav.radius}})).map!;
    const next=new SceneModel(s.volume,undefined,edits,s.dim,rules.value);
    carried=dirty.value;
    await setup(next,s,true);
  });
}
function setCut(y:number,lock=false){
  if(!view||busy.value||!Number.isFinite(y))return;
  if(lock)layerLocked.value=true;
  cancelStroke();focus.value=undefined;
  brush.cut=view.cut=Math.min(last.value[1],Math.max(0,Math.round(y)-origin.value[1]));
  if(planTools.value&&layerLocked.value&&single.value){
    const [x,,z]=single.value;selectCell([x,brush.cut,z]);
  }
  if(planTools.value&&layerLocked.value&&placing.value)anchor.value=[anchor.value[0],brush.cut,anchor.value[2]];
  mark();view.refresh();
}
function toggleLayer(){
  layerLocked.value=!layerLocked.value;
  setCut(brush.cut+origin.value[1]);canvas.value?.focus({preventScroll:true});
}
function save(){
  return run(async()=>{
    const m=model.value!;
    if(embedded)return;
    hash=(await request({type:'draft',id:map.value!.id,hash,edits:Array.from(edits.values())})).hash??null;
    savedRevision=m.revision;dirty.value=carried=false;message(l.value.saved);
  });
}
function output(kind:'structure'|'copy'){
  run(async()=>{
    const r=await request(kind==='copy'?{type:'copy',id:map.value!.id,edits:Array.from(edits.values())}:
      {type:'structure',volume:model.value!.crop(region(),true)});
    if(r.path)message(l.value.savedCopy+': '+r.path);
  });
}
function imported(){
  run(async()=>{
    const s=(await request({type:'import'})).structure;
    if(!s)return;
    if(s.entities)throw Error('protected');
    const clip=structureVolume(s);
    const source=new SceneModel(clip,s,undefined,0,rules.value);
    if(clip.locked.some((_,i)=>!source.portable(i)))throw Error('protected');
    clipboard.value=source.crop([[0,0,0],vec(k=>clip.size[k]-1)]);
    await bakeTiles();paste();
  });
}
function folder(){
  run(async()=>{
    if(!(await request({type:'textures'})).path)return;
    atlas={};await bakeTiles();
    if(!Object.keys(atlas).length)message(l.value.pathHint,true);
  });
}
const warming=new Map<string,Promise<void>>();
const waiting=new Map<string,Set<number>>();
function warm(name:string,refresh=false){
  const page=tiles.value,source=atlas;
  if(!page||page.uv.has(name)||warming.has(name)||name===air)return;
  const work=(async()=>{
    const row=name.startsWith('minecraft:')?source[name]??(await request({type:'atlas',names:[name]})).atlas?.[name]:await projectTexture(props.session,addOnBlocks.value,name);
    if(disposed||tiles.value!==page||atlas!==source)return;
    if(row)source[name]=row;
    await page.append(name,row);
    if(disposed||tiles.value!==page)return;
    triggerRef(tiles);
    // A quick click can commit cells before the image finishes decoding.
    // Refresh only those chunks, never the entire world on block selection.
    const cells=waiting.get(name);
    if(refresh)view?.refreshMaterial(name);else if(cells?.size)view?.refresh(cells);
    waiting.delete(name);
  })().catch(e=>{if(!disposed&&tiles.value===page)fail(e);});
  warming.set(name,work);
  void work.finally(()=>{if(warming.get(name)===work)warming.delete(name);});
}
function slot(index:number){
  if(busy.value)return;
  const cell=slots.value[index];
  if(!cell)return;
  activeSlot.value=index;
  // A sampled state and a new default can have the same ID. Preserve an
  // explicit slot choice instead of jumping to the first duplicate.
  pick(cell.name,cell.id,index);
}
async function openPicker(index:number){
  slot(index);
  reveal('materials');
  inventoryMode.value=addOnBlocks.value.has(material.value)?'addons':'all';query.value='';
  await nextTick();
  root.value?.querySelector<HTMLInputElement>('.ws-blocks input[type=search]')?.focus();
}
function pick(name:string,id=0,index?:number){
  if(busy.value)return;
  // A loaded non-project row may carry opaque NBT states. Reuse its exact palette index.
  if(!id&&!name.startsWith('minecraft:'))id=model.value?.names.get(name)??0;
  if(name.startsWith('minecraft:')&&!id){
    if(name===jigsawBlock?!allowPort.value:internal(name)||education(name)||!traitsFor(rules.value,name)||actorKind(name)&&!simpleRecord(name,0))return fail(Error('internalBlock'));
  }
  if(name!==material.value){
    doubleChest.value=false;storageFacing.value='auto';
  }
  material.value=name;sample.value=id;
  if(!tiles.value?.uv.has(name)){
    if(!extra.value.includes(name))extra.value.push(name);
    warm(name);
  }
  const existing=index??slots.value.findIndex(cell=>cell.name===name&&cell.id===id);
  if(existing>=0)activeSlot.value=existing;
  else slots.value[activeSlot.value]={name,id};
  if(name===jigsawBlock||storageId(name)||tool.value==='single'||tool.value==='pick'||(tool.value==='select'&&!selected.value))chooseTool('place');
}
function active(){
  const m=model.value!;
  const override=slots.value[activeSlot.value]?.override;
  return override?m.id(override):sample.value||m.id(activeBlock.value??material.value);
}
function update(dirtyCells:Iterable<number>){
  const m=model.value!;
  dirty.value=carried||m.revision!==savedRevision;
  const changed=Array.from(dirtyCells);
  for(const i of changed){
    const name=m.v.palette[m.v.cells[i]-1]?.name;
    if(!name||name===air||tiles.value?.uv.has(name))continue;
    if(!waiting.has(name))waiting.set(name,new Set());
    waiting.get(name)!.add(i);warm(name);
  }
  view?.refresh(changed);triggerRef(model);
  if(changed.length&&error.value)message('');
}
function commit(changes:Stroke){
  if(!changes.size){message(l.value.noChange);return;}
  const m=model.value!;
  if(props.native){
    if(props.native.locked||props.native.data?.version!==documentRevision)throw Error('protected');
    m.commit(changes);
    try{props.native.applyScene(m.projection(),documentRevision);}
    catch(e){m.undo();throw e;}
    return;
  }
  m.commit(changes);update(changes.keys());
}
function undo(redo=false){
  const m=model.value;if(!m||busy.value)return;
  cancelStroke();
  if(embedded){emit('history',redo?'redo':'undo');return;}
  const delta=(redo?m.future:m.history).at(-1);
  if(!delta)return;
  m.undo(redo);update(delta.map(d=>d[0]));
}
function region(){
  if(!selected.value)throw Error('empty');
  return selected.value;
}
function all(){chooseTool('select');selected.value=[[0,0,0],last.value];}
function fill(shape:Shape){
  try{commit(model.value!.fill(region(),shape,shape==='remove'?0:active(),Number(match.value)));}catch(e){fail(e);}
}
function copy(move=false){
  try{
    clipboard.value=model.value!.crop(!move&&single.value?[single.value,single.value]:region());
    if(move)paste(true);else message(l.value.copy+' '+clipboard.value.size.join('×'));
  }catch(e){fail(e);}
}
function paste(move=false){
  if(!clipboard.value)return;
  const at=single.value;
  chooseTool('select');
  moveFrom=move?bounds(region()):undefined;
  anchor.value=selected.value?bounds(selected.value)[0]:at??focus.value??vec(k=>Math.max(0,Math.floor((size.value[k]-clipboard.value!.size[k])/2)));
  if(!at&&!selected.value&&!focus.value)anchor.value[1]=Math.min(last.value[1],brush.level+1);
  turn.value=0;mirror.value=false;skipAir.value=!move;placing.value=true;
  reveal('scene');
}
function prepare(){return model.value!.paste(clipboard.value!,anchor.value,turn.value,mirror.value,skipAir.value,moveFrom);}
function applyPaste(){
  try{
    const changes=prepare();commit(changes);
    const s=clipboard.value!.size;
    selected.value=[anchor.value,plus(anchor.value,vec(k=>(turn.value%2?s[2-k]:s[k])-1))];
    chooseTool('select');
  }catch(e){fail(e);}
}
watch([placing,anchor,turn,mirror,skipAir],()=>{
  if(!placing.value){view?.preview();return;}
  try{view?.preview(prepare());note.value='';}catch(e){view?.preview();fail(e);}
},{deep:true});
let aim:Placement|undefined;
let hoverEvent:PointerEvent|undefined;
let strokeFace:Hit|undefined;
let strokeBlock:Block|undefined;
function mark(){view?.mark(selected.value,focus.value,painting.value?brush.radius:0,tool.value==='select'&&!placing.value,single.value,aim?.block);}
watch([single,selected,placing,()=>brush.radius],mark,{deep:true});
// A hotbar shortcut or undo changes the preview even at a stationary cursor.
function refreshHover(){
  if(hoverEvent&&!dragging&&!placing.value&&tool.value==='place'&&model.value&&!disposed)motion(hoverEvent);
}
watch([model,tool,material,activeBlock,()=>brush.radius],refreshHover,{flush:'post'});
function leaveCanvas(){
  hoverEvent=undefined;aim=undefined;focus.value=undefined;mark();
}
function cancelStroke(){
  dragging=false;invalid=false;strokeFace=strokeBlock=undefined;stroke=previous=start=undefined;view?.preview();view?.handles.release();
}
function hitCell(hit:Hit){
  const p=hit.point;
  aim=undefined;
  if(tool.value==='place'&&!placing.value){
    if(strokeFace){aim={point:plus(hit.point,hit.normal),block:strokeBlock};return aim.point;}
    const slot=slots.value[activeSlot.value];
    aim=resolvePlacement(model.value!,hit,activeBlock.value,slot?.pinned,brush.radius===0);
    return aim.point;
  }
  if(placing.value&&!hit.floor){
    const adjacent=plus(p,hit.normal);
    if(inside(model.value!.v,adjacent))return adjacent;
  }
  return p;
}
function draw(p:Vec){
  const m=model.value!;
  try{
    if(placing.value){anchor.value=p;return;}
    if(tool.value==='select'){
      selected.value=[start!,p];
      match.value=String(m.v.cells[idx(m.v,start!)]);return;
    }
    if(!inside(m.v,p))throw Error('bounds');
    const placement=tool.value==='place'?(strokeFace?strokeBlock:aim?.block):undefined;
    const id=terrain.value||tool.value==='erase'?0:placement?m.id(placement):active();
    const line=tool.value==='line';
    if(line)stroke=new Map();
    if(tool.value==='place'&&slots.value[activeSlot.value]?.pinned?.includes('minecraft:corner'))stroke!.keepCorners=true;
    const tip=flatBrush.value&&brush.shape==='sphere'?{...brush,shape:'round' as const}:brush;
    for(const q of segment(line?start!:previous??p,p)){
      if(!line&&previous&&q.every((n,k)=>n===previous![k]))continue;
      if(strokeFace&&previous&&!m.airIds.has(m.v.cells[idx(m.v,q)]))continue;
      m.brush(stroke!,q,tool.value,id,tip);
    }
    previous=p;view?.preview(stroke);
  }catch(e){invalid=true;view?.preview();fail(e);}
}
function hit(e:PointerEvent){
  return view?.pick(e,tool.value==='pick'||e.altKey?undefined:workPlane.value,tool.value==='single'||tool.value==='erase',strokeFace);
}
function eyedropper(e:PointerEvent){
  const m=model.value,h=view?.pick(e);
  if(!m||!h||busy.value||h.floor)return;
  const i=idx(m.v,h.point),id=m.v.cells[i];
  if(!m.portable(i))return fail(Error('protected'));
  if(id&&!m.airIds.has(id)){
    const b=m.v.palette[id-1],r=m.inspect(h.point).record;
    pick(b.name,id);
    if(storageId(b.name))storageFacing.value=String(r?.facing??(r?.id==='ShulkerBox'?1:b.states.facing_direction??
      ['down','up','north','south','west','east'].indexOf(String(b.states['minecraft:cardinal_direction']))));
  }
}
function viewportTap(e:PointerEvent){
  if(e.button===1)return eyedropper(e);
  const m=model.value;
  if(e.button!==2||tool.value!=='place'||placing.value||dragging||busy.value||!m||!view||view.rig.moving)return;
  // Erase the hit block, never the adjacent placement preview or a brush-sized area.
  const h=view.pick(e,workPlane.value,true);
  if(!h||m.airIds.has(m.v.cells[idx(m.v,h.point)]))return;
  try{
    note.value='';
    const changes:Stroke=new Map();
    m.brush(changes,h.point,'erase',0,{...brush,radius:0});
    commit(changes);
  }catch(e){fail(e);}
}
function down(e:PointerEvent){
  if(!view||busy.value||!model.value||view.rig.moving)return;
  if(view.navigation.active){leaveCanvas();return;}
  if(e.button!==0)return;
  canvas.value!.focus({preventScroll:true});
  if(tool.value==='pick'||e.altKey)return eyedropper(e);
  if(tool.value==='single'){
    const id=planTools.value&&layerLocked.value?undefined:view.pickActor(e);
    if(id!==undefined)return locateActor(id,false);
    selectCell(hit(e)?.point);
    return;
  }
  if(tool.value==='select'&&!placing.value&&view.handles.down(e)){
    e.preventDefault();canvas.value!.setPointerCapture(e.pointerId);
    focus.value=undefined;mark();return;
  }
  const h=hit(e);
  if(!h){
    if(tool.value==='select'&&!e.shiftKey&&!placing.value)selected.value=undefined;
    return;
  }
  if(placingPort.value&&!placing.value){
    const p=hitCell(h),m=model.value;
    try{
      if(!inside(m.v,p))throw Error('bounds');
      const i=idx(m.v,p);
      if(m.v.locked[i]||!m.airIds.has(m.v.cells[i]))throw Error('protected');
      props.native!.structureEdit({action:'connector',from:p,facing:'north'},documentRevision);
      chooseTool('single');selectCell(p);
    }catch(err){fail(err);}
    return;
  }
  if(placingContainer.value&&!placing.value){
    const p=hitCell(h),m=model.value,i=idx(m.v,p),name=material.value;
    try{
      if(!inside(m.v,p)||!rules.value||!containers.value.includes(name))throw Error('protected');
      if(props.native&&(props.native.locked||documentRevision!==props.native.data?.version))throw Error('protected');
      const direction=storageFacing.value==='auto'?storageDirection(name,h):+storageFacing.value;
      const block=storageBlock(name,direction,rules.value);
      if(activeBlock.value)for(const [k,v] of Object.entries(activeBlock.value.states))if(!/direction/.test(k))block.states[k]=v;
      m.store(p,block,{stacks:[]},doubleChest.value,direction);
      if(props.native){
        try{props.native.applyScene(m.projection(),documentRevision);}catch(e){m.undo();throw e;}
      }else update(m.history.at(-1)!.map(r=>r[0]));
      chooseTool('single');selectCell(p);
    }catch(err){fail(err);}
    return;
  }
  e.preventDefault();canvas.value!.setPointerCapture(e.pointerId);
  note.value='';dragging=true;invalid=false;stroke=new Map();previous=undefined;
  const p=hitCell(h);
  start=e.shiftKey&&selected.value&&tool.value==='select'?selected.value[0]:p;
  focus.value=p;mark();draw(p);
  if(!invalid&&tool.value==='place'&&!placing.value&&!h.floor&&!brush.radius&&mode.value==='perspective'&&
    h.normal.filter(Boolean).length===1&&aim?.block?.name===activeBlock.value?.name){
    strokeFace=h;
    strokeBlock=aim?.block;
  }
}
function motion(e:PointerEvent){
  if(!view||busy.value)return;
  if(view.navigation.active||view.rig.moving)return;
  if(view.handles.adjusting){
    const box=view.handles.move(e,last.value);
    if(box)selected.value=box;
    return;
  }
  hoverEvent=e;
  const prev=aim?.block;
  const h=hit(e);
  if(!h||e.altKey&&!dragging)aim=undefined;
  const p=h?(e.altKey&&!dragging?h.point:hitCell(h)):undefined;
  const next=aim?.block;
  if(p?.some((n,k)=>n!==focus.value?.[k])||(!p&&focus.value)||prev?.name!==next?.name||
    next&&Object.keys(next.states).some(k=>next.states[k]!==prev?.states[k])){focus.value=p;mark();}
  if(dragging&&!invalid&&p&&(!previous||p.some((n,k)=>n!==previous![k])))draw(p);
}
function up(e:PointerEvent){
  if(e.button!==0)return;
  try{if(dragging&&!invalid&&stroke?.size)commit(stroke);}catch(e){fail(e);}
  cancelStroke();
  if(!embedded&&tool.value==='place')motion(e);
}
function escape(){
  if(pending.value)pending.value=undefined;
  else if(dragging)cancelStroke();
  else if(placing.value)chooseTool('select');
  else if(single.value||actor.value!==undefined)selectCell();
  else if(selected.value)selected.value=undefined;
  else chooseTool('select');
}
function key(e:KeyboardEvent){
  if(embedded&&(e.defaultPrevented||(e.ctrlKey||e.metaKey)&&['s','z','y'].includes(e.key.toLowerCase())))return;
  if((e.target as HTMLElement)?.hasAttribute?.('data-resource-tile') &&
    (e.key.startsWith('Arrow') || ['Home','End','Enter'].includes(e.key)))return;
  if(view?.navigation.freelook||popup()?.document.querySelector('dialog[open], [role=listbox]:popover-open, [role=menu]:popover-open'))return;
  if(e.key==='Escape'){e.stopPropagation();escape();return;}
  const input=(e.target as HTMLElement)?.closest?.<HTMLElement>('input,textarea,select,[contenteditable]');
  if(input){
    if(!(e.ctrlKey||e.metaKey)||e.key.toLowerCase()!=='s')return;
    e.preventDefault();e.stopPropagation();input.blur();
    nextTick(save);
    return;
  }
  if(busy.value||pending.value||!model.value)return;
  const k=e.key.toLowerCase();
  if(single.value&&tool.value==='single'&&!e.ctrlKey&&!e.metaKey&&['ArrowLeft','ArrowRight','ArrowDown','ArrowUp'].includes(e.key)){
    const p=[...single.value] as Vec;
    p[/Left|Right/.test(e.key)?0:2]+=e.key==='ArrowLeft'||e.key==='ArrowUp'?-1:1;
    goCell(p);
  }else if(selected.value&&tool.value==='select'&&!placing.value&&['ArrowLeft','ArrowRight','ArrowDown','ArrowUp','PageUp','PageDown'].includes(e.key)){
    const axis=e.key.startsWith('Page')?1:/Left|Right/.test(e.key)?0:2;
    const step=['ArrowRight','ArrowDown','PageUp'].includes(e.key)?1:-1;
    const [a,b]=bounds(region());
    if(e.shiftKey){
      if(step>0)b[axis]++;else a[axis]--;
    }else if(e.ctrlKey||e.metaKey){
      if(step>0)b[axis]=Math.max(a[axis],b[axis]-1);else a[axis]=Math.min(b[axis],a[axis]+1);
    }else{a[axis]+=step;b[axis]+=step;}
    if(inside(model.value!.v,a)&&inside(model.value!.v,b))selected.value=[a,b];
  }else if(e.ctrlKey||e.metaKey){
    if(k==='s')save();
    else if(k==='z'||k==='y')undo(k==='y'||e.shiftKey);
    else if(k==='a')all();
    else if(k==='d'){selected.value=single.value=actor.value=undefined;cancelStroke();}
    else if(k==='f'&&selected.value){if(e.shiftKey)view?.focus(selected.value);else fill('fill');}
    else if(k==='c'&&(selected.value||single.value))copy();
    else if(k==='v')paste();
    else return;
  }else if(planTools.value&&(e.key==='PageUp'||e.key==='PageDown')){
    setCut(brush.cut+origin.value[1]+(e.key==='PageUp'?1:-1),true);
  }else if(k==='f')frameSelection();
  else if(k==='delete'&&selected.value)fill('remove');
  else if(k==='r')turnCurrent();
  else if(k==='delete'&&single.value)removeCell();
  else if(k==='enter'&&placing.value)applyPaste();
  else if(/^[1-9]$/.test(k))slot(+k-1);
  else if(k==='['||k===']')brush.radius=Math.min(12,Math.max(0,brush.radius+(k==='['?-1:1)));
  else{const t=tools.find(t=>shortcuts[t]===k.toUpperCase());if(!t)return;chooseTool(t);}
  e.preventDefault();e.stopPropagation();
}
function blur(){view?.navigation.stop();cancelStroke();leaveCanvas();}
let detachArt:(()=>void)|undefined;
onMounted(async()=>{
  if(!inventory.external.value)inventory.refresh();
  await nextTick();
  if(disposed||!canvas.value)return;
  if(!embedded){root.value?.focus();listen(popup()!,true);}
  else window.addEventListener('blur',blur);
  run(async()=>{
    try{view=new Viewport(canvas.value!,viewportTap,cameraChanged);}catch(e){console.error(e);throw Error('noGpu');}
    detachArt=attachWorldArt(view,props.session,props.catalog,()=>message(l.value.skyFallback,true));
    await loadDocument();
    const n=props.native,port=n?.portRequest;
    if(!disposed&&n&&port&&port.path===n.path){
      n.portRequest=undefined;
      if(props.structure?.connectors.some(c=>c.index===port.index))locate(port.index);
    }
  });
});
onBeforeUnmount(()=>{detachArt?.();
  disposed=true;window.clearTimeout(timeout);
  if(!embedded&&popup())listen(popup()!,false);
  else window.removeEventListener('blur',blur);
  view?.dispose();
  if(!embedded)request({type:'release'}).catch(()=>{});
});
</script>

<template>
    <div ref="root" class="ws" :class="{'ws-embedded':embedded}" :data-world-studio="embedded?undefined:''"
      :data-native-workspace="embedded?'':undefined" :data-native-structure="embedded?'':undefined"
      role="application" tabindex="-1" :aria-label="embedded?l.templateInfo:l.title" @keydown="embedded&&key($event)"
      :aria-busy="busy" @dragover.prevent @drop.prevent @contextmenu.prevent>
      <header class="bar">
        <LMenu v-if="!structure" :items="sources" :label="l.open" @select="fromMenu">
          <template #trigger="{toggle}">
            <LButton data-world-open-menu variant="subtle" icon="folder" @click="toggle">{{ l.open }} ▾</LButton>
          </template>
        </LMenu>
        <i v-if="!embedded"/>
        <LButton data-ws-action variant="subtle" data-world-undo :title="l.undo+'  Ctrl Z'" :disabled="embedded?!canUndo||native?.locked:!model?.history.length" @click="undo()">
          <svg viewBox="0 0 24 24"><path d="M4 5v7h7m-7 0C8 1 23 6 19 16q-2 5-9 4"/></svg>
        </LButton>
        <LButton data-ws-action variant="subtle" data-world-redo :title="l.redo+'  Ctrl Y'" :disabled="embedded?!canRedo||native?.locked:!model?.future.length" @click="undo(true)">
          <svg viewBox="0 0 24 24"><path d="M20 5v7h-7m7 0C16 1 1 6 5 16q2 5 9 4"/></svg>
        </LButton>
        <i/>
        <LSegmentedControl data-world-projection :model-value="mode" :label="l.options" :options="cameras" @update:model-value="changeMode"/>
        <LButton data-world-grid variant="subtle" class="l-button--icon" :label="l.grid" :title="l.grid" :aria-pressed="grid" @click="grid=!grid;view?.setGrid(grid)">
          <span class="l-icon world-grid-icon" aria-hidden="true"/>
        </LButton>
        <LButton v-if="!embedded&&mode==='perspective'" data-world-horizon variant="subtle" icon="eye" icon-only
          :label="l.horizon" :title="l.horizon" @click="view?.horizon(!!map?.chunks.length)"/>
        <LButton data-world-focus variant="subtle" icon="reset" icon-only :label="l.fit+'  F'" @click="frameSelection"/>
        <LButton v-if="mode==='plan'" variant="subtle" :aria-pressed="relief" data-world-contours @click="relief=!relief;view?.relief(relief)">{{ l.contours }}</LButton>
        <div v-if="planTools" class="ws-layer" :title="l.slice+' (PageUp / PageDown)'">
          <LButton data-work-plane variant="subtle" icon="layers" :aria-pressed="layerLocked" :title="l.plane" @click="toggleLayer">
            {{ layerLocked?l.workLayer:l.surfaceHit }}
          </LButton>
          <span>{{ l.axisY }}</span>
          <LNumber data-work-y :label="l.slice" :min="origin[1]" :max="worldMax[1]" :precision="0" :step="1"
            :model-value="brush.cut+origin[1]" @update:model-value="setCut($event,true)"/>
        </div>
        <span class="space"/>
        <template v-if="!embedded">
        <LButton data-ws-action variant="subtle" data-world-import @click="imported">{{ l.import }}</LButton>
        <LButton data-ws-action variant="subtle" data-world-export :disabled="!selected" @click="output('structure')">{{ l.export }}</LButton>
        <LButton data-ws-action variant="subtle" v-if="map?.writable" data-world-copy :disabled="!edits.size" @click="output('copy')">{{ l.copyWorld }}</LButton>
        <LButton data-ws-action variant="primary" data-world-save :title="l.draft+'  Ctrl S'" :disabled="!dirty" @click="save">{{ l.draft }}</LButton>
        </template>
        <LButton data-world-reset-layout variant="subtle" icon-only icon="panel" :label="l.resetLayout" :title="l.resetLayout" @click="resetLayout"/>
      </header>
      <main class="ws-body">
        <SceneToolbar :tool="tool" @choose="chooseTool"/>
        <LDockLayout data-scene-dock v-model="layout" :tabs="tabs" :label="l.title" v-slot="{tab}">
          <div v-if="tab.id==='scope'" :ref="mountStage" class="ws-viewport"/>
          <aside v-else-if="model" v-property-feedback class="params" :class="{'ws-blocks':tab.id==='materials'}">
          <template v-if="tab.id==='lighting'">
            <LPropertyInspector :label="l.lighting" :model-value="groups.lighting" :registry="registry" @change="inspector.change" @update:model-value="inspector.layout"/>
          </template>
          <template v-else-if="tab.id==='scene'">
            <Teleport :disabled="!inspectorHost" :to="inspectorHost??'body'">
            <CellInspector v-if="single" :key="single.join()" :model="model" :revision="model.revision" :point="single"
              :tiles="tiles" :disabled="busy||native?.locked" @remove="removeCell" @rotate="turnCurrent()" @state="setState" @water="setWater"/>
            <StorageEditor v-if="draftCell&&single" :key="single.join()" :editor="storageEditor" :view="draftCell" :index="idx(model.v,single)"/>
            <StructureSelection v-if="native&&structure&&(single||actor!==undefined)" :editor="native" :view="structure" :point="single" :actor="actor" :tiles="tiles" @open="emit('open',$event)"/>
            <StructureLayers v-if="native&&structure&&!placing&&actor===undefined&&(tool==='single'||tool==='select'&&selected)"
              :editor="native" :view="structure" :point="single" :region="selected" @select="goCell" @region="selectRegion" @fail="fail"/>
            </Teleport>
            <LPropertyInspector :label="l.scene" :model-value="groups.scene" :registry="registry" @change="inspector.change" @update:model-value="inspector.layout"/>
            <LButton v-if="!placing&&tool==='place'&&(placingContainer||activeBlock)" data-rotate-brush variant="subtle" :title="stateKeys.rotate" @click="turnCurrent()">{{ l.rotate }}</LButton>
            <section v-if="placing" data-world-paste>
              <h3>{{ l.paste }} <small>{{ clipboard?.size.join('×') }}</small></h3>
              <div class="row">
                <LButton data-ws-action variant="subtle" @click="turn=(turn+1)%4">{{ l.rotate }} {{ turn*90 }}°</LButton>
                <LButton data-ws-action variant="subtle" :aria-pressed="mirror" @click="mirror=!mirror">{{ l.mirror }} {{ l.axisX }}</LButton>
              </div>
              <LPropertyRow :label="l.skipAir"><LSwitch hide-label v-model="skipAir" :label="l.skipAir"/></LPropertyRow>
              <div class="row"><LButton data-ws-action variant="subtle" @click="chooseTool('select')">{{ l.cancel }}</LButton><LButton data-ws-action variant="primary" data-world-apply @click="applyPaste">{{ l.apply }}</LButton></div>
            </section>
            <section v-if="!placing&&(tool==='select'||selected)">
              <h3>{{ l.choose }} <LButton data-ws-action variant="subtle" data-world-all @click="all">{{ l.all }}</LButton>
                <LButton data-ws-action variant="subtle" v-if="selected" @click="selected=undefined">{{ l.clear }}</LButton>
              </h3>
              <template v-if="selected&&selectionSize">
                <div class="row"><code>{{ selectionSize.join('×') }}</code><small>{{ count(selectionSize).toLocaleString() }}</small></div>
                <div class="selection-actions">
                  <LButton data-ws-action data-region-rotate variant="subtle" :title="stateKeys.rotate" @click="turnCurrent()">{{ l.rotate }}</LButton>
                  <LButton data-ws-action data-region-mirror variant="subtle" :title="stateKeys.mirror" @click="turnCurrent(true)">{{ l.mirror }}</LButton>
                  <LButton data-ws-action variant="subtle" v-for="s in (['fill','hollow','ellipsoid','remove'] as const)" :key="s" :data-world-fill="s" @click="fill(s)">{{ l[s] }}</LButton>
                  <LButton data-ws-action variant="subtle" @click="copy()">{{ l.copy }}</LButton><LButton data-ws-action variant="subtle" @click="copy(true)">{{ l.move }}</LButton>
                </div>
                <div class="row">
                  <LSelect v-model="match" :options="options" :label="l.source"/>
                  <LButton data-ws-action variant="subtle" @click="fill('replace')">{{ l.replace }}</LButton>
                </div>
              </template>
            </section>
            <section v-if="clipboard&&!placing"><LButton data-ws-action variant="subtle" data-world-paste-start :title="clipboard.size.join('×')" @click="paste()">{{ l.paste }}</LButton></section>
            <LPropertyGroup v-if="map?.chunks.length" class="ws-group" :label="l.map+' ('+map.chunks.length+')'"
              :collapsed="!showMap" @update:collapsed="showMap=!$event">
              <div class="map-properties">
                <ChunkMap :map="map" :model="model" :tiles="tiles" :revision="model.revision" @jump="jump"/>
                <div class="row">
                  <LSelect v-model="nav.dim" :options="dimensions" :label="l.map"/>
                  <LSelect :model-value="String(nav.radius)" @update:model-value="nav.radius=Number($event)" :label="l.region" :options="[1,2,3,4].map(r=>({value:String(r),label:(2*r+1)+' × '+(2*r+1)}))"/>
                </div>
                <LPropertyRow :label="l.axisX"><LNumber v-model="nav.x" :min="-32000000" :max="32000000" :label="l.axisX" :precision="0"/></LPropertyRow>
                <LPropertyRow :label="l.axisZ"><LNumber v-model="nav.z" :min="-32000000" :max="32000000" :label="l.axisZ" :precision="0"/></LPropertyRow>
                <LButton data-ws-action data-world-jump @click="jump()">{{ l.jump }}</LButton>
                <p v-if="map.warnings" class="warn">{{ map.warnings }} {{ l.warnings }}</p>
              </div>
            </LPropertyGroup>
          </template>
          <template v-else>
            <BlockLibrary :target="catalog.target" :material="material" :tiles="tiles" :names="paletteList" :addons="addonIds" :embedded="embedded"
              v-model:mode="inventoryMode" v-model:query="query" @pick="pick" @folder="folder"/>
          </template>
          </aside>
        </LDockLayout>
        <Teleport v-if="stage" :to="stage">
        <div class="stage">
          <canvas ref="canvas" :data-structure-viewport="embedded?'':undefined" data-world-viewport tabindex="0" @pointerdown="down" @pointermove="motion" @pointerup="up"
            @pointercancel="blur" @pointerleave="leaveCanvas" @wheel="nextTick(refreshHover)"/>
          <ViewGizmo :view="orientation" :inert="mode==='plan'" v-on="orbit"
            @click.capture="ignoreDragClick" @align="view?.rig.align($event)"/>
          <div v-if="note&&error" class="l-toast-region ws-alert-region">
            <Transition name="l-pop" appear>
              <div data-world-note class="l-toast l-control ws-alert error" role="alert">
                <LIcon name="alert"/>
                <span>{{ note }}</span>
                <LButton icon="close" icon-only variant="subtle" :label="l.close" @click="note='';canvas?.focus({preventScroll:true})"/>
              </div>
            </Transition>
          </div>
          <LToast v-else-if="note" data-world-note :message="note" :duration="3600"/>
          <WorldHotbar :session="session" :cells="slots" :active="activeSlot" :tiles="tiles" :label="l.materials" @choose="slot" @pick="openPicker"/>
        </div>
        </Teleport>
      </main>
      <footer class="bar">
        <strong>{{ l[tool] }}</strong><i/>
        <code>{{ focus?local(focus).map((n,k)=>'XYZ'[k]+' '+n).join('   '):size.join(' × ') }}</code>
        <small v-if="hover">{{ hover.locked?'◆ ':'' }}{{ hover.name }}</small>
        <span class="space"/>
        <output v-if="mode==='perspective'" data-world-speed :title="l.speed">{{ speed.toFixed(2) }} {{ l.speedUnit }}</output>
        <small v-if="!embedded">{{ model?.history.length }} {{ l.history }}</small>
        <small v-if="map">{{ edits.size.toLocaleString() }} {{ l.changed }}</small>
        <span :class="{warn:displayDirty}">{{ native?.locked?l.readOnly:displayDirty?l.dirty:l.ready }}</span>
      </footer>
      <div v-if="busy" class="ws-progress" role="progressbar" :aria-label="l.loading"/>
      <LDialog v-if="!embedded" :model-value="!!pending" :title="l.confirm" @update:model-value="!$event&&(pending=undefined)">
        <div class="confirm" data-world-confirm>
          <div class="row"><LButton data-ws-action variant="subtle" data-world-cancel @click="pending=undefined">{{ l.cancel }}</LButton>
            <LButton data-ws-action variant="subtle" data-world-discard @click="pending?.();pending=undefined">{{ l.discard }}</LButton>
            <LButton data-ws-action variant="primary" @click="save().then(()=>{if(!dirty){pending?.();pending=undefined}})">{{ structure?l.save:l.draft }}</LButton>
          </div>
          <p v-if="error&&note" class="warn">{{ note }}</p>
        </div>
      </LDialog>
    </div>
</template>
<style src="./studio.css"></style>
