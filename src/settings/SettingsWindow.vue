<script lang="ts">
import type { IconName } from 'lattice-ui';

export interface SettingField {
  id: string;
  label: string;
  icon?: IconName;
  keywords?: string;
  modified?: boolean;
}
export interface SettingSection {
  id: string;
  label: string;
  icon: IconName;
  fields: SettingField[];
  subsections?: boolean;
}
</script>

<script setup lang="ts">
import { t } from '../../electron/i18n';
import { computed, ref, watch } from 'vue';
import { LButton, LCheckbox, LDialog, LInput, LTabs, LTree, type Option, type TreeNode } from 'lattice-ui';

const props = defineProps<{
  title: string;
  tabs?: Option[];
  sections?: SettingSection[];
  placeholder?: string;
  filterChanges?: boolean;
  single?: boolean;
}>();
const open = defineModel<boolean>({ required: true });
const tab = defineModel<string>('tab', { default: '' });
const query = defineModel<string>('query', { default: '' });
const selected = defineModel<string | null>('category', { default: 'all' });
const modified = ref(false);
const panel = ref<HTMLElement>();
const expanded = ref<string[]>([]);
const matches = computed(() => {
  const words = query.value.toLowerCase().trim().split(/\s+/);
  return (props.sections ?? []).map(s => ({
    ...s, fields: s.fields.filter(f => {
      if (modified.value && !f.modified) return false;
      const text = [s.label, f.label, f.id, f.keywords].join(' ').toLowerCase();
      return words.every(w => text.includes(w));
    }),
  })).filter(s => s.fields.length);
});
const showAll=computed(()=>!props.single||!!query.value.trim());
const nodes = computed<TreeNode[]>(() => [
  ...showAll.value?[{ id: 'all', label: t('common.all'), icon: 'list' as const }]:[],
  ...matches.value.map(({ id, label, icon, subsections, fields }) => ({
    id, label, icon,
    children: subsections ? fields.map(field => ({
      id: id + '.' + field.id, label: field.label, icon: field.icon,
    })) : undefined,
  })),
]);
const active = computed(() => nodes.value.some(n =>
  n.id === selected.value || n.children?.some(child => child.id === selected.value)) ? selected.value! : nodes.value[0]?.id??'all');
const visible = computed(() => matches.value.flatMap(section => {
  if (active.value === 'all' || section.id === active.value) return [section];
  if (!section.subsections) return [];
  const fields = section.fields.filter(f => section.id + '.' + f.id === active.value);
  return fields.length ? [{ ...section, fields }] : [];
}));
watch([open, tab], () => {
  selected.value = props.single?props.sections?.[0]?.id??'all':'all';
  expanded.value = (props.sections ?? []).filter(s => s.subsections).map(s => s.id);
  modified.value = false;
  if (props.sections) query.value = '';
});
watch([query, modified], () => { if (props.sections) selected.value = 'all'; });
watch([active, tab, query, modified, open], () => panel.value?.scrollTo(0, 0), { flush: 'post' });
</script>

<template>
  <LDialog v-model="open" :title="title" class="settings-window" :class="{'single-settings':single}" :close-on-backdrop="false">
    <LTabs v-if="tabs" v-model="tab" :tabs="tabs" :reorderable="false" :label="t('settings.tabs', { title })"/>
    <div v-if="!single" class="settings-toolbar">
      <LInput v-model="query" icon="search" type="search" :label="placeholder || t('settings.search')"
              :placeholder="placeholder || t('settings.search')" @keydown.esc="(event: KeyboardEvent) => {
                if (query && !event.isComposing) { event.preventDefault(); event.stopPropagation(); query = ''; }
              }"/>
      <LCheckbox v-if="filterChanges" v-model="modified" :label="t('settings.modified')"/>
      <slot name="filters"/>
    </div>
    <div class="settings-split" :class="{ full: !sections }">
      <aside v-if="sections" class="settings-nav">
        <LInput v-if="single" v-model="query" icon="search" type="search" :label="t('settings.search')" :placeholder="t('common.search')"
          @keydown.esc="(e:KeyboardEvent)=>{ if(query&&!e.isComposing){e.stopPropagation();e.preventDefault();query='';} }"/>
        <LTree class="categories" :label="t('settings.categories', { title })" :nodes="nodes" :model-value="active"
               v-model:expanded="expanded" @update:model-value="selected = $event" :row-height="single?35:30"/>
      </aside>
      <div ref="panel" class="settings-panel">
        <slot v-if="open" name="content" :active="active">
          <template v-for="group in visible" :key="tab + group.id + (query ? '-filter' : '')">
            <slot :group="group"/>
          </template>
          <p v-if="!visible.length" class="empty" role="status">{{ query ? t('settings.noResults') : t('settings.noChanges') }}</p>
        </slot>
      </div>
    </div>
    <div class="settings-footer">
      <slot name="footer" :active="active">
        <LButton @click="open = false">{{ t('common.close') }}</LButton>
      </slot>
    </div>
  </LDialog>
