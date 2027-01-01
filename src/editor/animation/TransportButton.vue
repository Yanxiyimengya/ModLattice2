<script setup lang="ts">
import { LButton, LTooltip } from 'lattice-ui';

const glyphs = {
  play: 'M7 4 20 12 7 20Z', pause:'M6 4h4v16H6zM14 4h4v16h-4z', stop: 'M5 5h14v14H5z',
  first:'M4 5v14M19 5 8 12l11 7z', last:'M20 5v14M5 5l11 7-11 7z',
  prev:'M17 5 9 12l8 7M6 5v14', next:'M7 5l8 7-8 7M18 5v14',
  loop:'M4 11V9a3 3 0 0 1 3-3h12m-3-3 3 3-3 3M20 13v2a3 3 0 0 1-3 3H5m3 3-3-3 3-3',
  fit:'M3 5v14M21 5v14M6 12h12m-3-3 3 3-3 3M9 9l-3 3 3 3',
  snap:'M4 4h5v9a3 3 0 0 0 6 0V4h5v9a8 8 0 0 1-16 0zM4 8h5m6 0h5',
  add:'M12 3 21 12 12 21 3 12zM9 12h6m-3-3v6',
  follow:'M5 7l7 5-7 5zM16 4h4v16h-4M16 12h4',
};
defineProps<{name:keyof typeof glyphs; label:string; active?:boolean; disabled?:boolean}>();
defineEmits<{click:[]}>();
</script>
<template>
  <LTooltip :text="label">
    <LButton variant="subtle" class="l-button--icon" :label="label" :aria-pressed="active" :disabled="disabled" :data-transport="name" @click="$emit('click')">
      <svg viewBox="0 0 24 24" aria-hidden="true" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round" stroke-linecap="round"
           :fill="['play','pause','stop','first','last'].includes(name) ? 'currentColor' : 'none'">
        <path :d="glyphs[name]"/>
      </svg>
    </LButton>
  </LTooltip>
</template>
<style scoped>
svg { width:16px; height:16px; }
.l-button { width:27px; height:27px; padding:0; border-radius:4px; }
.l-button[aria-pressed=true], .l-button:is([data-transport=play],[data-transport=pause]) {
  color:var(--l-accent); background:color-mix(in srgb, currentColor 12%, transparent);
}
.l-button:hover:not(:disabled) { background:var(--l-line-strong); }
</style>
