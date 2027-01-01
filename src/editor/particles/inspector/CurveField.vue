<script setup lang="ts">
import { computed, ref } from 'vue';
import { LButton, LNumber, LPropertyRow, LSelect, LTooltip } from 'lattice-ui';
import { available, curvePath, type Curve } from './curve';
import { label } from './fields';

const props = defineProps<{ curve: Curve; disabled?: boolean }>();
const emit = defineEmits<{ change: [key: string, value: unknown] }>();
const selected = ref(0);
const track = ref<HTMLElement>();
const draft = ref<number>();
const nodes = computed(() => props.curve.nodes);
const index = computed(() => Math.min(selected.value,nodes.value.length-1));
const min = computed(() => Math.min(0,...nodes.value));
const max = computed(() => Math.max(0,...nodes.value));
const span = computed(() => (max.value-min.value) || 1);
const low = computed(() => min.value - span.value * .15);
const range = computed(() => span.value * 1.3);
const heights = computed(() => nodes.value.map((n,i) =>
  100*(1-((i === index.value ? draft.value ?? n : n)-low.value)/range.value)));
const types = computed(() => (['linear','catmull_rom','bezier'] as const)
  .map(value => ({ value, label:label(value), disabled:!available(value,nodes.value.length) })));
const val = computed(() => draft.value ?? nodes.value[index.value]);
function start(e: PointerEvent, i: number) {
  if (e.button !== 0 || props.disabled) return;
  selected.value = i;
  (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
}
function move(e: PointerEvent) {
  if (!(e.currentTarget as HTMLElement).hasPointerCapture(e.pointerId)) return;
  const rect = track.value!.getBoundingClientRect();
  const t = Math.max(0,Math.min(1,(rect.bottom-e.clientY)/rect.height));
  draft.value = Number((low.value+t*range.value).toPrecision(5));
}
function setNode(value: number) {
  const updated = nodes.value.slice();
  updated[index.value] = value;
  emit('change','nodes',updated);
}
function finish() {
  if (draft.value !== undefined) setNode(draft.value);
  draft.value = undefined;
}
function insert() {
  const i = Math.min(index.value+1,nodes.value.length-1);
  const updated = nodes.value.slice();
  updated.splice(i,0,(updated[i-1]+updated[i])/2);
  selected.value = i;
  emit('change','nodes',updated);
}
function remove() {
  const updated = nodes.value.slice();
  updated.splice(index.value,1);
  selected.value = Math.min(index.value,updated.length-1);
  emit('change','nodes',updated);
}
</script>

<template>
  <LPropertyRow :label="label('type')">
    <LSelect :model-value="curve.type" :label="label('type')" :options="types" :disabled="disabled" @update:model-value="emit('change','type',$event)"/>
  </LPropertyRow>
  <div ref="track" class="curve-plot">
    <svg viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
      <path v-if="curve.type !== 'linear'" :d="curvePath('linear',heights)" class="guides"/>
      <path :d="curvePath(curve.type,heights)"/>
    </svg>
    <button v-for="(n,i) in nodes" :key="i" class="node l-focus" :aria-label="label('point') + ' ' + (i+1)" :title="String(n)"
            :style="{ left: (i*100/(nodes.length-1))+'%', top: heights[i]+'%' }" :aria-pressed="index === i" :disabled="disabled"
            @pointerdown="start($event,i)" @pointermove="move" @pointerup="finish" @pointercancel="draft = undefined"
            @lostpointercapture="draft = undefined" @click="selected = i"/>
  </div>
  <div class="curve-tools">
    <span class="point-label">{{ label('point') }} {{ index+1 }}</span>
    <LNumber :model-value="val" :min="-Number.MAX_SAFE_INTEGER" :max="Number.MAX_SAFE_INTEGER" :step=".001"
             :label="label('value')" :disabled="disabled" modifiers @update:model-value="setNode"/>
    <div class="node-actions">
      <LTooltip :text="label('addNode')">
        <LButton variant="subtle" icon-only icon="plus" :label="label('addNode')" :disabled="disabled || !available(curve.type,nodes.length+1)" @click="insert"/>
      </LTooltip>
      <LTooltip :text="label('removeNode')">
        <LButton variant="subtle" icon-only icon="minus" :label="label('removeNode')" :disabled="disabled || !available(curve.type,nodes.length-1)" @click="remove"/>
      </LTooltip>
    </div>
  </div>
</template>

<style scoped>
.curve-plot { height: 106px; margin: 5px 7px; position:relative; background:
    linear-gradient(var(--l-line) 1px,transparent 1px) 0 0/100% 25%,
    linear-gradient(90deg,var(--l-line) 1px,transparent 1px) 0 0/20% 100%;
    box-shadow: inset -1px -1px var(--l-line); }
svg { width:100%; height:100%; overflow: visible; }
path { stroke:var(--l-accent); stroke-width:2px; fill:none; vector-effect:non-scaling-stroke; }
.guides { stroke:var(--l-text-2); stroke-width:1px; stroke-dasharray:4 4; }
.node { position:absolute; transform:translate(-50%,-50%); border-radius:50%; width:12px; height:12px; cursor:ns-resize;
  background:var(--l-text); border:2px solid var(--canvas); touch-action:none; padding:0; }
.node[aria-pressed=true] { background:var(--l-accent); outline:2px solid var(--l-accent); outline-offset:1px; z-index:1; }
.curve-tools { display:flex; align-items:center; gap:4px; flex-wrap:wrap; }
.point-label { color:var(--l-text-2); font-size:12px; margin-right:4px; }
.node-actions { display:flex; align-items:center; gap:2px; }
.curve-tools :deep(.l-number) { flex:1 0 94px; }
@container l-inspector (max-width:215px) {
  .curve-tools { display:grid; grid-template-columns:minmax(0,1fr) auto; }
  .point-label { grid-column:1/-1; }
}
</style>
