<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { LIcon, type IconName } from 'lattice-ui';
import type { ModelRef } from './iconSources';
import { usePreviews } from './previews';
import { icons } from './libraryTree';

const props = defineProps<{ path: string; modelRef?: ModelRef; fallback?: IconName; preheat?: boolean; blockPreview?: boolean }>();
const cache = usePreviews();
const element = ref<HTMLElement>();
const resource = computed(() => cache.describe(props.modelRef ?? props.path, props.blockPreview));
const thumb = ref<Awaited<ReturnType<typeof cache.thumbnail>>>(cache.peek(resource.value?.stamp));
const fallback = computed(() => props.fallback ?? (resource.value ? icons[resource.value.identity.kind] : 'color'));
// A memory hit paints on the first frame and needs no layout observation.
// Listen only while a row is waiting, including during an explicit recheck.
watch([element, () => props.path, () => resource.value?.stamp, cache.refreshId], ([el, path, stamp, refresh], old, cleanup) => {
  if (!el) return;
  const recheck = old[3] !== refresh && old[1] === path;
  if (!stamp || old[1] !== path || (!recheck && old[2] !== stamp)) thumb.value = cache.peek(stamp);
  if (!stamp || (!recheck && thumb.value)) return;
  let controller: AbortController | undefined;
  const stop = cache.observe(el, async show => {
    controller?.abort();
    // LTree also mounts a small overscan. Pickers wait for intersection.
    if (!show && !props.preheat) return;
    controller = new AbortController();
    const { signal } = controller;
    const result = await cache.thumbnail(props.modelRef ?? path, signal, !show, props.blockPreview);
    if (signal.aborted) return;
    thumb.value = result;
    if (result) stop();
  });
  cleanup(() => { controller?.abort(); stop(); });
});
</script>
<template>
  <span ref="element" class="thumbnail" :data-key="thumb?.key">
    <img v-if="thumb" :src="thumb.url" draggable="false" alt=""/>
    <LIcon v-else :name="fallback"/>
  </span>
</template>
<style scoped>
.thumbnail { display: inline-grid; width: 23px; height: 23px; place-items: center; flex: none; pointer-events: none; }
.thumbnail img { width: 100%; height: 100%; object-fit: contain; image-rendering: pixelated; }
.thumbnail[data-key$=".preview"] img { image-rendering: auto; }
.thumbnail .l-icon { width: 15px; height: 15px; }
</style>
