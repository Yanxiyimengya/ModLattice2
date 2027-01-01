<script setup lang="ts">
import {computed,ref,onBeforeUnmount,watch,nextTick} from 'vue';
import {LButton,LIcon,LMenu,LSelect} from 'lattice-ui';
import {t} from '../../../electron/i18n';
import {actionType,keyTime,templates,type ActionType} from '../../../electron/platforms/bedrock/controllers/timeline';
import TransportButton from '../animation/TransportButton.vue';
import type {BehaviorEditor} from './behavior';
const {editor:e}=defineProps<{editor:BehaviorEditor}>();
const emit=defineEmits<{source:[]}>();
const sheet=ref<HTMLElement>(),menu=ref<InstanceType<typeof LMenu>>();
const kinds=Object.keys(templates) as ActionType[];
const icons={eventKind:'link',commandKind:'code',expressionKind:'command'} as const;
const width=ref(500),zoom=ref(1),pan=ref(0),dragTime=ref(0);
const inset=18;
const scale=computed(()=>Math.max(1,width.value-2*inset)*zoom.value/e.range);
const x=(time:number)=>inset+time*scale.value-pan.value;
const step=computed(()=>{
  const raw=68/scale.value,unit=10**Math.floor(Math.log10(raw));
  return ([1,2,5,10].find(n=>n*unit>=raw)??10)*unit;
});
const ticks=computed(()=>{
  const marks:number[]=[];
  const base=Math.max(0,Math.floor((pan.value-inset)/scale.value/step.value));
  for(let i=0;i<width.value/62+3;i++){
    const time=keyTime((base+i)*step.value);
    if(time<=e.range) marks.push(time);
  }
  return marks;
});
const rows=computed(()=>kinds.map(kind=>({
  kind,points:e.points.filter(p=>p.actions.some(a=>actionType(a)===kind))
})));
const selection=computed(()=>new Set(e.selected));
const sceneTime=(point:{time:number;key:string})=>point.time+(selection.value.has(point.key)?dragTime.value:0);
function labelWidth(points:{time:number;key:string}[],index:number){
  const next=points[index+1];
  const px=next?x(sceneTime(next)):width.value;
  return Math.max(0,Math.min(169,px-x(sceneTime(points[index]))-37));
}
const selectedTime=computed(()=>keyTime(e.time+dragTime.value));
const visible=computed(()=>e.points.flatMap(p=>p.actions.length?p.actions.map((value,index)=>({
  key:p.key,time:p.time,value,index,kind:actionType(value)
})): [{key:p.key,time:p.time,value:t('ac.nativeShape'),index:0,kind:'expressionKind' as const}]));
const observer=new ResizeObserver(([entry])=>{width.value=entry.contentRect.width;scroll(pan.value);});
watch(sheet,(next,prev)=>{if(prev) observer.unobserve(prev);if(next)observer.observe(next);},{flush:'post'});
onBeforeUnmount(()=>observer.disconnect());
watch(()=>[e.path,e.id],()=>{fit();cancel();});
watch(()=>e.time,time=>{if(e.playing&&(x(time)>width.value-inset || x(time)<0))scroll(time*scale.value-width.value*.3);});
function fit(){zoom.value=1;pan.value=0;}
function scroll(n:number){pan.value=Math.max(0,Math.min(n,(width.value-2*inset)*(zoom.value-1)));}
function local(event:MouseEvent){return event.clientX-sheet.value!.getBoundingClientRect().left;}
function at(event:MouseEvent){
  const t=(local(event)-inset+pan.value)/scale.value;
  return keyTime(Math.min(e.range,Math.max(0,e.snap&&!event.altKey ? Math.round(t*20)/20:t)));
}
function wheel(event:WheelEvent){
  if(event.shiftKey||Math.abs(event.deltaX)>Math.abs(event.deltaY))return scroll(pan.value+(event.deltaX||event.deltaY));
  const anchor=local(event)-inset,t=(anchor+pan.value)/scale.value;
  zoom.value=Math.min(96,Math.max(1,zoom.value*Math.exp(-.002*event.deltaY)));
  scroll(t*scale.value-anchor);
}
let gesture:{id:number;start:number;mode:'scrub'|'drag'|'pan';base:number;key?:string}|undefined;
function start(event:PointerEvent,key?:string){
  if(event.button===2 || gesture) return;
  sheet.value!.focus({preventScroll:true});
  const mode=event.button===1?'pan':key===undefined?'scrub':'drag';
  e.pause();
  if (mode==='scrub'){e.selected=[];e.seek(at(event));}
  if (mode==='drag' && key!==undefined){
    const toggle=event.ctrlKey||event.metaKey;
    if(toggle||event.shiftKey||!e.selected.includes(key))e.select(key,toggle,event.shiftKey);
    else e.seek(+key);
    if(!e.selected.includes(key)||e.locked)return;
  }
  gesture={mode,key,id:event.pointerId,start:event.clientX,base:pan.value};
  const lane=(event.target as HTMLElement).closest<HTMLElement>('.action-lane');
  (mode==='scrub' && lane ? lane : sheet.value!).setPointerCapture(event.pointerId);
}
function move(event:PointerEvent){
  if(!gesture||gesture.id!==event.pointerId)return;
  const dx=event.clientX-gesture.start;
  if(gesture.mode==='pan')return scroll(gesture.base-dx);
  if(gesture.mode==='scrub')return e.seek(at(event));
  if(!e.selection.length)return;
  if(Math.abs(dx)<3){dragTime.value=0;return;}
  const base=Number(gesture.key),t=base+dx/scale.value;
  const delta=!event.altKey&&e.snap?Math.round(t*20)/20-base:t-base;
  dragTime.value=keyTime(Math.max(-e.selection[0].time,Math.min(delta,e.range-e.selection.at(-1)!.time)));
}
function cancel(){gesture=undefined;dragTime.value=0;}
function finish(event:PointerEvent){
  if(gesture?.id!==event.pointerId)return;
  const delta=dragTime.value;cancel();
  if(delta)e.move(delta);
}
const contextTime=ref(0);
const menuItems=computed(()=>[
  ...kinds.map(kind=>({id:kind,icon:icons[kind],label:t('ac.'+kind as 'ac.eventKind'),disabled:e.locked})),
  {id:'delete',label:t('motion.delete'),icon:'trash' as const,disabled:!e.selection.length||e.locked}
]);
function context(event:MouseEvent){
  const key=(event.target as HTMLElement).closest<HTMLElement>('[data-key-time]')?.dataset.keyTime;
  contextTime.value=key===undefined?at(event):Number(key);
  if(key!==undefined && !e.selected.includes(key)) e.select(key);
  if(key===undefined){e.selected=[];e.seek(contextTime.value);}
  menu.value?.openAt(event,sheet.value);
}
function selectAction(name:string){if(name==='delete')e.remove();else e.add(name as ActionType,contextTime.value);}
function shortcut(event:KeyboardEvent) {
  if(event.key===' '){e.toggle();}
  else if(event.key==='Escape'){cancel();e.selected=[];}
  else if(event.key==='Insert')e.add();
  else if(event.key==='ArrowLeft'||event.key==='ArrowRight')e.seek(e.time+(event.key==='ArrowLeft'?-.05:.05));
  else if(event.key==='Home')e.seek(0);
  else if(event.key==='End')e.seek(e.range);
  else if(event.key==='Delete')e.remove();
  else return;
  event.preventDefault();event.stopPropagation();
}
function focusRow(key:string,index:number,event:MouseEvent){
  e.select(key,event.ctrlKey||event.metaKey,event.shiftKey);
  if(event.detail===2)void nextTick(()=>document.querySelector<HTMLInputElement>('[data-ba-action="'+index+'"] input')?.focus());
}
function commit(){const input=document.activeElement;if(input instanceof HTMLInputElement&&input.closest('.ba-inspector'))input.blur();}
</script>
<template>
  <section class="behavior-editor" :aria-label="t('ac.timeline')" @pointerdown.capture="commit">
    <template v-if="e.clip">
      <header class="transport">
        <b :title="t('ac.noRun')">{{ t('ac.packAbbreviation') }}</b>
        <LSelect class="ba-select" :model-value="e.id" :options="e.ids.map(value=>({value,label:value}))" :label="t('ac.definition')" :title="e.id" @update:model-value="e.choice=$event"/>
        <LButton data-ba-new icon="plus" icon-only variant="subtle" :title="t('ac.addDef')" :label="t('ac.addDef')" :disabled="e.locked" @click="e.define()"/>
        <i/>
        <TransportButton name="first" :label="t('ac.reset')" @click="e.seek(0)"/>
        <TransportButton name="prev" :label="t('motion.prev')" @click="e.seek(e.time-.05)"/>
        <TransportButton :name="e.playing?'pause':'play'" :label="t(e.playing?'ac.pause':'ac.play')" @click="e.toggle"/>
        <TransportButton name="next" :label="t('ac.step')" @click="e.seek(e.time+.05)"/>
        <time data-ba-clock :title="t('ac.noRun')">{{ t('ac.timeFormat',{value:selectedTime.toFixed(2)+' / '+e.duration.toFixed(2)}) }}</time>
        <i/>
        <TransportButton name="snap" :label="t('ac.snap')" :active="e.snap" @click="e.snap=!e.snap"/>
        <TransportButton name="fit" :label="t('ac.fitTime')" @click="fit"/>
      </header>
      <div class="sheet-wrap">
        <div class="labels">
          <div class="metric"><LIcon name="scrub"/>{{ t('ac.points') }}</div>
          <div v-for="k in kinds" :key="k" :class="k">
            <LIcon :name="icons[k]"/><span>{{ t(`ac.${k}`) }}</span>
            <LButton :data-insert="k" icon-only icon="plus" variant="subtle" :label="t('ac.newPoint')" :title="t('ac.newPoint')" :disabled="e.locked" @click="e.add(k)"/>
          </div>
        </div>
        <div ref="sheet" class="ba-sheet" tabindex="0" :aria-label="t('ac.timeline')" @keydown="shortcut"
          @wheel.prevent="wheel" @pointerdown.prevent="start($event)" @pointermove="move" @pointerup="finish" @pointercancel="cancel" @lostpointercapture="cancel"
          @contextmenu.prevent.stop="context" :style="{'--major':step*scale+'px','--origin':x(0)+'px'}">
          <div class="ruler">
            <span v-for="n in ticks" :key="n" :style="{left:x(n)+'px',visibility:Math.abs(x(n)-x(selectedTime))<14?'hidden':'visible'}">{{ n }}</span>
          </div>
          <div v-for="row in rows" :key="row.kind" class="action-lane" :class="row.kind" :data-lane="row.kind" @dblclick.stop="e.add(row.kind,at($event))">
            <button v-for="(p,i) in row.points" :key="p.key" :data-key-time="p.key" :aria-pressed="selection.has(p.key)"
              :title="p.actions.join('\n')" :style="{left:x(sceneTime(p))+'px'}" @pointerdown.stop.prevent="start($event,p.key)"
              @dblclick.stop @click="!$event.detail&&e.select(p.key)">
              <span v-if="labelWidth(row.points,i)>32" :style="{maxWidth:labelWidth(row.points,i)+'px'}">{{ p.actions.filter(a=>actionType(a)===row.kind)[0] }}</span>
            </button>
          </div>
          <div class="cursor" :style="{transform:'translateX('+x(selectedTime)+'px)'}"></div>
        </div>
      </div>
      <div class="summary">
        <strong>{{ t('ac.action') }}</strong><small>{{ visible.length }}</small>
        <LButton data-ba-add icon="plus" variant="subtle" :disabled="e.locked" @click="e.add()">{{ t('ac.newPoint') }}</LButton>
        <LButton icon="trash" icon-only variant="subtle" :label="t('motion.delete')" :disabled="e.locked||!e.selection.length" @click="e.remove()"/>
      </div>
      <div class="action-list">
        <button v-for="row in visible" :key="row.key+'-'+row.index" :data-ba-row="row.key" :class="row.kind" :aria-pressed="e.selected.includes(row.key)" @click="focusRow(row.key,row.index,$event)">
          <time>{{ t('ac.timeFormat',{value:row.key}) }}</time><span :title="t(`ac.${row.kind}`)"><LIcon :name="icons[row.kind]"/>{{ t(`ac.${row.kind}`) }}</span><code :title="row.value">{{ row.value }}</code>
        </button>
        <LButton v-if="!visible.length" class="empty" variant="subtle" icon="plus" :disabled="e.locked" @click="e.add()">{{ t('ac.newPoint') }}</LButton>
      </div>
      <LMenu ref="menu" :items="menuItems" :label="t('ac.points')" @select="selectAction"><template #trigger><span hidden/></template></LMenu>
    </template>
    <LButton v-else icon="code" @click="emit('source')">{{ t('workbench.source') }}</LButton>
  </section>
