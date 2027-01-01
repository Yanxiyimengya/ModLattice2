<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, shallowRef, watch } from 'vue';
import { LButton } from 'lattice-ui';
import { clamp, color, fill, flood, full, hex, inside, type Point, type Region } from './raster';
import { border, Stroke } from './stroke';
import type { PixelModel, Tool } from './model';
import { keys, labels, tools } from './tools';
import IconButton from './IconButton.vue';
import PixelTools from './PixelTools.vue';

const props=defineProps<{model:PixelModel}>();
const l=computed(labels);
const stage=ref<HTMLElement>(),canvas=ref<HTMLCanvasElement>();
const space=ref(false),panning=ref(false);
const extent=ref({width:0,height:0});
const observer=new ResizeObserver(([entry])=>{
  const {width,height}=entry.contentRect;
  extent.value={width,height};
});
const view=computed(()=>{
  const {width,height}=extent.value,m=props.model;
  const fit=Math.min(Math.max(1,width-(height<190?156:118))/m.width,Math.max(1,height-90)/m.height);
  const zoom=m.camera?.zoom??(fit>=1?Math.max(1,Math.floor(fit)):fit);
  return {zoom,x:Math.round((width-m.width*zoom)/2+(m.camera?.x??0)),y:Math.round((height-m.height*zoom)/2+(m.camera?.y??0))};
});
const sheet=computed(()=>{
  const {zoom,x,y}=view.value;
  return {left:x+'px',top:y+'px',width:props.model.width*zoom+'px',height:props.model.height*zoom+'px',
    '--step':zoom+'px'};
});
const point=(e:MouseEvent):Point=>{
  const r=stage.value!.getBoundingClientRect();
  return {x:e.clientX-r.left,y:e.clientY-r.top};
};
const pixel=({x,y}:Point):Point=>({x:Math.floor((x-view.value.x)/view.value.zoom),y:Math.floor((y-view.value.y)/view.value.zoom)});
const precise=({x,y}:Point):Point=>({x:(x-view.value.x)/view.value.zoom,y:(y-view.value.y)/view.value.zoom});
function zoom(direction:number,at?:Point) {
  const m=props.model;
  if(capture!==undefined)return;
  const {width,height}=extent.value,old=view.value.zoom;
  const value=direction===0?1:Math.max(Math.min(.0625,old),Math.min(1024,old*2**(direction/3)));
  const factor=value/old;
  const offset=(v:number,t:number,start:number)=>t-(t-v)*factor-(1-factor)*start/2;
  m.camera={zoom:value,x:offset(m.camera?.x??0,at?.x??width/2,width),y:offset(m.camera?.y??0,at?.y??height/2,height)};
  focus();
}
function fit(){
  if(capture===undefined)props.model.camera=undefined;
  focus();
}
function focus(){stage.value?.focus({preventScroll:true});}
function choose(tool:Tool) {
  if(!props.model.busy)props.model.tool=tool;
  focus();
}

