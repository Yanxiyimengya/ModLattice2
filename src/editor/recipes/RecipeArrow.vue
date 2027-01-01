<script setup lang="ts">
defineProps<{ compact?:boolean }>();
</script>

<template>
  <svg class="arrow" :class="{compact}" :viewBox="compact ? '0 0 16 13' : '0 0 22 15'" aria-hidden="true">
    <path v-if="compact" d="M0 5h9V0h1v1h1v1h1v1h1v1h1v1h1v1h1v1h-1v1h-1v1h-1v1h-1v1h-1v1h-1v1H9V8H0z"/>
    <path v-else d="M0 6h14V0h1v1h1v1h1v1h1v1h1v1h1v1h1v1h1v1h-1v1h-1v1h-1v1h-1v1h-1v1h-1v1h-1v1h-1V9H0z"/>
  </svg>
</template>

<style scoped>
.arrow { width:calc(22 * var(--unit)); fill:#8b8b8b; shape-rendering:crispEdges; }
.arrow.compact { width:calc(16 * var(--unit)); }
</style>
