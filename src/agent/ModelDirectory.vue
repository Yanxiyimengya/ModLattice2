<script setup lang="ts">
import { computed, nextTick, ref, watch } from 'vue';
import { LButton, LCheckbox, LInput, LSelect } from 'lattice-ui';
import { t } from '../../electron/i18n';
import type { ModelEntry, Profile } from '../../electron/agent/protocol';
import {budgetDetails} from '../../electron/agent/providers/budget';
import { modelId, modelLimit, type Vendor } from '../../electron/agent/providers/wire';
import { effortLevels, manualLevels, switchOverride, type Effort } from '../../electron/agent/providers/effort';
import { label } from './labels';

const props = defineProps<{ vendor: Vendor; endpoint:string; saved:Profile[]; disabled: boolean; enabled: boolean; file: boolean; fetching: boolean }>();
const limits=(row:ModelEntry)=>budgetDetails({...row,vendor:props.vendor,endpoint:props.endpoint});
const sourceName=(source:'manual'|'provider'|'catalog'|'fallback')=>t(({manual:'agent.capacityManual',provider:'agent.capacityProvider',catalog:'agent.capacityCatalog',fallback:'agent.capacityFallback'} as const)[source]);
const emit = defineEmits<{ fetch: [] }>();
const models = defineModel<ModelEntry[]>({ required: true });
const container = ref<HTMLElement>();
const query = ref(''), page = ref(0), moving = ref(-1);
const expanded = ref<ModelEntry>();
const pageSize = 6;
const matches = computed(() => {
  const text = query.value.trim().toLowerCase();
  return models.value.map((row, index) => ({ row, index }))
    .filter(({ row }) => !text || (row.model + ' ' + (row.name ?? '')).toLowerCase().includes(text));
});
const pages = computed(() => Math.ceil(matches.value.length / pageSize));
const rows = computed(() => matches.value.slice(page.value * pageSize, (page.value + 1) * pageSize));
watch(pages, n => { page.value = Math.max(0, Math.min(page.value, n - 1)); });
watch(query, () => { page.value = 0; }, { flush: 'sync' });
watch(() => models.value.length, n => { if (n <= pageSize) query.value = ''; });

async function focus(index: number, selector: string) {
  query.value = '';
  page.value = Math.floor(index / pageSize);
  await nextTick();
  container.value?.querySelector<HTMLElement>('[data-model-row="' + index + '"] ' + selector)?.focus();
}
async function add() {
  const index = models.value.length;
  models.value = [...models.value, { model: '', name: '' }];
  await focus(index, 'input');
}
function move(from: number, to: number) {
  if (props.disabled || query.value || from < 0 || to < 0 || to >= models.value.length || from === to) return;
  const next = [...models.value];
  next.splice(to, 0, next.splice(from, 1)[0]);
  moving.value = -1;
  models.value = next;
  void focus(to, '.handle');
}
function change(row: ModelEntry, id: string) {
  if (row.model !== id) {
    row.efforts = row.effortOverride = undefined;
    row.thinking = undefined;
    row.catalog=row.defaultEffort=row.detectedVision=row.detectedTools=undefined;
    row.contextTokens=row.inputTokens=row.outputTokens=row.detectedContext=row.detectedInput=row.detectedOutput=undefined;
  }
  row.model = id;
}
function setEffort(row: ModelEntry, enabled: boolean) {
  const detected = effortLevels({ ...row, vendor: props.vendor, effortOverride: undefined });
  row.effortOverride = !enabled ? [] : detected.length ? undefined
    : props.vendor === 'deepseek' ? [...manualLevels(props.vendor)] : ['low','medium','high'];
}
const available = computed(() => expanded.value ? effortLevels({ ...expanded.value, vendor: props.vendor }) : []);
const customSwitch = computed(() => !expanded.value?.efforts?.includes('thinking') &&
  switchOverride(props.vendor, expanded.value?.effortOverride));
