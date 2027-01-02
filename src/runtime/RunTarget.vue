<script setup lang="ts">
import { computed, ref, shallowRef } from 'vue';
import { LButton, LDialog, LSelect, LTooltip } from 'lattice-ui';
import { diagnostic, display, msg, t, type Text } from '../../electron/i18n';
import type { Field, Settings, Snapshot, Target, TargetId } from '../../electron/runtime/protocol';
import DialogIssue from '../editor/DialogIssue.vue';
import { targetLabel } from './targets';

const props = defineProps<{ session: string; inspect: () => Promise<Snapshot> }>();
const emit = defineEmits<{ saved: [target: TargetId, action: string, discovered: Target[]] }>();
const opened = ref(false);
const busy = ref(false);
const error = ref<Text>('');
const targets = shallowRef<Target[]>([]);
const selected = ref('');
const fields = ref<Field[]>([]);
const action = ref('');
const current = computed(() => targets.value.find(t => t.id === selected.value));
const java = computed(() => current.value?.id.startsWith('java:'));
const version = computed(() => fields.value.find(f=>f.key==='minecraft' && f.kind==='choice')?.value);
const drafts = new Map<string,string>();
const issue = computed(() => error.value || current.value?.issue);
const selectionIssue = computed(() => current.value?.issue ?? (selected.value && !current.value ? msg('runtime.missingTarget') : undefined));
const options = computed(() => [
  ...!current.value ? [{ value: selected.value, label: t(selected.value ? 'runtime.missingLabel' : 'runtime.select'), disabled: true }] : [],
  ...targets.value.map(item => ({ value: item.id, label: item.id.startsWith('java:') ? 'Java · '+display(item.name) : targetLabel(item) })),
]);
const paths = computed(() => current.value?.details?.map(d => display(d.label) + ' / ' + d.value).join('\n'));
function choose(id: string) {
  if (typeof version.value === 'string') drafts.set(selected.value, version.value);
  selected.value = id;
  fields.value = structuredClone(current.value?.fields ?? []);
  const field = fields.value.find(f=>f.key==='minecraft');
  const draft = drafts.get(id);
  if (draft && field?.kind==='choice' && field.options.some(o=>o.value===draft)) field.value=draft;
  error.value = selectionIssue.value ?? '';
}
async function guard(fn: () => Promise<void>) {
  if (busy.value) return;
  busy.value = true;
  error.value = '';
  try { await fn(); }
  catch (reason) { error.value = diagnostic(reason); }
  finally { busy.value = false; }
}
function show(next = '', preferred?: string) {
  drafts.clear();
  return reload(next, preferred);
}
function refresh() {
  if (typeof version.value === 'string') drafts.set(selected.value, version.value);
  return reload(action.value, selected.value);
}
function reload(next: string, preferred?: string) {
  action.value = next;
  opened.value = true;
  targets.value = [];
  fields.value = [];
  return guard(async () => {
    const snapshot = await props.inspect();
    targets.value = snapshot.targets ?? [];
    // Only suggest a sole installation for a brand-new configuration.
    choose(preferred || snapshot.selected || (targets.value.length === 1 ? targets.value[0].id : ''));
    if (!targets.value.length && snapshot.errors?.length) error.value = snapshot.errors[0];
  });
}
function add(field: Extract<Field, { kind: 'folders' }>) {
  return guard(async () => {
    const dir = await window.desktop.pickRuntimeFolder(props.session, current.value!.id);
    if (dir && !field.value.includes(dir)) field.value.push(dir);
  });
}
function latest() {
  return guard(async () => { await window.desktop.runtime(props.session, { type: 'latest', target: current.value!.id }); });
}
function submit() {
  return guard(async () => {
    const target = current.value!.id;
    const settings: Settings = Object.fromEntries(fields.value.map(f => [f.key, Array.isArray(f.value) ? [...f.value] : f.value]));
    const {configuredTarget} = await window.desktop.runtime(props.session, { type: 'configure', target, version: current.value!.version, settings });
    opened.value = false;
    // The dialog can finish discovery before the toolbar's initial refresh.
    emit('saved', target, action.value, targets.value.map(item =>
      item.id === target && configuredTarget ? configuredTarget : item));
  });
}
defineExpose({ show, busy });
</script>

