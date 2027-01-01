<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue';
import { LIcon } from 'lattice-ui';
import { PNG } from 'image-size/types/png';
import { JPG } from 'image-size/types/jpg';
import { WEBP } from 'image-size/types/webp';
import { GIF } from 'image-size/types/gif';
import { View } from 'image-size/types/view';
import { projectPath, webAddress } from '../../electron/agent/content';
import { t } from '../../electron/i18n';
import type { Agent } from './useAgent';

// The parent keys this component by source. Changing the URL invalidates
// any thumbnail lookup and any earlier consent to load a remote picture.
const { agent, source, alt } = defineProps<{ agent: Agent; source: string; alt: string }>();
const url = webAddress(source);
const label = computed(() => alt || t('agent.replyImage'));
const image = ref<{ src: string; width: number; height: number }>();
const failed = ref(false), loading = ref(false);
const controller = new AbortController();

function show(src: string) {
  if (src.length > 2_800_000) throw Error();
  const match = /^data:image\/(png|jpeg|webp|gif);base64,([a-z0-9+/]+={0,2})$/i.exec(src);
  if (!match) throw Error();
  const types = { png: PNG, jpeg: JPG, webp: WEBP, gif: GIF };
  const type = types[match[1].toLowerCase() as keyof typeof types];
  const view = View.from(Uint8Array.from(atob(match[2]), c => c.charCodeAt(0)));
  if (!type.validate(view)) throw Error();
  const { width, height } = type.calculate(view);
  if (!(width > 0 && height > 0 && width <= 4096 && height <= 4096 && width * height <= 4194304)) throw Error();
  image.value = { src, width, height };
}

onMounted(async () => {
  if (url) return;
  try {
    if (/^data:/i.test(source)) return show(source);
    const path = decodeURIComponent(source).replace(/^\.\//, '');
    if (!projectPath(path) || !/\.png$/i.test(path)) throw Error();
    loading.value = true;
    const src = await agent.context().thumbnail(path, undefined, controller.signal);
    if (!src) throw Error();
    if (!controller.signal.aborted) show(src);
  } catch {
    failed.value = true;
  } finally {
    loading.value = false;
  }
});
onBeforeUnmount(() => controller.abort());

async function load() {
  if (!url || loading.value) return;
  loading.value = true;
  try {
    const preview = url.protocol === 'https:' && !failed.value;
    const reply = await window.desktop.agent({ type: preview ? 'loadImage' : 'openLink', session: agent.session, url: url.href });
    if (controller.signal.aborted) return;
    if (reply.error) throw Error();
    if (reply.image) show(reply.image);
  } catch {
    failed.value = true;
  } finally {
    loading.value = false;
  }
}
</script>
<template>
  <img v-if="image && !failed" v-bind="image" class="reply-image" loading="lazy" decoding="async"
    :alt="label" :title="label" @error="failed = true" />
  <button v-else-if="url" type="button" class="image-source" :disabled="loading" :title="url.href" @click.stop.prevent="load">
    <LIcon :name="failed ? 'alert' : 'eye'" />
    <span>{{ label }}<small>{{ failed ? t('agent.imageUnavailable') + ' / ' : '' }}{{
      url.protocol === 'https:' && !failed ? t('agent.loadImage') : t('common.open')
    }} / {{ url.host }}</small></span>
  </button>
  <span v-else class="image-note"><LIcon :name="failed ? 'alert' : 'more'" />{{ label }}<template v-if="failed"> / {{ t('agent.imageUnavailable') }}</template></span>
</template>
