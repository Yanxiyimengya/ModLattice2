<script setup lang="ts">
import { computed, nextTick, onMounted, onUnmounted, ref, shallowRef, watch } from 'vue';
import { createDialogManager, LButton, LDialog, LDialogProvider, LGridContainer, LIcon, LInput, LMenu, type MenuItem } from 'lattice-ui';
import { locale, t } from '../../electron/i18n';
import { recentId, type Layout, type Project, type ProjectAction } from './projects';
import { useRecentMotion } from './recentMotion';
import { useRecentSelection } from './recentSelection';
import ProjectItem from './ProjectItem.vue';
import StartIcon from './StartIcon.vue';

const props = defineProps<{ projects: Project[] }>();
const emit = defineEmits<{
  action: [action: ProjectAction, project: Project];
  remove: [paths: string[]];
}>();
const query = defineModel<string>('query', { required: true });
const layout = defineModel<Layout>('layout', { required: true });
const columns = ref(1);
const search = ref<HTMLElement>();
const results = ref<HTMLElement>();
const stopMotion = useRecentMotion(layout, results);
const contextMenu = ref<InstanceType<typeof LMenu>>();
const dialogs = createDialogManager();
const layouts = { list: 'recent.list', grid: 'recent.grid' } as const;
const headers = [
  { key: 'name', label: 'recent.name', asc: 'nameAsc', desc: 'nameDesc' },
  { key: 'path', label: 'recent.path' },
  { key: 'lastUsed', label: 'recent.lastUsed', asc: 'oldest', desc: 'recent' },
] as const;
const fields = headers.filter(field => 'asc' in field);
type Field = typeof fields[number];
type Sort = Field['asc' | 'desc'];
const sort = ref<Sort>('recent');
const current = computed(() => fields.find(f => f.asc === sort.value || f.desc === sort.value)!);
const descending = computed(() => sort.value === current.value.desc);
const directionLabel = computed(() => t(descending.value ? 'recent.descending' : 'recent.ascending'));
const sortItems = computed<MenuItem[]>(() => fields.flatMap(field => {
  const options = field.key === 'lastUsed'
    ? [{ id: field.desc, label: t('recent.newest') }, { id: field.asc, label: t('recent.oldest') }]
    : [{ id: field.asc, label: t('recent.nameAsc') }, { id: field.desc, label: t('recent.nameDesc') }];
  return options.map(item => ({ ...item, icon: item.id === sort.value ? 'check' : undefined }));
}));
const collator = computed(() => new Intl.Collator(locale(), { numeric: true, sensitivity: 'base' }));

function toggleSort(field: Field) {
  const desc = field === current.value ? !descending.value : field.key === 'lastUsed';
  sort.value = desc ? field.desc : field.asc;
}

const visible = computed(() => {
  const term = query.value.trim().toLowerCase();
  const searchPath = (value: string) => window.desktop.pathStyle === 'windows' ? value.replaceAll('/', '\\') : value;
  const pathTerm = searchPath(term);
  const { key } = current.value;
  const direction = descending.value ? -1 : 1;
  return props.projects.filter(project =>
    project.name.toLowerCase().includes(term) || searchPath(project.path.toLowerCase()).includes(pathTerm)
  ).sort((a, b) => {
    if (a.favorite !== b.favorite) return a.favorite ? -1 : 1;
    if (key === 'name') return direction * collator.value.compare(a.name, b.name);
    return direction * a.lastUsed.localeCompare(b.lastUsed) || collator.value.compare(a.name, b.name);
  });
});

const { rows, selected, focused, targets, choose, selectAll, clear } = useRecentSelection(visible);
watch(rows, stopMotion);
const menuItems = computed<MenuItem[]>(() => {
  const count = targets.value.length;
  if (!count) return [];
  if (count > 1) return [{ id: 'remove', label: t('recent.removeMany', { count }), icon: 'trash', shortcut: 'Delete' }];
  const project = targets.value[0];
  const remove: MenuItem = { id: 'remove', label: t('recent.remove'), icon: 'trash', shortcut: 'Delete' };
  if (project.metadataError) return [remove];
  return [
    { id: 'open', label: t('common.open'), icon: 'folder' },
    { id: 'reveal', label: t('recent.reveal'), icon: 'folderFilled' },
    { id: 'edit', label: t('recent.edit') },
    { id: 'favorite', label: t(project.favorite ? 'recent.unfavorite' : 'recent.favorite') },
    { id: 'divider', label: '', separator: true },
    remove,
  ];
});