</template>

<style scoped>
.settings-window {
  width: var(--l-dialog-xl);
  color: var(--l-text);
  font-size: 13px;
  --l-property-h: 29px;
  --l-property-label-width: clamp(115px, 32%, 190px);
}
.settings-window[open] { display: grid; grid-template-rows: auto minmax(0,1fr); height: var(--l-dialog-xl-height); }
.settings-window :deep(.l-dialog-body) {
  display: flex; flex-direction: column; min-height: 0; min-width: 0; gap: 10px;
  padding: 8px 16px 14px; color: var(--l-text);
}
.settings-toolbar, .settings-footer { display: flex; gap: 12px; align-items: center; }
.settings-toolbar :deep(.l-field) { flex: 1; min-width: 0; }
.settings-toolbar :deep(label) { white-space: nowrap; }
.settings-split {
  display: grid; grid-template-columns: clamp(130px, 23%, 190px) minmax(0,1fr);
  grid-template-rows: minmax(0,1fr); flex: 1; min-height: 0;
  border: 1px solid var(--l-line-strong); border-radius: var(--l-radius); overflow: hidden;
}
.settings-split.full { grid-template-columns: minmax(0,1fr); }
.settings-nav { display:flex; flex-direction:column; min-width:0; min-height:0; background:var(--l-bg); border-right:1px solid var(--l-line); }
.settings-nav > .l-field { margin:10px 9px 4px; min-width:0; flex:none; }
.categories { padding:6px; flex:1; min-height:0; min-width:0; overflow:auto; }
.single-settings .settings-panel {padding:18px 20px;}
.single-settings .settings-split {border-color:var(--l-line);}
.single-settings .settings-panel :deep(.l-property-label){line-height:1.4}
.single-settings .settings-panel :deep(.settings-sheet) {display:grid;gap:14px;min-width:0}
.single-settings .settings-panel :deep(.settings-sheet:not(:last-child)) {margin-bottom:20px}
.single-settings .settings-footer {padding-inline:4px}
.single-settings .settings-panel :deep(.settings-sheet h3) {display:flex;align-items:center;gap:8px;font-size:14px;margin:0 0 3px;padding:0 0 10px;border-bottom:1px solid var(--l-line)}
.single-settings .settings-panel :deep(.settings-sheet h3 .l-icon){color:var(--l-accent);width:17px;height:17px}
.categories :deep(.l-tree-arrow:not(.l-tree-toggle)) { display: none; }
.categories :deep(.l-tree-label) { white-space: normal; overflow-wrap: anywhere; line-height: 1.1; }
.settings-panel { background: var(--l-surface); padding: 9px; overflow: auto; overscroll-behavior: contain; min-width: 0; }
.settings-panel :deep(.l-property-content:not([hidden])) { gap: 8px; padding: 9px 10px 12px; }
.settings-panel :deep(.l-property-group) { min-width: 0; margin: 0 0 4px; }
.settings-panel :deep(.l-property-row) { min-width: 0; }
/* Let a wrapped label contribute to the control row's height. */
.settings-panel :deep(.l-property-row > :is(.l-property-label, .l-property-reset)) {
  grid-area: 2 / 1; margin-inline-end: var(--l-gap); translate: none;
}
.settings-panel :deep(.l-property-row:has(> .l-property-reset) > .l-property-label) {
  margin-inline-end: calc(var(--l-gap) + var(--l-control-h) - 5px);
}
.settings-panel :deep(.l-property-label) {
  color: var(--l-text-2); white-space: normal; overflow-wrap: anywhere; line-height: 1.2;
}
.settings-panel :deep(.l-number) { width: 100%; max-width: 175px; }
.settings-panel :deep(.l-property-inspector) { padding: 0; background: transparent; }
.settings-footer { justify-content: flex-end; gap: 8px; flex-wrap: wrap; }
.settings-footer :deep(.l-button:last-child) { min-width: 80px; }
.settings-footer :deep(p) { margin-right: auto; color: var(--l-text-2); font-size: 12px; }
.settings-window :deep([role=alert]) { color: var(--l-danger); }
.empty { padding: 32px 8px; text-align: center; color: var(--l-text-2); }
@media (max-width: 670px) {
  .settings-window { --l-property-label-width: 112px; }
  .settings-split { grid-template-columns: 130px minmax(0,1fr); }
  .categories { padding-inline: 2px; --l-tree-indent: 9px; }
  .categories :deep(.l-tree-label) { font-size: 12px; }
  .settings-panel,.single-settings .settings-panel { padding: 8px; }
  .settings-panel :deep(.l-property-content:not([hidden])) { padding: 6px 4px; }
}
@media (max-height: 510px) {
  .settings-window :deep(.l-dialog-body) { padding: 4px 10px 7px; gap: 6px; }
}
</style>
