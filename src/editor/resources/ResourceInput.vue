<script setup lang="ts">
import {LInput} from 'lattice-ui';
import ResourceField from './ResourceField.vue';
import type {Selection} from './selection';

defineOptions({inheritAttrs:false});
defineProps<{provider:Selection;label:string;disabled?:boolean;placeholder?:string;resolved?:string;noSubInspector?:boolean}>();
const value=defineModel<string>({required:true});
defineEmits<{locate:[id:string]}>();
</script>
<template>
  <ResourceField :provider="provider" :label="label" :model-value="provider.exact(resolved||value)?.id??null" :disabled="disabled"
    :no-sub-inspector="noSubInspector" @update:model-value="value=$event??''" @locate="$emit('locate',$event)">
    <template #input>
      <LInput v-bind="$attrs" v-model="value" :label="label" :title="value" :disabled="disabled" :placeholder="placeholder"/>
    </template>
  </ResourceField>
</template>
