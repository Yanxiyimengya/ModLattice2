<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue';

// Subscribe in this child only. Meter updates must not re-render chat history.
const props = defineProps<{ meter: { levels: Float32Array } }>();
const element = ref<SVGSVGElement>();
const width = ref(1);
const resize = new ResizeObserver(([box]) => {
  width.value = Math.max(1, Math.floor(box.contentRect.width));
});
onMounted(() => resize.observe(element.value!));
onBeforeUnmount(() => resize.disconnect());

// Newest audio stays on the right. A single path keeps layout independent of
// the number of bars, including when the user resizes the dock mid-sentence.
const path = computed(() => {
  const { levels } = props.meter;
  const n = Math.max(1, Math.min(levels.length, Math.floor(width.value / 4.25)));
  // Narrow docks still show several seconds of recent audio.
  const bucket = Math.max(1, Math.min(3, Math.round(80 / n)));
  let d = '';
  for (let i = 0; i < n; i++) {
    const x = Math.round(((i + 0.5) * width.value) / n);
    const start = levels.length - (n - i) * bucket;
    let peak = 0;
    for (let j = 0; j < bucket; j++) peak = Math.max(peak, levels[start + j]);
    const h = Math.round(12 * peak);
    d += `M${x} ${14 - h}v${2 * h || 0.1}`;
  }
  return d;
});
</script>

<template>
  <svg
    ref="element"
    class="voice-wave"
    :viewBox="`0 0 ${width} 28`"
    preserveAspectRatio="none"
    aria-hidden="true"
  >
    <path :d="path" stroke="currentColor" stroke-width="2" stroke-linecap="round" fill="none" />
  </svg>
</template>

<style scoped>
.voice-wave {
  display: block;
  flex: 1 1 0;
  min-width: 0;
  height: 28px;
  color: color-mix(in srgb, var(--l-text) 60%, transparent);
}
</style>
