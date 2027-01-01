<script setup lang="ts">
import { t } from '../../electron/i18n';
import {InspectorIssue} from './inspectorFeedback';
import { computed } from 'vue';
import { LInput, LNumber, LPropertyGroup, LPropertyRow, LSwitch } from 'lattice-ui';
import type { JsonField } from './json';
import type { Document } from './documents';
import { inspectorFolds } from './preferences';

const props = defineProps<{ resource: string; doc: Document }>();
const emit = defineEmits<{ change: [field: JsonField, value: string | boolean] }>();
const stale = computed(() => props.doc.valid?.revision !== props.doc.revision);
const folded = inspectorFolds('json.' + props.resource);
// Only the visible caption needs wrap opportunities. Keep all keys and control labels exact.
const caption = (name: string) => name.replace(/[:_]/g, '$&\u200b');
const fields = computed(() => {
  const groups = new Map<string, { path: string[]; items: JsonField[] }>();
  for (const field of props.doc.valid?.fields ?? []) {
    const path = field.path.slice(0, -1);
    const key = JSON.stringify(path);
    if (!groups.has(key)) groups.set(key, { path, items: [] });
    groups.get(key)!.items.push(field);
  }
  // Suppress a repeated root qualifier only when it cannot distinguish groups.
  const nested = [...groups.values()].filter(group => group.path.length);
  const shared = nested.length > 1 && nested.every(({ path }) => path.length > 1 && path[0] === nested[0].path[0]);
  return [...groups].map(([key, { path, items }]) => ({
    key, items, fullPath: path.join(' › '),
    label: path.length ? caption(path.slice(shared ? 1 : 0).join(' › ')) : t('inspector.json'),
  }));
});
// Keep the exact text editor for exponents, trailing zeros and integers outside JS precision.
function numeric(field: JsonField) {
  const value = Number(field.value);
  return field.kind === 'number' && Math.abs(value) <= Number.MAX_SAFE_INTEGER && String(value) === field.value;
}
function change(event: Event, field: JsonField) {
  const input = event.target as HTMLInputElement;
  const value = input.value;
  input.value = String(field.value);
  if (value !== field.value) emit('change', field, value);
}
function cancel(event: KeyboardEvent, field: JsonField) {
  const input = event.target as HTMLInputElement;
  input.value = String(field.value);
  input.blur();
}
</script>

<template>
  <aside class="inspector file-inspector">
    <slot/>
    <template v-if="doc.model?.getLanguageId() === 'json'">
      <InspectorIssue v-if="stale && !doc.parsing"
        :message="(doc.valid ? t('inspector.revision', { revision: doc.valid.revision }) : t('inspector.invalid'))+' '+t('inspector.checkJson')"/>
      <LPropertyGroup v-for="{ key, label, fullPath, items } in fields" :key="key" :label="label" :disabled="stale"
                      :title="fullPath !== label ? fullPath : undefined" :collapsed="folded.has(key)" @update:collapsed="folded.set(key, $event)">
        <LPropertyRow v-for="field in items" :key="JSON.stringify(field.path)" :label="caption(field.path.at(-1) ?? t('inspector.value'))">
          <LSwitch v-if="field.kind === 'boolean'" :label="field.path.join('.')" hide-label
                   :disabled="stale" :model-value="Boolean(field.value)" @update:model-value="emit('change', field, $event)"/>
          <LNumber v-else-if="numeric(field)" :label="field.path.join('.')" :disabled="stale"
                   :model-value="Number(field.value)" :min="-Number.MAX_SAFE_INTEGER" :max="Number.MAX_SAFE_INTEGER"
                   :step="Number.isInteger(Number(field.value)) ? 1 : .01" @update:model-value="emit('change', field, String($event))"/>
          <LInput v-else :label="field.path.join('.')" :title="String(field.value)" :disabled="stale" :model-value="String(field.value)"
                  @change="change($event, field)" @keydown.enter="($event.target as HTMLInputElement).blur()"
                  @keydown.esc="cancel($event, field)"/>
        </LPropertyRow>
      </LPropertyGroup>
    </template>
  </aside>
</template>

<style scoped>
.file-inspector :deep(.l-property-header) { padding-block: 4px; }
.file-inspector :deep(.l-property-header > span), .file-inspector :deep(.l-property-label) { text-wrap: balance; }
.file-inspector :deep(.l-property-group + .l-property-group) { margin-top: 3px; }
</style>