function openContext(event: MouseEvent, id: string) {
  if (!selected.value.has(id)) choose(id);
  else focused.value = id;
  const button = (event.currentTarget as HTMLElement).querySelector<HTMLButtonElement>('.open-project');
  contextMenu.value?.openAt(event, button ?? undefined);
}

const pendingRemove = shallowRef<Project[]>();
const removeForm = ref<HTMLFormElement>();

function runCommand(action: string) {
  const items = targets.value;
  if (!items.length) return;
  if (action !== 'remove') {
    if (items.length === 1 && !items[0].metadataError) emit('action', action as ProjectAction, items[0]);
    return;
  }
  pendingRemove.value = [...items];
  nextTick(() => removeForm.value?.querySelector<HTMLButtonElement>('button[type=submit]')?.focus({ preventScroll: true }));
}

function confirmRemove() {
  const items = pendingRemove.value;
  pendingRemove.value = undefined;
  if (!items?.length) return;
  const paths = new Set(items.map(project => project.path));
  if (paths.size === targets.value.length && targets.value.every(project => paths.has(project.path))) {
    emit('remove', [...paths]);
  }
}

function focusRow(index: number) {
  const button = results.value?.querySelectorAll<HTMLButtonElement>('.open-project')[index];
  button?.focus({ preventScroll: true });
  button?.scrollIntoView({ block: 'nearest' });
}

watch(query, () => results.value?.scrollTo(0, 0));
watch([layout, sort], () => {
  if (focused.value) focusRow(rows.value.findIndex(row => row.id === focused.value));
  else results.value?.scrollTo(0, 0);
}, { flush: 'post' });

function focusSearch() {
  const input = search.value?.querySelector('input');
  input?.focus();
  input?.select();
}
function selectProject(path: string) {
  const id = recentId(path);
  const index = rows.value.findIndex(row => row.id === id);
  if (index < 0) return;
  choose(id);
  focusRow(index);
}
defineExpose({ focusSearch, selectProject });

function searchKeydown(event: KeyboardEvent) {
  if (event.isComposing || !(event.target instanceof HTMLInputElement)) return;
  if (event.key === 'Escape') query.value = '';
  const first = visible.value[0];
  if (event.key === 'Enter' && first && !first.metadataError) emit('action', 'open', first);
  if (event.key === 'ArrowDown' && rows.value.length) {
    event.preventDefault();
    choose(rows.value[0].id);
    focusRow(0);
  }
}

function move(event: KeyboardEvent, at: number) {
  if (event.isComposing || event.altKey || event.defaultPrevented) return;
  const width = layout.value === 'grid' ? columns.value : 1;
  const last = rows.value.length - 1;
  const steps: Record<string, number> = {
    ArrowUp: -width, ArrowDown: width, ArrowLeft: -1, ArrowRight: 1, Home: -at, End: last - at,
  };
  if (!Object.hasOwn(steps, event.key)) return;
  event.preventDefault();
  const ctrl = event.ctrlKey || event.metaKey;
  if (event.key === 'ArrowUp' && at < width && !event.shiftKey && !ctrl) return focusSearch();
  let to = at + steps[event.key];
  // In a short final row, move down to its last item.
  if (event.key === 'ArrowDown' && to > last && Math.floor(at / width) < Math.floor(last / width)) to = last;
  if (!rows.value[to]) return;
  if (!ctrl || event.shiftKey) choose(rows.value[to].id, event);
  focusRow(to);
}

