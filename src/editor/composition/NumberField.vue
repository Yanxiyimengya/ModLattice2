<script setup lang="ts">
import { computed } from 'vue';
import { LNumber, LSelect, LPropertyRow } from 'lattice-ui';
import { object } from '../../../electron/platforms/bedrock/bedrock';
import { t } from '../../../electron/i18n';
import type { Parameter, Value } from '../../../electron/composition/tree';
const props = defineProps<{ field:Parameter; value?:Value; locked:boolean }>();
const emit = defineEmits<{ change:[value:Value] }>();
const modes = computed(() => [{ value:'fixed', label:t('loot.fixed') }, { value:'range', label:t('loot.range') }]);
const current = () => props.value;
const ranged = () => object(current());
const bound = (field: Parameter, key: 'min' | 'max') => Number((current() as Record<string,Value>)[key] ?? field.min);
function update(v: Value) { emit('change',v); }
function mode(field: Parameter, range: boolean) {
  const n = Number(current() ?? field.min);
  update(range ? { min:n, max:n } : bound(field,'min'));
}
function setBound(field: Parameter, key: 'min'|'max', n: number) {
  const old = current() as Record<string,Value>;
  update({ ...old, [key]: n });
}
</script>
<template>
  <template v-if="field.control==='range'">
    <LPropertyRow :label="field.label">
      <LSelect :options="modes" :label="field.label" :disabled="locked"
               :model-value="ranged() ? 'range' : 'fixed'" @update:model-value="mode(field,$event==='range')"/>
    </LPropertyRow>
    <template v-if="ranged()">
      <LPropertyRow v-for="k in (['min','max'] as const)" :key="k" :label="t(k==='min' ? 'loot.min':'loot.max')">
        <LNumber :label="k" :model-value="bound(field,k)" :step="field.step" :disabled="locked"
                 :min="k==='max' ? bound(field,'min') : field.min" :max="k==='min' ? bound(field,'max') : field.max"
                 @update:model-value="setBound(field,k,$event)"/>
      </LPropertyRow>
    </template>
    <LNumber v-else :label="field.key" :step="field.step" :min="field.min" :max="field.max" :disabled="locked"
             :model-value="Number(current() ?? field.initial)" @update:model-value="update($event)"/>
  </template>
  <LPropertyRow v-else :label="field.label">
    <LNumber :label="field.key" :step="field.step" :min="field.min" :max="field.max"
             :disabled="locked" :model-value="Number(current() ?? field.initial)" @update:model-value="update($event)"/>
  </LPropertyRow>
</template>
