<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { LButton, LInput, LPropertyGroup, LSelect } from 'lattice-ui';
import { t, type SimpleKey } from '../../electron/i18n';
import type { Info, ModelEntry, Profile, ProviderDraft } from '../../electron/agent/protocol';
import {budgets,capacity} from '../../electron/agent/providers/budget';
import { endpointFor, endpoints, modelId, modelLimit, type Vendor } from '../../electron/agent/providers/wire';
import { manualLevels, switchOverride } from '../../electron/agent/providers/effort';
import ModelDirectory from './ModelDirectory.vue';

const props = defineProps<{ profiles: Profile[]; catalogStatus?:Info["catalogStatus"]; disabled: boolean }>();
const emit = defineEmits<{ updated: [info: Info] }>();
const vendors = computed(() => [
  { value: 'deepseek', label: 'DeepSeek' },
  { value: 'openai', label: 'OpenAI / Responses' },
  { value: 'anthropic', label: 'Anthropic / Messages' },
  { value: 'compatible', label: t('agent.compatible') },
] as const);
const defaults: Record<Vendor, string> = {
  deepseek: 'https://api.deepseek.com',
  openai: 'https://api.openai.com/v1',
  anthropic: 'https://api.anthropic.com/v1',
  compatible: 'http://127.0.0.1:18188/v1',
};
const vendor = ref<Vendor>('deepseek');
const editing = ref<string | null>(props.profiles.length ? null : '');
const removing = ref('');
const address = ref(''), key = ref('');
const file = ref(false), clearKey = ref(false);
const models = ref<ModelEntry[]>([]);
watch(address,(next,previous)=>{
  if(endpointFor(vendor.value,next)===endpointFor(vendor.value,previous))return;
  for(const row of models.value){
    row.catalog=row.detectedVision=row.detectedTools=row.efforts=row.thinking=row.defaultEffort=undefined;
    row.detectedContext=undefined;row.detectedInput=undefined;row.detectedOutput=undefined;}
},{flush:'sync'});
const pending = ref<'configure' | 'discover' | 'remove'>();
const disabled = computed(() => props.disabled || !!pending.value);
const error = ref<SimpleKey>();
const refreshing=ref(false);
async function refresh(){
  refreshing.value=true;
  try{
    const result=await window.desktop.agent({type:'refreshCatalog'});
    if(result.info)emit('updated',result.info);
    else error.value='agent.fetchError';
  }finally{refreshing.value=false;}
}
watch(()=>props.profiles,profiles=>{
  if(!editing.value||newAddress.value)return;
  const group=new Map(profiles.filter(p=>p.provider===editing.value).map(p=>[p.model,p]));
  for(const row of models.value){
    const current=group.get(row.model);
    if(current)row.catalog=current.catalog;
  }
});
const added = ref<number>();
const directory = ref<InstanceType<typeof ModelDirectory>[]>();
const providers = computed(() => {
  const groups = new Map<string, Profile[]>();
  for (const p of props.profiles) {
    if (!groups.has(p.provider)) groups.set(p.provider, []);
    groups.get(p.provider)!.push(p);
  }
  if (editing.value === '') groups.set('', []);
  return Array.from(groups, ([id, list]) => ({ id, list, first: list[0] }));
});
const current = computed(() => props.profiles.find(p => p.provider === editing.value));
const useSaved = computed(() => current.value?.keyed && !key.value && !file.value && !clearKey.value);
const newAddress = computed(() => useSaved.value && address.value.trim() !== current.value?.endpoint &&
  endpointFor(vendor.value, address.value) !== current.value?.endpoint);
const keyHint = computed(() => useSaved.value && !newAddress.value ? '••••••••••••••••'
  : t(vendor.value === 'compatible' ? 'agent.optionalKey' : 'agent.enterKey'));
