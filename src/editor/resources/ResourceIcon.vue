<script setup lang="ts">
import { LIcon } from 'lattice-ui';
import Thumbnail from '../Thumbnail.vue';
import type { Choice } from './selection';
defineProps<{ item?: Partial<Choice>; eager?:boolean }>();
</script>
<template>
  <Thumbnail v-if="item?.preview" :path="typeof item.preview==='string'?item.preview:item.preview.path"
    :model-ref="typeof item.preview==='object'?item.preview:undefined" :block-preview="item.kind==='block'" :fallback="item.icon"/>
  <img v-else-if="item?.thumbnail" class="loot-image" :data-baked-block="item.baked&&item.kind==='block'||undefined" :class="{baked:item.baked}" :src="item.thumbnail" :loading="eager?'eager':'lazy'" decoding="async" draggable="false" alt=""/>
  <LIcon v-else :name="item?.icon ?? (item?.kind==='loot' ? 'link' : item ? 'layers' : 'link')"/>
</template>
<style scoped>
.loot-image { width:21px; height:21px; image-rendering:pixelated; object-fit:contain; flex:none; }
.loot-image.baked { image-rendering:auto; }
</style>
