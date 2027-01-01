<script setup lang="ts">
import { computed, nextTick, onActivated, onBeforeUnmount, onDeactivated, onMounted, ref, watch, watchEffect } from 'vue';
import { LButton, LIcon, LMenu, LSelect, LSlider, LTooltip } from 'lattice-ui';
import TimelineOverview from './animation/TimelineOverview.vue';
import { useTimelineScale } from './animation/timelineScale';
import { useTimelineMenu } from './animation/timelineMenu';
import { locale, t } from '../../electron/i18n';
import { channels, roundTime, sampleClip, type Channel, type Key } from '../../electron/platforms/bedrock/animation';
import { addressId, type AnimationEditor } from './animation/editor';
import Preview from './Preview.vue';
import TransportButton from './animation/TransportButton.vue';
import TimeInput from './animation/TimeInput.vue';
import StageTools from './voxel/StageTools.vue';
import ToolButton from './voxel/ToolButton.vue';
import type { ModelEditor } from './voxel/editor';
import type { Tool } from './voxel/model';

const { editor: e, workshop:m } = defineProps<{ editor: AnimationEditor; workshop:ModelEditor; session:string }>();
defineEmits<{ source:[]; newMotion:[] }>();
const preview=ref<InstanceType<typeof Preview>>();
const collapsed=ref(false),solo=ref(false);
const rows=computed(()=>solo.value&&e.bone?e.bones.filter(b=>b.name===e.bone):e.bones);
function frameSelection(){preview.value?.home();m.focus++;}
const viewSource=computed(()=>m.active?{
  resource:m.path, model:m.path, modelId:m.id, material:m.texture, materialImage:m.pixelImage,
  materialMethod:m.appearance?.method,
}:{
  resource:e.path,draft:e.draft,entity:e.target.actor,playerOnly:!e.target.path&&!e.target.actor,
  model:e.target.path,modelId:e.target.id,material:e.target.texture,materialImage:m.pixelImage??e.target.image,
  materialMethod:e.target.method,attachment:e.target.attachment,
});
const host = ref<HTMLElement>();
const scroller = ref<HTMLElement>();
const sheet = ref<HTMLElement>();
const header = ref<HTMLElement>();
const folded = ref(new Set<string>());
const height = ref<number>();
const {zoom,limit,width,offset,pps,span,x,at,overview,interval,ticks,adjust,setWindow,fit,fitSelection,wheel}
  =useTimelineScale(e,scroller,header);
const {popup,items:contextItems,open:openMenu,execute}=useTimelineMenu(e,insert,fit,fitSelection);
const inset=16;
const rulerHeight=38;
let scrollY = 0;
const topRow = ref(0);
const pageRows = ref(12);
const rowHeight = 26;
const focusedBone = ref('');
const grabbed = ref('');
// Keep the full scroll range, bone names and channel labels. Only mount
// markers within one overscan band of the viewport. A focused or grabbed
// key must survive scrolling until the gesture has finished.
const rowWindow = computed(() => {
  const visible = new Set<string>();
  let row=0;
  const first=topRow.value-4, last=topRow.value+pageRows.value+4;
  for (const b of rows.value) {
    const end=row+(folded.value.has(b.name)?0:b.tracks.length);
    if (end>=first && row<last || b.name===focusedBone.value || b.name===grabbed.value) visible.add(b.name);
    row=end+1;
  }
  return visible;
});
function scroll() {
  const el=scroller.value;
  if (!el) return;
  offset.value=el.scrollLeft;
  scrollY=el.scrollTop;
  topRow.value=Math.floor(scrollY/rowHeight);
}
// Scroll in bands to avoid re-patching each track for every pixel of pan.
const band = computed(() => Math.floor(offset.value / 256));
const keyWindow = computed(() => ({
  start: ((band.value-1)*256-inset)/pps.value,
  end: ((band.value+2)*256+width.value-inset)/pps.value,
}));
function visibleKeys(keys:Key[]) {
  if (keys.length<64 || zoom.value<=1 || grabbed.value===keys[0].bone || focusedBone.value===keys[0].bone) return keys;
  function lowerBound(t:number) {
    let l=0,r=keys.length;
    while (l<r) {
      const mid=(l+r)>>>1;
      if (keys[mid].time<t) l=mid+1;
      else r=mid;
    }
    return l;
  }
  const {start,end}=keyWindow.value;
  return keys.slice(lowerBound(start),lowerBound(end));
}
// Dense baked clips can put a dozen keys under one normal hit target. Shrink
// the targets with the markers, keeping the full lane height for picking.
function keySpacing(keys:Key[]) {
  if (keys.length<2)return;
  const average=(keys[keys.length-1].time-keys[0].time)*pps.value/(keys.length-1);
  return average<16?{'--key-hit':Math.max(4,average)+'px'}:undefined;
}
// Keep the moving cursor outside the scrollable track tree. An inherited custom property
// on .sheet makes Chromium revisit every key and summary marker on every tick.
const head = ref<HTMLElement>();
watchEffect(() => {
  if (head.value) head.value.style.transform = `translateX(${x(e.time)-offset.value}px)`;
});
const menu = (bone:AnimationEditor['bones'][number]) => channels.map(id => ({id,label:t(`assets.${id}`),
  disabled:e.locked || bone.tracks.some(tr => tr.channel === id)}));