function reset(v: Vendor) {
  vendor.value = v;
  address.value = key.value = removing.value = '';
  clearKey.value = file.value = false;
  models.value = [];
  error.value = added.value = undefined;
}
function edit(id: string | null) {
  editing.value = id;
  const profile = current.value;
  reset(profile?.vendor ?? 'deepseek');
  if (profile) {
    address.value = profile.vendor !== 'compatible' && profile.endpoint === endpoints[profile.vendor] ? '' : profile.endpoint;
    models.value = props.profiles.filter(p => p.provider === id)
      .map(({ model,name,visionOverride,detectedVision,detectedTools,toolsOverride,catalog,defaultEffort,efforts,thinking,effortOverride,
        contextTokens,inputTokens,outputTokens,detectedContext,detectedInput,detectedOutput }) =>
        ({ model,name,vision:visionOverride,detectedVision,detectedTools,toolsOverride,catalog,defaultEffort,efforts,thinking,effortOverride,
          contextTokens,inputTokens,outputTokens,detectedContext,detectedInput,detectedOutput }));
  }
}
function validate() {
  if (vendor.value === 'compatible' && !address.value.trim()) return 'agent.addressInvalid';
  if (newAddress.value) return 'agent.replaceKey';
  if (!file.value && !useSaved.value && (key.value || vendor.value !== 'compatible') &&
    !/^[\x21-\x7e]{1,4096}$/.test(key.value.trim())) return 'agent.keyInvalid';
}
function merge(entries: ModelEntry[]) {
  const existing = models.value.filter(row => row.model.trim() || row.name?.trim());
  const ids = new Set(existing.map(row => row.model.trim()));
  const discovered = new Map(entries.map(row => [row.model, row]));
  for (const row of existing) {
    const updated = discovered.get(row.model.trim());
    if (!updated) continue;
    row.detectedVision=updated.detectedVision;
    row.detectedTools=updated.detectedTools;
    row.catalog=updated.catalog;
    row.defaultEffort=updated.defaultEffort;
    row.detectedContext = updated.detectedContext;
    row.detectedInput = updated.detectedInput;
    row.detectedOutput = updated.detectedOutput;
    row.efforts = updated.efforts;
    row.thinking = updated.thinking;
    const allowed = manualLevels(vendor.value, row);
    if (!switchOverride(vendor.value, row.effortOverride) && row.effortOverride?.some(level => !allowed.includes(level)))
      row.effortOverride = undefined;
  }
  const incoming = entries.filter(row => !ids.has(row.model)).slice(0, modelLimit - existing.length);
  added.value = incoming.length;
  models.value = [...existing, ...incoming];
}
async function submit(action: 'configure' | 'discover' | 'remove') {
  if (disabled.value) return;
  added.value = undefined;
  error.value = action === 'remove' ? undefined : validate();
  if (error.value) return;
  const entries: ModelEntry[] = [];
  if (action === 'configure') {
    const seen = new Set<string>();
    for (const [i, row] of models.value.entries()) {
      const model = row.model.trim(), name = row.name?.trim();
      if (!model && !name) continue;
      if (seen.has(model) || !modelId.test(model) || (name?.length ?? 0) > 100) {
        error.value = seen.has(model) ? 'agent.modelDuplicate' : 'agent.modelInvalid';
        await directory.value?.[0]?.focus(i, (name?.length ?? 0) > 100 ? '[data-agent-name] input' : 'input');
        return;
      }
      const {contextTokens,inputTokens,outputTokens,detectedContext,detectedInput,detectedOutput}=row;

      const effective=budgets({...row,model,vendor:vendor.value,endpoint:endpointFor(vendor.value,address.value)});
      if (contextTokens!==undefined && !capacity(contextTokens,2048) ||
          inputTokens!==undefined && (!capacity(inputTokens,2048)||inputTokens>effective.contextTokens) ||
          outputTokens!==undefined && (!capacity(outputTokens)||outputTokens>effective.contextTokens-1024)) {
        error.value='agent.budgetInvalid';
        await directory.value?.[0]?.focus(i,'[data-budget] input');
        return;
      }
      seen.add(model);
      entries.push({ model, name, detectedVision:row.detectedVision,detectedTools:row.detectedTools,
        toolsOverride:row.toolsOverride,defaultEffort:row.defaultEffort,contextTokens,inputTokens,outputTokens,detectedContext,detectedInput,detectedOutput, vision: row.vision, efforts: row.efforts && [...row.efforts],
        thinking: typeof row.thinking === 'object' ? { ...row.thinking } : row.thinking,
        effortOverride: row.effortOverride && [...row.effortOverride] });
    }
  }
  const provider: ProviderDraft = {
    id: editing.value || undefined, vendor: vendor.value, endpoint: address.value.trim(),
    key: key.value.trim(), keyFile: file.value, clearKey: clearKey.value,
  };
  pending.value = action;
  try {
    const reply = await window.desktop.agent(action === 'remove'
      ? { type: 'remove', id: removing.value }
      : action === 'discover' ? { type: 'discover', provider } : { type: 'configure', provider, models: entries });
    const code = reply.error;
    if (code === 'cancelled') return;
    if (code) {
      if (code === 'bad_args') error.value = file.value ? 'agent.keyInvalid' : 'agent.addressInvalid';
      else if (code === 'scope_changed') error.value = 'agent.replaceKey';
      else if (code === 'not_found') error.value = 'agent.noModels';
      else if (code === 'limit') error.value = 'agent.providerLimit';
      else if (code === 'sensitive' || code === 'concurrent' || code === 'timeout' || code === 'rate_limited')
        error.value = 'agent.' + code as SimpleKey;
      else error.value = action === 'discover' || (action === 'configure' && !entries.length) ? 'agent.fetchError' : 'agent.saveError';
    } else if (reply.models) merge(reply.models);
    else if (reply.info) {
      emit('updated', reply.info);
      edit(null);
    }
  } catch {
    error.value = 'agent.saveError';
  } finally {
    pending.value = undefined;
  }
}
</script>

