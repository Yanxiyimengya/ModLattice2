<script setup lang="ts">
import { computed, ref } from 'vue';
import { LButton, LInput } from 'lattice-ui';
import { t } from '../../electron/i18n';
import ResourceField from './resources/ResourceField.vue';
import { validManualId } from './resources/itemChoices';
import { useLoot } from './loot/editor';
import type { Selection } from './resources/selection';
import type { Target } from '../../electron/platforms/bedrock/compatibility/target';
import type { Entry } from '../../electron/platforms/bedrock/bedrock';
import type { ItemRef } from '../../electron/platforms/bedrock/items/references';

const props=defineProps<{value:string|null;label:string;disabled?:boolean;removable:boolean;kind:ItemRef;resources:Entry[];target:Target}>();
const emit=defineEmits<{change:[value:string];clear:[];locate:[path:string]}>();
const text=ref(false);
const { choices,external,notify }=useLoot();
const provider=computed<Selection>(()=>({
  ...choices.value(props.kind,props.target),
  validate:item=>!item&&!props.removable?t('components.required'):undefined,
}));
function locate(id:string) {
  const path=provider.value.exact(id)?.path;
  if (path) emit('locate',path);
}
function select(value:string|null) {
  if (props.disabled) return;
  if (value) emit('change',value);
  else if (props.removable) emit('clear');
}
function change(event:Event) {
  const input=event.target as HTMLInputElement;
  const value=input.value.trim();
  if (!value && !props.removable) input.value=props.value??'';
  else if (value && !validManualId(value,props.kind,props.target,provider.value,props.resources,external.value)) {
    input.value=props.value??'';
    notify(t('loot.badValue'));
  } else select(value);
}
</script>
<template>
  <div class="native-reference">
    <LInput v-if="text" :model-value="value??''" :label="label" :disabled="disabled" @change="change" @keydown.enter="($event.target as HTMLInputElement).blur()"/>
    <ResourceField v-else :label="label" :model-value="value" :disabled="disabled" :provider="provider" :title="value??undefined"
      @update:model-value="select" @locate="locate"/>
    <LButton variant="subtle" :icon="text?'search':'text'" icon-only :disabled="disabled"
      :label="text?t('components.reference'):t('components.useString')" @click="text=!text"/>
  </div>
</template>
<style scoped>
.native-reference { display:grid; grid-template-columns:minmax(0,1fr) auto; min-width:0; width:100%; gap:2px; }
.native-reference :deep(.l-resource-trigger) { padding-inline:3px }
</style>
