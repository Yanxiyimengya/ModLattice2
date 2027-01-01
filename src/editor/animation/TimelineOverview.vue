<script setup lang="ts">
import {computed} from 'vue';
import {t} from '../../../electron/i18n';

const props=defineProps<{width:number; start:number; length:number; limit:number}>();
const emit=defineEmits<{change:[start:number,length:number];fit:[]}>();
// At large zoom factors keep the middle reachable without losing either end
// of the scroll range. The handles then use the slider's effective travel.
const size=computed(()=>Math.max(26,props.width*props.length));
const left=computed(()=>props.length===1?0:(props.width-size.value)*props.start/(1-props.length));
let drag:{id:number; side:string; from:number; to:number; x:number; travel:number; restore:number}|undefined;
function begin(event:PointerEvent) {
  if(event.button!==0 || drag)return;
  const el=event.currentTarget as HTMLElement;
  const side=(event.target as HTMLElement).dataset.edge??'';
  const travel=props.length===1?props.width:(props.width-size.value)/(1-props.length);
  const from=event.target===el ?
    Math.max(0,Math.min(1-props.length,(event.clientX-el.getBoundingClientRect().left-size.value/2)/travel)):props.start;
  drag={id:event.pointerId,side,from,to:from+props.length,x:event.clientX,travel,restore:props.start};
  el.setPointerCapture(event.pointerId);
  if(from!==props.start)emit('change',from,props.length);
}
function move(event:PointerEvent) {
  if (!drag || drag.id!==event.pointerId) return;
  const {side,x,travel,from,to}=drag;
  const delta=(event.clientX-x)/travel;
  if (side==='start') {
    const next=Math.max(0,Math.min(to-1/props.limit,from+delta));
    emit('change',next,to-next);
  } else if(side==='end') {
    emit('change',from,Math.max(1/props.limit,Math.min(1-from,to-from+delta)));
  } else emit('change',Math.max(0,Math.min(1-(to-from),from+delta)),to-from);
}
function cancel() {
  if(drag)emit('change',drag.restore,drag.to-drag.from);
  drag=undefined;
}
</script>
<template>
  <div class="overview" :style="{width:width+'px'}" :title="t('motion.overview')"
       @pointerdown.prevent.stop="begin" @pointermove="move" @pointerup="drag=undefined"
       @pointercancel="cancel" @lostpointercapture="drag=undefined" @dblclick.prevent="emit('fit')">
    <div class="window" :style="{left:left+'px',width:size+'px'}">
      <i data-edge="start"/><i data-edge="end"/>
    </div>
  </div>
</template>
<style scoped>
.overview { grid-area:1/2; position:sticky; left:var(--tree); height:11px; z-index:2; touch-action:none; cursor:pointer; }
.overview::before,.window { content:""; position:absolute; inset:2px 0; border-radius:3px; background:var(--l-line); }
.window { right:auto; cursor:grab; background:color-mix(in srgb,var(--l-accent) 30%,var(--strip)); }
.window:hover { background:color-mix(in srgb,var(--l-accent) 48%,var(--strip)); }
.window:active { cursor:grabbing; }
i { position:absolute; left:0; inset-block:-2px; width:10px; cursor:ew-resize; }
i+i { left:auto;right:0; }
i::before { content:""; position:absolute; inset:2px 3px; background:var(--l-accent); border-radius:1.5px; }
i:hover::before { inset:1px 2px; }
</style>
