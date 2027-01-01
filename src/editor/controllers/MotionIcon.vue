<script setup lang="ts">
defineProps<{kind:string}>();
</script>
<template>
  <svg class="motion-icon" :data-motion-icon="kind" viewBox="0 0 20 20" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
    <template v-if="kind==='behaviorAnimation'">
      <path d="M2 5h16M2 15h16M5 3v4m10 6v4"/>
      <path d="m10 6 4 4-4 4-4-4z" fill="currentColor"/>
    </template>
    <template v-else-if="kind==='animation'">
      <path d="M2 3v14m16 0V3M7 5l7 5-7 5z"/>
    </template>
    <template v-else>
      <rect x="1.5" y="7.5" width="5" height="5" rx="1.2"/>
      <path d="M6.5 10H8q2 0 2-2V6q0-2 2-2h1M8 10q2 0 2 2v2q0 2 2 2h1"/>
      <rect x="13.5" y="1.75" width="5" height="4.5" rx="1.1"/>
      <path v-if="kind==='controller'" d="m14 13 4.5 3-4.5 3z" fill="currentColor"/>
      <path v-else d="m16 13 3 3-3 3-3-3z" fill="currentColor"/>
    </template>
  </svg>
</template>
<style scoped>
.motion-icon { flex:none; color:var(--l-text-2); }
.motion-icon[data-motion-icon^=behavior] { color:var(--l-accent-amber); }
.motion-icon[data-motion-icon=controller] { color:var(--l-accent); }
</style>
