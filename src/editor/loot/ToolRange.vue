<script setup lang="ts">
import { computed } from 'vue';
import { LNumber, LPropertyRow, LSelect } from 'lattice-ui';
import type { Value } from '../../../electron/composition/tree';
import { object } from '../../../electron/platforms/bedrock/bedrock';
import { t } from '../../../electron/i18n';

const props = defineProps<{ value?: Value; label:string; disabled:boolean }>();
const emit = defineEmits<{ change:[value?:Value] }>();
const modes = computed(() => [
  { value:'any', label:t('loot.any') }, { value:'fixed', label:t('loot.fixed') },
  { value:'min', label:t('loot.atLeast') }, { value:'max', label:t('loot.atMost') }, { value:'range', label:t('loot.range') },
]);
const bounds = computed(() => object(props.value) && !Array.isArray(props.value) ? props.value : {});
const mode = computed(() => {
  if (props.value === undefined) return 'any';
  if (typeof props.value === 'number') return 'fixed';
  if (bounds.value.range_min === undefined) return 'max';
  return bounds.value.range_max === undefined ? 'min' : 'range';
});
const min = computed(() => Number(bounds.value.range_min ?? bounds.value.range_max ?? props.value ?? 1));
const max = computed(() => Number(bounds.value.range_max ?? min.value));
const extra = computed(() => Object.keys(bounds.value).some(k => !['range_min','range_max'].includes(k)));
function choose(next: string) {
  if (next === 'any') emit('change');
  else if (next === 'fixed') emit('change',min.value);
  else if (next === 'min') emit('change',{ range_min:min.value });
  else if (next === 'max') emit('change',{ range_max:max.value });
  else emit('change',{ range_min:min.value, range_max:max.value });
}
</script>
<template>
  <LPropertyRow :label="label">
    <LSelect :label="label" :model-value="mode" :options="modes" :disabled="disabled || extra" @update:model-value="choose"/>
  </LPropertyRow>
  <LPropertyRow v-if="mode==='fixed'" :label="t('loot.value')">
    <LNumber :label="label" :disabled="disabled" :min="0" :max="2147483647" :step="1" :model-value="min" @update:model-value="emit('change',$event)"/>
  </LPropertyRow>
  <LPropertyRow v-if="mode==='min' || mode==='range'" :label="t('loot.min')">
    <LNumber :label="label+' / '+t('loot.min')" :disabled="disabled" :min="0" :max="mode==='range' ? max : 2147483647" :step="1"
             :model-value="min" @update:model-value="emit('change',{...bounds,range_min:$event})"/>
  </LPropertyRow>
  <LPropertyRow v-if="mode==='max' || mode==='range'" :label="t('loot.max')">
    <LNumber :label="label+' / '+t('loot.max')" :disabled="disabled" :min="mode==='range' ? min : 0" :max="2147483647" :step="1"
             :model-value="max" @update:model-value="emit('change',{...bounds,range_max:$event})"/>
  </LPropertyRow>
</template>
