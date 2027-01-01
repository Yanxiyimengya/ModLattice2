<script setup lang="ts">
import {computed,ref,watch,onMounted,onBeforeUnmount,shallowRef} from 'vue';
import {LButton} from 'lattice-ui';
import {fitScene,grips,hitTest,mapPoint,transformRect,zoomTo,type Camera,type Grip,type Layer,type Point,type Rect,type Sprite} from '../../../electron/design2d/scene';
import {paint} from './paint';
import {tool,viewOptions as prefs} from './preferences';

const p=defineProps<{
  width:number;height:number;roots:Layer[];selected?:Layer;images:ReadonlyMap<string,Sprite>;
  locked:boolean;revision:number;camera?:Camera;
  isLocked?:(id:string)=>boolean;isGrouped?:(id:string)=>boolean;
  word:(k:'select'|'move'|'pan'|'fit'|'center'|'zoomIn'|'zoomOut'|'preview')=>string
}>();
const emit=defineEmits<{
  select:[id:string];frame:[id:string,rect:Rect,revision:number];command:[action:'remove'|'duplicate'];
  rename:[];
  'update:camera':[camera:Camera|undefined];drop:[transfer:DataTransfer,id:string|undefined,point:Point]
}>();
const area=ref<HTMLElement>(),canvas=ref<HTMLCanvasElement>();
const viewport=ref({width:0,height:0});
const space=ref(false),clean=ref(false);
const pan=computed(()=>space.value||tool.value==='pan');
const editable=(n:Layer)=>!p.locked&&!n.fixed&&!n.readOnly&&!p.isLocked?.(n.id);
const gridStep=computed(()=>prefs.step*Math.max(1,2**Math.ceil(Math.log2(6/(prefs.step*view.value.zoom)))));
const view=computed(()=>p.camera??fitScene([viewport.value.width,viewport.value.height],[p.width,p.height]));
const sheetStyle=computed(()=>({width:p.width+'px',height:p.height+'px',
  transform:'translate('+view.value.x+'px,'+view.value.y+'px) scale('+view.value.zoom+')'}));
