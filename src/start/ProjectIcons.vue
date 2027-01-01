<script setup lang="ts">
import { t } from '../../electron/i18n';
import { nextTick, onMounted, ref } from 'vue';
import { LButton, LGridContainer } from 'lattice-ui';
import { presets, type Project, type ProjectKind } from './projects';
import ProjectIcon from './ProjectIcon.vue';
import StartIcon from './StartIcon.vue';

defineProps<{ draft: Project; grouped?: boolean }>();
const emit = defineEmits<{ choose: [kind: ProjectKind]; import: [file: File] }>();
const fileInput = ref<HTMLInputElement>();
const region = ref<HTMLElement>();
function pick() {
  const file = fileInput.value?.files?.[0];
  if (file) emit('import', file);
  fileInput.value!.value = '';
}
onMounted(async () => {
  await nextTick();
  const grid = region.value?.querySelector<HTMLElement>('.presets');
  const selected = grid?.querySelector<HTMLElement>('[aria-pressed=true]');
  if (grid && selected) grid.scrollTop = selected.offsetTop + selected.offsetHeight - grid.clientHeight;
});
</script>

<template>
  <section ref="region" :aria-label="t('project.icon')">
    <div class="icon-header">
      {{ grouped ? t('project.presets') : t('project.icon') }}
      <LButton variant="subtle" @click="fileInput?.click()"><StartIcon name="image"/>{{ t('project.chooseIcon') }}</LButton>
      <input ref="fileInput" type="file" accept="image/png,image/jpeg,image/webp" hidden @change="pick"/>
    </div>
    <LGridContainer class="presets" :columns="7" :gap="4" :animated="false">
      <LButton v-for="kind in presets" :key="kind" variant="subtle" :label="t(`icons.${kind}`)"
              :aria-pressed="!draft.image && draft.kind === kind" @click="emit('choose', kind)">
        <ProjectIcon :kind="kind"/>
      </LButton>
    </LGridContainer>
  </section>
</template>

<style scoped>
.icon-header { display: flex; align-items: center; justify-content: space-between; margin-bottom: 6px; }
.icon-header .l-button { padding-inline: 6px; }
.icon-header svg { width: 15px; }
.presets {
  --icon-size: min(42px, 9vw);
  --row-height: 56px;
  --rows: 3;
  grid-auto-rows: var(--row-height);
  max-height: calc((var(--row-height) + 4px) * var(--rows) - 4px);
  overflow-y: auto;
  scrollbar-gutter: stable;
  scrollbar-color: var(--l-text-3) transparent;
  padding-right: 6px;
}
.presets button { min-width: 0; padding: 0; border-radius: 5px; display: grid; place-items: center; }
.presets button:hover { background: var(--l-hover); }
.presets button[aria-pressed="true"] { background: var(--l-accent-soft); box-shadow: inset 0 0 0 1.5px var(--l-accent); }
@media (max-height: 600px) {
  .presets { --rows: 2; --row-height: 46px; --icon-size: min(36px, 9vw); }
}
@media (max-width: 670px) {
  .presets { --icon-size: min(32px, 6vw); }
}
</style>
