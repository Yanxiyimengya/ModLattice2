<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, useId, watch } from 'vue';
import { LButton, LIcon, LMenu, LTooltip, type MenuItem } from 'lattice-ui';
import { display, msg, t, type Text } from '../../electron/i18n';
import { shortcutFor } from '../settings/commands';
import type { LogEntry } from './consoleMessages';
import { rowHeight, rowLayout, type LogView } from './logView';

const props = defineProps<{ view: LogView; label: string; empty?: string }>();
const emit = defineEmits<{ notify: [message: Text]; clearLogs: [] }>();
const { view } = props;
const { state } = view;
const count = computed(view.length);
const current = computed(() => view.at(view.cursorIndex()));
const prefix = useId() + '-log-';
const icons = { info: 'info', warning: 'alert', error: 'close' } as const;
const list = ref<HTMLElement>();
const menu = ref<InstanceType<typeof LMenu>>();
const geometry = computed(() => rowLayout(view));
const trackHeight = computed(() => geometry.value.top(count.value));
const height = ref(0);
const rendered = computed(() => {
  const { indexAt, top } = geometry.value;
  const first = Math.max(0, indexAt(state.offset) - 4);
  const end = Math.min(count.value, indexAt(state.offset + height.value) + 5);
  const indexes: number[] = [];
  for (let i = first; i < end; i++) indexes.push(i);
  // Keep aria-activedescendant mounted when the user scrolls away from it.
  const cursor = view.cursorIndex();
  if (cursor >= 0 && cursor < first) indexes.unshift(cursor);
  else if (cursor >= end) indexes.push(cursor);
  return indexes.map(index => ({ index, row: view.at(index)!, top: top(index) }));
});

function readScroll() {
  const el = list.value;
  if (!el?.clientHeight) return; // v-show hides inactive dock tabs.
  state.offset = el.scrollTop;
  state.atEnd = view.follow && el.scrollHeight - el.clientHeight - el.scrollTop <= 1;
}
function layout() {
  const el = list.value;
  if (!el?.clientHeight) return;
  height.value = el.clientHeight;
  el.scrollTop = state.atEnd ? el.scrollHeight : state.offset;
  readScroll();
}
function reveal(index: number, details = false) {
  const el = list.value;
  if (!el?.clientHeight) return;
  const top = geometry.value.top(index);
  const bottom = details ? geometry.value.top(index + 1) : top + rowHeight;
  if (top < el.scrollTop) el.scrollTop = top;
  else if (bottom > el.scrollTop + el.clientHeight) el.scrollTop = Math.max(top, bottom - el.clientHeight);
  readScroll();
}
const observer = new ResizeObserver(layout);
onMounted(() => { observer.observe(list.value!); layout(); });
const detailIds = new WeakMap<Element, string>();
function measure(el: HTMLElement) {
  const id = detailIds.get(el);
  if (!id) return;
  const previous = state.expanded.get(id);
  const size = el.offsetHeight;
  if (!previous || !size || previous === size) return;
  const index = view.position(id);
  if (geometry.value.top(index + 1) <= state.offset) state.offset += size - previous;
  state.expanded.set(id, size);
}
const detailsObserver = new ResizeObserver(entries => {
  for (const entry of entries) measure(entry.target as HTMLElement);
});
const vMeasure = {
  mounted(el: HTMLElement, { value }: { value: string }) {
    detailIds.set(el, value);
    detailsObserver.observe(el);
    measure(el);
  },
  unmounted(el: HTMLElement) { detailsObserver.unobserve(el); },
};
onBeforeUnmount(() => { observer.disconnect(); detailsObserver.disconnect(); });
// Read the old extent before patching, even if scroll events are still queued.
watch(count, readScroll);
watch(trackHeight, layout, { flush: 'post' });

function focus() { list.value?.focus({ preventScroll: true }); }
function pick(event: MouseEvent, index: number) {
  focus();
  view.select(index, event.shiftKey, event.ctrlKey || event.metaKey);
}
function target(index: number) {
  focus();
  const id = view.at(index)!.id;
  if (state.selected.has(id)) state.cursor = id;
  else view.select(index);
}
async function toggleDetails(index: number) {
  const id = view.at(index)?.id;
  if (!id) return;
  focus();
  const open = !state.expanded.has(id);
  state.atEnd = false;
  if (open) state.expanded.set(id, 56);
  else state.expanded.delete(id);
  await nextTick();
  const position = view.position(id);
  if (position >= 0) reveal(position, open);
}
function activate(index: number) {
  const action = view.at(index)?.action;
  if (action?.primary && !action.disabled) action.run();
  else void toggleDetails(index);
}
function detailsLabel(id: string) {
  return state.expanded.has(id) ? t('workbench.hideDetails') : t('workbench.details');
}

