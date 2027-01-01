<script setup lang="ts">
import {computed} from 'vue';
import {LButton} from 'lattice-ui';
import {icons,labels,shortcuts} from './labels';
import type {Tool} from './model';
defineProps<{tool:Tool}>();
defineEmits<{choose:[tool:Tool]}>();
const l=computed(labels);
const tools=Object.keys(icons) as Tool[];
</script>
<template>
  <nav :aria-label="l.scene">
    <template v-for="t in tools" :key="t">
      <i v-if="t==='place'||t==='raise'"/>
      <LButton data-ws-action variant="subtle" :data-world-tool="t" :aria-pressed="tool===t"
        :aria-keyshortcuts="shortcuts[t]" :label="l[t]" :title="l[t]+' ('+shortcuts[t]+')'" @click="$emit('choose',t)">
        <svg viewBox="0 0 24 24"><path :d="icons[t]"/></svg>
      </LButton>
    </template>
  </nav>
</template>