<template>
  <LDialog v-model="opened" class="run-target" :title="t('runtime.title')" :close-on-backdrop="false">
    <div class="run-body">
      <div class="line">
        <span v-if="java" class="target-caption">{{ t('runtime.loader') }}</span>
        <LSelect v-if="targets.length" class="grow installation" :model-value="selected" :options="options"
                 :invalid="!!selectionIssue" :title="selectionIssue ? display(selectionIssue) : undefined"
                 :label="t('runtime.selection')" :disabled="busy" @update:model-value="choose"/>
        <span v-else class="grow">{{ busy ? t('runtime.checking') : t('runtime.unavailable') }}</span>
        <LTooltip v-if="paths" :text="paths">
          <LButton variant="subtle" icon="info" icon-only :label="t('runtime.location')"/>
        </LTooltip>
        <LTooltip :text="t('commands.refresh')">
          <LButton variant="subtle" icon="reset" icon-only :label="t('commands.refresh')" :disabled="busy" @click="refresh"/>
        </LTooltip>
      </div>
      <template v-if="current && !current.issue">
        <span v-if="current.changedVersion">{{ t('runtime.confirmVersion', { version: current.changedVersion }) }}</span>
        <template v-for="field in fields" :key="field.key">
          <label v-if="field.kind === 'choice'" class="field" :class="{ 'version-field': field.key==='minecraft' }">
            {{ display(field.label) }}
            <LSelect v-model="field.value" :class="field.key + '-select'" :label="display(field.label)"
              @update:model-value="error = ''"
              :options="field.options.map(o => ({ value: o.value, label: display(o.label) }))" :disabled="busy || field.options.length < 2"/>
          </label>
          <template v-else>
            <div class="line extra">
              <span class="grow">{{ display(field.label) }}</span>
              <LTooltip :text="display(field.add)">
                <LButton variant="subtle" icon="plus" icon-only :label="display(field.add)" :disabled="busy" @click="add(field)"/>
              </LTooltip>
            </div>
            <div v-for="(dir,i) in field.value" :key="dir" class="line">
              <span class="grow">{{ dir }}</span>
              <LTooltip :text="t('runtime.revoke')">
                <LButton variant="subtle" icon="close" icon-only :label="t('runtime.revoke')" :disabled="busy" @click="field.value.splice(i,1); error = ''"/>
              </LTooltip>
            </div>
          </template>
        </template>
      </template>
    </div>
    <footer>
      <LTooltip v-if="current?.capabilities.latest" :text="t('runtime.latest')">
        <LButton variant="subtle" icon="file" icon-only :label="t('runtime.latest')" :disabled="busy" @click="latest"/>
      </LTooltip>
      <DialogIssue v-if="opened && issue" :label="t(selectionIssue ? 'runtime.selection' : 'runtime.title')" :reason="issue"/>
      <span v-else class="grow"/>
      <LButton :disabled="busy" @click="opened = false">{{ t('common.cancel') }}</LButton>
      <LButton class="save-target" variant="primary" :disabled="busy || !current || !!current.issue" @click="submit">
        {{ t(action === 'runGame' ? 'runtime.saveRun' : action === 'deployGame' ? 'runtime.saveDeploy' :
          action === 'buildGame' ? 'runtime.saveBuild' : 'commands.save') }}
      </LButton>
    </footer>
  </LDialog>
</template>

<style scoped>
.run-target { width: var(--l-dialog-md); }
.run-body { display: grid; grid-template-columns: minmax(0, 1fr); gap: 10px; max-height: calc(100dvh - 156px); overflow: auto; padding: 4px; }
.field { display: grid; align-items: center; grid-template-columns: 30% minmax(0, 1fr); gap: 6px; }
.target-caption { width: 30%; flex-shrink: 0; }
.version-field { grid-template-columns: 30% minmax(0,1fr) var(--l-control-h); }
.line, footer { display: flex; align-items: center; gap: 6px; }
.line.extra { padding-top: 6px; border-top: 1px solid var(--l-line); }
.grow { flex: 1; min-width: 0; overflow-wrap: anywhere; }
footer { border-top: 1px solid var(--l-line); margin-top: 10px; padding-top: 10px; }
</style>
