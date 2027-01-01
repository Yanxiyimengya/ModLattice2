<script setup lang="ts">
import { ref, watch, onBeforeUnmount } from 'vue';
import { LButton } from 'lattice-ui';
import DOMPurify from 'dompurify';
import { t } from '../../electron/i18n';

const props = withDefaults(defineProps<{ text: string; language?: string; pending?: boolean; label?: string }>(), {
  language: '',
  pending: false,
});
const code = ref<HTMLElement>();
const copied = ref<'copied' | 'copyFailed'>();
let timer: number | undefined;
async function copy() {
  try {
    await navigator.clipboard.writeText(props.text);
    copied.value = 'copied';
  } catch {
    copied.value = 'copyFailed';
  }
  window.clearTimeout(timer);
  timer = window.setTimeout(() => copied.value = undefined, 1600);
}
onBeforeUnmount(() => window.clearTimeout(timer));

watch([code, () => props.text, () => props.language, () => props.pending], async ([el, text, language, pending], _, cleanup) => {
  if (!el) return;
  el.textContent = text;
  if (pending || !language || text.length > 16384) return;
  let stale = false;
  cleanup(() => stale = true);
  try {
    const { highlight } = await import('./highlight');
    if (stale) return;
    const html = highlight(text, language);
    if (!html) return;
    const fragment = DOMPurify.sanitize(html, {
      RETURN_DOM_FRAGMENT: true, ALLOWED_TAGS: ['span'], ALLOWED_ATTR: ['class'], ALLOW_DATA_ATTR: false,
    });
    if (fragment?.textContent === text) el.replaceChildren(fragment);
  } catch { /* Unknown grammar or offline chunk failure leaves selectable plain text. */ }
}, { flush: 'post' });
</script>

<template>
  <div class="reply-code">
    <div class="code-bar">
      <span>{{ label || language || t('agent.plainText') }}</span>
      <span role="status">{{ copied ? t(copied === 'copied' ? 'agent.copied' : 'agent.copyFailed') : '' }}</span>
      <LButton variant="subtle" :icon="copied === 'copied' ? 'check' : 'copy'" icon-only
        :title="t('agent.copyCode')" :label="t('agent.copyCode')" @click="copy" />
    </div>
    <pre tabindex="0"><code ref="code">{{ text }}</code></pre>
  </div>
</template>