function launcherKeydown(event: KeyboardEvent) {
  if (event.defaultPrevented || event.isComposing || event.altKey || event.shiftKey) return;
  const ctrl = event.ctrlKey || event.metaKey;
  const all = ctrl && event.key.toLowerCase() === 'a';
  const removeKey = !ctrl && event.key === 'Delete' && targets.value.length > 0;
  const enterResults = !ctrl && (event.target === document.body || event.target === results.value) &&
    (event.key === 'ArrowDown' || event.key === 'ArrowRight');
  if (!all && !removeKey && !enterResults) return;
  if (!results.value?.getClientRects().length || !rows.value.length ||
      document.querySelector('dialog[open], [role=menu]:not([inert])') ||
      (event.target instanceof Element && event.target.closest('input, textarea, select, [contenteditable=true]'))) return;
  event.preventDefault();
  if (removeKey) return runCommand('remove');
  if (all) selectAll();
  else choose(rows.value[0].id);
  focusRow(rows.value.findIndex(row => row.id === focused.value));
}
onMounted(() => window.addEventListener('keydown', launcherKeydown));
onUnmounted(() => window.removeEventListener('keydown', launcherKeydown));
</script>

<template>
  <section class="recent" aria-labelledby="recent-heading">
    <header class="toolbar">
      <h1 id="recent-heading">{{ t('recent.heading') }}</h1>
      <span v-if="visible.length && selected.size < 2" class="project-count">{{ visible.length }}</span>
      <span v-if="selected.size > 1" class="selection-count" role="status">{{ t('recent.selected', { count: selected.size }) }}</span>
      <LButton v-if="selected.size > 1" variant="subtle" icon="trash" class="selection-remove" @click="runCommand('remove')">
        {{ t('common.remove') }}
      </LButton>
      <div ref="search" class="search" @keydown="searchKeydown">
        <LInput v-model="query" type="search" :label="t('recent.search')" icon="search" :placeholder="t('recent.search')"/>
      </div>
      <LMenu :items="sortItems" :label="t('recent.sort')" @select="sort = $event as Sort">
        <template #trigger="{ opened, controls, toggle }">
          <LButton variant="subtle" class="sort-trigger" :class="{ 'grid-sort': layout === 'grid' }" :label="t('recent.sort')" aria-haspopup="menu"
                  :aria-description="t(current.label) + ' ' + directionLabel"
                  :aria-expanded="opened" :aria-controls="controls" @click="toggle">
            <StartIcon v-if="layout === 'list'" name="sort"/>
            <span v-else>{{ t(current.label) }}</span>
            <StartIcon name="triangle" class="sort-indicator" :class="{ ascending: !descending }"/>
          </LButton>
        </template>
      </LMenu>
      <div class="layouts" role="group" :aria-label="t('recent.views')">
        <LButton v-for="(label, id) in layouts" :key="id" class="icon-button" variant="subtle" :label="t(label)"
                :aria-pressed="layout === id" @click="layout = id">
          <StartIcon :name="id"/>
        </LButton>
      </div>
    </header>
    <div ref="results" class="results" @click.self="clear">
      <Transition v-if="rows.length" name="head">
        <div v-if="layout === 'list'" class="sort-header" role="group" :aria-label="t('recent.sortBy')">
          <template v-for="field in headers" :key="field.key">
            <LButton variant="subtle" v-if="'asc' in field" :data-field="field.key"
                    :aria-description="field === current ? directionLabel : undefined"
                    :aria-pressed="field === current" @click="toggleSort(field)">
              {{ t(field.label) }}
              <StartIcon name="triangle" class="sort-indicator" :class="{ ascending: !descending }"/>
            </LButton>
            <span v-else>{{ t(field.label) }}</span>
          </template>
        </div>
      </Transition>
      <div v-if="!rows.length" class="empty" role="status">
        <LIcon :name="query ? 'search' : 'layers'"/>
        <strong>{{ t(query ? 'recent.noMatch' : 'recent.empty') }}</strong>
        <LButton v-if="query" variant="subtle" @click="query = ''; focusSearch()">{{ t('menu.clear') }}</LButton>
        <p v-else>{{ t('project.emptyHint') }}</p>
      </div>
      <LMenu v-else ref="contextMenu" class="project-menu" :items="menuItems"
             :label="targets.length === 1 ? targets[0].name : t('recent.heading')" @select="runCommand">
        <template #trigger="{ opened, controls, toggle }">
          <LGridContainer :class="layout" :columns="layout === 'grid' ? 'auto' : 1" :animated="layout === 'grid'"
                          :min-item-width="254" :gap="layout === 'grid' ? 10 : 0" @columns-change="columns = $event"
                          @click.self="clear" @click.capture="opened && toggle()" @keydown.up.stop @keydown.down.stop>
            <ProjectItem v-for="({ id, project }, i) in rows" :key="id" :project="project"
                         :selected="selected.has(id)" :tab-stop="id === (focused ?? rows[0].id)"
                         :controls="focused === id ? controls : undefined" @focus="focused = id"
                         @choose="choose(id, $event)" @navigate="move($event, i)" @context="openContext($event, id)"
                         @remove="choose(id); runCommand('remove')"
                         @action="(action, item) => emit('action', action, item)"/>
          </LGridContainer>
        </template>
      </LMenu>
    </div>
    <LDialog v-no-tooltips :model-value="!!pendingRemove" :title="t('recent.remove')" close-on-backdrop class="remove-recent-dialog"
             @update:model-value="!$event && (pendingRemove = undefined)">
      <form v-if="pendingRemove" ref="removeForm" @submit.prevent="confirmRemove">
        <p class="l-dialog-message">
          {{ pendingRemove.length === 1 ? t('recent.confirmOne', { name: pendingRemove[0].name })
            : t('recent.confirmMany', { count: pendingRemove.length }) }}
        </p>
        <ul v-if="pendingRemove.length > 1" class="remove-list">
          <li v-for="project in pendingRemove" :key="project.path">{{ project.name }}</li>
        </ul>
        <div class="l-dialog-actions">
          <LButton type="button" @click="pendingRemove = undefined">{{ t('common.cancel') }}</LButton>
          <LButton type="submit" variant="danger" icon="trash" autofocus>{{ t('common.remove') }}</LButton>
        </div>
      </form>
    </LDialog>
    <LDialogProvider :manager="dialogs"/>
  </section>
