<script setup lang="ts">
import { t } from '../../electron/i18n';
import { computed, nextTick, ref } from 'vue';
import Thumbnail from './Thumbnail.vue';
import { LTreePicker } from 'lattice-ui';
import type { Roots } from '../../electron/platforms/bedrock/bedrock';
import type { Resource } from '../../electron/api';
const props = defineProps<{ entries: Resource[]; roots: Roots }>();
const emit = defineEmits<{ open: [path: string, pack: boolean] }>();
const opened = ref(false);
const packs = ref(false);
const selected = ref<string | null>(null);
const visible = computed(() => props.entries.filter(e => !e.folder
  && (!packs.value || props.roots.world || [props.roots.bp,props.roots.rp].some(root => root !== undefined && e.path === root + 'manifest.json'))
  && (packs.value ? /(^|\/)manifest\.json$/i : /\.(jsonc?|[cm]?js|ts|mcfunction|molang|txt|md|lang|xml|ya?ml|toml|properties|glsl|hlsl|material)$/i).test(e.path))
  .map(e => ({ id: e.path, label: packs.value?e.path:e.virtualPath??e.path, icon: packs.value ? 'settings' as const : 'code' as const })));
function show(manifests: boolean) { packs.value = manifests; selected.value = null; opened.value = true; }
async function select(path: string) {
  opened.value = false;
  await nextTick();
  emit('open', path, packs.value);
}
defineExpose({ show });
</script>
<template>
  <LTreePicker v-model="opened" v-model:selected="selected" class="native-dialog" :class="{ compact: packs }"
               :style="{ '--file-count': opened ? visible.length : 0 }" :cancel-label="t('common.cancel')" :nodes="opened ? visible : []"
               :title="packs ? t('project.packSettings') : t('commands.native')" :add-label="t('common.open')" @add="select($event.id)">
    <template #icon="{ node }"><Thumbnail :path="node.id" :fallback="node.icon"/></template>
    <template #description="{ node }">
      {{ node?.label || (packs ? t('project.packHint') : t('project.sourceHint')) }}
    </template>
    <template #empty>{{ t('project.noFiles') }}</template>
  </LTreePicker>
</template>
<style scoped>
.native-dialog.compact { width: var(--l-dialog-md); }
/* LTreePicker uses 32px rows. Reserve a few rows even for an empty project. */
.native-dialog :deep(.l-tree) { max-height: max(98px, var(--file-count) * 32px + 2px); }
.native-dialog :deep(.thumbnail) { width: 17px; height: 17px; }
.native-dialog :deep(.l-tree-label) { font: 12px var(--l-mono); }
.native-dialog :deep(.l-tree-picker-description) { overflow-wrap: anywhere; }
</style>
