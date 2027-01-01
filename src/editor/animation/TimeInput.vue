<script setup lang="ts">
import { ref, watch } from 'vue';
import { LNumber } from 'lattice-ui';
import { t } from '../../../electron/i18n';
import type { AnimationEditor } from './editor';
const { editor:e } = defineProps<{editor:AnimationEditor}>();
// Numeric input formatting can cause layout. Keep the full-rate pose and
// playhead independent, and always show the exact value on pause or seek.
const displayed=ref(e.time);
let last=-Infinity;
watch([()=>e.time,()=>e.playing],([time,playing])=>{
  const now=performance.now();
  if (playing && now-last<1000/30) return;
  displayed.value=time;
  last=now;
});
</script>

<template>
  <LNumber class="time-input" :model-value="+displayed.toFixed(4)" :label="t('motion.seek')" :min="0" :max="e.range"
           :step="1/e.fps" :precision="3" @update:model-value="e.seek($event)"/>
</template>