</template>

<style scoped>
.recent {
  --gutter: max(clamp(16px, 2.5vw, 36px), (100% - 1200px) / 2);
  display: flex;
  flex-direction: column;
  min-width: 0;
}
.toolbar {
  margin-inline: var(--gutter);
  flex: 0 0 var(--heading-height);
  display: flex;
  align-items: center;
  gap: 7px;
  border-bottom: 1px solid var(--l-line-strong);
}
h1 { font-size: 18px; font-weight: 600; white-space: nowrap; }
.project-count { font-variant-numeric:tabular-nums; font-size:12px; color:var(--l-text-2); background:var(--l-line); padding:1px 7px; border-radius:var(--l-radius); }
.selection-count { color: var(--l-text-2); white-space: nowrap; font-size: 12px; margin-left: 4px; }
.selection-remove { --l-control-h: 26px; font-size: 12px; color: var(--l-danger); padding-inline: 8px; }
.remove-recent-dialog { width: var(--l-dialog-sm); }
.remove-list { margin: 10px 0 0; padding: 0 0 0 18px; max-height: 28vh; overflow: auto; color: var(--l-text-2); font-size: 12.5px; line-height: 1.65; }
.project-menu { display: block; }
.recent :deep(.l-dialog-message) { overflow-wrap: anywhere; }
.search { margin-left: auto; width: clamp(175px, 21vw, 285px); min-width: 0; }
.search :deep(.l-field:has(input[type="search"])) { border-radius: var(--l-control-radius); }
.search :deep(input::placeholder) { color: var(--l-text-2); }
.layouts {
  --button-width: 32px;
  position: relative;
  display: flex;
  gap: 2px;
  padding-inline: 7px 4px;
  border-left: 1px solid var(--l-line-strong);
}
.layouts::before {
  content: '';
  position: absolute;
  inset: 0 auto 0 7px;
  width: var(--button-width);
  background: var(--l-accent-soft);
  box-shadow: inset 0 0 0 1px color-mix(in srgb, var(--l-accent) 22%, transparent);
  border-radius: var(--l-control-radius);
  pointer-events: none;
}
.layouts:has(> :last-child[aria-pressed="true"])::before { translate: calc(100% + 2px) 0; }
.icon-button { color: var(--l-text-2); width: var(--button-width); min-width: 0; height: 30px; padding: 0; }
.layouts .icon-button[aria-pressed="true"] { color: var(--l-accent); background: transparent; box-shadow: none; }
.results {
  --icon-size: 34px;
  --list-gap: 12px;
  --list-columns: var(--icon-size) minmax(0, 1fr) minmax(0, 1.8fr) 124px 30px;
  --header-height: 36px;
  container-type: inline-size;
  flex: 1;
  overflow-y: auto;
  overflow-x: hidden;
  scrollbar-gutter: stable;
  padding: 0 var(--gutter) 14px;
}
.results:has(.list) { scroll-padding-top: var(--header-height); }
.sort-header {
  position: sticky;
  top: 0;
  z-index: 1;
  display: grid;
  grid-template-columns: 1fr 1fr minmax(148px, 1fr);
  column-gap: var(--list-gap);
  height: var(--header-height);
  padding-inline: 10px 6px;
  background: var(--l-surface);
  border-bottom: 1px solid var(--l-line);
}
.sort-header > *, .sort-trigger {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  font-size: 12px;
  color: var(--l-text-2);
  border-radius: var(--l-control-radius);
  white-space: nowrap;
  transition: background-color var(--l-fast), color var(--l-fast);
}
.sort-header > * {
  justify-content: flex-start;
  min-height: 0;
  margin-inline: calc(var(--list-gap) / -2);
  padding-inline: calc(var(--list-gap) / 2);
}
.sort-header button:first-child {
  margin-left: -10px;
  padding-left: calc(10px + var(--icon-size) + var(--list-gap));
}
.sort-header button:last-child {
  justify-content: flex-end;
  margin-right: -6px;
  padding-right: calc(6px + 30px + var(--list-gap));
}
.sort-header button:hover, .sort-trigger:hover, .sort-trigger[aria-expanded="true"] {
  background: var(--l-line);
  color: var(--l-text);
}
.sort-header [aria-pressed="true"]:not(:hover) { background: transparent; color: var(--l-text); font-weight: 500; }
.sort-trigger { padding: 0; --l-control-h: 34px; width: 44px; min-width: 44px; gap: 2px; overflow: hidden; }
.sort-trigger.grid-sort { width: max-content; min-width: 84px; padding-inline: 12px; gap: 6px; }
.sort-indicator {
  width: 12px;
  height: 12px;
  fill: currentColor;
  stroke-width: 1;
  transition: transform var(--l-motion) var(--l-ease);
}
.sort-indicator.ascending { transform: scaleY(-1); }
.sort-header [aria-pressed="false"] .sort-indicator { visibility: hidden; }
@container (min-width: 720px) {
  .sort-header { grid-template-columns: var(--list-columns); }
  .sort-header button:first-child, .sort-header button:last-child { grid-column: span 2; }
}
.grid { padding-top: 16px; }
.empty { display:flex; min-height:80%; align-items:center; justify-content:center; flex-direction:column; gap:8px; color:var(--l-text-2); text-align:center; }
.empty .l-icon { width:38px; height:38px; margin-bottom:6px; color:var(--l-text-3); }
.empty strong { font-size:16px; font-weight:550; color:var(--l-text); }
.empty p { max-width:36em; text-wrap:balance; }
.empty .l-button { color:var(--l-accent); }
.head-leave-active { margin-bottom: calc(-1 * var(--header-height)); pointer-events: none; }
@media (prefers-reduced-motion: reduce) {
  .head-leave-active { visibility: hidden; }
}
@media (prefers-reduced-motion: no-preference) {
  .layouts::before { transition: translate 200ms var(--l-ease); }
  .sort-trigger {
    interpolate-size: allow-keywords;
    transition: width 220ms var(--l-ease), min-width 220ms var(--l-ease), padding 220ms var(--l-ease),
                background-color var(--l-fast), color var(--l-fast);
  }
  .sort-trigger span { animation: sort-label 120ms 120ms backwards; }
  @keyframes sort-label { from { opacity: 0; } }
  .head-enter-active { transition: opacity 150ms 65ms, translate 200ms var(--l-ease); }
  .head-leave-active { transition: opacity 100ms, translate 120ms var(--l-ease); }
  .head-enter-from, .head-leave-to { opacity: 0; translate: 0 -6px; }
}
@media (max-width: 620px) {
  h1 { font-size: 16px; }
  .toolbar { gap: 4px; }
  .recent { --gutter: 10px; }
  .results { --list-gap: 7px; }
  .layouts { --button-width: 28px; }
}
</style>
