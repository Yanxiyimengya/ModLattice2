<script setup lang="ts">
import { LButton } from 'lattice-ui';
import { labels, paths } from './tools';
import { computed } from 'vue';
const props=defineProps<{name:keyof typeof paths|'remove'; shortcut?:string; pressed?:boolean}>();
const label=computed(()=>labels()[props.name]);
</script>
<template>
  <LButton variant="subtle" class="l-button--icon pixel-button" :label="label" :aria-pressed="pressed"
    :title="shortcut?label+'  ('+shortcut+')':label">
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-linejoin="round" stroke-linecap="round" stroke-width="1.75" aria-hidden="true">
      <path :d="paths[name==='remove'?'delete':name]"/>
    </svg>
  </LButton>
</template>
<style scoped>
.pixel-button{flex:none;color:var(--l-text-2);padding:0}
svg{width:var(--icon-size,16px);height:var(--icon-size,16px)}
.pixel-button[aria-pressed=true]{color:var(--l-accent);background:color-mix(in srgb,var(--l-accent) 11%,transparent);box-shadow:inset 0 0 0 1px color-mix(in srgb,var(--l-accent) 32%,transparent)}
</style>
