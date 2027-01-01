<script setup lang="ts">
import type { Definition } from '../../../electron/composition/tree';
defineProps<{ definition: Definition }>();
</script>
<template>
  <svg class="piece-glyph" :data-tone="definition.tone" viewBox="0 0 24 24" fill="none" stroke="currentColor"
       stroke-width="1.8" stroke-linejoin="round" stroke-linecap="round" aria-hidden="true">
    <path :d="definition.icon"/>
  </svg>
</template>
<style>
:where([data-tone]) { --piece: var(--l-text-3); }
[data-tone=blue] { --piece: var(--l-accent-steel); }
[data-tone=amber] { --piece: var(--l-accent-amber); }
[data-tone=green] { --piece: var(--l-accent-teal); }
[data-tone=purple] { --piece: var(--l-accent-violet); }
[data-tone=muted] { --piece: var(--l-text-3); }
.piece-glyph { color: var(--piece, var(--l-text-2)); width: 17px; height: 17px; flex: none; }
</style>