<template>
  <LPropertyGroup :label="t('agent.models')" data-provider-settings>
    <div class="providers">
      <div class="catalog-status" data-catalog>
        <strong>models.dev</strong>
        <small role="status">{{ refreshing?t('agent.fetching'):catalogStatus?.offline?t('agent.catalogOffline'):
          catalogStatus?.updated?new Date(catalogStatus.updated).toLocaleString():t('agent.autoBudget') }}</small>
        <LButton data-catalog-refresh icon="reset" icon-only variant="subtle" :disabled="disabled||refreshing"
          :label="t('agent.catalogRefresh')" :title="t('agent.catalogRefresh')" @click="refresh"/>
      </div>
      <article v-for="{ id, first, list } in providers" :key="id" class="provider" :data-provider="id">
        <header>
          <LSelect v-if="!id" data-agent-vendor :label="t('agent.vendor')" :model-value="vendor" :options="vendors"
                   :disabled="disabled" @update:model-value="reset" />
          <template v-else>
            <div class="identity">
              <strong>{{ vendors.find(v => v.value === first.vendor)?.label }}
                <i v-if="first.keyed" :aria-label="t('agent.saved')" role="img" />
              </strong>
              <small v-if="editing !== id">{{ first.endpoint }}</small>
            </div>
            <small v-if="editing !== id" class="count">{{ t('agent.modelCount', { count: list.length }) }}</small>
            <template v-if="editing !== id && !removing">
              <LButton data-edit-provider :disabled="disabled || editing !== null" @click="edit(id)">{{ t('agent.editProvider') }}</LButton>
              <LButton data-remove-provider variant="subtle" icon-only icon="trash" :label="t('agent.delete')"
                       :disabled="disabled || editing !== null" @click="removing = id; error = undefined" />
            </template>
          </template>
        </header>
        <div v-if="removing === id && id" class="confirm">
          <span>{{ t('agent.removeProvider') }}</span>
          <LButton :disabled="disabled" @click="removing = ''; error = undefined">{{ t('common.cancel') }}</LButton>
          <LButton data-confirm-remove variant="danger" :disabled="disabled" @click="submit('remove')">{{ t('common.remove') }}</LButton>
          <span v-if="error" role="alert">{{ t(error) }}</span>
        </div>
        <template v-else-if="editing === id">
          <div class="form">
            <div class="field">
              <div class="key-heading">
                <strong>{{ t('agent.apiKey') }}</strong>
                <small v-if="useSaved && !newAddress" class="saved">{{ t('agent.saved') }}</small>
                <LButton v-if="first?.keyed && !key && !file" variant="subtle" :disabled="disabled"
                         @click="clearKey = !clearKey; error = undefined">
                  {{ t(clearKey ? 'agent.reuseKey' : vendor === 'compatible' ? 'agent.clearKey' : 'agent.changeKey') }}
                </LButton>
              </div>
              <div class="key-input">
                <LInput :key="vendor" v-model="key" type="password" data-agent-key :label="t('agent.apiKey')"
                        :disabled="disabled || file" :invalid="!!newAddress || error === 'agent.keyInvalid'"
                        :placeholder="file ? t('agent.keyfile') : keyHint" @update:model-value="error = undefined; added = undefined">
                  <template v-if="!key" #suffix><span hidden /></template>
                </LInput>
                <LButton icon-only icon="folder" :label="t('agent.keyfile')" :aria-pressed="file" data-agent-key-file
                         :disabled="disabled || !!key" @click="file = !file; error = undefined" />
              </div>
              <small v-if="newAddress && !error" role="alert">{{ t('agent.replaceKey') }}</small>
            </div>

            <div class="field">
              <strong>{{ t('agent.address') }}</strong>
              <LInput v-model="address" data-agent-url :disabled="disabled" :label="t('agent.address')"
                      :placeholder="defaults[vendor]" :invalid="error === 'agent.addressInvalid'"
                      @update:model-value="error = undefined; added = undefined" />
            </div>
            <ModelDirectory ref="directory" v-model="models" :saved="!newAddress&&!key&&!file&&!clearKey?props.profiles.filter(p=>p.provider===id):[]" :vendor="vendor" :endpoint="endpointFor(vendor,address)" :file="file" :disabled="disabled"
                            :fetching="pending === 'discover'" @fetch="submit('discover')" @input="error = undefined" />
          </div>
          <footer>
            <small v-if="error" role="alert">{{ t(error) }}</small>
            <small v-else-if="added !== undefined" role="status">{{ added ? t('agent.fetched', { count: added }) : t('agent.upToDate') }}</small>
            <LButton :disabled="disabled" @click="edit(null)">{{ t('common.cancel') }}</LButton>
            <LButton data-agent-save variant="primary" :disabled="disabled" @click="submit('configure')">
              {{ t(pending === 'configure' && !models.length ? 'agent.fetching' : 'agent.save') }}
            </LButton>
          </footer>
        </template>
        <small v-else class="summary">{{ list.slice(0, 3).map(p => p.name || p.model).join(', ') }}{{ list.length > 3 ? ' …' : '' }}</small>
      </article>
      <LButton v-if="editing === null && !removing" data-add-provider icon="plus" :disabled="disabled" @click="edit('')">
        {{ t('agent.addProvider') }}
      </LButton>
    </div>
  </LPropertyGroup>
