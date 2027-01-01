<script setup lang="ts">
import { computed } from 'vue';
import { LButton, LNumber, LSelect, LSlider, LTooltip } from 'lattice-ui';
import { t } from '../../../electron/i18n';
import type { Playback } from './playback';

const { player } = defineProps<{ player: Playback }>();
const { state, lightBackdrop, action, scrub } = player;
const buttons = ['restart','play','stop','step','loop'] as const;
const paths = {
  restart: 'M4 5v14 M20 5 7 12l13 7Z',
  play: 'M6 4v16l13-8Z',
  pause: 'M6 5h4v14H6z M14 5h4v14h-4z',
  stop: 'M5 5h14v14H5z',
  step: 'M20 5v14 M4 5v14l12-7Z',
  loop: 'M3 11V9a4 4 0 0 1 4-4h12m-3-3 3 3-3 3 M21 13v2a4 4 0 0 1-4 4H5m3 3-3-3 3-3',
};
const controls = computed(() => buttons.map(id => {
  const icon = id === 'play' && state.playing ? 'pause' : id;
  return { id, icon, label: t(`particlePreview.${icon}`), path: paths[icon] };
}));
const rates = ['0.1','0.25','0.5','1','1.5','2'].map(value => ({ value, label: value + '×' }));
const durations = computed(() => ['1','3','5','10','15','30','60'].map(value => ({
  value, label: t('particlePreview.seconds', { time: value }),
})));
</script>

<template>
  <div class="particle-playback" role="group" :aria-label="t('particlePreview.preview')"
       :data-frame="state.frame" :data-playing="state.playing" :data-alive="state.count" :data-seeking="state.busy">
    <div class="time">
      <output>{{ t('particlePreview.seconds', { time: (state.frame / 60).toFixed(2) }) }}</output>
      <LSlider class="scrub" :model-value="state.frame" :min="0" :max="Number(state.duration) * 60" :step="1"
               :label="t('particlePreview.seek')" :show-value="false" @update:model-value="scrub"/>
      <LTooltip :text="t('particlePreview.duration')">
        <LSelect v-model="state.duration" :label="t('particlePreview.duration')" :options="durations" data-control="duration"/>
      </LTooltip>
    </div>
    <div class="controls">
      <div class="transport">
        <LTooltip v-for="b in controls" :key="b.id" :text="b.label">
          <LButton class="l-button--icon" variant="subtle" :label="b.label" :data-action="b.id"
                   :aria-pressed="b.id === 'loop' ? state.loop : undefined" @click="action(b.id)">
            <svg viewBox="0 0 24 24" aria-hidden="true" :fill="b.icon === 'loop' ? 'none' : 'currentColor'"
                 stroke="currentColor" stroke-width="1.7" stroke-linejoin="round" stroke-linecap="round">
              <path :d="b.path"/>
            </svg>
          </LButton>
        </LTooltip>
      </div>
      <LTooltip :text="t('particlePreview.rate')">
        <LSelect v-model="state.speed" :label="t('particlePreview.rate')" :options="rates" data-control="speed"/>
      </LTooltip>
      <LTooltip class="seed" :text="t('particlePreview.seed')">
        <span class="hash">#</span>
        <LNumber v-model="state.seed" data-control="seed" :min="0" :max="999999" :step="1" :label="t('particlePreview.seed')"/>
      </LTooltip>
      <LTooltip class="background" :text="t('particlePreview.background')">
        <LButton icon-only variant="subtle" :icon="lightBackdrop ? 'moon' : 'sun'" :label="t('particlePreview.background')"
                 :aria-pressed="state.contrast" @click="state.contrast = !state.contrast"/>
      </LTooltip>
      <LTooltip class="alive" :text="t('particlePreview.tooltip')">
        <span>{{ state.busy ? t('particlePreview.busy') : t('particlePreview.count', { count: state.count }) }}</span>
      </LTooltip>
    </div>
  </div>
</template>

<style scoped>
.particle-playback {
  background: var(--strip);
  border-top: 1px solid var(--l-line);
  color: var(--l-text-2);
  font-size: 12px;
  font-variant-numeric: tabular-nums;
  padding: 5px 10px 7px;
  display: grid;
  gap: 4px;
  --l-control-h: 27px;
}
.time,.controls,.transport,.seed { display: flex; align-items: center; gap: 7px; min-width: 0; }
.time output { font: 12px var(--l-mono); min-width: 64px; text-align: center; white-space: nowrap; }
.scrub { flex: 1; min-width: 0; }
.controls { flex-wrap: wrap; gap: 4px 8px; }
.transport { gap: 2px; }
.transport .l-button { width: 30px; }
svg { width: 16px; height: 16px; }
[aria-pressed=true], [data-action=play] { color: var(--l-accent); background: var(--l-accent-soft); }
[data-control=duration] { width: 86px; white-space: nowrap; }
[data-control=speed] { width: 75px; }
[data-control=seed] { width: 118px; }
.hash { font: 14px var(--l-mono); }
.seed { gap: 4px; }
.alive { margin-inline-start: auto; white-space: nowrap; }
@container (max-width: 535px) {
  .controls { gap: 3px; }
  .seed > .hash { display: none; }
  .particle-playback { padding: 4px 5px; }
  .transport .l-button { width: 26px; }
  [data-control=seed] { width: 80px; }
  [data-control=seed] :deep(button) { display: none; }
  [data-control=seed] :deep(input) { padding-inline: 4px; }
}
@container (max-width: 420px) {
  .controls { justify-content: center; }
  .alive { margin-inline-start: 6px; }
}
</style>