const clips = computed(() => {
  const names=e.ids.map(id=>id.split('.').at(-1)!);
  const unique=new Set<string>(), repeated=new Set<string>();
  for(const name of names) (unique.has(name) ? repeated : unique).add(name);
  return e.ids.map((value,i)=>({
    value,label:repeated.has(names[i])?names[i]+' / '+value:names[i],
  }));
});
const actions = computed(() => [
  {id:'copy',label:t('commands.copy'),shortcut:'Ctrl+C',disabled:!e.keys.length},
  {id:'cut',label:t('commands.cut'),shortcut:'Ctrl+X',disabled:!e.editableKeys},
  {id:'paste',label:t('commands.paste'),shortcut:'Ctrl+V',disabled:!e.clipboard.length || e.locked},
  {id:'duplicate',label:t('motion.duplicate'),shortcut:'Ctrl+D',disabled:!e.editableKeys},
  {id:'selectAll',label:t('commands.selectAll'),shortcut:'Ctrl+A'},
  {id:'delete',label:t('motion.delete'),shortcut:'Delete',disabled:!e.editableKeys},
]);
let resizeFrame = 0;
let layoutFrame = 0;
function resumeLayout() {
  if (!layoutFrame) return;
  cancelAnimationFrame(layoutFrame);
  layoutFrame=0;
  sheet.value?.style.removeProperty('content-visibility');
}
// The tab strip and resource tree both measure positions while Vue updates
// the active document. Defer layout of the outgoing/incoming rows until
// those measurements are finished, then reveal them before the same paint.
watch(()=>e.path,(path,old)=>{
  if (!old || !path || !sheet.value || layoutFrame) return;
  sheet.value.style.contentVisibility='hidden';
  layoutFrame=requestAnimationFrame(resumeLayout);
},{flush:'sync'});
let observer: ResizeObserver;
let visibility: IntersectionObserver;
function measure() {
  if (scroller.value && header.value) {
    width.value = Math.max(50,scroller.value.clientWidth - Math.ceil(header.value.getBoundingClientRect().width) - 1);
    pageRows.value=Math.ceil(scroller.value.clientHeight/rowHeight);
    scroll();
  }
}
onMounted(() => {
  // Scrollbar changes can resize the measured grid in the same layout pass.
  observer = new ResizeObserver(() => {
    cancelAnimationFrame(resizeFrame);
    resizeFrame = requestAnimationFrame(measure);
  });
  if (scroller.value) observer.observe(scroller.value);
  visibility = new IntersectionObserver(([entry]) => { if (!entry.isIntersecting) e.pause(); });
  visibility.observe(host.value!);
  window.addEventListener('keydown', shortcut);
});
function suspend() {
  resumeLayout();
  cancel();
  e.pause();
  cancelAnimationFrame(resizeFrame);
  window.removeEventListener('keydown',shortcut);
}
onActivated(() => window.addEventListener('keydown',shortcut));
onDeactivated(suspend);
onBeforeUnmount(() => {
  suspend();
  observer?.disconnect();
  visibility?.disconnect();
});
watch(scroller,(el,old) => {
  if (old) observer?.unobserve(old);
  if (el) observer?.observe(el);
  measure();
}, {flush:'post'});
const layouts=new Map<string,{folded:Set<string>;zoom:number;left:number;top:number}>();
watch([() => e.path, () => e.id], ([path,id],_,onLeave) => {
  const key=JSON.stringify([path,id]);
  const saved=layouts.get(key);
  folded.value=saved?.folded??new Set();
  zoom.value=saved?.zoom??1;
  offset.value=saved?.left??0;
  scrollY=saved?.top??0;
  topRow.value=Math.floor(scrollY/rowHeight);
  focusedBone.value='';
  if (!path||!id)return;
  let current=true;
  onLeave(()=>{
    current=false;
    layouts.delete(key);
    layouts.set(key,{folded:folded.value,zoom:zoom.value,left:offset.value,top:scrollY});
    if(layouts.size>24)layouts.delete(layouts.keys().next().value!);
  });
  void nextTick(()=>{
    if(current && scroller.value) {
      scroller.value.scrollTo(saved?.left??0,saved?.top??0);
      scroll();
    }
  });
},{immediate:true});
function shortcut(event:KeyboardEvent) {
  if (event.defaultPrevented || event.isComposing || event.altKey || (!e.clip&&!m.model) ||
    document.querySelector('dialog[open], [role=menu]:not([inert])') ||
    !(event.target instanceof Element) || event.target.closest('input,textarea,select,[contenteditable=true],.monaco-editor,.l-resource-picker') ||
    !(event.target === document.body || event.target.closest('.animation-editor,.animation-inspector,.model-inspector'))) return;
  const ctrl=event.ctrlKey||event.metaKey,letter=event.key.toLowerCase();
  if(!ctrl&&!event.shiftKey) {
    const shortcuts:Record<string,Tool>={q:'select',w:'position',e:'rotation',r:'scale',p:'pivot'};
    const tool=shortcuts[letter];
    if(tool && (tool!=='pivot'||m.active) && (tool!=='scale'||!m.active||m.cube)) {
      m.choose(tool);event.preventDefault();return;
    }
  }
  if(m.active) {
    if(ctrl){
      const map:Record<string,string>={c:'copy',x:'cut',v:'paste',a:'selectAll',d:'duplicate'};
      if(!m.action(map[letter]))return;
    }else if(letter==='delete'||letter==='backspace')m.action('delete');
    else if(letter==='escape')m.pick();
    else if(letter==='f')frameSelection();
    else if(letter==='n'&&event.shiftKey)m.addBone();
    else if(letter==='n')m.addCube();
    else return;
    event.preventDefault();return;
  }
  if (event.key === ' ' && event.target.closest('button') && !event.target.closest('[data-transport=play],[data-transport=pause]')) return;
  if (event.ctrlKey || event.metaKey) {
    if (event.shiftKey) return;
    const map:Record<string,string> = { c:'copy',v:'paste',x:'cut',a:'selectAll',d:'duplicate' };
    if (!e.action(map[event.key.toLowerCase()])) return;
  } else switch (event.key) {
    case ' ': if (!event.repeat) e.toggle(); break;
    case 'Home': e.seek(0); break;
    case 'End': e.seek(e.duration); break;
    case 'ArrowLeft': event.shiftKey?e.jump(-1):e.step(-1); break;
    case 'ArrowRight': event.shiftKey?e.jump(1):e.step(1); break;
    case 'Delete': case 'Backspace': e.action('delete'); break;
    case 'K': case 'k': e.add(); break;
    case 'F': case 'f': if (event.shiftKey) fitSelection(); else if (e.bone) frameSelection(); break;
    case 'Escape': if(gesture)cancel();else e.selection=[]; break;
    default: return;
  }
  event.preventDefault();
}
function selectBone(name:string) {
  if (!name) {
    e.selection=[];
    e.bone='';
    return;
  }
  const tool=m.tool;
  e.selectBone(name,tool==='select'||tool==='pivot'?undefined:tool);
}
watch(()=>e.bone,name=>{
  if (!name || !scroller.value) return;
  const el=scroller.value;
  const row=Array.from(el.querySelectorAll<HTMLElement>('[data-bone]')).find(r=>r.dataset.bone===name);
  if (!row) return;
  const bottom=row.offsetTop+rowHeight;
  if(row.offsetTop<el.scrollTop+rulerHeight)el.scrollTop=row.offsetTop-rulerHeight;
  else if(bottom>el.scrollTop+el.clientHeight)el.scrollTop=bottom-el.clientHeight;
},{flush:'post'});
function toggleFold(name:string) {
  if (folded.value.has(name)) folded.value.delete(name);
  else folded.value.add(name);
}
function insert(name:string, ch:Channel, at?:number) {
  folded.value.delete(name);
  e.add(name,ch,at);
}
function cursor(event:MouseEvent) {
  const el = scroller.value!;
  return Math.min(e.range,e.snapped(at(el.scrollLeft+event.clientX-header.value!.getBoundingClientRect().right)));
}
function scrubLane(event:PointerEvent, bone?:string, channel?:Channel) {
  if (event.button!==0 || gesture) return;
  if (event.shiftKey || event.ctrlKey || event.metaKey) return begin(event,'box');
  // Scrub through the transparent line, without covering keys in its path.
  const local = event.clientX - header.value!.getBoundingClientRect().right + scroller.value!.scrollLeft;
  if (bone && Math.abs(local-x(e.time)) > 5.5) e.selectBone(bone,channel);
  begin(event,'scrub');
}
type Gesture = { element:HTMLElement; type:'resize'|'scrub'|'key'|'box'|'pan'; id:number; x:number; y:number;
  height:number; scroll:number; top:number; extend:boolean; key?:Key; revision:unknown };
