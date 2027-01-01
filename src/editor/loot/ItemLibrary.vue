<script setup lang="ts">
import { computed } from 'vue';
import { LInput } from 'lattice-ui';
import { t } from '../../../electron/i18n';
import { beginDrag, resourceType } from '../drag';
import { matcher, sources, type Choice, type Origin } from '../resources/selection';
import ResourceGrid from '../resources/ResourceGrid.vue';
import { useLoot } from './editor';
const { locked, library } = useLoot();
const emit = defineEmits<{ pick:[id:string] }>();
const word = (origin:Origin) => t(`loot.${origin}`);
const search = defineModel<string>({default:''});
const matches = computed(() => {
  const term = search.value.trim().toLowerCase();
  const match = matcher(term);
  const origins = sources.filter(origin => word(origin).toLowerCase().includes(term));
  const {inventory,lookup}=library.value;
  return inventory.item.rows.filter(row=>lookup.get(row.id)===row.entry &&
    (origins.includes(row.origin) || match(row)));
});
function pick(row:Choice,event:MouseEvent|KeyboardEvent) {
  if (event.detail<=1) emit('pick',row.id);
}
</script>
<template>
  <LInput type="search" v-model="search" icon="search" :label="t('loot.itemId')" :placeholder="t('loot.itemId')"/>
  <ResourceGrid layout="list" :size="30" :entries="matches" :reset-key="search" :locked="locked"
    :tile-attrs="row=>({'data-loot-item':row.id})" :label="row=>word(row.origin)+' / '+row.id"
    @choose="pick" @drag="(event,row)=>beginDrag(event,resourceType,row.path || row.id)">
    <template #empty>{{ t('loot.noMatch') }}</template>
  </ResourceGrid>
</template>