function detailsMeta(row: LogEntry) {
  const records = row.records;
  let time = '';
  if (records?.[0].time) {
    // Do not format thousands of timestamps on every repeat.
    time = records.length > 4 ? records[0].time + ' … ' + records.at(-1)!.time
      : records.map(record => record.time).join(' / ');
  }
  const origin = row.game ? t(row.game.stream ? 'runtime.source' : 'runtime.session') + ' ' + row.game.run.slice(0, 5)
    : t('runtime.editor');
  return [origin, row.source, row.game?.severity, time].filter(Boolean).join(', ');
}
async function copy(text: string) {
  try { await navigator.clipboard.writeText(text); }
  catch { emit('notify', msg('workbench.copyFailed')); }
}

const detailCopy = ref<string>();
const commands = computed<MenuItem[]>(() => {
  const items: MenuItem[] = [{ id: 'copy', label: t('commands.copy'), shortcut: shortcutFor('copy'), icon: 'copy' }];
  if (detailCopy.value !== undefined) return items;
  items.push({ id: 'copyRecords', label: t('workbench.copyRecords') });
  items.push({ id: 'selectAll', label: t('commands.selectAll'), shortcut: shortcutFor('selectAll') });
  const row = current.value;
  if (!row) return items;
  items.push({ id: 'line', label: '', separator: true },
    { id: 'details', label: detailsLabel(row.id), icon: 'eye', shortcut: t('workbench.space') });
  if (row.action) items.push({ id: 'action', icon: row.action.icon, disabled: row.action.disabled,
    label: display(row.action.tooltip) });
  if (view.follow) items.push({ id: 'end', label: '', separator: true },
    { id: 'clearLogs', label: t('workbench.clearLogs'), icon: 'trash' });
  return items;
});
function command(id: string) {
  if (id === 'copy') void copy(detailCopy.value ?? view.text());
  if (id === 'copyRecords') void copy(view.text(true));
  if (id === 'clearLogs') emit('clearLogs');
  if (id === 'selectAll') view.selectAll();
  if (id === 'details' && current.value) void toggleDetails(view.cursorIndex());
  if (id === 'action' && !current.value?.action?.disabled) current.value?.action?.run();
}
function context(event: MouseEvent, index: number) {
  target(index);
  detailCopy.value = undefined;
  menu.value?.openAt(event, list.value);
}
async function keyboardMenu(index: number) {
  reveal(index);
  await nextTick();
  const el = document.getElementById(prefix + index);
  if (!el) return;
  const rect = el.getBoundingClientRect();
  context(new MouseEvent('contextmenu', { clientX: rect.left + 32, clientY: rect.bottom }), index);
}
function detailContext(event: MouseEvent, row: LogEntry) {
  const el = event.currentTarget as HTMLElement;
  const selection = window.getSelection();
  detailCopy.value = selection && !selection.isCollapsed && el.contains(selection.anchorNode)
    ? selection.toString() : display(row.message);
  menu.value?.openAt(event, el);
}
function key(event: KeyboardEvent) {
  if (event.defaultPrevented || event.isComposing || event.altKey) return;
  const ctrl = event.ctrlKey || event.metaKey;
  const cursor = view.cursorIndex();
  const last = count.value - 1;
  const { indexAt, top } = geometry.value;
  const page = Math.max(rowHeight, height.value - rowHeight);
  const from = cursor >= 0 ? cursor : indexAt(state.offset);
  let index: number | undefined;

  if (ctrl && event.key.toLowerCase() === 'a') view.selectAll();
  else if (ctrl && event.key.toLowerCase() === 'c') {
    if (state.selected.size) void copy(view.text());
  } else if ((event.key === 'ContextMenu' || (event.shiftKey && event.key === 'F10')) && last >= 0) {
    void keyboardMenu(from);
  } else if (event.key === 'Escape') {
    if (state.expanded.has(state.cursor)) void toggleDetails(cursor);
    else if (state.expanded.size) state.expanded.clear();
    else view.clear();
  } else if (event.key === 'ArrowDown') index = cursor >= 0 ? cursor + 1 : from;
  else if (event.key === 'ArrowUp') index = cursor >= 0 ? cursor - 1 : from;
  else if (event.key === 'Home') index = 0;
  else if (event.key === 'End') index = last;
  else if (event.key === 'PageDown') index = Math.max(from + 1, indexAt(top(from) + page));
  else if (event.key === 'PageUp') index = Math.min(from - 1, indexAt(top(from) - page));
  else if (event.key === 'Enter' && cursor >= 0) activate(cursor);
  else if (event.key === ' ' && last >= 0) {
    if (ctrl) view.select(from, false, true);
    else void toggleDetails(from);
  } else return;
  event.preventDefault();
  event.stopPropagation();
  if (index === undefined || last < 0) return;
  index = Math.max(0, Math.min(last, index));
  if (ctrl && !event.shiftKey) state.cursor = view.at(index)!.id;
  else view.select(index, event.shiftKey, ctrl);
  reveal(index);
}
</script>