let gesture: Gesture | undefined;
const delta = ref(0);
const box=ref<{left:number;top:number;width:number;height:number}>();
function collectBox(extend:boolean) {
  if (!box.value || box.value.width+box.value.height<4) return;
  const {left,top,width,height}=box.value;
  const result=new Set<Key>(extend?e.keys:[]);
  let y=rulerHeight+rowHeight/2;
  // Use sheet coordinates, not mounted markers. Scrolled-out rows can be
  // selected, while folded and solo-filtered tracks stay out of the result.
  for (const b of rows.value) {
    y+=rowHeight;
    if (y>top+height) break;
    if (folded.value.has(b.name)) continue;
    for (const tr of b.tracks) {
      if (y>=top&&y<=top+height) for(const k of tr.keys) {
        if(x(k.time)>=left && x(k.time)<=left+width)result.add(k);
      }
      y+=rowHeight;
    }
  }
  e.selectGroup([...result]);
}
const selected = (k:Key) => e.selectedIds.size>0 && e.selectedIds.has(addressId(k));
// A new selection only invalidates the previous and next sets of bones.
// Keep the full selectedIds dependency on those rows, including multi-select.
const selectedBones = computed(() => new Set(e.selection.map(k => k.bone)));
// Drag a temporary projection, keeping the Monaco draft unchanged until drop.
// A conflicting destination shows the original pose and a red key, never a
// preview that silently replaces the stationary key.
const projection = computed(() => {
  if (!delta.value || !e.clip) return;
  const tracks = e.clip.tracks.map(tr => {
    if (!tr.keys.some(selected)) return tr;
    const keys = tr.keys.map(k => selected(k) ? {...k,time:roundTime(k.time+delta.value)} : k);
    keys.sort((a,b) => a.time-b.time);
    return {...tr,keys};
  });
  if (tracks.some(tr => tr.keys.some((k,i) => k.time<0 || (i>0 && tr.keys[i-1].time===k.time)))) return {conflict:true};
  return {conflict:false,pose:sampleClip({...e.clip,tracks},e.time,e.context).pose};
});
// The viewport subscribes to samples directly. A clock tick shouldn't rebuild
// the transport, menus, ruler or the per-bone memo dependency arrays.
const pose = () => e.livePose ?? projection.value?.pose ?? e.sample.pose;
function setBones(next:AnimationEditor['skeleton']) {
  if (next.length!==e.skeleton.length || next.some((b,i) =>
    b.name!==e.skeleton[i].name || b.parent!==e.skeleton[i].parent)) e.skeleton=next;
}
function begin(event:PointerEvent,type:Gesture['type'],k?:Key) {
  if (event.button !== (type==='pan'?1:0) || gesture || !e.clip) return;
  const el = scroller.value!;
  const timeline = el.parentElement!;
  if (k && (event.ctrlKey || event.metaKey || event.shiftKey || !selected(k))) {
    e.selectKey(k,event.ctrlKey || event.metaKey,event.shiftKey);
    if (!selected(k)) return;
  } else if (k) e.focusKey(k);
  else if (type === 'scrub') e.seek(cursor(event),false);
  else if (type==='box') e.pause();
  if (type==='box'||type==='pan')e.follow=false;
  host.value!.focus({preventScroll:true});
  const element=type==='box'?el:event.currentTarget as HTMLElement;
  element.setPointerCapture(event.pointerId);
  grabbed.value=k?.bone ?? '';
  gesture = { type, element, id:event.pointerId, x:event.clientX, y:event.clientY, height:timeline.offsetHeight,
    scroll:el.scrollLeft, top:el.scrollTop, extend:event.ctrlKey||event.metaKey, key:k, revision:e.clip };
}
let edgeFrame=0;
function move(event:PointerEvent) {
  const g = gesture;
  if (!g || g.id !== event.pointerId) return;
  if (g.revision !== e.clip) return cancel();
  const el = scroller.value!;
  cancelAnimationFrame(edgeFrame);
  if (g.type==='pan') {
    el.scrollLeft=g.scroll+g.x-event.clientX;
    el.scrollTop=g.top+g.y-event.clientY;
    return;
  }
  if (g.type==='box'||g.type==='key'||g.type==='scrub') {
    const bounds=el.getBoundingClientRect();
    const left=header.value!.getBoundingClientRect().right;
    const speed=(n:number,start:number,end:number)=>Math.min(24,Math.max(-24,(n-Math.max(start,Math.min(end,n)))*.45));
    const dx=speed(event.clientX,left,bounds.right);
    const dy=g.type==='box'?speed(event.clientY,bounds.top+rulerHeight,bounds.bottom):0;
    if (dx||dy) {
      const {scrollLeft,scrollTop}=el;
      el.scrollBy(dx,dy);
      if (el.scrollLeft!==scrollLeft||el.scrollTop!==scrollTop)edgeFrame=requestAnimationFrame(()=>move(event));
    }
    if (g.type==='box') {
      const x1=g.x-left+g.scroll, y1=g.y-bounds.top+g.top;
      const x2=Math.max(0,Math.min(span.value,event.clientX-left+el.scrollLeft));
      const y2=Math.max(rulerHeight,Math.min(el.scrollHeight,event.clientY-bounds.top+el.scrollTop));
      box.value={left:Math.min(x1,x2),top:Math.min(y1,y2),width:Math.abs(x1-x2),height:Math.abs(y1-y2)};
      return;
    }
  }
  if (g.type === 'resize') {
    height.value = Math.max(110,Math.min(host.value!.clientHeight-105,g.height+g.y-event.clientY));
  } else if (g.type === 'scrub') e.seek(cursor(event),false);
  else if (g.key && !e.locked) {
    const diff = (event.clientX-g.x + el.scrollLeft-g.scroll) / pps.value;
    if (Math.abs(diff*pps.value) < 3) delta.value = 0;
    else delta.value = roundTime(e.snapped(g.key.time+diff)-g.key.time);
  }
}
function cancel() {
  cancelAnimationFrame(edgeFrame);
  box.value=undefined;
  const g = gesture;
  gesture = undefined;
  grabbed.value='';
  delta.value = 0;
  if (g?.element.hasPointerCapture(g.id)) g.element.releasePointerCapture(g.id);
}
watch([() => e.clip, () => e.locked], cancel);
function commitInput(event: PointerEvent) {
  const input = document.activeElement;
  if (input instanceof HTMLInputElement && input !== event.target &&
      input.closest('.animation-inspector,.animation-editor,.model-inspector')) input.blur();
}
function finish(event:PointerEvent) {
  if (gesture?.id !== event.pointerId) return;
  if (gesture.revision !== e.clip) return cancel();
  if (gesture.type==='box')collectBox(gesture.extend);
  else if (delta.value) e.shift(delta.value);
  else if (gesture.key && !event.ctrlKey && !event.metaKey && !event.shiftKey && e.keys.length>1) e.selectKey(gesture.key);
  cancel();
}
</script>

