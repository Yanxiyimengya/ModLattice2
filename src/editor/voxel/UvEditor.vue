<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from 'vue';
import { LButton, LNumber, LSelect, LSwitch } from 'lattice-ui';
import { t } from '../../../electron/i18n';
import { usePreviews } from '../previews';
import type { ModelEditor } from './editor';
import ToolButton from './ToolButton.vue';
import { boxFaces, emptyDraft, faceNames, round, slot, type Cube, type Face } from './model';

const {editor:m}=defineProps<{editor:ModelEditor}>();
const cache=usePreviews();
const svg=ref<SVGSVGElement>(), image=ref(''), zoom=ref(1), pan=ref([0,0]);
const width=computed(()=>m.model?.geometry.description.texture_width??64);
const height=computed(()=>m.model?.geometry.description.texture_height??32);
const view=computed(()=>[...pan.value,width.value/zoom.value,height.value/zoom.value].join(' '));
watch(()=>[m.texture,m.texture&&cache.stamp(m.texture),m.pixelImage] as const,async ([file,,draft],_,invalidate)=>{
  let stopped=false;
  invalidate(()=>stopped=true);
  image.value=draft?.content??'';
  if(!file||draft)return;
  const source=await cache.readDisk(file).catch(()=>undefined);
  if(!stopped)image.value=source?.content??'';
},{immediate:true});
const live=computed(()=>(m.selected&&m.model&&m.draft?.cubes.get(slot(m.model,m.selected)))??m.cube!);
const box=computed(()=>!live.value.uv||Array.isArray(live.value.uv));
function layout(c:Cube) {
  const defaults=boxFaces(c),uv=c.uv;
  if(!uv||Array.isArray(uv))return defaults;
  return Object.fromEntries(faceNames.flatMap(name=>{
    const f=uv[name];
    return f?[[name,{...f,uv_size:f.uv_size??defaults[name].uv_size.map(Math.abs)}]]:[];
  })) as Partial<ReturnType<typeof boxFaces>>;
}
const rects=computed(()=>Object.entries(layout(live.value)).map(([name,f])=>{
  const [u,v]=f.uv,[w,h]=f.uv_size;
  return {name:name as Face,x:Math.min(u,u+w),y:Math.min(v,v+h),w:Math.abs(w),h:Math.abs(h),end:[u+w,v+h]};
}));
const face=computed(()=>layout(live.value)[m.face]);
const offset=computed(()=>box.value?(Array.isArray(live.value.uv)?live.value.uv:[0,0]):face.value?.uv);
const fields=computed(()=>[offset.value,...box.value?[]:[face.value?.uv_size]]);
function switchMode(mode:string) {
  const c=m.cube!;
  if(mode==='face'&&box.value)m.update('uv',boxFaces(c));
  if(mode==='box'&&!box.value) {
    const origin=layout(c).west?.uv;
    m.update('uv',origin?[origin[0]-c.size[0]-c.size[2],origin[1]-c.size[2]]:[0,0]);
  }
}
function change(c:Cube,name:Face,value:number[],size:boolean):Cube['uv'] {
  if(!c.uv||Array.isArray(c.uv))return value as [number,number];
  return {...c.uv,[name]:{...c.uv[name],[size?'uv_size':'uv']:value}};
}
function setValue(field:number,i:number,v:number) {
  const values=fields.value[field]!.slice();
  values[i]=v;
  m.update('uv',change(m.cube!,m.face,values,!!field));
}
function transformFace(axis?:number) {
  const c=m.cube!,name=m.face,uv=c.uv;
  if(!uv||Array.isArray(uv)||!face.value||!uv[name])return;
  const f={...uv[name]};
  if(axis===undefined) {
    if(!m.canRotateUV)return;
    const rotation=(((f.uv_rotation??0)+90)%360+360)%360;
    if(rotation)f.uv_rotation=rotation;
    else delete f.uv_rotation;
  } else {
    const size=face.value.uv_size.slice();
    f.uv=f.uv.slice();
    f.uv[axis]=round(f.uv[axis]+size[axis]);
    size[axis]=-size[axis];
    f.uv_size=size;
  }
  m.update('uv',{...uv,[name]:f});
}
function toggleFace(on:boolean) {
  const c=m.cube!,uv=c.uv;
  if(Array.isArray(uv))return;
  const next={...uv};
  if(on)next[m.face]=boxFaces(c)[m.face];
  else delete next[m.face];
  m.update('uv',next);
}
const xy=(e:MouseEvent)=>new DOMPoint(e.clientX,e.clientY).matrixTransform(svg.value!.getScreenCTM()!.inverse());
function wheel(e:WheelEvent) {
  const p=xy(e),prior=zoom.value;
  zoom.value=Math.min(16,Math.max(.5,prior*Math.exp(-e.deltaY*.0016)));
  pan.value=pan.value.map((n,i)=>n+([p.x,p.y][i]-n)*(1-prior/zoom.value));
}
function reset(){zoom.value=1;pan.value=[0,0];}
type Gesture={id:number;start:DOMPoint;from:number[];size:boolean;face?:Face;cube:Cube;uv?:Cube['uv']};
let drag:Gesture|undefined;
function begin(e:PointerEvent,name?:Face,size=false){
  if(drag||!m.cube||e.button>1)return;
  if(e.button===1)name=undefined;
  if(name)m.face=name;
  if(name&&m.blocked)return;
  svg.value!.focus({preventScroll:true});
  svg.value!.setPointerCapture(e.pointerId);
  const from=name?(size?face.value?.uv_size:offset.value):pan.value;
  if(from)drag={id:e.pointerId,start:xy(e),from,size,face:name,cube:m.cube};
}
function move(e:PointerEvent) {
  const g=drag;
  if(!g||g.id!==e.pointerId||!m.model||!m.selected)return;
  const pos=xy(e);
  if(!g.face){
    pan.value=[pan.value[0]+g.start.x-pos.x,pan.value[1]+g.start.y-pos.y];
    return;
  }
  if(g.cube!==m.cube||m.blocked)return finish(false);
  const values=g.from.map((v,i)=>v+(e.shiftKey?round:Math.round)(i?pos.y-g.start.y:pos.x-g.start.x));
  g.uv=change(g.cube,g.face,values,g.size);
  const value=emptyDraft();
  value.cubes.set(slot(m.model,m.selected),{...g.cube,uv:g.uv});
  m.draft=value;
}
function finish(commit:boolean){
  const g=drag;
  if(!g)return;
  drag=undefined;
  if(svg.value?.hasPointerCapture(g.id))svg.value.releasePointerCapture(g.id);
  if(!g.face)return;
  m.draft=undefined;
  if(commit&&g.uv&&g.cube===m.cube)m.update('uv',g.uv);
}
watch(()=>m.cube,()=>finish(false));
onBeforeUnmount(()=>finish(false));
</script>
<template>
  <div class="uv-panel">
    <div class="pair">
      <LSelect :model-value="box?'box':'face'" :label="t('voxel.uv')" :disabled="m.blocked"
        :options="[{value:'box',label:t('voxel.boxUV')},{value:'face',label:t('voxel.faceUV')}]" @update:model-value="switchMode"/>
      <LSelect v-model="m.face" :label="t('voxel.faceUV')" :options="faceNames.map(value=>({value,label:t(`voxel.${value}`)}))"/>
      <LSwitch v-if="!box" :model-value="!!face" :label="t('voxel.faceEnabled')" hide-label :disabled="m.blocked||!!face&&rects.length===1" @update:model-value="toggleFace"/>
      <ToolButton v-if="box" name="pack" :label="t('voxel.packUV')" :disabled="m.blocked" @click="m.packUV"/>
      <template v-else-if="face">
        <ToolButton name="flipU" :label="t('voxel.flipU')" :disabled="m.blocked" @click="transformFace(0)"/>
        <ToolButton name="flipV" :label="t('voxel.flipV')" :disabled="m.blocked" @click="transformFace(1)"/>
        <ToolButton v-if="m.canRotateUV" name="rotation" :label="t('voxel.rotateUV')" :disabled="m.blocked" @click="transformFace()"/>
      </template>
      <LButton variant="subtle" icon="reset" icon-only :label="t('preview.reset')" @click="reset"/>
    </div>
    <svg ref="svg" class="uv-sheet" :viewBox="view" tabindex="0" :aria-label="t('voxel.uv')" @wheel.prevent="wheel"
      @pointerdown.prevent="begin($event)" @pointermove="move" @pointerup="finish(true)" @pointercancel="finish(false)"
      @lostpointercapture="finish(false)" @keydown.esc.stop="finish(false)" @dblclick="reset">
      <rect width="100%" height="100%" :style="{width:width+'px',height:height+'px'}" class="boundary"/>
      <image v-if="image" :href="image" :width="width" :height="height" preserveAspectRatio="none"/>
      <g v-for="r in rects" :key="r.name" :class="{chosen:r.name===m.face}">
        <rect :data-face-uv="r.name" :x="r.x" :y="r.y" :width="r.w" :height="r.h"
          @pointerdown.stop.prevent="begin($event,r.name)"/>
        <circle v-if="!box&&r.name===m.face" :cx="r.end[0]" :cy="r.end[1]" :r="Math.max(width,height)/zoom*.019"
          @pointerdown.stop.prevent="begin($event,r.name,true)"/>
      </g>
    </svg>
    <template v-for="(pair,i) in fields" :key="i">
      <div v-if="pair" class="pair numbers">
        <span>{{t(i?'voxel.size':'voxel.offset')}}</span>
        <LNumber v-for="(v,j) in pair" :key="j" :label="t(i?'voxel.size':'voxel.offset')+' '+(j?'V':'U')" :model-value="v" :disabled="m.blocked"
          :precision="3" :min="-65536" :max="65536" modifiers @update:model-value="setValue(i,j,$event)"/>
      </div>
    </template>
  </div>
