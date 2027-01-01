<script setup lang="ts">
import { t } from '../../electron/i18n';
import { settings } from './settings';
import Preview from './Preview.vue';

// The standalone player doesn't mount App.vue.
const { theme, accent, font, zoom } = settings;
Object.assign(document.documentElement.dataset, { theme, accent, font });
void window.desktop.setTheme(theme);
void window.desktop.setZoom(zoom);
</script>

<template>
  <header>{{ t('preview.playerTitle') }}</header>
  <Preview session="" resource="" player-only standalone />
</template>

<style scoped>
header {
  app-region: drag;
  height: 36px;
  padding: 0 14px;
  display: flex;
  align-items: center;
  background: var(--chrome);
}
.preview {
  --strip: var(--l-bg);
  --canvas: var(--l-bg);
}
</style>