const center=()=>({x:viewport.value.width/2,y:viewport.value.height/2});
function zoom(factor:number,at=center()){emit('update:camera',zoomTo(view.value,at,view.value.zoom*factor))}
function focus(){
  const s=p.selected;if(!s)return;
  const pos=center(),zoom=view.value.zoom;
  emit('update:camera',{x:pos.x-(s.x+s.width/2)*zoom,y:pos.y-(s.y+s.height/2)*zoom,zoom});
}
function paintNow(){
  const el=canvas.value;if(!el)return;
  const ratio=Math.min(3,Math.max(1,Math.ceil(view.value.zoom)),3072/Math.max(p.width,p.height));
  const w=Math.max(1,Math.round(p.width*ratio)),h=Math.max(1,Math.round(p.height*ratio));
  if(el.width!==w||el.height!==h){el.width=w;el.height=h}
  const c=el.getContext('2d')!;c.setTransform(w/p.width,0,0,h/p.height,0,0);c.clearRect(0,0,p.width,p.height);
  paint(c,displayRoots.value,p.images);
}
let ro:ResizeObserver;
onMounted(()=>{
  ro=new ResizeObserver(([{contentRect:r}])=>{if(r.width&&r.height)viewport.value={width:r.width,height:r.height}});
  ro.observe(area.value!);paintNow();
});
onBeforeUnmount(()=>ro.disconnect());
const gesture=shallowRef<{pointer:number;start:Point;view:Camera;rev:number;node?:Layer;grip?:Grip}>();
const ghost=ref<Rect>();
// Preview a drag without dispatching any document changes before pointerup.
const displayRoots=computed(()=>{
  const rect=ghost.value,node=gesture.value?.node;
  if(!rect||!node)return p.roots;
  const delta={x:rect.x-node.x,y:rect.y-node.y};
  function translate(n:Layer):Layer{
    return {...n,x:n.x+delta.x,y:n.y+delta.y,children:n.children.map(translate)};
  }
  function visit(n:Layer):Layer{
    if(n.id===node!.id)return {...n,...rect,children:n.children.map(translate)};
    return n.children.length?{...n,children:n.children.map(visit)}:n;
  }
  return p.roots.map(visit);
});
watch(()=>[p.width,p.height,displayRoots.value,p.images,Math.ceil(view.value.zoom)],paintNow,{flush:'post'});
const box=computed(()=>ghost.value??p.selected);
const boxes=computed(()=>{
  const all:Layer[]=[];
  function collect(layers:Layer[]){for(const n of layers)if(n.visible&&all.length<500){all.push(n);collect(n.children)}}
  if(prefs.outlines&&!clean.value)collect(displayRoots.value);
  return all;
});
function style(r:Rect){
  const v=view.value;
  return {left:(r.x*v.zoom+v.x)+'px',top:(r.y*v.zoom+v.y)+'px',width:r.width*v.zoom+'px',height:r.height*v.zoom+'px'};
}
function pos(e:MouseEvent){
  const bounds=area.value!.getBoundingClientRect();
  return {x:e.clientX-bounds.left,y:e.clientY-bounds.top};
}
const groupOwners=computed(()=>{
  const owners=new Map<string,Layer>();
  function visit(n:Layer,owner?:Layer){
    if(owner)owners.set(n.id,owner);
    const group=owner??(p.isGrouped?.(n.id)?n:undefined);
    for(const child of n.children)visit(child,group);
  }
  for(const root of p.roots)visit(root);
  return owners;
});
function locate(e:MouseEvent){
  const hit=hitTest(p.roots,mapPoint(view.value,pos(e)));
  return hit&&(groupOwners.value.get(hit.id)??hit);
}
function renameAt(e:MouseEvent){
  const n=p.selected;
  if(e.button!==0||pan.value||clean.value||gesture.value||p.locked||!n||n.readOnly||
      (e.target as HTMLElement).dataset.grip||locate(e)?.id!==n.id)return;
  e.preventDefault();
  emit('rename');
}
function down(e:PointerEvent){
  if(gesture.value||e.button>1)return;
  e.preventDefault();area.value!.focus({preventScroll:true});
  const start=pos(e),base={pointer:e.pointerId,start,view:view.value,rev:p.revision};
  if(e.button===1||pan.value||clean.value)gesture.value=base;
  else{
    const handle=(e.target as HTMLElement).dataset.grip as Grip|undefined;
    const node=handle||tool.value==='move'&&p.selected?p.selected:locate(e);
    emit('select',node?.id??'');
    if(!node||!editable(node))return;
    gesture.value={...base,node,grip:handle??'move'};
  }
  area.value!.setPointerCapture(e.pointerId);
}
function move(e:PointerEvent){
  const g=gesture.value;if(!g||g.pointer!==e.pointerId)return;
  if(p.revision!==g.rev)return cancel();
  const point=pos(e),x=point.x-g.start.x,y=point.y-g.start.y;
  if(!g.node){emit('update:camera',{...g.view,x:g.view.x+x,y:g.view.y+y});return}
  if(Math.hypot(x,y)<3){ghost.value=undefined;return}
  const axis=g.grip==='move'&&e.shiftKey;
  const delta={x:axis&&Math.abs(x)<Math.abs(y)?0:x/g.view.zoom,y:axis&&Math.abs(x)>=Math.abs(y)?0:y/g.view.zoom};
  ghost.value=transformRect(g.node,g.grip!,delta,prefs.snap&&!e.altKey?prefs.step:1);
}
function end(e:PointerEvent){
  const g=gesture.value;if(!g||g.pointer!==e.pointerId)return;
  const target=ghost.value;cancel();
  if(target&&g.node&&editable(g.node)&&g.rev===p.revision)emit('frame',g.node.id,target,g.rev);
}
function cancel(){gesture.value=undefined;ghost.value=undefined}
watch(()=>[p.revision,p.width,p.height,tool.value,clean.value],cancel);
function key(e:KeyboardEvent){
  if(e.isComposing||e.defaultPrevented)return;
  if(e.key==='Escape'){cancel();clean.value=false;space.value=false;tool.value='select';return}
  if(!e.ctrlKey&&!e.metaKey&&!e.altKey){
    if(e.code==='Space'){e.preventDefault();space.value=true;return}
    const active=tools.find(t=>t.key===e.key.toUpperCase());
    if(active){e.preventDefault();choose(active.id);return}
    if(e.key.toLowerCase()==='f'){e.preventDefault();focus();return}
  }
  const n=p.selected;
  if(e.isComposing||e.defaultPrevented||clean.value||p.locked||!n||n.readOnly||gesture.value)return;
  if(e.key==='F2'){e.preventDefault();if(!e.repeat)emit('rename');return}
  if(e.key==='Delete'){e.preventDefault();if(!e.repeat)emit('command','remove');return}
  if((e.ctrlKey||e.metaKey)&&e.key.toLowerCase()==='d'){e.preventDefault();if(!e.repeat)emit('command','duplicate');return}
  if(!editable(n)||!['ArrowLeft','ArrowRight','ArrowUp','ArrowDown'].includes(e.key))return;
  e.preventDefault();
  const step=prefs.snap&&!e.altKey?prefs.step:1,v=step*(e.shiftKey?10:1);
  emit('frame',n.id,transformRect(n,'move',{x:e.key==='ArrowLeft'?-v:e.key==='ArrowRight'?v:0,y:e.key==='ArrowUp'?-v:e.key==='ArrowDown'?v:0},step),p.revision);
}
function drop(e:DragEvent){
  if(!p.locked&&!clean.value&&e.dataTransfer)emit('drop',e.dataTransfer,locate(e)?.id,mapPoint(view.value,pos(e)));
}
const tools=[
  {id:'select',key:'Q',path:'M5 3l15 10-7 1 4 6-3 1-4-6-5 5Z'},
  {id:'move',key:'W',path:'M12 2v20M2 12h20M9 5l3-3 3 3M9 19l3 3 3-3M5 9l-3 3 3 3M19 9l3 3-3 3'},
  {id:'pan',key:'H',path:'M7 13V5a1.6 1.6 0 0 1 3.2 0v5-6.5a1.6 1.6 0 0 1 3.2 0V10 5a1.6 1.6 0 0 1 3.2 0v6-3a1.6 1.6 0 0 1 3.2 0v6a7.5 7.5 0 0 1-13 5l-4-5.5c-1.2-2 1-3.4 2.5-2Z'}
] as const;
function choose(id:typeof tools[number]['id']){
  clean.value=false;tool.value=id;
  area.value?.focus({preventScroll:true});
}
</script>
<template>
  <div class="designer-canvas" data-design-canvas>
    <div class="rail">
      <LButton v-for="item in tools" :key="item.id" class="l-button--icon" variant="subtle"
        :label="word(item.id)" :title="word(item.id)+' ('+item.key+')'" :data-tool="item.id" :aria-pressed="!clean&&tool===item.id" @click="choose(item.id)">
        <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round" stroke-linecap="round" aria-hidden="true"><path :d="item.path"/></svg>
      </LButton>
    </div>
    <div class="stage" :class="{moving:tool==='move',panning:pan||clean,dragging:gesture,clean}" ref="area" tabindex="0" data-design-stage
         @keyup.space="space=false" @blur="space=false"
         @wheel.prevent="!gesture&&zoom(Math.exp(-Math.sign($event.deltaY)*.14),pos($event))" @pointerdown="down" @pointermove="move"
         @pointerup="end" @lostpointercapture="cancel" @pointercancel="cancel" @auxclick.middle.prevent @keydown="key" @dblclick="renameAt"
         @dragover.prevent @drop.prevent.stop="drop">
      <div class="sheet" :style="sheetStyle">
        <canvas ref="canvas"/>
        <div v-if="prefs.grid&&!clean" class="ruler" :data-grid-step="prefs.step" :data-snap="prefs.snap" :style="{backgroundSize:gridStep+'px '+gridStep+'px'}"/>
      </div>
      <div v-for="n in boxes" :key="n.id" class="outline" :style="style(n)"/>
      <svg v-if="prefs.origin&&!clean" data-design-origin class="origin" width="40" height="40" viewBox="-12 -12 40 40"
           :style="{left:view.x-12+'px',top:view.y-12+'px'}" fill="none" stroke-width="2" aria-hidden="true">
        <path stroke="#ff6976" d="M-9 0H25m-4-4 4 4-4 4"/><path stroke="#71dc9a" d="M0-9V25m-4-4 4 4 4-4"/>
        <circle r="3.5" fill="#303947" stroke="#fff" stroke-width="1.25"/>
      </svg>
      <div v-if="box&&!clean" class="bounds" :style="style(box)" data-design-bounds>
        <template v-if="tool==='select'&&selected&&editable(selected)">
          <i v-for="g in grips" :key="g" :data-grip="g" :style="{left:g.includes('w')?'0':g.includes('e')?'100%':'50%',top:g.includes('n')?'0':g.includes('s')?'100%':'50%',cursor:g+'-resize'}"/>
        </template>
        <span v-if="ghost">{{ Math.round(box.x) }}, {{ Math.round(box.y) }} / {{ Math.round(box.width) }} × {{ Math.round(box.height) }}</span>
      </div>
    </div>
    <div class="zoom">
      <LButton icon-only icon="eye" data-tool="preview" variant="subtle" :label="word('preview')" :aria-pressed="clean" @click="clean=!clean"/>
      <LButton class="l-button--icon" variant="subtle" :label="word('center')" :title="word('center')+' (F)'" :disabled="!selected" @click="focus">
        <svg viewBox="0 0 20 20" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.6" aria-hidden="true"><circle cx="10" cy="10" r="6.5"/><path d="M10 0v6m0 8v6M0 10h6m8 0h6"/></svg>
      </LButton>
      <LButton icon-only icon="minus" data-zoom="out" variant="subtle" :label="word('zoomOut')" @click="zoom(.8)"/>
      <output>{{ Math.round(view.zoom*100) }}%</output>
      <LButton icon-only icon="plus" data-zoom="in" variant="subtle" :label="word('zoomIn')" @click="zoom(1.25)"/>
      <LButton icon-only icon="reset" data-zoom="fit" variant="subtle" :title="word('fit')" :label="word('fit')" @click="emit('update:camera',undefined)"/>
    </div>
    <div class="foot">
      <span>{{ width }} × {{ height }}</span><span v-if="selected">{{ selected.name }}</span>
      <span v-if="box">{{ 'X '+Math.round(box.x)+'　Y '+Math.round(box.y) }}　{{ Math.round(box.width) }} × {{ Math.round(box.height) }}</span>
      <slot name="status"/>
    </div>
  </div>
