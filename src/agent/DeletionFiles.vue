<script setup lang="ts">
import { t } from '../../electron/i18n';
defineProps<{ data: Record<string, unknown> }>();
type Mapping = { path:string; key:string };
</script>

<template>
  <div class="deletion-files">
    <small v-if="data.dynamicCount">{{ t('refs.dynamic') }} / {{ data.dynamicCount }}</small>
    <template v-if="(data.manualMappings as Mapping[])?.length">
      <small>{{ t('agent.deleteMappings') }}</small>
      <code v-for="row in data.manualMappings as Mapping[]" :key="row.path + '/' + row.key">{{ row.path }} / {{ row.key }}</code>
    </template>
    <b>{{ t('common.delete') }}</b>
    <code v-for="path in data.removed as string[]" :key="path">{{ path }}</code>
    <b v-if="(data.updated as string[])?.length">{{ t('agent.updateFile') }}</b>
    <code v-for="path in data.updated as string[]" :key="path">{{ path }}</code>
  </div>
</template>

<style scoped>
.deletion-files {
  display: grid;
  gap: 4px;
  overflow-wrap: anywhere;
  user-select: text;
}
</style>
