<script setup lang="ts">
import { computed } from 'vue';
import { LButton, LPropertyGroup, LPropertyRow, LSelect, LSwitch } from 'lattice-ui';
import type { SpeechRequest, SpeechStatus } from '../../electron/agent/protocol';
import { t } from '../../electron/i18n';

const { status: s, busy } = defineProps<{ status: SpeechStatus; busy: boolean }>();
const emit = defineEmits<{ request: [request: SpeechRequest] }>();
const options = computed(() => [
  { value: 'sense', label: t('speech.sense') },
  { value: 'zip', label: t('speech.zip') },
] as const);
const downloading = computed(() => s.phase === 'downloading' || s.phase === 'verifying');
const state = computed(() => {
  if (s.phase !== 'idle') return t(`speech.${s.phase}`);
  if (s.ready) return t('speech.ready');
  return t(s.installed ? 'speech.installed' : 'speech.absent');
});
function change(action: 'install' | 'uninstall' | 'cancel') {
  emit('request', { type: 'speech', action, engine: s.engine });
}
</script>

<template>
  <LPropertyGroup data-speech :label="t('speech.title')">
    <LPropertyRow :label="t('speech.enable')">
      <LSwitch data-speech-enable hide-label :label="t('speech.enable')" :model-value="s.enabled"
        :disabled="!s.supported || busy || s.phase === 'checking'"
        @update:model-value="enabled => emit('request', { type: 'speech', action: 'enable', enabled })"/>
    </LPropertyRow>
    <div v-if="!s.supported" role="status">{{ t('agent.micUnavailable') }}</div>
    <template v-else>
      <LPropertyRow :label="t('speech.model')">
        <LSelect data-speech-model :label="t('speech.model')" :options="options" :model-value="s.engine"
          :disabled="busy || s.phase !== 'idle'"
          @update:model-value="engine => emit('request', { type: 'speech', action: 'select', engine })"/>
      </LPropertyRow>
      <div class="install">
        <div class="summary">
          <div role="status" :data-phase="s.phase">{{ state }}</div>
          <progress v-if="downloading" :aria-label="state" :value="s.received" :max="s.downloadBytes"/>
        </div>
        <LButton v-if="downloading" data-speech-cancel :disabled="busy" @click="change('cancel')">{{ t('common.cancel') }}</LButton>
        <template v-else-if="s.phase === 'idle'">
          <LButton v-if="s.present" data-speech-remove :disabled="busy" @click="change('uninstall')">{{ t('speech.uninstall') }}</LButton>
          <LButton v-if="!s.installed" data-speech-install variant="primary" :disabled="busy" @click="change('install')">
            {{ t(s.issue ? 'speech.retry' : 'speech.install') }}
          </LButton>
        </template>
      </div>
      <div v-if="s.issue" role="alert">{{ t(`speech.${s.issue}`) }}</div>
    </template>
  </LPropertyGroup>
</template>

<style scoped>
.install { display: flex; align-items: center; gap: 5px 12px; flex-wrap: wrap; }
.summary { flex: 1 1 190px; font-variant-numeric: tabular-nums; line-height: 1.55; }
progress { display: block; width: 100%; height: 6px; margin-top: 6px; accent-color: var(--l-accent); }
</style>