let capture:number|undefined,panOrigin:Point|undefined,stroke:Stroke|undefined;
const draft=shallowRef<Region>();
const turning=ref<number>();
const selection=computed(()=>draft.value??props.model.selection);
const path=computed(()=>selection.value?border(selection.value):'');
const rotation=computed(()=>{
  const m=props.model,r=m.selection,z=view.value.zoom;
  if(!r||!['select','move','wand'].includes(m.tool)||!m.layer.visible||m.busy&&turning.value===undefined)return;
  const below=view.value.y+r.y*z<32;
  return {left:(r.x+r.width/2)*z+'px',top:(r.y+r.height/2)*z+'px',
    '--arm':(r.height*z/2+22)+'px',transform:'rotate('+((turning.value??0)+(below?180:0))+'deg)'};
});
const grips=computed(()=>{
  const r=selection.value, z=view.value.zoom;
  if(!r||turning.value!==undefined||!['select','move'].includes(props.model.tool)||!props.model.layer.visible||Math.min(r.width,r.height)*z<14)return [];
  return ['nw','ne','sw','se'].map(id=>({
    id,left:(r.x+(id.endsWith('e')?r.width:0))*z+'px',top:(r.y+(id.startsWith('s')?r.height:0))*z+'px',
  }));
});
const hovering=computed(()=>{
  const m=props.model;
  if(!m.cursor||space.value||!['pencil','eraser','line','rectangle','ellipse'].includes(m.tool)||!m.layer.visible)return;
  const {x,y}=m.cursor, size=(m.tool==='ellipse'||m.tool==='rectangle')&&m.filled?1:m.size;
  const z=view.value.zoom;
  if(size*z<4)return;
  return {left:(x-(size>>1))*z+'px',top:(y-(size>>1))*z+'px',width:size*z+'px',height:size*z+'px',
    borderRadius:m.round&&size>1?'50%':'0'};
});
const cursor=computed(()=>{
  const m=props.model;
  if(turning.value!==undefined)return 'grabbing';
  if(panning.value)return 'grabbing';
  if(m.tool==='pan'||space.value)return 'grab';
  if(m.tool==='move'||m.tool==='select'&&m.selection&&m.cursor&&inside(m.selection,m.cursor.x,m.cursor.y))return 'move';
  if(!m.drawable&&!m.busy&&!['select','wand','picker'].includes(m.tool))return 'not-allowed';
  return 'crosshair';
});
function paint() {
  if(!canvas.value)return;
  const m=props.model;
  const data=m.composite(stroke?.data);
  const image=new ImageData(new Uint8ClampedArray(data.buffer as ArrayBuffer,data.byteOffset,data.byteLength),m.width,m.height);
  canvas.value.getContext('2d')!.putImageData(image,0,0);
}
let frame=0;
function draw() {
  if(!frame)frame=requestAnimationFrame(()=>{frame=0;paint();});
}
function track(p:Point) {
  const m=props.model,at=pixel(p);
  m.cursor=inside(full(m),at.x,at.y)?at:undefined;
  return at;
}
function down(e:PointerEvent) {
  if(capture!==undefined||![0,1,2].includes(e.button))return;
  const m=props.model,p=point(e),at=track(p),secondary=e.button===2;
  focus();
  if(space.value||e.button===1||m.tool==='pan') {
    panOrigin={x:p.x-(m.camera?.x??0),y:p.y-(m.camera?.y??0)};
    panning.value=true;
  } else {
    const grip=(e.target as HTMLElement).dataset.pixelGrip;
    if(!m.cursor&&!grip) { if(m.tool==='select'||m.tool==='wand')m.selection=undefined;return; }
    if(!grip&&(m.tool==='picker'||(e.altKey&&m.tool!=='move'&&m.tool!=='select'))){
      const value=hex(m.composite()[at.y*m.width+at.x]);
      if(secondary)m.background=value;else m.foreground=value;
      m.preferences.used(value);
      return;
    }
    if(!grip&&m.tool==='wand') {
      m.selection=flood(m.layer.data,m,at,m.tolerance,m.contiguous);
      return;
    }
    if(!m.drawable&&(grip||m.tool!=='select'||m.selection&&inside(m.selection,at.x,at.y)))return;
    if(m.tool==='bucket'){
      const area=flood(m.layer.data,m,at,m.tolerance,m.contiguous,m.selection);
      if(area){
        const next=m.layer.data.slice();
        const ink=secondary?m.background:m.foreground;
        fill(next,m.width,area,color(ink));
        m.commit(next,m.selection,[ink]);
      }
      return;
    }
    const start=grip==='rotate'?precise(p):at;
    if(grip==='rotate')turning.value=0;
    stroke=new Stroke(m,start,secondary,e.altKey,grip);
    m.busy=true;
    stroke.update(start,e.shiftKey);
    draft.value=stroke.selection;
    draw();
  }
  capture=e.pointerId;
  stage.value!.setPointerCapture(capture);
}
function move(e:PointerEvent) {
  if(capture!==undefined&&capture!==e.pointerId)return;
  const m=props.model,p=point(e),at=track(p);
  if(panOrigin) {
    m.camera={x:p.x-panOrigin.x,y:p.y-panOrigin.y,zoom:view.value.zoom};
  } else if(stroke){
    if(stroke.tool==='pencil'||stroke.tool==='eraser'){
      for(const sample of e.getCoalescedEvents?.()??[])stroke.update(pixel(point(sample)),sample.shiftKey);
    }
    stroke.update(stroke.grip==='rotate'?precise(p):at,e.shiftKey);
    if(stroke.grip==='rotate')turning.value=stroke.angle;
    draft.value=stroke.selection;
    draw();
  }
}
function release(commit=false) {
  const id=capture, pending=stroke;
  capture=panOrigin=stroke=undefined;
  panning.value=false;
  draft.value=undefined;
  turning.value=undefined;
  if(pending){
    pending.model.busy=false;
    if(commit)pending.finish();
    draw();
  }
  if(id!==undefined&&stage.value?.hasPointerCapture(id))stage.value.releasePointerCapture(id);
}
function up(e:PointerEvent){
  if(e.pointerId!==capture)return;
  move(e);
  release(true);
}
function cancel(){space.value=false;release();props.model.cursor=undefined;}
function key(e:KeyboardEvent) {
  if(e.isComposing||e.altKey||e.target instanceof HTMLInputElement)return;
  if(e.key===' '&&e.target instanceof HTMLButtonElement)return;
  const m=props.model,k=e.key.toLowerCase();
  if(k==='escape') {
    if(capture!==undefined)release();else m.selection=undefined;
  } else if(m.busy)return;
  else if(e.ctrlKey||e.metaKey) {
    const id=({x:'cut',c:'copy',v:'paste',a:'selectAll',d:'deselect'} as Record<string,string>)[k];
    if(!id)return;
    m.command(id);
  } else if(k===' ')space.value=true;
  else if(k==='f')fit();
  else if(k==='x')m.swap();
  else if(k==='p'){
    if(e.repeat)return;
    if(m.tool==='pencil'||m.tool==='eraser')m.perfect=!m.perfect;
    else{choose('pencil');m.perfect=true;}
  }
  else if(k==='g'&&e.shiftKey)m.grid=!m.grid;
  else if(k==='delete'||k==='backspace')m.command('delete');
  else if(k==='='||k==='+')zoom(1);
  else if(k==='-')zoom(-1);
  else if(k==='['||k===']')m.size=1+clamp(m.size-1+(k==='['?-1:1),63);
  else if(k.startsWith('arrow')&&(m.selection||m.tool==='move')){
    const step=e.shiftKey?8:1;
    m.move(k==='arrowleft'?-step:k==='arrowright'?step:0,k==='arrowup'?-step:k==='arrowdown'?step:0);
  } else {
    const id=tools.find(t=>keys[t]===k.toUpperCase());
    if(!id)return;
    choose(id);
  }
  e.preventDefault();e.stopPropagation();
}
// A palette or layer click leaves focus on the inspector button. Keep tool
// shortcuts available there, preserving Space and native input shortcuts.
function inspectorKey(e:KeyboardEvent){
  if(!e.defaultPrevented&&e.key!==' '&&e.target instanceof Element&&e.target.closest('[data-pixel-inspector] button'))key(e);
}
watch(()=>props.model,(_,previous)=>{cancel();previous.cursor=undefined;draw();},{flush:'post'});
watch(()=>props.model.version,draw);
onMounted(()=>{
  observer.observe(stage.value!);
  paint();
  void nextTick(focus);
  window.addEventListener('blur',cancel);
  window.addEventListener('keydown',inspectorKey);
});
onBeforeUnmount(()=>{
  cancel();observer.disconnect();
  window.removeEventListener('blur',cancel);
  window.removeEventListener('keydown',inspectorKey);
  cancelAnimationFrame(frame);
});
</script>