<template>
  <LMenu ref="menu" class="log" :items="commands" :label="label" @select="command">
    <template #trigger>
      <slot/>
      <div ref="list" class="log-list" role="listbox" :aria-label="label" aria-multiselectable="true"
           :aria-activedescendant="current ? prefix + view.cursorIndex() : undefined" tabindex="0"
           @scroll.passive="readScroll" @keydown.self="key" @click.self="view.clear()" @contextmenu.self.prevent="view.clear()">
        <div class="log-track" :style="{ height: trackHeight + 'px' }">
          <div v-for="{ row, index, top } in rendered" :key="row.id" class="log-item" :style="{ top: top + 'px' }">
            <div :id="prefix + index" class="log-row" :class="{ current: row.id === state.cursor }" :data-level="row.level"
                 role="option" :aria-selected="state.selected.has(row.id)" :aria-posinset="index + 1" :aria-setsize="count"
                 :style="{ height: rowHeight + 'px' }"
                 @click="pick($event, index)" @dblclick.exact="row.action?.primary && activate(index)" @contextmenu.prevent="context($event, index)">
              <LTooltip class="log-toggle" :text="detailsLabel(row.id)">
                <LButton variant="subtle" icon-only icon="chevronRight"
                         :label="detailsLabel(row.id)" :aria-expanded="state.expanded.has(row.id)"
                         :aria-controls="state.expanded.has(row.id) ? prefix + index + '-details' : undefined" :tabindex="-1"
                         @mousedown.prevent @click.stop="toggleDetails(index)" @dblclick.stop/>
              </LTooltip>
              <span class="severity" :class="{ verbose: row.game?.verbose }" role="img"
                    :aria-label="row.game?.verbose ? t('runtime.verbose') : t(`workbench.${row.level}`)"><LIcon :name="icons[row.level]"/></span>
              <time v-if="row.records?.[0].time">{{ row.records[0].time.split('.')[0] }}</time>
              <span v-if="row.game" class="game-origin" :title="detailsMeta(row)">
                {{ row.source || t(row.game.stream ? 'runtime.source' : 'runtime.session') }}
              </span>
              <span v-else-if="view.follow" class="editor-origin">{{ t('runtime.editor') }}</span>
              <span class="log-text">{{ display(row.message) }}</span>
              <LTooltip v-if="row.action" :text="display(row.action.tooltip)">
                <LButton variant="subtle" class="problem" :label="display(row.action.label)" :disabled="row.action.disabled"
                         :icon="row.action.icon" :icon-only="!row.location" :tabindex="-1" @mousedown.prevent
                         @click.stop="target(index); row.action.run()" @dblclick.stop>
                  <span>{{ row.location }}</span>
                </LButton>
              </LTooltip>
              <span v-if="row.records && row.records.length > 1" class="log-count">{{ row.records.length }}</span>
            </div>
            <div v-if="state.expanded.has(row.id)" v-measure="row.id" :id="prefix + index + '-details'" class="log-details" tabindex="0"
                 @contextmenu.prevent="detailContext($event, row)" @keydown.stop @keydown.esc.prevent="toggleDetails(index)">
              <pre tabindex="0">{{ display(row.message) }}</pre>
              <div class="log-meta">{{ detailsMeta(row) }}</div>
              <div v-if="row.path" class="log-path">{{ row.path }}<span v-if="row.location">:{{ row.location }}</span></div>
              <div v-if="row.game?.file" class="log-file">{{ row.game.file }}</div>
            </div>
          </div>
        </div>
        <p v-if="!count" class="log-empty">{{ empty }}</p>
      </div>
    </template>
  </LMenu>
</template>

