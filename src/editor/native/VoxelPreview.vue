<script setup lang="ts">
import {computed,onBeforeUnmount,onMounted,ref,watch} from 'vue';
import {LButton} from 'lattice-ui';
import {t} from '../../../electron/i18n';
import type {Box} from '../../../electron/platforms/bedrock/native/voxel';
import {usePreviewCamera} from '../previewCamera';
import ViewGizmo from '../ViewGizmo.vue';
import {resizeFace,type Grip} from './voxelHandles';
import {voxelView} from './voxelView';

const props=defineProps<{boxes:(Box|undefined)[];index:number;full?:boolean;editable?:boolean;revision?:number}>();
const emit=defineEmits<{select:[index:number];resize:[box?:Box];commit:[box:Box,revision?:number]}>();
const surface=ref<HTMLCanvasElement>();
let viewport:ReturnType<typeof voxelView>|undefined;
const fallback=ref(false);
const grips=ref<Grip[]>([]);
const resizing=ref<{id:number;box:Box;grip:Grip;x:number;y:number;revision?:number;next?:Box}>();
const {view,draw,align,rotate,scale,reset}=usePreviewCamera(v=>{
  viewport?.draw(v);
  const box=props.boxes[props.index];
  grips.value=viewport&&props.editable&&box?viewport.grips(box):[];
  return false},surface,
  ()=>({yaw:-2.53,pitch:.46}));
const observer=new ResizeObserver(draw);
const sync=()=>{viewport?.set(props.boxes,props.index,!!resizing.value);draw()};
watch(()=>[props.boxes,props.index,props.editable],sync);
function startGrip(ev:PointerEvent,grip:Grip){
  const box=props.boxes[props.index];
  if(!props.editable||!box||ev.button||resizing.value||pointer)return;
  const el=ev.currentTarget as HTMLButtonElement;
  el.focus({preventScroll:true});el.setPointerCapture(ev.pointerId);
  resizing.value={box,grip,id:ev.pointerId,x:ev.clientX,y:ev.clientY,revision:props.revision};
}
function dragGrip(ev:PointerEvent){
  const d=resizing.value;
  if(!d||d.id!==ev.pointerId)return;
  d.next=resizeFace(d.box,d.grip,ev.clientX-d.x,ev.clientY-d.y,ev.shiftKey);
  emit('resize',d.next);
}
function stopGrip(ev?:PointerEvent,apply=false){
  const d=resizing.value;
  if(!d||ev&&ev.pointerId!==d.id)return;
  resizing.value=undefined;
  emit('resize');
  const {key,axis}=d.grip;
  if(apply&&d.next&&props.editable&&d.revision===props.revision&&d.box[key][axis]!==d.next[key][axis])
    emit('commit',d.next,d.revision);
  sync();
}
watch(()=>[props.index,props.revision,props.editable],()=>stopGrip());
const cancelGrip=()=>stopGrip();
function releaseGrip(ev:PointerEvent){
  if(!resizing.value)return;
  dragGrip(ev);stopGrip(ev,true);
}
onMounted(()=>{
  window.addEventListener('blur',cancelGrip);
  window.addEventListener('pointermove',dragGrip,true);
  window.addEventListener('pointerup',releaseGrip,true);
  window.addEventListener('pointercancel',stopGrip,true);
  try {
    viewport=voxelView(surface.value!);
    observer.observe(surface.value!);
    sync();
  } catch {fallback.value=true}
});
onBeforeUnmount(()=>{
  window.removeEventListener('blur',cancelGrip);
  window.removeEventListener('pointermove',dragGrip,true);
  window.removeEventListener('pointerup',releaseGrip,true);
  window.removeEventListener('pointercancel',stopGrip,true);
  cancelGrip();observer.disconnect();viewport?.dispose();
});
const flat=computed(()=>props.boxes.flatMap((b,i)=>b?[{...b,i}]:[]).sort((a,b)=>a.max[2]-b.max[2]));
const frame=computed(()=>{
  const lo=Math.min(-1,...flat.value.map(b=>b.min[0]-1)),hi=Math.max(17,...flat.value.map(b=>b.max[1]+1));
  return [lo,-hi,Math.max(17,...flat.value.map(b=>b.max[0]+1))-lo,hi-Math.min(-1,...flat.value.map(b=>b.min[1]-1))].join(' ');
});
let pointer:{id:number;x:number;y:number}|undefined;
const dragging=ref(false);
function start(event:PointerEvent) {
  if (event.button===0 && !pointer) {
    const index=viewport?.pick(event.clientX,event.clientY);
    if (index!==undefined) emit('select',index);
    return;
  }
  if (event.button!==2 || pointer) return;
  event.preventDefault();
  pointer={id:event.pointerId,x:event.clientX,y:event.clientY};
  dragging.value=true;
  surface.value!.setPointerCapture(event.pointerId);
}
function move(event:PointerEvent) {
  if (!pointer || pointer.id!==event.pointerId) return;
  if (!(event.buttons & 2)) { end(event); return; }
  const dx=event.clientX-pointer.x,dy=event.clientY-pointer.y;
  pointer.x=event.clientX;pointer.y=event.clientY;
  rotate(dx,dy);
}
function end(event?:PointerEvent) {
  if (event && pointer?.id!==event.pointerId) return;
  pointer=undefined;
  dragging.value=false;
}
</script>

