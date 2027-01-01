<script setup lang="ts">
import { ref, watch } from 'vue';

const props = defineProps<{ tex: string; display: boolean }>();
const root = ref<HTMLElement>();
watch([root, () => props.tex, () => props.display], async ([el, tex, display], _, cleanup) => {
  if (!el) return;
  el.textContent = tex;
  if (!tex || tex.length > 2048) return;
  let stale = false;
  cleanup(() => stale = true);
  try {
    const [{ default: katex }] = await Promise.all([import('katex'), import('katex/dist/katex.min.css')]);
    if (stale) return;
    katex.render(tex, el, {
      displayMode: display, trust: false, throwOnError: true, strict: 'ignore',
      maxExpand: 300, maxSize: 10, macros: {},
    });
  } catch {
    if (!stale) el.textContent = tex;
  }
}, { flush: 'post' });
</script>
<template>
  <span ref="root" :class="display ? 'reply-equation' : 'reply-math'" :title="tex" />
</template>
