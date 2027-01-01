<script setup lang="ts">
import { computed, nextTick, ref } from 'vue';
import { LIcon, LInput } from 'lattice-ui';
import { t } from '../../electron/i18n';
import { label } from './labels';
import ComposerMenu from './ComposerMenu.vue';
import type { Agent } from './useAgent';
import { profileAvailable } from '../../electron/agent/protocol';
import EffortPicker from './EffortPicker.vue';

const { agent: a, active, disabled } = defineProps<{ agent: Agent; active: boolean; disabled: boolean }>();
const expanded = ref(false), search = ref(''), filter = ref<HTMLDivElement>();
const name = computed(() => a.model?.name || a.model?.model || t('agent.chooseModel'));
const options = computed(() => (a.info?.profiles ?? []).filter(profileAvailable));
const matching = computed(() => {
  const query = search.value.trim().toLowerCase();
  return options.value.filter(p => !query || [p.model, p.name, host(p.endpoint)].join(' ').toLowerCase().includes(query));
});
const host = (address: string) => new URL(address).host;
const intense = computed(() => !!a.effort && ['high','xhigh','max'].includes(a.effort));
const caption = computed(() => label('effort.' + (a.effort ?? 'default')));
const heading = computed(() => t(a.efforts.includes('thinking') ? 'agent.thinkingMode' : 'agent.effort'));
function list() {
  expanded.value = !expanded.value;
  search.value = '';
  if (expanded.value) void nextTick(() => filter.value?.querySelector('input')?.focus());
}
</script>
<template>
  <ComposerMenu data-model :label="t('agent.model')" :disabled="disabled || a.selectingModel" :active="active" :context="a.thread"
      :title="[name, a.model?.endpoint, a.efforts.length ? heading + ' / ' + caption : ''].filter(Boolean).join('\n')"
      @click="expanded = false; search = ''">
    <template #trigger>
      <svg class="model-glyph" viewBox="0 0 20 20" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round">
        <path d="m10 2.5 7 3.8-7 3.8-7-3.8zM3 10l7 3.8 7-3.8M3 13.7l7 3.8 7-3.8"/>
      </svg>
      <span>{{ name }}</span>
      <b v-if="a.efforts.length" :key="a.profile + caption" class="level" :class="{ intense }">{{ caption }}</b>
      <LIcon name="chevronDown" class="trigger-chevron" />
    </template>
    <template #default="{ close }">
      <section v-if="a.efforts.length" class="reasoning">
        <button type="button" data-expand-models :aria-expanded="expanded" :title="a.model?.endpoint" @click="list">
          <svg viewBox="0 0 20 20" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.45" stroke-linejoin="round">
            <path d="m10 2 8 4.4-8 4.4-8-4.4zM2 10l8 4.4 8-4.4M2 13.6l8 4.4 8-4.4"/>
          </svg>
          <span>{{ name }}</span><LIcon :name="expanded ? 'chevronDown' : 'chevronRight'" />
        </button>
        <EffortPicker v-if="!expanded" v-model="a.effort" :levels="a.efforts" />
      </section>
      <template v-if="expanded || !a.efforts.length">
        <div v-if="options.length > 5" ref="filter" class="model-filter">
          <LInput v-model="search" type="search" icon="search" :label="t('agent.searchModels')" :placeholder="t('agent.searchModels')" />
        </div>
        <div v-if="options.length" class="model-list" role="menu" :aria-label="t('agent.model')">
          <button v-for="p in matching" :key="p.id" type="button" role="menuitemradio" :aria-checked="a.profile === p.id"
            :data-action="p.id" :title="p.model + '\n' + p.endpoint" @click="a.selectModel(p.id); close()">
            <span class="choice-copy"><b>{{ p.name || p.model }}</b><small>{{ host(p.endpoint) }}</small></span>
            <LIcon v-if="a.profile === p.id" name="check" />
          </button>
          <small v-if="!matching.length">{{ t('library.noResults') }}</small>
        </div>
        <button type="button" data-action="settings" class="manage" @click="close(); a.settings()">
          <LIcon name="settings" />{{ t('agent.settings') }}
        </button>
      </template>
    </template>
  </ComposerMenu>
</template>
<style scoped>
.model-glyph { width: 13px !important; height: 13px !important; color: var(--l-accent); opacity: .88; }
.level { font-weight: 500; flex: none; color: var(--muted); }
.level.intense { color: transparent; font-weight: 620; }
.ml-agent .reasoning button[data-expand-models] {
  display: flex;
  width: 100%;
  padding: 7px 9px;
  gap: 8px;
  text-align: left;
  font-weight: 580;
}
button[data-expand-models] svg:first-child { color: var(--l-accent); }
button[data-expand-models] svg:last-child { color: var(--muted); transition: transform var(--l-fast) var(--l-ease); }
button[data-expand-models] span { flex: 1; }
button[data-expand-models] span, .model-list :is(b,small) { display: block; overflow: hidden; white-space: nowrap; text-overflow: ellipsis; }
.model-filter { margin: 6px; }
.model-filter :deep(.l-field) { width: 100%; }
.model-list { max-height: min(230px, 35vh); overflow-y: auto; scrollbar-width: thin; overscroll-behavior: contain; }
.model-list > small { padding: 8px; }
.ml-agent .composer-popup .manage { display: flex; gap: 8px; margin-top: 3px; width: 100%; padding: 7px 10px; color: var(--muted); }
@container agent (max-width: 290px) {
  .model-glyph { display: none; }
}
@media (prefers-reduced-motion: no-preference) {
  .level { animation: ml-effort-change .22s ease-out; }
  .model-list { animation: ml-model-list .16s ease-out; }
  @keyframes ml-effort-change { from { transform: translateY(3px) scale(.94); opacity: .3; } }
  @keyframes ml-model-list { from { transform: translateX(-4px); opacity: .5; } }
}
@media (forced-colors: active) {
  .level.intense { color: ButtonText; }
}
</style>
