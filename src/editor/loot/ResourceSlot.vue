<script setup lang="ts">
import { computed, ref } from 'vue';
import { t } from '../../../electron/i18n';
import { useLoot, type Resource } from './editor';
import ResourceField from '../resources/ResourceField.vue';
import { inventoryProvider } from '../resources/inventory';

const props = defineProps<{ kind: Resource['kind']; label: string; value?: string; grid?:boolean; optional?: boolean; allowCurrent?: boolean;
  accept?: (entry: Resource) => boolean }>();
const emit = defineEmits<{ pick: [id?: string] }>();
const { locked, resource, library, cycle, locate } = useLoot();
const field=ref<InstanceType<typeof ResourceField>>();
function browse(){ field.value?.browse(); }
defineExpose({browse});
const current=computed(()=>props.value ? resource(props.value)?.id??props.value : null);
const allowed=(e:Resource)=> (!props.accept || props.accept(e)) &&
  (!!props.allowCurrent || props.kind!=='loot' || !cycle(e.id));
const provider=computed(()=>{
  const required=props.optional?undefined:t('loot.badValue');
  if (props.accept || (props.kind==='loot' && !props.allowCurrent))
    return inventoryProvider(library.value.candidates,props.kind,allowed,required);
  return {...library.value.inventory[props.kind],validate:(item:unknown)=>item?undefined:required};
});
function reveal(id:string) {
  const path=provider.value.exact(id)?.path;
  if (path) locate(path);
  else browse();
}
</script>
<template>
  <ResourceField ref="field" :grid="grid" :provider="provider" :disabled="locked" :label="label" class="loot-resource"
    :display-name="kind==='loot'&&current&&!provider.exact(current)?current:undefined" :model-value="current" @update:model-value="emit('pick',$event??undefined)" @locate="reveal">
    <template v-if="$slots.default" #input><slot/></template>
  </ResourceField>
</template>
<style scoped>
.loot-resource { --l-control-h:33px; min-width:0; }
.loot-resource :deep(.l-resource[data-over]) { box-shadow: inset 0 0 0 2px var(--l-accent); }
.loot-resource :deep(.l-resource-trigger) { gap:6px; padding-inline:6px; min-width:0; }
</style>
