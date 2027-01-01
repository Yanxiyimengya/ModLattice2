<script setup lang="ts">
import {computed} from 'vue';
import {inventoryName} from '../../../electron/platforms/bedrock/blocks/inventoryName';
import {useLoot} from '../loot/editor';
import Thumbnail from '../Thumbnail.vue';
import type {Tiles} from './tiles';
const props=defineProps<{name:string;tiles?:Tiles}>();
const cache=useLoot();
const icon=computed(()=>cache.resource(props.name.startsWith('minecraft:')?'minecraft:'+inventoryName(props.name.slice(10)):props.name));
const baked=computed(()=>icon.value?.baked && icon.value.image);
const image=computed(()=>baked.value || props.tiles?.icons[props.name] || icon.value?.image);
const initials=computed(()=>props.name.split(':').pop()?.split('_').map(k=>k[0]).join('').slice(0,3).toUpperCase());
</script>
<template>
  <Thumbnail v-if="icon?.path" :path="icon.path" block-preview/>
  <template v-else>
    <!-- Keep both nodes when a recycled tile crosses a gap in the local texture pack. -->
    <img v-show="image" :src="image || undefined" :data-baked-block="baked?'':undefined" decoding="async" draggable="false" alt=""/>
    <span v-show="!image" class="fallback" :title="image?undefined:name" :data-short="image?undefined:initials"/>
  </template>
</template>
<style scoped>
.fallback{display:grid;place-items:center;width:100%;height:100%;font-size:11px;color:var(--l-text-2);background:var(--l-surface-2)}
.fallback::before{content:attr(data-short)}
</style>