</template>
<style scoped>
.designer-canvas{position:relative;display:grid;grid-template-columns:39px minmax(0,1fr);grid-template-rows:minmax(0,1fr) 26px;flex:1;min-height:0;isolation:isolate;--l-control-h:27px}
.rail{display:flex;flex-direction:column;align-items:center;gap:5px;padding:7px 3px;overflow:auto;border-right:1px solid var(--l-line)}
.rail>*{flex:none}.designer-canvas [aria-pressed=true]{color:var(--l-accent);background:color-mix(in srgb,var(--l-accent) 14%,transparent)}
.origin{pointer-events:none;position:absolute;filter:drop-shadow(0 1px 1px #16202d88)}
.stage.moving{cursor:move}
.stage{position:relative;overflow:hidden;outline:none;touch-action:none;user-select:none;cursor:default;background-color:var(--strip);background-image:radial-gradient(color-mix(in srgb,var(--l-text-2) 24%,transparent) .75px,transparent .9px);background-size:14px 14px}
.stage.panning{cursor:grab}.stage.dragging{cursor:grabbing}
.sheet{position:absolute;transform-origin:0 0;pointer-events:none;background:#29333e;box-shadow:0 2px 14px #0003,0 0 0 1px #778493}
canvas,.ruler{position:absolute;inset:0;width:100%;height:100%;image-rendering:pixelated}
.ruler{background-image:linear-gradient(#fff1 .45px,transparent .45px),linear-gradient(90deg,#fff1 .45px,transparent .45px)}
.bounds,.outline{position:absolute;pointer-events:none;box-sizing:border-box}
.outline{outline:1px dashed #94b3cf77}
.bounds{outline:1.5px solid #6ce3c6;background:#5edec10d}
.bounds i{pointer-events:auto;position:absolute;transform:translate(-50%,-50%);width:8px;height:8px;background:#edfffa;border:1px solid #086e5e;border-radius:1px}
.panning i{pointer-events:none}.bounds span{position:absolute;left:0;bottom:calc(100% + 6px);padding:2px 5px;white-space:nowrap;background:#07644f;color:white;font:11px var(--l-mono)}
.zoom{position:absolute;right:10px;top:9px;display:flex;align-items:center;gap:2px;padding:2px;border:1px solid var(--l-line);border-radius:7px;background:var(--canvas);box-shadow:0 1px 4px #0001}
output{min-width:43px;text-align:center;font:12px var(--l-mono)}
.foot{grid-column:1/-1;display:flex;gap:14px;align-items:center;color:var(--l-text-2);border-top:1px solid var(--l-line);padding:0 10px;white-space:nowrap;overflow:hidden;font:11px var(--l-mono)}
.foot span{overflow:hidden;text-overflow:ellipsis}
</style>
