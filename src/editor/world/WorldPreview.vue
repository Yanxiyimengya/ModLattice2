<script setup lang="ts">
import {computed,onBeforeUnmount,onMounted,ref,watch} from 'vue';
import {LButton,LIcon,LMenu,LToast} from 'lattice-ui';
import {t} from '../../../electron/i18n';
import type {Catalog} from '../../../electron/platforms/bedrock/bedrock';
import type {Snapshot} from '../../../electron/platforms/bedrock/world/types';
import {labels} from './labels';
import {Viewport} from './viewport';
import {flatWorld,lightSample} from './flatWorld';
import {WorldSurface} from './model';
import {environmentFrame,type EnvironmentSource} from './environmentFrame';
import {worldSources,worldTiles,attachWorldArt} from './worldAssets';
import {projectBlocks} from './addonBlocks';

const props=defineProps<{session:string;catalog:Catalog;source:EnvironmentSource;hint:string;localLight?:boolean;
  controls:{hour:number;water:boolean;underwater:boolean;baseline:boolean}}>();
const map=defineModel<Snapshot>('map');
const emit=defineEmits<{resetFlat:[];medium:[wet:boolean];canDive:[available:boolean]}>();
const canvas=ref<HTMLCanvasElement>();
const l=computed(labels),sources=computed(()=>worldSources(l.value));
const pool=ref(false);
const busy=ref(false),ready=ref(false),error=ref(''),skyFailed=ref(false),hasCube=ref(false);
const lamp=computed(()=>props.localLight&&props.source.block&&/^[a-z0-9_.-]+:[a-z0-9_./-]+$/.test(props.source.block)?props.source.block:undefined);
const name=computed(()=>map.value?.name||lamp.value||l.value.flat);
const sample=(wet:boolean)=>lamp.value?lightSample(lamp.value,wet):flatWorld(128,wet);
const resetCamera=()=>{if(!map.value&&lamp.value)view?.lightView();else view?.horizon(!!map.value);};
const frame=computed(()=>{
  const {hour,baseline}=props.controls;
  const p=environmentFrame(props.source,hour);
  return baseline?environmentFrame({settings:{},block:lamp.value,renderDistance:p.renderDistance},p.hour):p;
});
let view:Viewport|undefined,disposed=false;
const request=(r:Parameters<typeof window.desktop.previewScene>[1])=>window.desktop.previewScene(props.session,r);
watch(frame,p=>view?.setEnvironment(p));

let dive:(()=>void)|undefined;
function updateWater(){
  dive=view?.waterView();
  emit('canDive',!!dive);
}
watch(()=>props.controls.underwater,wet=>{
  if(!view||wet===view.submerged)return;
  if(!wet)resetCamera();
  else if(dive)dive();
  else emit('medium',false);
});
function waterLayer(){
  if(!view||!ready.value||map.value||props.controls.water===pool.value)return;
  pool.value=props.controls.water;
  view.sync(new WorldSurface(sample(pool.value).volume));
  updateWater();
  if(!pool.value&&view.submerged)resetCamera();
}
watch(()=>props.controls.water,waterLayer);
let ticket=0;
async function show(snapshot?:Snapshot,resetFlat=false){
  const current=++ticket;
  const water=!resetFlat&&!snapshot&&props.controls.water;
  const next=snapshot??sample(water);
  const volume=next.volume;
  const ids=[...new Set(volume.palette.map(b=>b.name))];
  if(!snapshot&&!water)ids.push('minecraft:water','minecraft:sand');
  const tiles=await worldTiles(props.session,projectBlocks(props.catalog),ids,names=>request({type:'atlas',names}));
  if(disposed||!view||ticket!==current){tiles.texture.dispose();return;}
  view.setTiles(tiles,false);
  view.load(new WorldSurface(volume),snapshot?volume.size[1]-1:lamp.value?6:3,false);
  map.value=snapshot;
  resetCamera();
  updateWater();
  if(resetFlat)emit('resetFlat');
  pool.value=water;
  ready.value=true;
  waterLayer();
}
async function open(key:string){
  if(busy.value||disposed)return;
  busy.value=true;
  error.value='';
  try{
    if(key==='archive'||key==='folder'){
      const {map:snapshot}=await request({type:key});
      if(snapshot&&!disposed)await show(snapshot);
    }else if(key==='flat')await show(undefined,true);
    else if(key==='initial')await show(map.value);
  }catch(e){
    error.value=l.value.previewFailed;
    console.warn('World preview',e);
  }finally{busy.value=false;}
}
watch(lamp,async(_,__,cleanup)=>{
  if(!view||map.value)return;
  let stale=false;cleanup(()=>stale=true);
  error.value='';
  try{await show();}catch{if(!stale&&!disposed)error.value=l.value.previewFailed;}
});
let detachArt:(()=>void)|undefined;
onMounted(async()=>{
  if(!canvas.value)return;
  try{
    view=new Viewport(canvas.value,undefined,undefined,true);
    view.onMedium=wet=>emit('medium',wet);
    view.setGrid(false);
    view.setEnvironment(frame.value);
    detachArt=attachWorldArt(view,props.session,props.catalog,()=>skyFailed.value=true,present=>hasCube.value=present);
    await open('initial');
  }catch(e){error.value=t('native.effectOff');console.warn('World preview',e);}
});
onBeforeUnmount(()=>{detachArt?.();disposed=true;view?.dispose();view=undefined;});
</script>
<template>
  <section data-environment data-world-preview :data-world-source="ready?(map?'map':lamp?'lamp':pool?'water':'flat'):undefined" :data-light-sample="!map?lamp:undefined"
    :aria-busy="busy" :data-sky="hasCube?'cube':'default'">
    <div class="tools">
      <LMenu :items="sources" :label="l.previewMap" @select="open">
        <template #trigger="{toggle}">
          <LButton data-preview-open variant="subtle" icon="folder" :disabled="busy" :title="l.previewMap" @click="toggle">
            <span>{{ name }}</span> ▾
          </LButton>
        </template>
      </LMenu>
      <LIcon v-if="controls.baseline" name="eye" class="mode-icon" :title="t('native.baseCompare')"/>
      <div class="space"/>
      <LButton icon="vector3" variant="subtle" icon-only data-preview-fit :label="l.fit" :title="l.fit"
        :disabled="!ready" @click="view?.focus()"/>
      <LButton icon="reset" variant="subtle" icon-only data-preview-reset :label="l.resetView" :title="l.resetView"
        :disabled="!ready" @click="resetCamera"/>
    </div>
    <canvas ref="canvas" data-world-viewport tabindex="0" :aria-label="name"/>
    <LToast v-if="error||skyFailed" :key="error||l.skyFallback" data-preview-notice
      :message="error||l.skyFallback" :duration="3600"/>
  </section>
</template>
<style scoped>
section{display:grid;grid-template-rows:auto minmax(0,1fr);height:clamp(310px,59cqw,54vh);min-width:0;overflow:hidden;background:var(--strip)}
canvas{width:100%;height:100%;min-height:0;display:block;cursor:grab;touch-action:none;outline-offset:-2px}
canvas:active{cursor:grabbing}
.tools{border-bottom:1px solid var(--l-line);padding:5px 9px;display:flex;align-items:center;gap:7px;flex-wrap:wrap}
.tools span{overflow:hidden;text-overflow:ellipsis;white-space:nowrap;max-width:min(265px,38cqw);display:inline-block;vertical-align:middle}
.space{flex:1}
.mode-icon{color:var(--l-accent);width:15px;height:15px}
[role=status]{color:var(--l-accent-amber)}
[aria-pressed=true]{color:var(--l-accent)}
</style>