<template>
  <section class="pixel-workspace" data-pixel-editor :aria-label="l.title" @keydown="key" @keyup.space="space=false">
    <div ref="stage" class="pixel-stage" data-pixel-stage tabindex="0" role="application" :aria-label="l.title" :style="{cursor}"
      @pointerdown.prevent="down" @pointermove="move" @pointerup="up" @pointerleave="model.cursor=undefined"
      @pointercancel="cancel" @lostpointercapture="release()" @blur="space=false"
      @wheel.prevent="zoom(-Math.sign($event.deltaY),point($event))" @contextmenu.prevent @auxclick.prevent>
      <div class="sheet" :style="sheet">
        <canvas data-pixel-canvas ref="canvas" :width="model.width" :height="model.height"/>
        <div class="mesh" v-if="model.grid&&view.zoom>=5"/>
        <svg v-if="selection" class="selection" data-pixel-selection :viewBox="'0 0 '+model.width+' '+model.height" preserveAspectRatio="none">
          <g :transform="'translate('+selection.x+' '+selection.y+')'">
            <path :d="path" stroke="white"/><path :d="path" stroke="#181b21" stroke-dasharray="4 4"/>
          </g>
        </svg>
        <div v-if="rotation" class="pivot" :class="{turning:turning!==undefined}" :style="rotation">
          <i class="knob" data-pixel-grip="rotate" :title="l.rotation">
            <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round">
              <path d="M13 6a5.5 5.5 0 1 0 0 4M13 2.5V6H9.5"/>
            </svg>
          </i>
        </div>
        <i v-for="g in grips" :key="g.id" class="grip" :data-pixel-grip="g.id"
          :style="{left:g.left,top:g.top,cursor:g.id+'-resize'}"/>
        <div v-if="hovering" class="tip" :style="hovering"/>
      </div>
    </div>
    <PixelTools :model="model" @choose="choose"/>
    <output v-if="turning!==undefined" class="angle floating" data-pixel-angle-preview>{{ turning }}°</output>
    <div class="zoom floating">
      <IconButton name="grid" shortcut="Shift+G" :pressed="model.grid" data-pixel-grid @click="model.grid=!model.grid;focus()"/>
      <IconButton name="zoomOut" shortcut="−" @click="zoom(-1)"/>
      <LButton variant="subtle" :title="l.actual" :label="l.actual" data-pixel-zoom @click="zoom(0)">{{ Math.round(view.zoom*100) }}%</LButton>
      <IconButton name="zoomIn" shortcut="+" @click="zoom(1)"/>
      <IconButton name="fit" shortcut="F" data-pixel-fit @click="fit"/>
    </div>
  </section>
