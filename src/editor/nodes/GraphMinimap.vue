<script setup lang="ts">
import { computed, shallowRef } from 'vue';
import { t } from '../../../electron/i18n';
import { bounds, fit, mapWidth, viewport } from './geometry';
import type { Box, Camera } from './types';
import type { Route } from './routes';

const props = defineProps<{boxes: Box[]; routes: Route[]; camera: Camera; marked: Set<string>}>();
const emit = defineEmits<{navigate: [event: PointerEvent, projection: Camera]}>();
const frozen = shallowRef<Camera>();
const view = computed(() => viewport(props.camera));
const extent = computed(() => bounds([...props.boxes, ...props.routes]));
const projection = computed(() => frozen.value ?? fit({x:6,y:6,w:148,h:84}, bounds([extent.value,view.value])));
function start(event: PointerEvent) {
  if (event.button !== 0) return;
  frozen.value = projection.value;
  emit('navigate',event,frozen.value);
}
</script>
<template>
  <svg class="graph-minimap" viewBox="0 0 160 96" :aria-label="t('graph.map')" :title="t('graph.map')"
    :style="{width:mapWidth(camera.width??0,camera.height??0)+'px'}"
    @pointerdown.stop="start" @lostpointercapture="frozen=undefined" @pointerup="frozen=undefined" @pointercancel="frozen=undefined">
    <g :transform="`translate(${projection.x} ${projection.y}) scale(${projection.scale})`">
      <path v-for="r in routes" :key="r.edge.id" :d="r.d" fill="none"/>
      <rect v-for="n in boxes" :key="n.id" :x="n.x" :y="n.y" :width="n.w" :height="n.h"
        :fill="marked.has(n.id)?'var(--l-accent)':'var(--l-text-3)'"/>
      <rect class="map-camera" :x="view.x" :y="view.y" :width="view.w" :height="view.h"/>
    </g>
  </svg>
</template>
<style scoped>
.graph-minimap{position:absolute;bottom:9px;right:9px;aspect-ratio:5/3;cursor:move;background:color-mix(in srgb,var(--l-surface) 92%,transparent);border-radius:7px;box-shadow:0 0 0 1px var(--l-line-strong),0 3px 10px #0002;overflow:hidden}
g{pointer-events:none}
path,.map-camera{vector-effect:non-scaling-stroke}
path{stroke:var(--l-text-3);opacity:.68}
.map-camera{stroke:var(--l-accent);stroke-width:1.4;fill:var(--l-accent);fill-opacity:.1}
</style>