function setSwitch(row: ModelEntry, on: boolean) {
  if (on) row.effortOverride = ['none','thinking'];
  else setEffort(row, true);
}
function toggleLevel(row: ModelEntry, level: Effort) {
  const choices = new Set(available.value);
  if (!choices.delete(level)) choices.add(level);
  row.effortOverride = manualLevels(props.vendor, row).filter(key => choices.has(key));
}
const probing=ref(false),probeLevel=ref<Effort>(),probeResult=ref('');
const profile=computed(()=>props.saved.find(p=>p.model===expanded.value?.model));
const testLevels=computed(()=>profile.value?effortLevels(profile.value).filter(v=>available.value.includes(v)):[]);
watch([expanded,()=>expanded.value?.model,()=>testLevels.value.join(',')],()=>{
  probeLevel.value=testLevels.value[0];probeResult.value='';
},{immediate:true});
watch(probeLevel,()=>probeResult.value='');
async function probe(){
  const p=profile.value,effort=probeLevel.value;
  if(!p||!effort||probing.value)return;
  probing.value=true;probeResult.value='';
  try{
    const reply=await window.desktop.agent({type:'probeModel',id:p.id,effort});
    if(profile.value?.id===p.id&&probeLevel.value===effort)
      probeResult.value=reply.error?label(reply.error):t(reply.text==='thinking'?'agent.probeThinking':'agent.probeAccepted');
  }catch{probeResult.value=t('agent.fetchError');}
  finally{probing.value=false;}
}
function sourceTitle(row:ModelEntry){
  const preset=row.defaultEffort??(row.efforts===undefined?row.catalog?.defaultEffort:undefined);
  return [row.catalog?.source,preset&&available.value.includes(preset)?t('agent.effort.default')+' '+label('effort.'+preset):''].filter(Boolean).join('\n');
}
function reset(row:ModelEntry){
  row.vision=row.toolsOverride=row.effortOverride=undefined;
  row.contextTokens=row.inputTokens=row.outputTokens=undefined;
}
function invalid(row: ModelEntry) {
  const id = row.model.trim();
  return !!id && (!modelId.test(id) || models.value.some(other => row !== other && other.model.trim() === id));
}
defineExpose({ focus });
</script>

