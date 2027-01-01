<script setup lang="ts">
import { t, display, msg, type Text } from '../../electron/i18n';
import { computed, ref } from 'vue';
import { LButton, LDialog, LPropertyGroup, LPropertyRow } from 'lattice-ui';
import { assign, chordOf, commands, conflict, shortcutFor, type Command } from './commands';
import type { SettingSection } from './SettingsWindow.vue';

const props = defineProps<{ group: SettingSection }>();
const rows = computed(() => props.group.fields.map(f => f.id as Command));
const recording = ref<Command>();
const candidate = ref('');
const warning = ref<Text>('');
const rowError = ref<Command>();
function start(id: Command) {
  candidate.value = warning.value = '';
  rowError.value = undefined;
  recording.value = id;
}
function capture(event: KeyboardEvent) {
  if (!recording.value || event.isComposing || event.repeat) return;
  if (event.key === 'Escape' || (event.key === 'Tab' && !event.ctrlKey && !event.altKey)) return;
  if (event.key === 'Enter' && !event.ctrlKey && !event.altKey && candidate.value && !warning.value) {
    event.preventDefault();
    save();
    return;
  }
  const chord = chordOf(event);
  if (!chord) return;
  event.preventDefault();
  event.stopPropagation();
  candidate.value = chord;
  warning.value = event.metaKey ? msg('shortcuts.system') : conflict(recording.value, chord);
}
function save() {
  if (!recording.value || !candidate.value || warning.value) return;
  warning.value = assign(recording.value, candidate.value);
  if (!warning.value) recording.value = undefined;
}
function reset(id: Command) {
  warning.value = assign(id, commands[id].initial);
  rowError.value = warning.value ? id : undefined;
}
</script>

<template>
  <LPropertyGroup :label="group.label" class="shortcut-group">
    <LPropertyRow v-for="id in rows" :key="id" :label="commands[id].label" :data-command="id"
                  :model-value="shortcutFor(id)" :default-value="commands[id].initial" @reset="reset(id)"
                  :error="rowError === id ? display(warning) : undefined">
      <kbd v-if="commands[id].fixed">{{ shortcutFor(id) }}</kbd>
      <LButton v-else class="binding" variant="subtle" :label="t('shortcuts.recordFor', { name: commands[id].label })" @click="start(id)">
        <kbd v-if="shortcutFor(id)">{{ shortcutFor(id) }}</kbd><span v-else>{{ t('shortcuts.unset') }}</span>
      </LButton>
    </LPropertyRow>
  </LPropertyGroup>
  <LDialog v-if="recording" :model-value="true" class="shortcut-recorder" :title="t('shortcuts.record')"
           @update:model-value="recording = undefined" @keydown.capture="capture">
    <strong>{{ commands[recording].label }}</strong>
    <div class="candidate" aria-live="polite">{{ candidate || t('shortcuts.press') }}</div>
    <p v-if="warning" role="alert">{{ display(warning) }}</p>
    <p v-else>{{ t('shortcuts.hint') }}</p>
    <div class="l-dialog-actions">
      <LButton @click="recording = undefined">{{ t('common.cancel') }}</LButton>
      <LButton variant="primary" :disabled="!candidate || !!warning" @click="save">{{ t('common.ok') }}</LButton>
    </div>
  </LDialog>
</template>

<style scoped>
.shortcut-group { --l-property-label-width: clamp(132px, 48%, 260px); }
.binding { justify-content: flex-start; border: 1px solid var(--l-line); width: 100%; color: var(--l-text-3); }
.binding:hover { border-color: var(--l-accent); }
kbd { color: var(--l-text); font: 12px var(--l-mono); }
.candidate { background: var(--l-bg); padding: 16px; margin: 12px 0; color: var(--l-accent); text-align: center; font-size: 16px; }
.shortcut-recorder p { min-height: 44px; }
</style>
