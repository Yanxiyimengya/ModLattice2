<script setup lang="ts">
import { LButton, LTooltip } from 'lattice-ui';
const icons={
  select:'M5 3 20 13 13 14 10 21Z',
  position:'M12 2v20M2 12h20M9 5l3-3 3 3M9 19l3 3 3-3M5 9l-3 3 3 3M19 9l3 3-3 3',
  rotation:'M4 8a9 9 0 1 1 0 8M4 3v6h6M9 12h6M12 9v6',
  scale:'M10 14 20 4M12 4h8v8M4 13h7v7H4zM4 8V4h4M16 20h4v-4',
  pivot:'M12 2v6m0 8v6M2 12h6m8 0h6M12 5a7 7 0 1 0 .01 0M12 11v2',
  local:'M4 8 14 3l6 8-9 6zM4 8v9l7 5v-5M20 11v6l-9 5',
  global:'M12 3a9 9 0 1 0 .01 0M3 12h18M12 3c-5 5-5 13 0 18 5-5 5-13 0-18',
  snap:'M4 4h5v9a3 3 0 0 0 6 0V4h5v9a8 8 0 0 1-16 0zM4 8h5m6 0h5',
  wire:'M12 2 3 7v10l9 5 9-5V7zM3 7l9 5 9-5M12 12v10M12 2v10M3 17l9-5 9 5',
  skeleton:'M12 3a2 2 0 1 0 .01 0M12 7v6M4 7l8 3 8-3M8 21l4-8 4 8M4 6v2M20 6v2',
  focus:'M3 9V4h5m8 0h5v5m0 6v5h-5m-8 0H3v-5M12 9a3 3 0 1 0 .01 0',
  cube:'M12 2 3 7v10l9 5 9-5V7zM3 7l9 5 9-5M12 12v10',
  addCube:'M12 3 3 8v9l9 5 5-3M3 8l9 5 4-2M12 13v9M19 3v6M16 6h6M21 13v2',
  bone:'M6 15l7-9 5 5-9 7zM16 5a2.5 2.5 0 1 0 .01 0M6 15a2.5 2.5 0 1 0 .01 0',
  addBone:'M5 14l6-8 4 5-7 6zM5 14a2.5 2.5 0 1 0 .01 0M19 3v6m-3-3h6',
  mirror:'M12 2v20M8 6 2 17h6zM16 6l6 11h-6z',
  flipU:'M12 2v20M8 8l-5 4 5 4M3 12h6m7-4 5 4-5 4m-1-4h6',
  flipV:'M2 12h20M8 8l4-5 4 5m-4-5v6m-4 7 4 5 4-5m-4-1v6',
  pack:'M3 3h10v11H3zM16 3h5v11h-5zM3 17h18v4H3z',
  visible:'M2 12q10-15 20 0-10 15-20 0M12 9a3 3 0 1 0 .01 0',
  hidden:'M3 3l18 18M3 8l-1 4q5 8 14 6m5-3 1-3Q17 4 9 6',
  lock:'M5 10h14v11H5zM8 10V7a4 4 0 1 1 8 0v3M12 14v3',
  unlock:'M5 10h14v11H5zM8 10V7a4 4 0 1 1 8 0M12 14v3',
  up:'M5 15l7-7 7 7',down:'M5 9l7 7 7-7',
  before:'M4 5v14M15 5l6 7-6 7-6-7z',after:'M20 5v14M9 5l6 7-6 7-6-7z',
  motion:'M3 5h18v14H3zM10 9l5 3-5 3zM6 5v3m12-3v3M6 16v3m12-3v3',
  paint:'M15 5l4 4m-14 6L17 3l4 4L9 19l-6 2z',
  track:'M3 6h18M3 12h18M3 18h12M8 4v4m7 2v4m-9 2v4',
};
defineProps<{name:keyof typeof icons;label:string;active?:boolean;disabled?:boolean}>();
defineEmits<{click:[]}>();
</script>
<template>
  <LTooltip :text="label">
    <LButton class="l-button--icon voxel-tool" variant="subtle" :data-voxel="name" :label="label" :aria-pressed="active"
      :disabled="disabled" @click="$emit('click')">
      <svg aria-hidden="true" viewBox="0 0 24 24" stroke="currentColor" fill="none" stroke-linejoin="round" stroke-linecap="round" stroke-width="1.8">
        <path :d="icons[name]"/>
      </svg>
    </LButton>
  </LTooltip>
</template>
<style scoped>
.voxel-tool.l-button { width:var(--tool-size,27px);height:var(--tool-size,27px);min-width:0;padding:0;flex:none;border-radius:4px; }
svg {width:62%;height:62%;}
.voxel-tool.l-button[aria-pressed=true] { background:color-mix(in srgb,var(--l-accent) 15%,transparent);color:var(--l-accent); }
</style>