<template>
  <section ref="container" class="directory" :aria-label="t('agent.directory')">
    <div class="directory-bar">
      <strong>{{ t('agent.directory') }} <small v-if="models.length">{{ models.length }}</small></strong>
      <LButton v-if="enabled && !file" data-agent-fetch variant="subtle" icon="reset" :disabled="disabled" @click="emit('fetch')">
        {{ t(fetching ? 'agent.fetching' : 'agent.fetchModels') }}
      </LButton>
    </div>
    <div v-if="models.length > pageSize" class="pager">
      <LInput v-model="query" type="search" icon="search" :label="t('agent.searchModels')" :placeholder="t('agent.searchModels')" />
      <template v-if="pages > 1">
        <LButton icon="chevronRight" icon-only class="previous" variant="subtle" :label="t('agent.previousPage')" :disabled="page === 0" @click="page--" />
        <small>{{ page + 1 }} / {{ pages }}</small>
        <LButton icon="chevronRight" icon-only variant="subtle" :label="t('agent.nextPage')" :disabled="page + 1 >= pages" @click="page++" />
      </template>
    </div>
    <small v-if="!models.length">{{ t(enabled ? 'agent.autoModels' : 'agent.providerManual') }}</small>
    <small v-else-if="!rows.length">{{ t('library.noResults') }}</small>
    <div v-for="{ row, index } in rows" :key="index" class="model" :data-model-row="index"
         @dragover="moving >= 0 && $event.preventDefault()" @drop.prevent="move(moving, index)">
      <div class="model-fields">
        <LButton class="handle" icon-only icon="list" variant="subtle" :label="t('agent.modelMove')"
                 :disabled="disabled || !!query || models.length < 2" :draggable="!disabled && !query && models.length > 1"
                 @dragstart="moving = index" @dragend="moving = -1"
                 @keydown.up.prevent="move(index, index - 1)" @keydown.down.prevent="move(index, index + 1)" />
        <LInput data-agent-model :model-value="row.model" :disabled="disabled" :label="t('agent.endpointModel')"
                :placeholder="t('agent.endpointModel')" :invalid="invalid(row)" @update:model-value="change(row, $event)" />
        <LInput data-agent-name :model-value="row.name ?? ''" :disabled="disabled" :label="t('agent.name')"
                :placeholder="t('agent.name')" :invalid="(row.name?.length ?? 0) > 100" @update:model-value="row.name = $event" />
        <LButton :icon="expanded === row ? 'chevronDown' : 'chevronRight'"
                 icon-only variant="subtle" :aria-expanded="expanded === row" :label="t('agent.modelOptions')" :title="t('agent.modelOptions')"
                 @click="expanded = expanded === row ? undefined : row" />
        <LButton data-remove-model icon-only icon="trash" variant="subtle" :label="t('agent.removeModel')" :disabled="disabled"
                 @click="models = models.filter(m => m !== row)" />
      </div>
      <div v-if="expanded === row" class="capabilities">
        <LCheckbox :model-value="row.vision??row.detectedVision??row.catalog?.vision??true" :disabled="disabled"
                   :label="t('agent.previewAuto')" @update:model-value="row.vision = $event" />
        <LCheckbox :model-value="row.toolsOverride??row.detectedTools??row.catalog?.tools??true" :disabled="disabled"
                   :label="t('agent.modelTools')" @update:model-value="row.toolsOverride = $event" />
        <LCheckbox data-enable-effort :disabled="disabled" :model-value="!!available.length"
          :label="t('agent.enableEffort')" @update:model-value="setEffort(row, $event)" />
        <LButton variant="subtle" icon-only icon="reset" data-reset-capabilities :disabled="disabled"
          :label="t('agent.resetCapabilities')" :title="t('agent.resetCapabilities')" @click="reset(row)"/>
      </div>
      <div v-if="expanded === row" class="level-config" data-budget title="Token">
        <label>{{ t('agent.windowTokens') }} <small>{{ sourceName(limits(row).contextSource) }}</small>
          <LInput :disabled="disabled" :label="t('agent.windowTokens')" :model-value="String(row.contextTokens ?? '')"
                  :placeholder="limits(row).contextSource==='fallback'?t('agent.autoBudget'):String(limits(row).contextTokens)"
                  @update:model-value="row.contextTokens = $event.trim() ? Number($event) : undefined" />
        </label>
        <label>{{ t('agent.outputTokens') }} <small>{{ sourceName(limits(row).outputSource) }}</small>
          <LInput :disabled="disabled" :label="t('agent.outputTokens')" :model-value="String(row.outputTokens ?? '')"
                  :placeholder="String(limits(row).outputTokens ?? t('agent.autoBudget'))"
                  @update:model-value="row.outputTokens = $event.trim() ? Number($event) : undefined" />
        </label>
        <label>{{ t('agent.inputTokensLimit') }} <small>{{ sourceName(limits(row).inputSource) }}</small>
          <LInput :disabled="disabled" :label="t('agent.inputTokensLimit')" :model-value="String(row.inputTokens ?? '')"
                  :placeholder="String(limits(row).inputTokens ?? t('agent.autoBudget'))"
                  @update:model-value="row.inputTokens = $event.trim() ? Number($event) : undefined" />
        </label>

      </div>

      <div v-if="expanded === row && (available.length || row.effortOverride)" class="level-config"
           role="group" :aria-label="t('agent.levelOptions')">
        <small data-effort-source  :title="sourceTitle(row)">{{ row.effortOverride?sourceName('manual'):row.efforts?sourceName('provider'):row.catalog?.efforts?'models.dev':t('agent.autoBudget') }}</small>
        <LButton v-if="row.effortOverride" variant="subtle" data-detect-effort :disabled="disabled"
                 icon="reset" icon-only :title="t('agent.detectEffort')" :label="t('agent.detectEffort')" @click="row.effortOverride = undefined"/>
        <LCheckbox v-if="available.length && vendor === 'compatible' && !row.efforts?.includes('thinking')"
                   data-switch-only :disabled="disabled" :label="t('agent.switchOnly')"
                   :model-value="customSwitch" @update:model-value="setSwitch(row, $event)" />
        <div v-if="available.length && !customSwitch">
          <LButton v-for="level in manualLevels(vendor, row)" :key="level" :data-config-effort="level"
                   :aria-pressed="available.includes(level)" :disabled="disabled"
                   @click="toggleLevel(row, level)">{{ label('effort.' + level) }}</LButton>
        </div>
      </div>
      <div v-if="expanded===row&&probeLevel&&testLevels.length" class="probe">
        <LSelect data-probe-level :label="t('agent.effort')" :disabled="disabled||probing" v-model="probeLevel"
          :options="testLevels.map(value=>({value,label:label('effort.'+value)}))"/>
        <LButton data-probe icon="arrowUpRight" :disabled="disabled||probing" :title="t('agent.probeTitle')" @click="probe">
          {{ t(probing?'agent.fetching':'agent.probeOnce') }}
        </LButton>
        <small role="status">{{ probeResult }}</small>
      </div>
    </div>
    <LButton data-add-model icon="plus" :disabled="disabled || models.length >= modelLimit" @click="add">
      {{ t('agent.addModel') }}
    </LButton>
  </section>
