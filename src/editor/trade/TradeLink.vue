<script setup lang="ts">
import { computed } from 'vue';
import { LButton, LPropertyRow } from 'lattice-ui';
import { t } from '../../../electron/i18n';
import { object } from '../../../electron/platforms/bedrock/bedrock';
import { components, isTradePath } from '../../../electron/platforms/bedrock/trade/references';
import ResourceSlot from '../loot/ResourceSlot.vue';

const props = defineProps<{ data: Record<string,unknown> }>();
const emit = defineEmits<{ change:[keys:string[], value:unknown]; source:[] }>();
const bindings = computed(() => {
  const present = components.filter(key => Object.hasOwn(props.data,key));
  return (present.length ? present : [components[0]]).map(key => {
    const binding = props.data[key];
    const table = object(binding) && typeof binding.table === 'string' ? binding.table : undefined;
    return { key, binding, table };
  });
});
function change(key: string, id?: string) {
  const binding = props.data[key];
  if (!id && object(binding) && Object.keys(binding).some(k => k !== 'table')) return emit('source');
  if (!id || isTradePath(id)) emit('change',id ? [key,'table'] : [key],id);
}
</script>
<template>
  <section v-for="b in bindings" :key="b.key" data-link="trade" :title="b.key">
    <LPropertyRow :label="t('trade.binding')">
      <ResourceSlot v-if="!b.binding || b.table" kind="trade" :label="t('kind.trade')" :value="b.table" optional
                    @pick="change(b.key,$event)"/>
      <LButton v-else variant="subtle" icon="code" @click="emit('source')">{{ t('loot.source') }}</LButton>
    </LPropertyRow>
  </section>
</template>
<style scoped>
section { border-top:1px solid var(--l-line); padding:8px 0; }
</style>
