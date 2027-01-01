<script setup lang="ts">
import { computed } from 'vue';
import ResourceIcon from '../resources/ResourceIcon.vue';
import { inventoryRow } from '../resources/inventory';
import { useLoot } from './editor';
const props = defineProps<{ id: string }>();
const { resource } = useLoot();
const entry = computed(() => {
  const row=resource(props.id);
  return row && inventoryRow(row);
});
</script>
<template><ResourceIcon :item="entry"/></template>
