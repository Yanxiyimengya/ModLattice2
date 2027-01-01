<script setup lang="ts">
import { makeProvider } from './resources/selection';
import ResourceField from './resources/ResourceField.vue';
import { computed, ref, watch } from 'vue';
import { LIcon, LPropertyRow } from 'lattice-ui';
import { t } from '../../electron/i18n';
import { type PreviewOption, previewRef } from './modelPreviews';
import { localReference, type Reference } from './renderer/reference';
import { editorSkin } from './renderer/skin';
import Thumbnail from './Thumbnail.vue';

const props = defineProps<{
  label: string;
  options: PreviewOption[];
  external?: PreviewOption;
  value?: string;
  texture?: boolean;
  importable?: boolean;
}>();
const emit = defineEmits<{ bind: [value: string | null]; locate: [path: string] }>();
const types = computed(() => props.texture ? [t('kind.texture')] : [t('kind.model'), t('kind.item'), t('motion.player')]);
const selection=computed(()=>props.external?.value || props.value || null);
const active=computed(()=>props.external??props.options.find(row=>row.value===props.value));
const modelRef = computed(() => {
  const source = active.value && previewRef(active.value);
  return typeof source === 'object' ? source : undefined;
});
const face = ref('');
watch(() => active.value?.kind, async kind => {
  if (kind !== 'player' || face.value) return;
  const reference: Reference = await localReference();
  const image = reference.wide ?? editorSkin(false);
  const icon = document.createElement('canvas');
  icon.width = icon.height = 8;
  const ctx = icon.getContext('2d')!;
  ctx.drawImage(image,8,8,8,8,0,0,8,8);
  ctx.drawImage(image,40,8,8,8,0,0,8,8);
  face.value = icon.toDataURL();
}, { immediate:true });
const provider = computed(() => makeProvider(props.options.map(row=>({
  id:row.value, name:row.label, kind:row.kind, origin:'project' as const,
  type:row.kind==='player'?types.value[2]:row.kind==='item'?types.value[1]:types.value[0],
  path:row.path, preview:previewRef(row), aliases:row.drop?[row.drop]:[],
  thumbnail:row.kind==='player'?face.value:undefined,
  icon:row.kind==='texture'?'color' as const:'vector3' as const,
}))));
function locate() {
  const path = active.value?.locate ?? active.value?.path;
  if (path) emit('locate',path);
  else if (active.value?.kind==='player') document.querySelector<HTMLElement>('.animation-editor')?.focus();
}
</script>
<template>
  <LPropertyRow :label="label" class="preview-reference">
    <ResourceField grid :import-kind="importable?(texture?'texture':'model'):undefined" :label="label" :data-slot="texture?'preview-texture':'preview-model'" :data-reference="value"
                     :model-value="selection" :display-name="external?.label" :types="types" :provider="provider" @locate="locate"
                     @update:model-value="emit('bind',$event)">
      <template #icon>
        <Thumbnail v-if="active?.path" :path="active.path" :model-ref="modelRef"/>
        <img v-else-if="active?.kind==='player' && face" :src="face" alt="" draggable="false"/>
        <LIcon v-else :name="texture?'color':'vector3'"/>
      </template>
    </ResourceField>
  </LPropertyRow>
</template>
<style scoped>
.preview-reference { margin:0 5px 10px; }
.preview-reference :deep(.l-resource-picker) { --l-control-h:34px; min-width:0; }
.preview-reference :deep(.l-resource[data-over]) {
  background:var(--l-accent-soft);
  box-shadow:inset 0 0 0 2px var(--l-accent);
}
.preview-reference :deep(.l-resource-trigger) { padding-inline:5px 7px; gap:6px; font-size:12px; }
.preview-reference :deep(.thumbnail) { width:25px; height:25px; }
img { width:21px; height:21px; margin:2px; image-rendering:pixelated; }
</style>