<template>
  <section ref="host" class="animation-editor" :class="{'model-editor':m.active}" tabindex="-1" :aria-label="t(m.active?'voxel.edit':'motion.clip')"
           @pointerdown.capture="commitInput" @pointermove="move" @pointerup="finish" @pointercancel="cancel" @lostpointercapture="cancel">
    <KeepAlive>
      <Preview v-if="m.active||e.clip" ref="preview" :session="session" v-bind="viewSource" :standalone="false"
               :tools="m.stage" :motion-pose="m.active?undefined:pose" :selected-bone="e.bone"
               @bones="setBones" @select-bone="selectBone" @perspective="e.perspective = $event">
        <StageTools v-if="m.stage" :editor="m" :can-edit="e.target.kind==='model'&&!!e.target.path&&!e.target.path.startsWith('@')"
          @new-motion="$emit('newMotion')" @focus="frameSelection"/>
      </Preview>
    </KeepAlive>
    <template v-if="e.clip">
      <div v-show="!collapsed" class="timeline-resize" role="separator" aria-orientation="horizontal" :aria-label="t('motion.resize')"
           @pointerdown.prevent="begin($event,'resize')" @dblclick="height = undefined"></div>
      <section class="timeline" :class="{collapsed}" :style="{height:height&&!collapsed ? height+'px' : undefined,'--ruler':rulerHeight+'px'}" :aria-label="t('motion.timeline')">
        <LMenu ref="popup" class="timeline-menu" :items="contextItems" :label="t('motion.tools')" @select="execute">
          <template #trigger><span hidden/></template>
        </LMenu>
        <div class="transport">
          <ToolButton :name="collapsed?'up':'down'" :label="t(collapsed?'voxel.expand':'voxel.collapse')" @click="collapsed=!collapsed"/>
          <LSelect class="clip-picker" :model-value="e.id" :label="t('motion.clip')" :title="e.id" :options="clips"
                   @update:model-value="e.choice=$event"/>
          <LTooltip :text="t('motion.newClip')">
            <LButton variant="subtle" icon="plus" icon-only :label="t('motion.newClip')" :disabled="e.locked" @click="e.newClip"/>
          </LTooltip>
          <span class="divider"/>
          <TransportButton name="first" :label="t('motion.first')" @click="e.seek(0)"/>
          <ToolButton class="key-jump" name="before" :label="t('voxel.before')+' · Shift+←'" @click="e.jump(-1)"/>
          <TransportButton name="prev" :label="t('motion.prev')" @click="e.step(-1)"/>
          <TransportButton :name="e.playing?'pause':'play'" :label="t(e.playing?'motion.pause':'motion.play')" :disabled="e.rate===0" @click="e.toggle"/>
          <TransportButton name="stop" :label="t('motion.stop')" @click="e.seek(0)"/>
          <TransportButton name="next" :label="t('motion.next')" @click="e.step(1)"/>
          <ToolButton class="key-jump" name="after" :label="t('voxel.after')+' · Shift+→'" @click="e.jump(1)"/>
          <TransportButton name="last" :label="t('motion.last')" @click="e.seek(e.duration)"/>
          <TransportButton name="loop" :label="t('motion.loop')" :active="e.clip.loop===true" :disabled="e.locked" @click="e.field('loop',e.clip.loop!==true)"/>
          <TimeInput :editor="e"/>
          <small>/ {{ t('motion.seconds',{time:+e.duration.toFixed(4)}) }}</small>
          <span class="spacer"/>
          <ToolButton name="track" :label="t('voxel.focusTrack')" :active="solo" :disabled="!e.bone&&!solo" @click="solo=!solo"/>
          <TransportButton name="snap" :active="e.snap" :label="t('motion.snap')" @click="e.snap=!e.snap"/>
          <TransportButton name="follow" :active="e.follow" :label="t('motion.follow')" @click="e.follow=!e.follow"/>
          <ToolButton name="focus" :label="t('motion.zoomSelection')+' · Shift+F'" :disabled="!e.keys.length" @click="fitSelection"/>
          <span class="divider"/>
          <TransportButton name="add" :disabled="!e.bone || e.locked" :label="t('motion.add')" @click="insert(e.bone,e.channel)"/>
          <LMenu :items="actions" :label="t('motion.tools')" @select="e.action">
            <template #trigger="{toggle}">
              <LButton variant="subtle" icon="more" icon-only :label="t('motion.tools')" @click="toggle"/>
            </template>
          </LMenu>
        </div>
        <div ref="scroller" class="lanes" :data-zoom="zoom" role="region" tabindex="0"
             :aria-label="t('motion.tracks')" :aria-description="t('motion.zoom')" @wheel.prevent.stop="wheel" @scroll="scroll"
             @pointerdown.self="e.follow=false" @pointerdown.middle.capture.prevent.stop="begin($event,'pan')"
             @contextmenu.stop.prevent="!gesture && openMenu($event,host!,cursor($event))">
          <div ref="sheet" class="sheet" @pointerdown.self.prevent="scrubLane" :style="{'--span':span+'px','--interval':(interval*pps)+'px','--end':x(e.duration)+'px'}">
            <div class="ruler-row">
              <div ref="header" class="tree-cell tree-head">
                <LButton data-zoom-step="out" variant="subtle" icon-only icon="minus" :label="t('motion.zoomOut')" :title="t('motion.zoomOut')" :disabled="zoom<=1" @click="adjust(zoom/1.5)"/>
                <LSlider class="zoom-slider" :min="0" :max="Math.log2(limit)" :step=".025" :model-value="Math.log2(zoom)"
                         :label="t('motion.zoom')" :title="t('motion.zoom')" :show-value="false" @update:model-value="adjust(2**$event)" @dblclick="fit"/>
                <LButton data-zoom-step="in" variant="subtle" icon-only icon="plus" :label="t('motion.zoomIn')" :title="t('motion.zoomIn')" :disabled="zoom>=limit" @click="adjust(zoom*1.5)"/>
                <TransportButton name="fit" :label="t('motion.fit')" @click="fit"/>
              </div>
              <TimelineOverview :width="width" :start="overview.start" :length="overview.length" :limit="limit" @change="setWindow" @fit="fit"/>
              <div class="ruler" @pointerdown.prevent="begin($event,'scrub')">
                <span v-for="mark in ticks" :key="mark" :style="{left:x(mark)+'px'}">{{ mark }}</span>
              </div>
            </div>
            <!-- Only the ruler and playhead need updating during playback. -->
            <template v-for="b in rows" :key="b.name"
                      v-memo="[b, e.bone === b.name, e.bone === b.name && e.channel,
                               selectedBones.has(b.name) && e.selectedIds, selectedBones.has(b.name) && delta,
                               folded.has(b.name), rowWindow.has(b.name), e.locked, pps, locale(),
                               rowWindow.has(b.name) && keyWindow, grabbed===b.name, focusedBone===b.name]">
              <div class="bone-row" :class="{chosen:e.bone===b.name}" :data-bone="b.name">
                <div class="tree-cell">
                  <LButton variant="subtle" icon-only :icon="folded.has(b.name) ? 'chevronRight' : 'chevronDown'"
                           :label="t('motion.fold')" :style="{visibility:b.tracks.length?'visible':'hidden'}" @click="toggleFold(b.name)"/>
                  <button class="bone-name" :class="{missing:b.missing}" :title="b.name" @click="e.selectBone(b.name)" @dblclick="toggleFold(b.name)">
                    <LIcon v-if="b.missing" name="alert"/>{{ b.name }}
                  </button>
                  <LMenu :items="menu(b)" :label="t('motion.addTrack')" @select="insert(b.name,$event as Channel)">
                    <template #trigger="{toggle}"><LButton variant="subtle" icon-only icon="plus" :label="t('motion.addTrack')" :disabled="e.locked" @click="toggle"/></template>
                  </LMenu>
                </div>
                <div class="lane" :class="{offscreen:!rowWindow.has(b.name)}" @pointerdown.prevent="scrubLane($event,b.name)">
                  <template v-if="rowWindow.has(b.name)">
                    <i v-for="k in new Set(b.tracks.flatMap(tr=>visibleKeys(tr.keys).map(k=>k.time)))" :key="k" class="summary" :style="{left:x(k)+'px'}"/>
                  </template>
                </div>
              </div>
              <template v-if="!folded.has(b.name)">
                <div v-for="tr in b.tracks" :key="tr.channel" class="track" :data-track-bone="tr.bone" :data-channel="tr.channel"
                     :style="rowWindow.has(b.name)?keySpacing(tr.keys):undefined" :class="{current:e.channel===tr.channel && e.bone===tr.bone}">
                  <div class="tree-cell">
                    <button class="channel" @click="e.selectBone(tr.bone,tr.channel)">{{ t(`assets.${tr.channel}`) }}</button>
                    <TransportButton name="add" :disabled="e.locked || !tr.editable" :label="t('motion.add')" @click="insert(tr.bone,tr.channel)"/>
                  </div>
                  <div class="lane" :class="{offscreen:!rowWindow.has(b.name)}" @pointerdown.prevent="scrubLane($event,tr.bone,tr.channel)"
                       @focusin="focusedBone=b.name" @focusout="focusedBone=''"
                       @dblclick.self="insert(tr.bone,tr.channel,cursor($event))">
                    <button v-for="k in rowWindow.has(b.name) ? visibleKeys(tr.keys) : []" :key="k.time" class="keyframe" :aria-pressed="selected(k)" :data-conflict="selected(k) && projection?.conflict" :data-time="k.time" :data-interpolation="k.interpolation"
                            :aria-label="tr.bone+' / '+t(`assets.${tr.channel}`)+' / '+t('motion.seconds',{time:k.time})" :title="t('motion.seconds',{time:k.time})+' / '+t('motion.drag')"
                            :style="{left:x(k.time+(selected(k)?delta:0))+'px'}"
                            @pointerdown.stop.prevent="begin($event,'key',k)" @click.stop="!$event.detail && e.selectKey(k)" @dblclick.stop>
                      <i/><span v-if="delta && selected(k)">{{ roundTime(k.time+delta) }}</span>
                    </button>
                  </div>
                </div>
              </template>
            </template>
            <div v-if="box" class="key-box" :style="{left:'calc(var(--tree) + '+box.left+'px)',top:box.top+'px',width:box.width+'px',height:box.height+'px'}"/>
          </div>
        </div>
        <div class="cursor-layer" aria-hidden="true" :style="{width:width+'px'}">
          <div ref="head" class="playhead"><div class="playhead-cap"/></div>
        </div>
      </section>
    </template>
    <div v-else-if="!m.active" class="invalid-item">
      <p>{{ t('assets.badClip') }}</p>
      <LButton v-if="e.source && !e.ids.length" @click="e.newClip">{{ t('motion.newClip') }}</LButton>
      <LButton @click="$emit('source')">{{ t('workbench.source') }}</LButton>
    </div>
  </section>
</template>
<style scoped src="./animation/timeline.css"></style>
