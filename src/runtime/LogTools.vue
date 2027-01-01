<script setup lang="ts">
import { computed, ref } from 'vue';
import { LButton, LDialog, LInput, LSelect, LTooltip } from 'lattice-ui';
import { display, t } from '../../electron/i18n';
import type { RunState } from '../../electron/runtime/protocol';
import type { LogView } from '../editor/logView';
import { targetLabel } from './targets';

const props = defineProps<{ view: LogView; status: string; run?: RunState; runs: RunState[]; latest: boolean }>();
defineEmits<{ latest: []; clearLogs: []; save: [id: string] }>();
const sources = computed(() => [
  { value: '', label: t('runtime.all') },
  ...props.run ? [{ value: 'game', label: t('runtime.thisRun') + ' / ' + props.run.id.slice(0, 5) }] : [],
  { value: 'editor', label: t('runtime.editor') },
  ...props.view.follow ? props.runs.filter(r => r.id !== props.run?.id).map(r => ({
    value: 'run:' + r.id, label: [new Date(r.started).toTimeString().slice(0, 8), r.id.slice(0, 5),
      r.info ? display(r.info.name) : r.target].join(', '),
  })) : [],
]);
const historical = computed(() => props.view.filters.origin.startsWith('run:'));
const id = computed(() => historical.value ? props.view.filters.origin.slice(4) : props.run?.id);
const sourceTitle = computed(() => {
  const info = props.runs.find(run => run.id === id.value)?.info;
  return info && props.view.filters.origin !== 'editor' ? targetLabel(info) : undefined;
});
const diagnosing = ref(false);
const session = computed(()=>historical.value ? props.runs.find(item=>item.id===id.value) : props.run);
const probe = computed(()=>session.value?.probe);
const hint = computed(()=>{
  const p=probe.value;
  if (!p) return '';
  if (p.error) return t('runtime.logReadHint');
  if (p.enabled===false) return t('runtime.logSetting');
  if (p.records) return '';
  if (p.activity==='outdated') return t('runtime.logOutdated');
  if (p.activity==='bytes') return t('runtime.logBytes');
  return p.enabled===undefined ? t('runtime.logSetting') : t('runtime.logIdle');
});
const levels = computed(() => [
  { value: '', label: t('runtime.levels') }, { value: 'error', label: t('workbench.error') },
  { value: 'warning', label: t('workbench.warning') }, { value: 'info', label: t('workbench.info') },
  { value: 'verbose', label: t('runtime.verbose') },
]);
</script>
<template>
  <div class="log-tools" @keydown.stop>
    <div class="log-filters">
      <LInput v-model="view.filters.query" :label="t('runtime.search')" :placeholder="t('common.search')"/>
      <LSelect v-model="view.filters.origin" :label="t('runtime.history')" :options="sources" :title="sourceTitle"/>
      <LSelect v-model="view.filters.level" :label="t('runtime.levels')" :options="levels"/>
      <span class="status" :title="historical ? undefined : run?.file">{{ historical ? '' : status }}</span>
      <LTooltip v-if="view.follow" :text="t('workbench.clearLogs')">
        <LButton icon="trash" icon-only variant="subtle" :label="t('workbench.clearLogs')" @click="$emit('clearLogs')"/>
      </LTooltip>
      <LTooltip v-if="view.follow" :text="t('runtime.saveLog') + (id ? ' / ' + id.slice(0, 5) : '')">
        <LButton class="save-log" icon="save" icon-only variant="subtle" :label="t('runtime.saveLog')"
                 :disabled="view.filters.origin === 'editor' || !runs.some(run => run.id === id)" @click="id && $emit('save', id)"/>
      </LTooltip>
      <LTooltip v-if="probe" :text="t('runtime.inspectLog')">
        <LButton data-log-probe icon="info" icon-only variant="subtle" :label="t('runtime.inspectLog')" @click="diagnosing=true"/>
      </LTooltip>
      <LTooltip v-if="latest && !historical" :text="t('runtime.latest')">
        <LButton icon="file" icon-only variant="subtle" :label="t('runtime.latest')" @click="$emit('latest')"/>
      </LTooltip>
    </div>
  </div>
  <LDialog v-if="diagnosing && probe && session" v-model="diagnosing" class="log-probe" :title="t('runtime.inspectLog')">
    <div class="evidence">
      <strong>{{ probe.records ? t('runtime.logCaptured',{count:probe.records}) : t('runtime.logUnverified') }}</strong>
      <span>{{ session.info && targetLabel(session.info) }} / {{ new Date(session.started).toLocaleString() }}</span>
      <span>{{ t(probe.enabled===undefined?'runtime.logUnknown':probe.enabled?'runtime.logEnabled':'runtime.disabled') }}</span>
      <code>{{ probe.folder }}</code>
      <span v-if="probe.directory===false">{{ t('runtime.missingLog') }}</span>
      <template v-if="probe.latest && probe.modified">
        <code>{{ probe.latest.split(/[\\/]/).at(-1) }} / {{ new Date(probe.modified).toLocaleString() }}</code>
        <span v-if="probe.modified<session.started">{{ t('runtime.logOlder') }}</span>
      </template>
      <span v-if="probe.activity==='empty' && !probe.records">{{ t('runtime.empty') }}</span>
      <span v-if="probe.error" role="alert">{{ t('runtime.logError',{reason:probe.error}) }}</span>
      <p v-if="hint">{{ hint }}</p>
    </div>
  </LDialog>
</template>
<style scoped>
.log-probe { width: var(--l-dialog-md); }
.evidence { display:grid; gap:7px; font-size:13px; line-height:1.5; user-select:text; overflow-wrap:anywhere; }
.evidence code { color:var(--l-text-2); font:12px var(--l-mono); }
.evidence p { margin:3px 0 0; }
.log-tools { container: console / inline-size; flex: none; }
.log-filters { display: grid; gap: 5px; align-items: center; grid-template-columns: minmax(70px,220px) minmax(120px,225px) 104px minmax(0,1fr); grid-auto-flow: column;
  padding: 3px 6px; border-bottom: 1px solid var(--l-line); --l-control-h: 23px; }
.log-filters > * { min-width: 0; }
.log-filters :deep(select) { white-space: nowrap; text-overflow: ellipsis; overflow: hidden; }
.status { justify-self: end; font-size: 12px; color: var(--l-text-2); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; max-width: 100%; }
@container console (max-width: 575px) {
  .log-filters { grid-template-columns: minmax(0, 1fr) minmax(0, 1fr) minmax(0, .8fr); }
  .status { display: none; }
}
@container console (max-width: 270px) {
  .log-filters { display: flex; overflow-x: auto; }
  .log-filters > * { flex: 1 0 110px; }
}
</style>
