<script setup lang="ts">
import { t } from '../../electron/i18n';
import { onBeforeUnmount, onMounted, ref, shallowRef, watch } from 'vue';
import type { DiskFile } from '../../electron/api';
import { usePreviews } from './previews';
const props = defineProps<{ disk: DiskFile; path: string; label: string }>();
const previews = usePreviews();
const box = ref<HTMLElement>();
const edge = ref(0);
const image = shallowRef<{ url: string; key?: string }>();
const failed = ref(false);
const observer = new ResizeObserver(([{ contentRect }]) => {
  const pixels = Math.max(contentRect.width, contentRect.height) * window.devicePixelRatio;
  edge.value = [256, 512, 1024, 2048].find(n => n >= pixels) ?? 4096;
});
onMounted(() => observer.observe(box.value!));
onBeforeUnmount(() => observer.disconnect());

// Small pixel art uses native pixels. A larger image uses the next preview size
// above the physical viewport, but its label always describes the native PNG.
watch([() => props.disk, edge], async ([disk, pixels], old, cleanup) => {
  if (old[0]?.hash !== disk.hash) { image.value = undefined; failed.value = false; }
  const size = disk.dimensions;
  if (!size || Math.max(size.width, size.height) <= (pixels || 256)) {
    image.value = { url: disk.content };
    return;
  }
  if (!pixels) return;
  let stale = false;
  cleanup(() => { stale = true; });
  const next = await previews.preview(props.path, disk, pixels).catch(() => ({ url: disk.content }));
  if (!stale) image.value = next;
}, { immediate: true });
function fallback() {
  if (image.value?.key) image.value = { url: props.disk.content };
  else failed.value = true;
}
</script>

<template>
  <section class="image-preview" :aria-label="t('assets.image')" :data-key="image?.key">
    <div ref="box" class="checker">
      <img v-if="image" :src="image.url" :alt="label" draggable="false" @load="failed = false" @error="fallback"/>
    </div>
    <div class="image-tools">
      <span v-if="failed" class="warning" role="alert">{{ t('assets.decode') }}</span>
      <template v-else>
        <span v-if="disk.dimensions">{{ `${disk.dimensions.width} × ${disk.dimensions.height} px` }}</span>
        <span v-if="disk.bytes" class="bytes">{{ `${(disk.bytes / 1024).toFixed(2)} KiB` }}</span>
      </template>
    </div>
  </section>
</template>

<style scoped>
.image-preview { border: 1px solid var(--l-line); border-radius: var(--l-radius); overflow: hidden; margin-bottom: 8px; }
.checker { height: clamp(100px, min(68cqw, 34cqh), 340px); display: flex; overflow: hidden;
  background: repeating-conic-gradient(var(--l-line) 0 25%, transparent 0 50%) center/20px 20px var(--canvas); }
.checker img { flex: none; width: 92%; height: 92%; margin: auto; object-fit: contain; image-rendering: pixelated; }
.image-tools { display: flex; align-items: center; justify-content: center; gap: 10px; padding: 4px 6px; font: 12px/1.35 var(--l-font); color: var(--l-text-2); font-variant-numeric: tabular-nums; }
.image-tools .bytes { opacity: .82; }
</style>
