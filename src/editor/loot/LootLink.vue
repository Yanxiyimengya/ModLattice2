<script setup lang="ts">
import { computed, nextTick, ref, watch } from 'vue';
import { LButton, LInput, LPropertyRow } from 'lattice-ui';
import { object } from '../../../electron/platforms/bedrock/bedrock';
import { msg, t } from '../../../electron/i18n';
import { isTablePath } from '../../../electron/platforms/bedrock/loot/references';
import ResourceSlot from './ResourceSlot.vue';
import { useLoot } from './editor';

const props = defineProps<{ kind: 'entity' | 'block'; canCreate?:boolean; data: Record<string, unknown> }>();
const emit = defineEmits<{ change: [keys: string[], value: unknown]; source: []; create: [] }>();
const { locked, resource, open, notify } = useLoot();
const key = 'minecraft:loot';
const binding = computed(() => props.data[key]);
const value = computed(() => {
  const binding = props.data[key];
  const target = props.kind === 'entity' && object(binding) ? binding.table : binding;
  return typeof target==='string' ? target : undefined;
});
const linked = computed(() => value.value && resource(value.value)?.path);
function choose(path?: string) {
  if (props.kind === 'entity' && !path && object(binding.value) && Object.keys(binding.value).some(k => k !== 'table')) {
    return emit('source');
  }
  if (path && (!isTablePath(path) || (props.kind === 'block' && path.length > 256))) return notify(msg('loot.invalidTable'));
  emit('change', props.kind === 'entity' && path ? [key,'table'] : [key], path);
}
const editing=ref(false);
const input=ref<InstanceType<typeof LInput>>();
watch([value,()=>props.data,locked],()=>{editing.value=false;});
function editPath() {
  editing.value=true;
  nextTick(()=>input.value?.focusAndSelect());
}
function manual(event: Event) {
  const input = event.target as HTMLInputElement;
  const path = input.value.trim();
  input.value = value.value ?? '';
  choose(path || undefined);
}
</script>
<template>
  <section class="loot-link" :data-link="kind">
    <template v-if="!binding || typeof value === 'string'">
      <LPropertyRow :label="t('loot.link')">
        <LInput v-if="editing" ref="input" :model-value="value??''" :disabled="locked" :label="t('loot.changePath')"
          :placeholder="t('loot.referenceHint')" @change="manual" @focusout="editing=false"
          @keydown.enter.prevent="($event.target as HTMLInputElement).blur()" @keydown.esc.stop.prevent="editing=false"/>
        <ResourceSlot v-else kind="loot" :label="t('loot.table')" :value="value" allow-current optional @pick="choose"/>
        <template #actions>
          <div class="path">
            <LButton v-if="!value && canCreate" data-new-loot variant="subtle" icon="plus" icon-only
              :disabled="locked" :title="t('loot.newTable')" :label="t('loot.newTable')" @click="emit('create')"/>
            <LButton v-if="linked" variant="subtle" icon="arrowUpRight" icon-only :label="t('common.open')" :title="linked" @click="open(linked)"/>
            <LButton v-if="!editing" data-edit-path variant="subtle" icon="text" icon-only :disabled="locked"
              :label="t('loot.changePath')" :title="t('loot.changePath')" @click="editPath"/>
          </div>
        </template>
      </LPropertyRow>
    </template>
    <LButton v-else icon="code" variant="subtle" @click="emit('source')">{{ t('loot.source') }}</LButton>
  </section>
</template>
<style scoped>
.loot-link { padding:8px 0; display:grid; gap:6px; min-width:0; border-top:1px solid var(--l-line); }
.path { display:flex; gap:3px; min-width:0; }
.loot-link :deep(input) { font:12px var(--l-mono); }
</style>
