<script setup lang="ts">
import type {Scope} from '../../electron/application/itemTargets';
import {foodCompanions,supportsComponent} from '../../electron/platforms/bedrock/componentContract';
import { itemCatalog } from '../../electron/platforms/bedrock/items/catalog';
import type { Target } from '../../electron/platforms/bedrock/compatibility/target';
import {pickerRules,blockedReason,ruleMatches,separate} from '../../electron/platforms/bedrock/discovery/catalog';
import { t } from '../../electron/i18n';
import { computed, ref, watch } from 'vue';
import { LIcon, LSelect, LTreePicker, type TreeNode } from 'lattice-ui';
import { describe, presets, type Rule, type Subject } from '../../electron/platforms/bedrock/components';
import {storageKey,machineKey,storageMinimum} from '../../electron/application/blockComponents';
import {versionNumber} from '../../electron/platforms/bedrock/compatibility/target';
import { personalIds } from './preferences';

const props = defineProps<{ permutation?:boolean; sdk?:{server?:string;ui?:string}; platform?:Scope; collection?: Rule[]; scope?:string; kind: Subject; data: Record<string, unknown>; target: Target; format: string; locked: boolean }>();
const opened = defineModel<boolean>({ required: true });
const emit = defineEmits<{ add: [rules: Rule[]] }>();
const favorites = personalIds('components.favorites.' + props.kind);
const recent = personalIds('components.recent.' + props.kind);
const filter = ref('all');
watch(opened, value => { if (value) filter.value = 'all'; });
const options = [{ value: 'all', get label() { return t('common.all'); } }, { value: 'available', get label() { return t('components.available'); } },
  { value: 'components', get label() { return t('components.single'); } }, { value: 'presets', get label() { return t('components.presets'); } }];
interface Choice extends TreeNode {
  rules: Rule[]; group: Rule['group']; reason: string; description: string; preset: boolean; support:string; adapted:boolean;
}
const rules = props.collection ?? pickerRules(props.kind);
const catalog = computed(()=>new Map(props.kind==='item' && opened.value ?
  itemCatalog(props.target,props.format).map(entry=>[entry.key,entry] as const) : []));
function origin(key:string) {
  const entry=catalog.value.get(key);
  if (!entry?.source) return;
  const text=t('components.fromSchema',entry.source);
  return entry.schema?.['x-reviewed']?.length ? text+' / '+t('components.supplement') : text;
}
const choices = computed<Choice[]>(previous => {
  // The virtual tree may still be scrolled to a preset as the dialog closes.
  // Leave its rows in place until the next open instead of reflowing a hidden tree.
  if (!opened.value) return previous ?? [];
  // Native components occupy unique keys. LTreePicker resolves both sidebars
  // against these same nodes, so the stored IDs can stay intact.
  const missing = rules.filter(rule => !separate(props.kind,rule.key)&&supportsComponent(props.kind,rule.key,props.platform)&&!Object.hasOwn(props.data,rule.key));
  const choices: Choice[] = [];
  function add(id: string, label: string, group: Rule['group'], items: Rule[], description: string, preset: boolean) {
    const adapted=id===storageKey||id===machineKey;
    const conflict=adapted&&Object.hasOwn(props.data,id===storageKey?machineKey:storageKey);
    const blocked=adapted&&(props.permutation||props.platform!=='java'&&(versionNumber(props.target.version)<versionNumber(storageMinimum)
      ||[props.sdk?.server,props.sdk?.ui].some(v=>v&&!v.startsWith('2.'))));
    const reason = props.locked ? t('components.readOnly') : conflict?t('components.machineConflict'):blocked?t('components.storageLimit'):items.map(r => blockedReason(r, props.target, props.format)).find(Boolean) || '';
    const support=adapted?t(id===machineKey?'components.machineSupport':'components.storageSupport'):[items.every(r=>supportsComponent(props.kind,r.key,'common'))?
      t('components.sharedSupport'):t('components.nativeSupport'),...new Set(items.filter(r=>r.since).map(r=>t('components.since',{version:r.since})))].join(' · ');
    choices.push({ id, label, icon: id===machineKey?'settings':preset||adapted?'layers':'sliders', rules: items, group, reason, description, preset,support,adapted });
  }
  const sharedFood=props.kind==='item'&&props.platform&&props.platform!=='bedrock';
  for (const r of missing) {
    if(sharedFood&&foodCompanions.includes(r.key))continue;
    add(r.key, r.label, r.group, [r], describe(r), false);
  }
  if(!props.collection) for (const preset of presets.filter(p => p.kind === props.kind)) {
    if (preset.names.some(name=>!supportsComponent(props.kind,'minecraft:'+name,props.platform)))continue;
    const items = missing.filter(r => preset.names.includes(r.key.slice(10)));
    if (!items.length) continue;
    add('preset:' + preset.label, t(preset.label), 'components.commonPresets', items,
      t('components.includes', { names: items.map(r => r.label).join(t('common.listSeparator')) }), true);
  }
  return choices;
});
const compact=computed(()=>choices.value.length<=(props.kind==='block'?12:8));
const nodes = computed(() => [...new Set(choices.value.map(row => row.group))].map(label => ({
  id: 'group:' + label, label: t(label), children: choices.value.filter(row => row.group === label),
})));
// A previously empty category should be open when its first choice returns.
const expanded = ref([...new Set([...rules.map(r => r.group), 'components.commonPresets'])].map(id => 'group:' + id));
const choice = (node: TreeNode) => node.children ? undefined : node as Choice;
const include = computed(() => {
  const mode = filter.value;
  if (mode === 'all') return;
  return (node: TreeNode) => {
    const row = choice(node);
    return !!row && (mode === 'available' ? !row.reason : row.preset === (mode === 'presets'));
  };
});
function match(node: TreeNode, query: string) {
  const row = choice(node);
  return !!row && row.rules.some(r=>ruleMatches(r,query,row.label,row.id,row.description));
}
function add(node: TreeNode) {
  const row = choice(node);
  if (!row || row.reason||row.rules.some(r=>!supportsComponent(props.kind,r.key,props.platform))) return;
  emit('add', row.rules);
  recent.value = [node.id, ...recent.value.filter(id => id !== node.id)].slice(0, 12);
}
</script>

