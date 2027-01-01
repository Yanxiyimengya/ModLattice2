<script setup lang="ts">
import { onMounted, onBeforeUnmount, ref, computed } from 'vue';
import { LButton, LDialog, LIcon } from 'lattice-ui';
import { t } from '../../electron/i18n';
import { label, toolName } from './labels';
import type { Agent } from './useAgent';
import type { Outcome } from '../../electron/agent/core/protocol';
import type { Dict } from '../../electron/agent/core/data';

const props = defineProps<{ agent: Agent; thread: string; outcome: Outcome; file: Dict }>();
const root = ref<HTMLElement>(), thumbnail = ref(''), full = ref(''), error = ref(''), busy = ref(false);
const saved = ref(false), dialog = ref(false), actual = ref(false);
const fileName = computed(() => String(props.file.name ?? 'file'));
const dimensions = computed(() => props.file.width && props.file.height ? `${props.file.width} × ${props.file.height}` : '');
const size = computed(() => `${Math.max(1, Math.ceil(Number(props.file.bytes) / 1024))} KiB`);
const picture = computed(() => ['available', 'model_unsupported'].includes(String(props.file.previewStatus)));
let observer: IntersectionObserver | undefined, disposed = false;

async function request(action: 'preview' | 'view' | 'save') {
  const result = await window.desktop.agent({
    type: 'mcpMedia', session: props.agent.session, thread: props.thread,
    operation: props.outcome.operation, slot: Number(props.file.slot), action,
  });
  if (result.error) throw Error(label(result.error));
  return result;
}

onMounted(() => {
  if (!picture.value) return;
  observer = new IntersectionObserver(async entries => {
    if (!entries.some(e => e.isIntersecting)) return;
    observer?.disconnect();
    try { const reply = await request('preview'); if (!disposed) thumbnail.value = reply.image ?? ''; }
    catch { error.value = t('agent.imageUnavailable'); }
  }, { rootMargin: '120px' });
  observer.observe(root.value!);
});

onBeforeUnmount(() => { disposed = true; observer?.disconnect(); });

async function act(action: 'view' | 'save' | 'attach') {
  if (busy.value) return;
  busy.value = true; error.value = '';
  try {
    if (action === 'save') { saved.value = !!(await request('save')).text; return; }
    const png = props.file.mimeType === 'image/png';
    const image = action === 'attach' && !png ? thumbnail.value : full.value || (await request('view')).image;
    if (!image || disposed) return;
    if (action === 'view') { actual.value = false; full.value = image; dialog.value = true; return; }
    if (props.agent.thread !== props.thread || props.agent.running) return;
    if (props.agent.attachments.length >= 4) { error.value = t('agent.too_large'); return; }
    props.agent.attachments.push({ name: png ? fileName.value : fileName.value.replace(/\.[^.]+$/, '.png'), image });
  } catch (e) {
    error.value = e instanceof Error ? e.message : t('agent.imageUnavailable');
  } finally {
    busy.value = false;
  }
}
</script>

<template>
  <section ref="root" class="mcp-file" :class="{ visual: picture, compact: !picture }" data-mcp-file :title="fileName">
    <div v-if="thumbnail" class="preview-stage">
      <button type="button" class="preview" data-mcp-view :aria-label="t('agent.image')" @click="act('view')">
        <img :src="thumbnail" :alt="fileName" decoding="async" />
      </button>
    </div>
    <div class="line">
      <LIcon :name="picture ? 'eye' : 'file'" class="file-icon" />
      <span class="name" :title="fileName">{{ fileName }}</span>
      <span v-if="dimensions" class="meta-pill">{{ dimensions }}</span>
      <span class="meta-pill">{{ size }}</span>
      <div class="media-actions">
        <LButton v-if="thumbnail" icon="plus" icon-only variant="subtle" :label="t('agent.attach')" :title="t('agent.attach')"
          data-mcp-attach :disabled="busy || agent.running" @click="act('attach')" />
        <LButton icon-only :icon="saved ? 'check' : 'save'" variant="subtle" :label="t('agent.save')" :title="t('agent.save')"
          data-mcp-download :disabled="busy" @click="act('save')" />
      </div>
    </div>
    <small v-if="error" class="media-note" role="alert">{{ error }}</small>
    <small v-else-if="file.previewStatus === 'model_unsupported'" class="media-note">{{ t('agent.mcpTextOnly') }}</small>
    <small v-else-if="file.previewStatus && !picture" class="media-note">{{ t(file.previewStatus === 'decode_limit' ? 'agent.visualLimit' : 'agent.visualInvalid') }}</small>
    <LDialog v-if="dialog" :model-value="dialog" :title="`${toolName(outcome.call.name)} · ${fileName}`" class="mcp-lightbox"
      @update:model-value="v => { dialog = v; if (!v) full = ''; }">
      <div data-mcp-zoom class="lightbox" :class="{ actual }" @click="actual = !actual">
        <img :alt="fileName" :src="full" />
      </div>
    </LDialog>
  </section>
