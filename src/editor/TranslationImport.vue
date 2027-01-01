<script setup lang="ts">
import { computed, ref, shallowRef } from 'vue';
import { LButton, LCheckbox, LDialog, LIcon } from 'lattice-ui';
import { diagnostic, display, failure, t, type Text } from '../../electron/i18n';
import { csvLimitMiB, parseTranslations, type TranslationCsv } from '../../electron/platforms/bedrock/translationCsv';
import {localeTag} from '../../electron/kernel/localization';

const props = defineProps<{
  locales: string[];
  projectLocales: string[];
  keys: string[];
  value: (key: string, locale: string) => string;
}>();
const emit = defineEmits<{ cancel: []; merge: [data: TranslationCsv] }>();
const picker = ref<HTMLInputElement>();
const busy = ref(false);
const error = ref<Text>('');
const fileName = ref('');
const parsed = shallowRef<TranslationCsv>();
const overwrite = ref(false);
async function readFile() {
  const file = picker.value?.files?.[0];
  if (!file) return;
  picker.value!.value = '';
  fileName.value = file.name;
  parsed.value = undefined;
  overwrite.value = false;
  error.value = '';
  busy.value = true;
  try {
    if (!/\.csv$/i.test(file.name)) throw failure('localization.csvInvalid');
    if (file.size > csvLimitMiB * 1024 * 1024) throw failure('errors.fileLimit', { limit: csvLimitMiB });
    const native=parseTranslations(await file.arrayBuffer(),props.projectLocales.map(l=>l.replace('-','_')));
    const data:TranslationCsv={keys:native.keys,locales:native.locales.map(l=>localeTag(l)!),
      cells:native.cells.map(c=>({...c,locale:localeTag(c.locale)!}))};
    if (new Set([...props.locales, ...data.locales]).size > 100) throw failure('localization.csvCap');
    parsed.value = data;
  } catch (e) { error.value = diagnostic(e); }
  finally { busy.value = false; }
}
const preview = computed(() => {
  const data = parsed.value;
  if (!data) return;
  const existing = new Set(props.keys);
  const keys = data.keys.filter(key => !existing.has(key));
  const locales = data.locales.filter(l => !props.locales.includes(l));
  const filled: TranslationCsv['cells'] = [];
  const replaced: TranslationCsv['cells'] = [];
  const populated = new Set<string>();
  for (const cell of data.cells) {
    populated.add(cell.key);
    const before = props.value(cell.key, cell.locale);
    if (before !== cell.value) (before.trim() ? replaced : filled).push(cell);
  }
  // Give a brand new all-blank row a native key without blanking an existing value.
  const empty = keys.filter(key => !populated.has(key)).map(key => ({ key, locale: data.locales[0], value: '' }));
  return { keys, locales, filled, replaced, empty };
});
const canMerge = computed(() => {
  const p = preview.value;
  return !!p && !!(p.locales.length || p.keys.length || p.filled.length || (overwrite.value && p.replaced.length));
});
function merge() {
  const p = preview.value;
  if (!p || !canMerge.value) return;
  emit('merge', { locales: p.locales, keys: p.keys,
    cells: [...p.filled, ...p.empty, ...(overwrite.value ? p.replaced : [])] });
}
</script>

<template>
  <LDialog :model-value="true" class="csv-dialog" :title="t('localization.csv')" :close-on-backdrop="false"
           @update:model-value="emit('cancel')">
    <p>{{ t('localization.csvFormat') }}</p>
    <pre>{{ t('localization.csvExample') }}</pre>
    <div class="file">
      <input ref="picker" type="file" hidden accept=".csv,text/csv" @change="readFile"/>
      <LButton icon="folder" :disabled="busy" @click="picker?.click()">{{ t('localization.csvPick') }}</LButton>
      <span>{{ fileName }}</span>
    </div>
    <p v-if="error" role="alert">{{ display(error) }}</p>
    <div v-if="preview && parsed" class="preview" role="status">
      <strong>{{ parsed.locales.join(', ') }}</strong>
      <p>{{ t('localization.csvSummary', { total: parsed.keys.length, added: preview.keys.length, filled: preview.filled.length }) }}</p>
      <p v-if="preview.locales.length">{{ t('localization.csvNew', { languages: preview.locales.join(t('common.listSeparator')) }) }}</p>
      <LCheckbox v-if="preview.replaced.length" v-model="overwrite"
                 :label="t('localization.csvReplace', { count: preview.replaced.length })"/>
      <p v-else-if="!canMerge">{{ t('localization.csvSame') }}</p>
    </div>
    <p class="hint"><LIcon name="info"/>{{ t('localization.csvHint') }}</p>
    <div class="l-dialog-actions">
      <LButton @click="emit('cancel')">{{ t('common.cancel') }}</LButton>
      <LButton variant="primary" icon="check" :disabled="!canMerge" @click="merge">{{ t('common.import') }}</LButton>
    </div>
  </LDialog>
</template>

<style scoped>
.csv-dialog { width: var(--l-dialog-md); font-size: 13px; overflow-wrap: anywhere; }
.csv-dialog :deep(.l-dialog-body) { display: grid; gap: 12px; }
pre, .preview { background: var(--l-bg); padding: 10px 12px; border-radius: var(--l-radius); }
pre { user-select: text; white-space: pre-wrap; font: 12px/1.7 var(--l-mono); }
.preview { display: grid; gap: 7px; }
.file, .hint { display: flex; align-items: center; gap: 9px; }
.file span { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.hint { color: var(--l-text-2); }
[role=alert] { color: var(--l-danger); }
.csv-dialog :deep(.l-icon) { width: 19px; height: 19px; flex: none; }
</style>
