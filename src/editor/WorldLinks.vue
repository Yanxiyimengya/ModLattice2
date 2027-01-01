<script setup lang="ts">
import { t } from '../../electron/i18n';
import { computed, ref } from 'vue';
import { LButton, LInput, LPropertyGroup, LPropertyRow } from 'lattice-ui';
import type { Document } from './documents';
import { strictJson } from '../../electron/platforms/bedrock/bedrock';

const props = defineProps<{ doc: Document }>();
const emit = defineEmits<{ edit: [path: (string | number)[], value: unknown] }>();
const id = ref('');
const version = ref('1.0.0');
const links = computed(() => {
  if (!props.doc.revision || !props.doc.model) return;
  try {
    const rows = strictJson(props.doc.model.getValue());
    if (Array.isArray(rows) && rows.every(row => typeof row?.pack_id === 'string' && Array.isArray(row.version))) {
      return rows as { pack_id: string; version: number[] }[];
    }
  } catch { /* Keep malformed association files editable in Monaco. */ }
});
const valid = computed(() => /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(id.value)
  && /^\d{1,5}\.\d{1,5}\.\d{1,5}$/.test(version.value) && !links.value?.some(row => row.pack_id.toLowerCase() === id.value.toLowerCase()));
function add() {
  if (!valid.value || !links.value || props.doc.external) return;
  emit('edit', [links.value.length], { pack_id: id.value, version: version.value.split('.').map(Number) });
  id.value = '';
}
</script>
<template>
  <aside class="inspector semantic">
    <LPropertyGroup :label="doc.path.includes('behavior') ? t('packs.behavior') : t('packs.resources')">
      <template v-if="links">
        <div v-for="(link, i) in links" :key="i" class="link">
          <small>{{ link.pack_id }}<br/>v{{ link.version.join('.') }}</small>
          <LButton icon="unlink" icon-only :label="t('packs.removeLink')" variant="subtle" :disabled="doc.external" @click="emit('edit',[i],undefined)"/>
        </div>
        <form @submit.prevent="add">
          <LPropertyRow :label="t('packs.uuid')"><LInput v-model="id" :label="t('packs.uuid')" placeholder="manifest.header.uuid"/></LPropertyRow>
          <LPropertyRow :label="t('packs.packVersion')"><LInput v-model="version" :label="t('packs.packVersion')"/></LPropertyRow>
          <LButton icon="link" type="submit" :disabled="!valid || doc.external">{{ t('packs.link') }}</LButton>
        </form>
      </template>
      <p v-else class="warning">{{ t('packs.checkLinks') }}</p>
    </LPropertyGroup>
  </aside>
</template>
<style scoped>
form { display: grid; padding: 10px 5px; gap: 12px; }
.link { display: flex; gap: 5px; padding: 7px 5px; align-items: center; justify-content: space-between; border-bottom: 1px solid var(--l-line); }
</style>