</template>

<style scoped>
.catalog-status{display:flex;align-items:center;gap:8px;flex-wrap:wrap}
.catalog-status small{margin-left:auto}
.providers { display: grid; min-width: 0; gap: 10px; container-type: inline-size; }
.providers > .l-button { justify-self: start; }
.provider { min-width: 0; display: grid; gap: 9px; padding: 11px; border: 1px solid var(--l-line-strong); border-radius: 11px; }
header, footer, .key-heading, .key-input, .confirm { display: flex; align-items: center; gap: 8px; min-width: 0; }
header .l-select { flex: 1; max-width: 310px; }
.identity { display: grid; flex: 1; min-width: 0; gap: 3px; }
.identity i { display: inline-block; width: 7px; height: 7px; margin: 0 0 2px 3px; background: var(--l-accent); border-radius: 50%; }
strong { font-size: 13px; font-weight: 600; }
small { font-size: 12px; color: var(--l-text-2); line-height: 1.45; }
.identity small, .summary { white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.form { display: grid; min-width: 0; gap: 8px; padding: 9px 13px; border-radius: 8px; background: color-mix(in srgb, var(--l-raised) 67%, var(--l-surface)); }
.field { display: grid; min-width: 0; gap: 6px; }
.key-heading { flex-wrap: wrap; --l-control-h: 23px; }
.key-heading .l-button { margin-left: auto; font-size: 12px; }
.key-input .l-field { flex: 1; }
.saved, [role=status] { color: var(--l-accent); }
.form :deep(input), .form :deep(button) { scroll-margin-block: 12px 60px; }
footer, .confirm { justify-content: flex-end; flex-wrap: wrap; }
footer { position: sticky; bottom: 0; padding: 8px 0; margin-block: 0; background: var(--l-surface); border-top: 1px solid var(--l-line); z-index: 1; }
footer small, .confirm span { margin-right: auto; flex: 1 1 180px; }
footer .l-button { min-width: 65px; }
@container (max-width: 440px) {
  .provider { padding: 8px; }
  header { flex-wrap: wrap; }
  .identity { flex-basis: 55%; }
  .count { display: none; }
  .form { padding: 10px 8px; }
}
</style>