</template>

<style scoped>
.mcp-file {
  min-width: 0;
  max-width: 100%;
  border: 1px solid var(--l-line);
  border-radius: 8px;
  background: color-mix(in srgb, var(--l-bg) 78%, var(--l-surface));
  overflow: hidden;
  transition: border-color 150ms var(--l-ease), box-shadow 150ms var(--l-ease);
}
.mcp-file:hover {
  border-color: color-mix(in srgb, var(--l-accent) 32%, var(--l-line-strong));
}
.mcp-file.compact {
  padding: 2px 4px;
}
.preview-stage {
  position: relative;
  display: flex;
  justify-content: center;
  padding: 8px;
  background:
    repeating-conic-gradient(
      color-mix(in srgb, var(--l-text) 4.5%, transparent) 0% 25%,
      transparent 0% 50%
    ) 50% / 14px 14px;
  border-bottom: 1px solid var(--l-line);
}
.preview {
  appearance: none;
  border: 0;
  background: transparent;
  padding: 0;
  cursor: zoom-in;
  display: flex;
  align-items: center;
  justify-content: center;
  max-width: 100%;
  border-radius: 5px;
  overflow: hidden;
}
.preview img {
  display: block;
  max-width: 100%;
  max-height: 172px;
  object-fit: contain;
  border-radius: 4px;
  transition: transform 220ms var(--ml-spring, cubic-bezier(0.16, 1, 0.3, 1));
}
.preview:hover img {
  transform: scale(1.03);
}
.line {
  display: flex;
  align-items: center;
  gap: 5px;
  min-width: 0;
  padding: 4px 6px 4px 8px;
}
.mcp-file.compact .line {
  padding: 2px 4px;
}
.file-icon {
  width: 13px;
  height: 13px;
  flex: none;
  color: var(--l-text-2);
  opacity: 0.85;
}
.mcp-file.visual .file-icon {
  color: var(--l-accent);
}
.name {
  min-width: 0;
  flex: 1;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: 11.5px;
  font-weight: 500;
  color: var(--l-text);
}
.meta-pill {
  flex: none;
  font-size: 10.5px;
  font-variant-numeric: tabular-nums;
  font-family: var(--l-mono);
  color: var(--l-text-2);
  background: var(--wash);
  padding: 1px 5px;
  border-radius: 4px;
  white-space: nowrap;
}
.media-actions {
  display: inline-flex;
  align-items: center;
  gap: 2px;
  flex: none;
}
.media-actions :deep(.l-button) {
  --l-control-h: 22px;
}
.media-note {
  display: block;
  padding: 0 8px 5px;
  font-size: 11px;
  color: var(--l-text-2);
}
[role='alert'] {
  color: var(--l-danger);
  overflow-wrap: anywhere;
}
:global(dialog.mcp-lightbox) {
  width: min(clamp(540px, 68vw, 1280px), calc(100vw - var(--l-dialog-margin) * 2));
}
.lightbox {
  display: grid;
  overflow: auto;
  max-height: 72vh;
  cursor: zoom-in;
  border-radius: 6px;
  background:
    repeating-conic-gradient(
      color-mix(in srgb, var(--l-text) 6%, transparent) 0% 25%,
      transparent 0% 50%
    ) 50% / 18px 18px;
}
.lightbox img {
  display: block;
  width: 100%;
  height: 68vh;
  margin: auto;
  object-fit: contain;
}
.lightbox.actual {
  cursor: zoom-out;
}
.lightbox.actual img {
  width: auto;
  height: auto;
  max-width: none;
  max-height: none;
}
@media (prefers-reduced-motion: reduce) {
  .mcp-file, .preview img { transition: none !important; }
}
</style>