</template>
<style scoped>
.behavior-editor { display:flex; flex:1; flex-direction:column; min-width:0; min-height:0; overflow:auto; background:var(--canvas); font-size:12px; --l-control-h:26px; container:behavior / size; }
.transport,.summary,.labels>div { display:flex; gap:4px; align-items:center; padding:5px 9px; border-bottom:1px solid var(--l-line); background:var(--strip); }
.transport { flex-wrap:wrap; flex:none; }
.transport b { font:600 11px var(--l-mono); color:var(--l-accent); margin-inline:3px; }
.ba-select { flex:1; min-width:0; white-space:nowrap; overflow:hidden; }
.transport i { height:17px; border-left:1px solid var(--l-line-strong); margin-inline:3px; }
time,code { font:12px var(--l-mono); font-variant-numeric:tabular-nums; }
time { color:var(--l-text-2); margin-inline:6px; }
.sheet-wrap { display:grid; grid-template-columns:clamp(128px,20cqw,173px) minmax(0,1fr); --lane:clamp(43px,10cqh,78px); flex:none; }
.labels>div,.action-lane { height:var(--lane); }
.labels>div { gap:6px; padding-inline:9px 4px; border-right:1px solid var(--l-line); }
.labels span { flex:1; overflow:hidden; white-space:nowrap; text-overflow:ellipsis; }
.labels .metric,.ruler { height:31px; color:var(--l-text-3); font-size:11px; }
.eventKind { --tint:var(--l-accent); }
.commandKind { --tint:var(--l-accent-amber); }
.expressionKind { --tint:light-dark(#7663aa,#bba5f0); }
.labels .l-icon,.action-list span { color:var(--tint); }
.ba-sheet { overflow:hidden; outline:none; position:relative; touch-action:none; user-select:none; background:linear-gradient(to right,var(--l-line) 1px,transparent 1px) var(--origin) 0 / var(--major) 100%; }
.ruler { position:relative; cursor:ew-resize; border-bottom:1px solid var(--l-line); background:linear-gradient(to right,var(--l-line-strong) 1px,transparent 1px) var(--origin) bottom / calc(var(--major)/5) 6px repeat-x; }
.ruler span { position:absolute; top:5px; font:11px var(--l-mono); transform:translateX(-50%); }
.action-lane { position:relative; border-bottom:1px solid var(--l-line); cursor:crosshair; }
.action-lane:nth-child(even) { background:color-mix(in srgb,var(--l-text) 2.6%,transparent); }
.action-lane button { position:absolute; top:50%; transform:translate(-50%,-50%); width:20px; height:24px; cursor:ew-resize; border:none; background:var(--canvas); padding:0; color:var(--tint); }
.action-lane button::before { content:''; display:block; height:10px; width:10px; border:1px solid var(--tint); background:var(--tint); transform:rotate(45deg); margin:auto; }
.action-lane button[aria-pressed=true]::before { outline:2px solid var(--tint); outline-offset:3px; }
.action-lane button span { position:absolute; left:28px; top:4px; max-width:145px; font:11px/16px var(--l-mono); white-space:nowrap; overflow:hidden; text-overflow:ellipsis; pointer-events:none; }
.cursor { pointer-events:none; position:absolute; top:0; bottom:0; left:0; border-left:1px solid var(--l-accent); }
.cursor::before { content:''; display:block; width:12px; height:9px; background:var(--l-accent); clip-path:polygon(0 0,100% 0,100% 45%,50% 100%,0 45%); margin-left:-6.5px; }
.summary { padding:5px 10px 5px 15px; gap:8px; }
.summary small { color:var(--l-text-3); margin-right:auto; }
.action-list { min-height:60px; flex:1; overflow:auto; }
.action-list button[data-ba-row] { color:var(--l-text); cursor:pointer; border:0; width:100%; padding:0 12px; display:grid; height:36px; align-items:center; text-align:left; grid-template-columns:105px 112px 1fr; background:none; font-size:12px; border-bottom:1px solid var(--l-line); }
.action-list button[data-ba-row]:hover { background:var(--l-line); }
.action-list button[data-ba-row][aria-pressed=true] { background:var(--l-accent-soft); box-shadow:inset 2px 0 var(--l-accent); }
.action-list span { display:flex; align-items:center; gap:7px; }
code { white-space:nowrap; overflow:hidden; text-overflow:ellipsis; }
.empty { display:flex; margin:24px auto; }
@container behavior (width<565px) {
  .transport { gap:3px; padding:4px 6px; }
  .transport i { display:none; }
  .transport time { margin-inline:auto; white-space:nowrap; }
  .ba-select { flex:1 0 calc(100% - 65px); }
  .action-list button[data-ba-row] { grid-template-columns:76px 94px minmax(0,1fr); padding:0 7px; }
}
@container behavior (width<415px) {
  .transport time { font-size:11px; }
  .sheet-wrap { grid-template-columns:93px minmax(0,1fr); }
  .labels>div { padding-inline:6px 2px; gap:3px; }
  .labels>div :deep(.l-icon):first-child:not(button *) { display:none; }
  .action-list button[data-ba-row] { grid-template-columns:70px 28px minmax(0,1fr); }
  .action-list span { font-size:0; }
}
@container behavior (height<360px) {
  .sheet-wrap { --lane:34px; }
  .labels .metric,.ruler { height:26px; }
  .summary { padding-block:2px; }
}
</style>