<template>
  <LTreePicker v-model="opened" :class="['component-dialog',{compact}]" :sidebar="!compact" :cancel-label="t('common.cancel')" :add-label="t('common.add')" :title="scope ? t('components.add')+' / '+scope : t('components.add')" :nodes="nodes"
               v-model:expanded="expanded" :match="match" :filter="include" :favorites="compact?undefined:favorites" @update:favorites="favorites=$event"
               :recent="compact?undefined:recent" :can-add="node => !choice(node)?.reason" @add="add">
    <template v-if="!compact" #filter>
      <LSelect v-model="filter" :label="t('components.filter')" :options="options"/>
    </template>
    <template #trailing="{ node }">
      <span v-if="choice(node)" class="support" :data-support="node.id" :class="{blocked:choice(node)?.reason,adapted:choice(node)?.adapted}"
            :title="[choice(node)?.reason,choice(node)?.support,origin(node.id)].filter(Boolean).join('\n')"
            role="img" :aria-label="choice(node)?.reason||choice(node)?.support">
        <LIcon :name="choice(node)?.reason?'alert':'check'"/>
      </span>
    </template>
    <template #description="{ node }">
      <template v-if="node && choice(node)">
        <code :title="choice(node)?.description">{{ node.id }}</code>
      </template>
    </template>
  </LTreePicker>
</template>

<style scoped>
.component-dialog { --l-control-h: 29px; font-size: 13px; }
.component-dialog :deep(.l-select) { width: 128px; }
.component-dialog.compact {width:min(410px,calc(100vw - 32px))}
.component-dialog.compact :deep(.l-tree){--l-tree-height:clamp(130px,28dvh,270px)}
.component-dialog :deep(.l-tree-picker-description) {display:flex;gap:6px;align-items:center;min-width:0;height:2em}
.component-dialog code{overflow:hidden;white-space:nowrap;text-overflow:ellipsis}
.support{flex:none;display:inline-grid;place-items:center;width:24px;height:14px;border-radius:9px;color:var(--l-accent,#168264);background:color-mix(in srgb,currentColor 13%,transparent)}
.support :deep(svg){width:12px;height:12px}
.support.adapted{color:light-dark(#2861a8,#95bffc)}
.support.blocked{color:var(--l-accent-amber)}
code { color: var(--l-text-2); font-size: 12px; }
</style>
<style>
@media (max-height:610px) {
  .component-dialog.l-tree-picker .l-dialog-body { gap:6px; padding-block:6px 10px; }
  .component-dialog.l-tree-picker .l-dialog-body > .l-tree { --l-tree-height:clamp(106px,100dvh - 324px,264px); }
}
</style>