</template>

<style scoped>
.capabilities,.probe{display:flex;align-items:center;flex-wrap:wrap;gap:6px;padding:0 6px}
.capabilities .l-button{margin-left:auto}
.probe{padding-bottom:5px}
.probe .l-select{width:105px}
.probe small{overflow-wrap:anywhere;flex:1 1 86px}
.level-config[data-budget]{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:8px;margin-block:0 6px}
@container(max-width:420px){.level-config[data-budget]{grid-template-columns:1fr}}
.level-config[data-budget] small{font-size:10px}
[data-budget] label{display:grid;grid-template-columns:1fr auto;gap:4px;align-items:center;min-width:0;font-size:12px}
[data-budget] label :deep(.l-field){grid-column:1/-1;min-width:0}
.directory { display: grid;grid-template-columns:minmax(0,1fr); border-top: 1px solid var(--l-line-strong); padding-top: 7px; gap: 6px; min-width: 0; container-type: inline-size; }
.directory-bar, .model-fields, .pager { display: flex; align-items: center; gap: 5px; }
.directory-bar { padding-inline:4px;justify-content: space-between; flex-wrap: wrap; gap: 3px; }
small { font-size: 12px; line-height: 1.6; color: var(--l-text-2); font-variant-numeric: tabular-nums; }
strong small { margin-left: 4px; font-weight: 400; }
.directory > .l-button { justify-self: start; }
.model { display: grid;min-width:0;grid-template-columns:minmax(0,1fr); gap: 8px; border: 1px solid var(--l-line-strong); border-radius: 8px; padding: 4px 3px; }
.model-fields { padding-inline: 3px; }
.model :deep(.l-check) { margin: 0 3px 0 0; }
.level-config { display: flex; align-items: center; flex-wrap: wrap; margin: -3px 6px 7px; gap: 5px; }
.level-config small { flex: 1; }
.level-config{min-width:0}
.level-config > div{min-width:0}
.level-config > div { flex-basis: 100%; display: flex; flex-wrap: wrap; gap: 4px; }
.level-config .l-button { font-size: 12px; min-height: 23px; padding: 1px 8px; }
.level-config .l-button[aria-pressed=true] { color: var(--l-accent); background: var(--l-accent-soft); }
.handle { cursor: grab; color: var(--l-text-2); }
.model-fields > .l-field, .pager > .l-field { flex: 1; }
.model-fields > [data-agent-model] { flex: 1.3; }
.previous :deep(.l-icon) { rotate: 180deg; }
@container (max-width: 400px) {
  .model-fields { display: grid; grid-template-columns: auto minmax(0, 1fr) auto; }
  .handle { grid-row: 1 / 3; }
  .l-field { grid-column: 2; }
  .model-fields > .l-button:not(.handle) { grid-column: 3; grid-row: 1; }
  .model-fields > .l-button[data-remove-model] { grid-row: 2; }
}
</style>
