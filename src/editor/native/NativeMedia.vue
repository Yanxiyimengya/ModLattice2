<script setup lang="ts">
import { read, finite } from '../../../electron/serialization/values';
import {computed,ref,shallowRef,watch,onBeforeUnmount} from 'vue';
import {LButton,LSelect,LRange,LNumber} from 'lattice-ui';
import {t} from '../../../electron/i18n';
import {documentJson} from '../../../electron/platforms/bedrock/bedrock';
import type {DiskFile} from '../../../electron/api';
import {assetPreviews} from '../assetPreviews';
import TransportButton from '../animation/TransportButton.vue';
import {useNativePicker} from './resources';
import type {NativeEditor} from './editor';
import {list} from '../../../electron/platforms/bedrock/native/check';
const props=defineProps<{editor:NativeEditor;value:unknown}>();
defineEmits<{open:[path:string]}>();
const e=props.editor,make=useNativePicker(),samples=ref<string[]>([]),sample=ref('0');
const audio=assetPreviews.audio;
const image=computed(()=>e.kind==='flipbook');
watch([()=>props.value,()=>e.catalog,()=>e.referencedRevision],async(_,__,cleanup)=>{
  let stale=false;cleanup(()=>stale=true);
  let row=props.value;
  if(e.kind==='musicDefinitions'||e.kind==='soundEvents'){
    const name=read(row,'event_name')??read(row,'sound');
    const path=typeof name==='string'?make(e.catalog,'sound').exact(name)?.path:undefined;
    try{row=path&&typeof name==='string'?read(documentJson(path,await e.readText(path)),'sound_definitions',name):undefined}catch{row=undefined}
  }
  if(stale)return;
  samples.value=list(read(row,'sounds')).map(s=>typeof s==='string'?s:read(s,'name')).filter(s=>typeof s==='string');
  if(+sample.value>=samples.value.length)sample.value='0';
},{immediate:true});
watch(()=>e.focus,field=>{
  if(e.kind==='soundDefinitions'&&field[0]==='sounds')sample.value=String(field[1]);
},{immediate:true});
const asset=computed(()=>{
  const id=image.value?read(props.value,'flipbook_texture'):samples.value[+sample.value];
  if(typeof id!=='string'||!id)return;
  const path=make(e.catalog,image.value?'texture':'audio').exact(id)?.path;
  return path?e.catalog.objects.find(r=>r.path===path):undefined;
});
const disk=shallowRef<DiskFile>(),problem=ref(false),count=ref(0),frame=ref(0),playing=ref(false),loop=ref(true);
const authored=computed(()=>{
  const data=read(props.value,'frames');
  return Array.isArray(data)&&data.every((v:unknown):v is number=>typeof v==='number'&&Number.isInteger(v))?data:undefined;
});
const frames=computed<number[]>(()=>{
  const n=count.value,raw=authored.value;
  if(!n)return [];
  if(read(props.value,'frames')===undefined)return Array.from({length:n},(_,i)=>i);
  return raw&&raw.every(v=>v>=0&&v<n)?raw:[];
});
watch(()=>asset.value&&asset.value.path+'@'+asset.value.hash,async(_,__,cleanup)=>{
  const entry=asset.value;
  let stale=false;cleanup(()=>stale=true);
  disk.value=undefined;problem.value=false;count.value=0;frame.value=0;playing.value=false;
  if(!entry)return;
  try{
    const file=await window.desktop.readDocument(e.session,entry.path);
    if(stale)return;
    if(image.value){
      const img=new Image();img.src=file.content;await img.decode();
      if(stale)return;
      if(!img.width||img.height%img.width!==0)throw Error();
      count.value=img.height/img.width;
    }
    disk.value=file;
  }catch{if(!stale)problem.value=true}
},{immediate:true});
const ticks=computed(()=>finite(read(props.value,'ticks_per_frame')??1)??Number.NaN);
const usable=computed(()=>frames.value.length>0&&Number.isInteger(ticks.value)&&ticks.value>=1);
watch(()=>authored.value?.length,n=>{if(n===undefined||frame.value>=n)frame.value=0});
function step(delta:number){frame.value=(frame.value+delta+frames.value.length)%frames.value.length}
watch([playing,ticks,usable],(_,__,cleanup)=>{
  if(!playing.value||!usable.value)return;
  const timer=window.setInterval(()=>{
    if(frame.value===frames.value.length-1&&!loop.value)playing.value=false;
    else step(1);
  },Math.min(2147483647,ticks.value*50));
  cleanup(()=>clearInterval(timer));
});
const editable=computed(()=>image.value&&count.value>0&&authored.value!==undefined);
const path=computed(()=>[e.selection,'frames']);
const order=computed(()=>editable.value&&authored.value?authored.value:frames.value);
const start=computed(()=>Math.max(0,Math.min(order.value.length-24,frame.value-12)));
function seek(i:number){playing.value=false;frame.value=i}
function update(v:number){
  if(!editable.value||!Number.isInteger(v)||!e.state)return;
  playing.value=false;
  e.edit(path.value.concat(frame.value),v,e.state.version);
}
function change(operation:'add'|'remove'|'explicit'|'implicit'){
  if(e.locked||!e.state||operation!=='implicit'&&!usable.value)return;
  const p=path.value,rev=e.state.version;
  playing.value=false;
  if(operation==='explicit')e.edit(p,order.value,rev);
  else if(operation==='implicit')e.edit(p,undefined,rev);
  else if(operation==='add'){
    const i=order.value.length;
    e.edit(p.concat(i),order.value[frame.value],rev);seek(i);
  }else if(order.value.length>1)e.edit(p.concat(frame.value),undefined,rev);
}
const drag=ref<{index:number;version:number}>();
function move(i:number,to:number,version=e.state?.version) {
  if(!editable.value||version===undefined||to<0||to>=order.value.length||e.state?.version!==version)return;
  e.reorder(path.value,i,to,version);seek(to);
}
onBeforeUnmount(()=>playing.value=false);
</script>
<template>
  <div class="media" data-native-media>
    <LSelect v-if="samples.length>1&&e.kind!=='soundDefinitions'" v-model="sample" :label="t('kind.audio')" :options="samples.map((name,i)=>({label:name,value:String(i)}))"/>
    <template v-if="asset&&disk">
      <component v-if="!image" :is="audio" :key="asset.path" :disk="disk" :entry="asset" :session="e.session"/>
      <template v-else-if="usable">
        <div class="frame"><img :src="disk.content" :style="{transform:'translateY(-'+(100*frames[frame]/count)+'%)'}" :alt="asset.label"/></div>
        <div class="player">
          <TransportButton name="prev" :label="t('native.prevFrame')" @click="playing=false;step(-1)"/>
          <TransportButton :name="playing?'pause':'play'" :label="t(playing?'native.pausePlayback':'native.startPlayback')" @click="playing=!playing"/>
          <TransportButton name="next" :label="t('native.nextFrame')" @click="playing=false;step(1)"/>
          <TransportButton name="loop" :label="t('native.looping')" :active="loop" @click="loop=!loop"/>
          <LRange v-if="frames.length>1" v-model="frame" :label="t('native.frame')" :min="0" :max="frames.length-1" :step="1" :precision="0"/>
          <small>{{ frame+1 }}/{{ frames.length }}</small>
        </div>
      </template>
      <small v-else>{{ t('native.badFrame') }}</small>
    </template>
    <template v-if="image&&disk&&(usable||editable)">
      <div class="frames" data-frame-order>
        <LButton v-for="(v,n) in order.slice(start,start+24)" :key="n+start" variant="subtle" :aria-pressed="frame===n+start"
          :draggable="editable&&!e.locked" @dragstart="drag={index:n+start,version:e.state!.version};$event.dataTransfer?.setData('application/x-native-frame',String(v))"
          @dragend="drag=undefined" @dragover="drag&&$event.preventDefault()" @drop="drag&&move(drag.index,n+start,drag.version);drag=undefined"
          @click="seek(n+start)" @keydown.alt.left.prevent="move(n+start,n+start-1)" @keydown.alt.right.prevent="move(n+start,n+start+1)">
          <span v-if="v>=0&&v<count"><img :src="disk.content" :style="{transform:'translateY(-'+(100*v/count)+'%)'}" alt=""/></span>
          {{ v }}
        </LButton>
      </div>
      <div class="edit">
        <small v-if="read(value,'blend_frames')">{{ t('native.framePreview') }}</small>
        <LButton v-if="!editable" data-edit-frames icon="sliders" variant="subtle" :disabled="e.locked" @click="change('explicit')">{{ t('native.explicitFrames') }}</LButton>
        <template v-else>
          <LNumber v-if="order.length" data-frame-value :label="t('native.frameOrder')" :model-value="order[frame]" :min="0" :max="count-1" :precision="0" :step="1" :disabled="e.locked" @update:model-value="update"/>
          <LButton data-frame-add icon="plus" icon-only :label="t('native.addRow')" :title="t('native.addRow')" :disabled="e.locked||!usable" @click="change('add')"/>
          <LButton icon="trash" icon-only :label="t('native.removeRow')" :title="t('native.removeRow')" :disabled="e.locked||order.length<=1||!usable" @click="change('remove')"/>
          <LButton icon="reset" icon-only variant="subtle" :label="t('native.implicitFrames')" :title="t('native.implicitFrames')" :disabled="e.locked" @click="change('implicit')"/>
        </template>
      </div>
    </template>
    <small v-if="problem||!asset">{{ t(image?'native.badFrame':'native.noneFound') }}</small>
    <LButton v-if="asset" icon="arrowUpRight" variant="subtle" @click="$emit('open',asset.path)">{{ asset.label }}</LButton>
  </div>
</template>
<style scoped>
.media{display:grid;grid-template-columns:minmax(0,1fr);gap:9px;padding-top:10px;border-top:1px solid var(--l-line)}
.media :deep(audio){width:100%;height:38px}
.frame{width:min(50%,220px);aspect-ratio:1;overflow:hidden;justify-self:center}
.frame img{display:block;width:100%;image-rendering:pixelated}
.frames,.edit{display:flex;gap:4px;align-items:center;overflow:auto}
.frames .l-button{padding:3px;flex-direction:column;height:auto;flex:none;font:11px var(--l-mono)}
.frames span{display:block;width:36px;height:36px;overflow:hidden;image-rendering:pixelated}
.frames img{display:block;width:100%}
.frames [aria-pressed=true]{color:var(--l-accent);background:color-mix(in srgb,var(--l-accent) 16%,transparent)}
.edit>*:first-child{max-width:190px}
.player{display:flex;align-items:center;gap:5px;flex-wrap:wrap}
.player :deep(.l-range){flex:1;min-width:100px}
small{color:var(--l-text-2)}
</style>
