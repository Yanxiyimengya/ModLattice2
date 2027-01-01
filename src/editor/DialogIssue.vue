<script setup lang="ts">
import { computed, useId } from 'vue';
import { LIcon } from 'lattice-ui';
import { display, type Text } from '../../electron/i18n';
import { useOperationFeedback } from './formFeedback';

const props = defineProps<{ label: string; reason: Text }>();
const text = computed(() => display(props.reason));
useOperationFeedback('dialog-operation-' + useId(), props);
</script>

<template>
  <span class="dialog-issue" role="alert" :title="text">
    <LIcon name="alert"/><span>{{ text }}</span>
  </span>
</template>

<style scoped>
.dialog-issue { display: flex; align-self: center; align-items: center; gap: 5px; flex: 1 1 0; width: 0; min-width: 0; color: var(--l-danger); font-size: 12px; }
.l-icon { width: 15px; height: 15px; flex: none; }
.dialog-issue > span { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
</style>
