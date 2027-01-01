<script setup lang="ts">
import ResourceInput from '../resources/ResourceInput.vue';
import type {nativePicker} from './resources';

defineProps<{label:string;picker:ReturnType<typeof nativePicker>}>();
const value=defineModel<string>({required:true});
</script>

<template>
  <ResourceInput v-model="value" :label="label" :provider="picker.provider"/>
</template>