<style scoped>
.log {
  display: flex;
  flex-direction: column;
  height: 100%;
  min-width: 0;
  font-size: 12.5px;
  --l-control-h: 21px;
}
.log-list { flex: 1; min-height: 0; overflow: hidden auto; overflow-anchor: none; outline: none; container: log / inline-size; }
.log-track { position: relative; }
.log-item { position: absolute; inset-inline: 0; }
.log-row {
  display: flex;
  align-items: center;
  gap: 7px;
  padding: 0 9px 0 4px;
  cursor: default;
  color: var(--l-text);
}
.log-row:hover { background: var(--l-hover); }
.log-row[aria-selected=true] {
  background: color-mix(in srgb, var(--l-accent) 23%, var(--l-surface));
  box-shadow: inset 2px 0 var(--l-accent);
}
.log-row[aria-selected=true]:hover { background: color-mix(in srgb, var(--l-accent) 30%, var(--l-surface)); }
.log-list:focus-visible .current, .log-list:focus-visible:not([aria-activedescendant]), pre:focus-visible {
  outline: 1px solid var(--l-accent);
  outline-offset: -1px;
}
.severity { display: grid; place-items: center; width: 16px; flex: none; color: var(--l-accent-steel); }
.severity .l-icon { width: 16px; height: 16px; stroke-width: 2; }
.severity.verbose { color: var(--l-text-2); }
[data-level=warning] .severity { color: var(--l-accent-amber); }
[data-level=error] .severity .l-icon {
  color: var(--l-danger);
  width: 14px;
  height: 14px;
  border-radius: 50%;
  box-shadow: inset 0 0 0 1.35px;
  stroke-width: 2.75;
}
.editor-origin { display: none; }
.log:has(.log-tools) .editor-origin { display: block; }
.game-origin, .editor-origin {
  color: var(--l-accent-steel); flex: 0 0 78px; font-size: 11.5px;
  white-space: nowrap; text-overflow: ellipsis; overflow: hidden;
}
.log-text { flex: 1; min-width: 0; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
time, .problem { font: 12px var(--l-mono); color: var(--l-text-3); }
time { flex: 0 0 60px; white-space: nowrap; }
[aria-selected=true] :is(time, .problem), .log-row:hover .problem { color: var(--l-text-2); }
.log .l-button { min-height: 0; height: 21px; padding: 0 4px; gap: 4px; }
.log .l-button--icon { width: 21px; padding: 0; }
.log .l-button :deep(svg) { width: 14px; height: 14px; }
.log-toggle { flex: none; margin-right: -3px; }
.log-toggle .l-button { color: var(--l-text-3); }
.log-toggle .l-button:hover, .log-toggle [aria-expanded=true] { color: var(--l-text); }
.log-toggle :deep(svg) { transition: transform var(--l-fast) ease-out; }
.log-toggle [aria-expanded=true] :deep(svg) { transform: rotate(90deg); }
.log-count {
  flex: none;
  min-width: 22px;
  padding-inline: 6px;
  border-radius: 9px;
  font: 600 11px/16px var(--l-font);
  font-variant-numeric: tabular-nums;
  text-align: center;
  color: var(--l-text-2);
  background: color-mix(in srgb, var(--l-text) 11%, transparent);
}
[aria-selected=true] .log-count { color: var(--l-text); }
.log-details {
  margin-left: 14px;
  padding: 4px 10px 6px 34px;
  border-left: 1px solid var(--l-line-strong);
  max-height: 180px;
  overflow: auto;
  background: var(--canvas);
  font: 12px/18px var(--l-mono);
  color: var(--l-text-2);
  overflow-wrap: anywhere;
  user-select: text;
  cursor: text;
}
.log-details pre {
  margin: 0 0 3px;
  font: inherit;
  color: var(--l-text);
  white-space: pre-wrap;
  user-select: text;
}
.log-meta, .log-file { font: 11.5px/17px var(--l-font); color: var(--l-text-3); }
.log-meta { font-variant-numeric: tabular-nums; color: var(--l-text-2); }
.log-path { color: var(--l-accent-steel); }
@container log (max-width: 510px) {
  .game-origin, .log:has(.log-tools) .editor-origin { display: none; }
}
@container log (max-width: 280px) {
  time, .problem span { display: none; }
  .log-row { gap: 3px; padding-inline: 3px; }
  .log-count { padding-inline: 4px; min-width: 18px; }
  .log-details { padding-inline: 6px; }
}
.log-empty { padding: 6px 10px; font-size: 12px; color: var(--l-text-3); pointer-events: none; }
</style>
