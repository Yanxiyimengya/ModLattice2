<script setup lang="ts">
import { computed } from 'vue';
import { LIcon } from 'lattice-ui';
import { useLoot } from '../loot/editor';

const props = defineProps<{id:string}>();
const { external, resource } = useLoot();
const image = computed(() => {
  const icons = external.value?.potionIcons;
  const id = props.id.toLowerCase();
  return icons?.[id || 'empty'] ?? (id ? resource(id)?.image : undefined) ?? resource('minecraft:glass_bottle')?.image;
});
</script>

<template>
  <img v-if="image" :src="image" class="bottle" :class="{ghost:!id}" alt="" draggable="false"/>
  <LIcon v-else name="layers" class="bottle ghost" aria-hidden="true"/>
</template>

<style scoped>
.bottle { display:block; width:78%; height:78%; object-fit:contain; image-rendering:pixelated; flex:none; }
.ghost { filter:grayscale(1) brightness(1.55); opacity:.75; }
</style>