</template>

<style scoped>
.pixel-workspace{position:relative;isolation:isolate;container:pixel / size;flex:1;min-height:0;overflow:hidden;user-select:none;--l-control-h:28px}
.pixel-stage{position:absolute;inset:0;overflow:hidden;outline:none;touch-action:none;background:color-mix(in srgb,var(--l-line) 22%,var(--canvas))}
.sheet{position:absolute;pointer-events:none;box-shadow:0 0 0 1px var(--l-line),0 3px 12px #0001;
  background:repeating-conic-gradient(var(--l-line) 0 25%,var(--l-surface) 0 50%) 0 0 / 18px 18px}
.sheet>*{position:absolute;inset:0;width:100%;height:100%}
canvas{image-rendering:pixelated}
.mesh{background:linear-gradient(to right,#7b818766 1px,transparent 1px),linear-gradient(to bottom,#7b818766 1px,transparent 1px);background-size:var(--step) var(--step)}
.selection{overflow:visible;fill:none}
.selection path{vector-effect:non-scaling-stroke;stroke-width:1.5}
.sheet .grip{inset:auto;width:7px;height:7px;transform:translate(-50%,-50%);border:1px solid #24262a;background:white;border-radius:1px;pointer-events:auto}
.sheet .pivot{inset:auto;width:0;height:0}
.knob{position:absolute;display:grid;place-items:center;width:18px;height:18px;left:-9px;bottom:calc(var(--arm) - 9px);
  background:var(--l-surface);border:1px solid var(--l-text-2);color:var(--l-accent);border-radius:50%;cursor:grab;pointer-events:auto}
.knob::after{content:'';position:absolute;top:100%;height:14px;width:1px;background:white;box-shadow:1px 0 #17191d;pointer-events:none}
.knob svg{width:13px;height:13px;pointer-events:none}
.knob:hover,.turning .knob{background:var(--l-accent);border-color:#fff;color:white}
.turning::before{content:'';position:absolute;inset:-3px;border-radius:50%;background:white;box-shadow:0 0 0 1px #181b21}
.angle.floating{top:10px;left:50%;translate:-50%;padding:5px 10px;pointer-events:none;font:12px var(--l-mono)}
.sheet .tip{inset:auto;box-shadow:0 0 0 1px #17191da3,inset 0 0 0 1px #fff9}
.floating{position:absolute;background:var(--l-surface);border:1px solid var(--l-line);border-radius:9px;box-shadow:0 2px 8px #00000009;display:flex;align-items:center;gap:2px;padding:4px}
.zoom{right:10px;bottom:10px;padding:2px;gap:0}
.zoom [data-pixel-zoom]{min-width:54px;font-size:11px;font-variant-numeric:tabular-nums;padding-inline:4px}
@container pixel (width<340px){.zoom{right:4px;bottom:4px;--l-control-h:24px}}
</style>