<template>
  <div class="voxel-stage" :class="{full}" data-voxel-preview>
    <canvas ref="surface" v-show="!fallback" :aria-label="t('native.shapePreview')"
      :data-dragging="dragging || undefined"
      @pointerdown="start" @pointermove="move" @pointerup="end" @lostpointercapture="end()"
      @pointercancel="end()" @contextmenu.prevent @wheel.prevent="scale(-Math.sign($event.deltaY)*.14)"/>
    <template v-if="!fallback">
      <button v-for="g in editable?grips:[]" :key="g.key+g.axis" :data-voxel-handle="g.key+g.axis" type="button"
        :style="{left:g.x+'px',top:g.y+'px',background:['#ed7567','#82da8b','#68acff'][g.axis],cursor:Math.abs(g.dx)>Math.abs(g.dy)?'ew-resize':'ns-resize'}"
        :aria-label="g.key+' '+'XYZ'[g.axis]" :title="g.key+' '+'XYZ'[g.axis]+' / Shift ¼'"
        @pointerdown.stop.prevent="startGrip($event,g)" @keydown.esc.stop.prevent="cancelGrip" @lostpointercapture="stopGrip($event)">
        <span v-if="resizing&&resizing.grip.key===g.key&&resizing.grip.axis===g.axis">{{ 'XYZ'[g.axis] }} {{ boxes[index]?.[g.key][g.axis] }}</span>
      </button>
      <ViewGizmo :view="view" @align="align"/>
      <LButton icon="reset" variant="subtle" :title="t('common.reset')" @click="reset()">{{ t('common.reset') }}</LButton>
    </template>
    <svg v-else :viewBox="frame" :aria-label="t('native.shapeFallback')">
      <rect x="0" y="-16" width="16" height="16" fill="none" stroke="currentColor" stroke-width=".06"/>
      <rect v-for="b of flat" :key="b.i" :x="b.min[0]" :y="-b.max[1]" :width="b.max[0]-b.min[0]" :height="b.max[1]-b.min[1]"
        :fill="b.i===index?'#e89542':'#5eaaa9'" stroke="#294c54" stroke-width=".08" @click="emit('select',b.i)"/>
    </svg>
    <small v-if="full" class="caption">{{ t(fallback?'native.shapeFallback':'native.shapePreview') }}</small>
  </div>
  <small v-if="!full">{{ t(fallback?'native.shapeFallback':'native.shapePreview') }}</small>
</template>

<style scoped>
.voxel-stage{position:relative;min-width:0;height:clamp(216px,32vh,360px);border:1px solid var(--l-line);overflow:hidden;
  border-radius:8px;background:radial-gradient(ellipse at center,color-mix(in srgb,#628f97 11%,transparent),transparent 72%),var(--canvas)}
.voxel-stage.full{height:100%;border:none;border-radius:0}
canvas,svg{width:100%;height:100%;display:block}
canvas{cursor:default;touch-action:none}
canvas[data-dragging]{cursor:grabbing}
[data-voxel-handle]{position:absolute;transform:translate(-50%,-50%);width:13px;height:13px;box-sizing:border-box;padding:0;border-radius:3px;touch-action:none;border:1.5px solid #192127;box-shadow:0 0 0 1px #ffffff99}
[data-voxel-handle]:hover,[data-voxel-handle]:focus-visible{outline:2px solid white;z-index:1}
[data-voxel-handle] span{pointer-events:none;position:absolute;left:16px;top:-6px;white-space:nowrap;background:var(--l-surface);color:var(--l-text);font:12px var(--l-mono);padding:3px 6px;border-radius:4px}
.gizmo{top:7px;right:7px;width:70px}
.voxel-stage>.l-button{position:absolute;bottom:8px;right:10px}
.caption{position:absolute;bottom:10px;left:12px;pointer-events:none}
small{color:var(--l-text-2);font-size:11px;line-height:1.45}
</style>