</template>
<style scoped>
.uv-panel {display:grid;gap:5px;min-width:0;}
.pair {display:flex;align-items:center;gap:4px;}
.pair :deep(.l-select),.numbers :deep(.l-number) {flex:1;min-width:0;max-width:none;}
.pair :deep(.l-select select) {font-size:12px;padding-left:6px;}
.pair :deep(.l-select:nth-child(2)) {flex:.65;}
@container l-inspector (width < 320px) {
  .pair:not(.numbers) {flex-wrap:wrap;}
  .pair :deep(.l-select) {flex-basis:82px;}
  .pair :deep(.l-select:nth-child(2)) {flex-basis:55px;}
}
.numbers span {width:25%;font-size:12px;color:var(--l-text-2);}
.uv-sheet {width:100%;height:clamp(130px,25vh,256px);background:repeating-conic-gradient(var(--l-line) 0 25%,transparent 0 50%) 0 0/14px 14px var(--canvas);border:1px solid var(--l-line);border-radius:4px;touch-action:none;cursor:grab;}
image {image-rendering:pixelated;pointer-events:none;}
rect {stroke-width:1;vector-effect:non-scaling-stroke;fill:#55dfff19;stroke:#51c9ed;cursor:move;}
.boundary {stroke:var(--l-text-2);fill:none;pointer-events:none;}
.chosen rect,rect:not(.boundary):hover {stroke:#ffba47;stroke-width:1.6;fill:#ffba4733;}
circle {fill:#ffba47;stroke:#513a18;stroke-width:1;vector-effect:non-scaling-stroke;cursor:nwse-resize;}
</style>
