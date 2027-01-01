<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, provide, ref, shallowRef, watch } from 'vue';
import { LButton, LDockLayout, LIcon, LInput, LMenu, type DockLayout, type MenuItem } from 'lattice-ui';
import type { Block, Location, Row } from '../../../electron/composition/tree';
import { createBlockDock, destinations, groupPalette, visibleRows, stackHost, type Board, type Action, type Open, type Word } from './board';
import Glyph from './Glyph.vue';
import BlockStack from './BlockStack.vue';
import PuzzleOutline from './PuzzleOutline.vue';
import { useBlockDrag } from './useBlockDrag';
import { useBlockMotion } from './useBlockMotion';

const props = defineProps<{
  board: Board; locked?: boolean; title: (id: string) => string; word: (id: Word) => string;
  create?: (type: string) => Block; actions?: (block: Block) => Action[];
  external?: (transfer: DataTransfer) => Block | undefined;
  issues?: Map<string, string>;
  dock?: DockLayout;
  libraryRatio?: number;
}>();
const emit = defineEmits<{ select: [id: string]; reject: [reason: string]; 'update:dock': [layout: DockLayout] }>();
const defaultDock = computed(() => createBlockDock(props.libraryRatio));
const localDock = shallowRef<DockLayout>(defaultDock.value);
const layout = computed<DockLayout>({
  get: () => props.dock ?? localDock.value,
  set: (next) => {
    if (props.dock) emit('update:dock', next);
    else localDock.value = next;
  },
});
const dockTabs = computed(() => [
  { id: 'library', label: props.word('contents') },
  { id: 'workspace', label: props.word('workspace') },
]);
const view = props.board, model = view.model, registry = model.registry;
const library = ref<HTMLElement>(), canvas = ref<HTMLElement>();
const rows = computed(() => visibleRows(view));
const palette = computed(() => groupPalette(registry.list(), view.query));
function remember(key: 'library' | 'canvas', event: Event) {
  const element = event.currentTarget as HTMLElement;
  if (!element.isConnected) return;
  view.offsets[key] = element.scrollTop;
  if (key === 'canvas') view.offsets.left = element.scrollLeft;
}
function restore() {
  if (library.value) library.value.scrollTop = view.offsets.library;
  canvas.value?.scrollTo(view.offsets.left,view.offsets.canvas);
}
watch(library, el => { if (el) el.scrollTop = view.offsets.library; }, { flush:'post' });
watch(canvas, el => { if (el) el.scrollTo(view.offsets.left, view.offsets.canvas); }, { flush:'post' });
const selected = computed(() => { void view.tree; return model.row(view.selected) ?? model.row(view.tree.id)!; });
const definition = (block: Block) => registry.get(block.type);
const rootTypes = computed(() => new Set(Object.values(definition(view.tree).slots ?? {}).flatMap(s => s.accepts)));
const children = (block: Block) => Object.values(block.slots).some(list => list.length);
const create = (type: string) => props.create?.(type) ?? registry.create(type);
function select(id: string, focus = false) {
  view.selected = id;
  emit('select', id);
  if (focus) nextTick(() => {
    const target = canvas.value?.querySelector<HTMLElement>('[aria-selected=true]');
    target?.focus({ preventScroll: true });
    target?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  });
}
function toggle(row: Row) {
  if (children(row.block)) motion.toggle(row.block.id);
  select(row.block.id);
}
function place(block: Block, at: Location) {
  if (props.locked || !model.canPlace(block, at)) return;
  if (model.row(block.id)) model.move(block.id, at);
  else model.insert(block, at);
  for (let row = model.row(at.parent); row; row = model.row(row.parent)) view.folded.delete(row.block.id);
  if (model.row(block.id)) select(block.id, true);
}
function insert(block: Block) {
  if (props.locked) return;
  // A palette activation prefers a root slot, even with a recursive type selected.
  const root = destinations(model,view.tree,block)[0];
  if (root) return place(block,root);
  for (let row: Row | undefined = selected.value; row; row = model.row(row.parent)) {
    const at = destinations(model, row.block, block)[0];
    if (at) return place(block, at);
  }
  emit('reject', props.word('chooseParent'));
}
function sibling(row: Row, offset: number) {
  return { parent: row.parent, slot: row.slot, index: row.index + offset };
}
const extras = computed(() => props.actions?.(selected.value.block) ?? []);
const menu = computed<MenuItem[]>(() => {
  const row = selected.value, b = row.block;
  const items: MenuItem[] = extras.value.map(item => ({ id: 'custom:' + item.id, label: item.label }));
  if (props.locked) return items;
  if (row.depth) {
    if (items.length) items.push({ id: 'separator', label: '', separator: true });
    if (children(b)) items.push({ id:'fold', label:props.word(view.folded.has(b.id) ? 'expand' : 'collapse') });
    if (model.canSplit(b.id)) {
      const slot = definition(model.row(row.parent)!.block).slots![row.slot];
      items.push({ id:'split', label:slot.splitLabel! });
    }
    if (model.canPlace(model.copy(b.id), sibling(row,1))) items.push({ id: 'duplicate', label: props.word('duplicate'), shortcut: 'Ctrl+D' });
    if (model.canPlace(b, sibling(row,-1))) items.push({ id: 'moveUp', label: props.word('moveUp'), shortcut: 'Alt+↑' });
    if (model.canPlace(b, sibling(row,2))) items.push({ id: 'moveDown', label: props.word('moveDown'), shortcut: 'Alt+↓' });
    if (model.canRemove(b.id)) items.push({ id: 'remove', label: props.word('remove'), icon: 'close', shortcut: 'Del' });
  }
  return items.at(-1)?.separator ? items.slice(0,-1) : items;
});
function act(id: string, row = selected.value) {
  const block = row.block;
  if (id.startsWith('custom:')) return extras.value.find(a => a.id === id.slice(7))?.invoke();
  if (props.locked) return;
  if (id === 'fold') toggle(row);
  if (id === 'split' && model.canSplit(block.id)) {
    model.split(block.id);
    select(block.id,true);
  }
  if (id === 'duplicate') place(model.copy(block.id), sibling(row,1));
  if (id === 'moveUp' || id === 'moveDown') place(block, sibling(row, id === 'moveUp' ? -1 : 2));
  if (id === 'remove' && model.canRemove(block.id)) {
    const index = rows.value.findIndex(r => r.block.id === block.id);
    model.remove(block.id);
    select((rows.value[index] ?? rows.value[index-1])?.block.id ?? view.tree.id, true);
  }
}
function popup(event: MouseEvent, id: string, open: Open) {
  select(id);
  if (menu.value.length) open(event);
}
function keys(event: KeyboardEvent, row: Row, open: Open) {
  const i = rows.value.indexOf(row);
  const k = event.key;
  if (k === 'ContextMenu' || (event.shiftKey && k === 'F10')) {
    const rect = (event.currentTarget as HTMLElement).getBoundingClientRect();
    popup(new MouseEvent('contextmenu', { clientX: rect.left + 52, clientY: rect.bottom }), row.block.id, open);
  } else if (k === 'Delete') act('remove',row);
  else if (k === 'd' && (event.ctrlKey || event.metaKey)) act('duplicate',row);
  else if (k === 'ArrowDown' || k === 'ArrowUp') {
    const step = k === 'ArrowDown' ? 1 : -1;
    if (event.altKey) act(step === 1 ? 'moveDown' : 'moveUp',row);
    else select(rows.value[i+step]?.block.id ?? row.block.id, true);
  } else if (k === 'ArrowLeft' && (!children(row.block) || view.folded.has(row.block.id))) {
    if (row.depth > 1) select(row.parent, true);
  } else if (k === 'ArrowRight' && !view.folded.has(row.block.id)) {
    if (rows.value[i+1]?.parent === row.block.id) select(rows.value[i+1].block.id, true);
  } else if (['Enter',' ','ArrowLeft','ArrowRight'].includes(k)) toggle(row);
  else return;
  event.preventDefault();
  event.stopPropagation();
}

const { drag, target, denied, offers, begin, over, drop, clearTarget, removable, removing, overLibrary, dropLibrary } =
  useBlockDrag(props,canvas,place,row => act('remove',row));
const motion = useBlockMotion(view,canvas,drag);
provide(stackHost,{
  view, select, toggle, socket:motion.socket, keys, popup, begin, word:props.word,
  get locked() { return props.locked; },
  get issues() { return props.issues; },
  get drag() { return drag.value; },
  get target() { return target.value; },
  get denied() { return denied.value; },
  get offers() { return offers.value; },
});
onMounted(() => nextTick(restore));
onBeforeUnmount(() => {
  if (library.value) view.offsets.library = library.value.scrollTop;
  if (canvas.value) {
    view.offsets.canvas = canvas.value.scrollTop;
    view.offsets.left = canvas.value.scrollLeft;
  }
});
</script>
<template>
  <div class="block-workspace">
    <LDockLayout v-model="layout" class="block-dock" data-block-dock :tabs="dockTabs" :default-layout="defaultDock" :label="word('workspace')" v-slot="{ tab }">
      <div v-if="tab.id === 'library'" class="piece-library">
        <div v-if="removable" class="piece-removal" :class="{ active:removing }"
             @dragenter.stop="overLibrary" @dragover.stop="overLibrary" @dragleave="removing=false"
             @drop.stop.prevent="dropLibrary">
          <span><LIcon name="trash"/>{{ word('remove') }}</span>
        </div>
        <slot name="library-header"/>
        <slot name="library" :insert="insert">
          <LInput v-model="view.query" type="search" icon="search" :label="word('search')" :placeholder="word('search')"/>
          <div ref="library" class="piece-list" @scroll="remember('library',$event)">
            <div v-for="[key,list] in palette" :key="key" class="piece-group">
              <h4 v-if="list.length!==1 || title(key)!==list[0].label">{{ title(key) }}</h4>
              <LButton v-for="d in list" :key="d.type" variant="subtle" :data-piece="d.type" :title="d.label + ' / ' + d.type"
                       :data-tone="d.tone" :class="{ cap:rootTypes.has(d.type) }" :disabled="locked" draggable="true" @dragstart="begin($event,create(d.type))"
                       @click="$event.detail <= 1 && insert(create(d.type))">
                <PuzzleOutline small :shape="d.shape" :flat-top="rootTypes.has(d.type)"/><Glyph :definition="d"/><span>{{ d.label }}</span>
              </LButton>
            </div>
            <small v-if="!palette.size">{{ word('noMatch') }}</small>
          </div>
        </slot>
      </div>
      <LMenu v-else class="piece-menu" :label="word('actions')" :items="menu" @select="act($event)">
        <template #trigger="{openAt}">
          <section ref="canvas" class="piece-canvas" :class="{ dragging:drag }" role="tree" :aria-label="word('workspace')"
                   @scroll="remember('canvas',$event)" @dragenter="over" @dragover="over" @drop.stop.prevent="drop"
                   @dragleave="!canvas?.contains($event.relatedTarget as Node) && clearTarget()"
                   @click.self="select(view.tree.id)" @contextmenu.prevent="popup($event,view.tree.id,openAt)">
            <slot name="header" :root="view.tree"/>
            <BlockStack :row="model.row(view.tree.id)!" :open="openAt">
              <template #icon="p"><slot name="icon" v-bind="p"><Glyph :definition="p.definition"/></slot></template>
              <template #body="p"><slot name="body" v-bind="p">{{ p.definition.label }}</slot></template>
              <template #preview="p">
                <slot name="preview" v-bind="p"><Glyph :definition="p.definition"/><span>{{ p.definition.label }}</span></slot>
              </template>
            </BlockStack>
            <div v-if="!rows.length && !target" class="first-socket" :data-tone="definition(view.tree).tone">
              <PuzzleOutline flat-top/><span><slot name="empty">{{ word('insert') }}</slot></span>
            </div>
          </section>
        </template>
      </LMenu>
    </LDockLayout>
  </div>
</template>
<style scoped>
.block-workspace {
  flex: 1; min-height: 0; min-width: 0; display: flex;
  container: pieces / inline-size; font-size: 12px; color: var(--l-text); user-select: none;
}
.block-dock {
  flex: 1; min-width: 0; min-height: 0; border-radius: 0; --l-control-h: 26px;
}
.block-dock :deep(.l-dock-strip) {
  background: var(--strip, var(--l-bg)); height: 30px; padding: 2px 4px 0;
}
.block-dock :deep(.l-dock-strip > .l-tabs) {
  --l-control-h: 28px; height: 28px;
}
.block-dock :deep(.l-dock-strip .l-tab) {
  font-size: 12px; padding: 0 10px;
}
.block-dock :deep(.l-dock-panel) {
  display: flex; flex-direction: column; overflow: hidden;
}
.block-dock :deep(.l-split-divider::before) {
  opacity: .65; scale: 1; background: var(--l-text-3); box-shadow: none;
}
.block-dock :deep(.l-split-divider:is(:hover,:focus-visible,:active)::before) {
  background: var(--l-accent); opacity: 1;
}
.piece-library { position:relative; flex:1; width:100%; container:library / inline-size; display:flex; flex-direction:column; padding: 8px 0 0; min-height:0; min-width:0; background:var(--l-surface); --l-control-h:26px; }
.piece-removal {
  position:absolute; inset:0; z-index:2; display:grid; place-items:center;
  background:color-mix(in srgb,var(--l-surface) 60%,transparent);
}
.piece-removal span {
  pointer-events:none; display:flex; align-items:center; gap:6px; padding:7px 12px;
  color:var(--l-text); background:var(--l-surface); border:1px solid var(--l-line); border-radius:6px;
}
.piece-removal.active {
  background:color-mix(in srgb,var(--l-danger) 9%,var(--l-surface) 80%);
  outline:1px dashed var(--l-danger); outline-offset:-5px;
}
.piece-removal.active span { color:var(--l-danger); border-color:currentColor; }
.piece-library > :deep(.l-field) { margin: 0 7px 3px; min-width: 0; }
.piece-library :deep(input) { min-width:0; font-size:12px; }
.piece-list { overflow:auto; padding:8px 8px 18px; flex:1; overscroll-behavior:contain; }
.piece-group { display:flex; flex-direction:column; align-items:flex-start; gap:9px; }
.piece-group + .piece-group { margin-top:15px; }
h4 { margin:0 3px -3px; font-size:11px; font-weight:600; color:var(--l-text-2); }
.piece-list .l-button {
  position:relative; min-width:min(90px,100%); max-width:100%; height:28px; padding:3px 12px 0; justify-content:flex-start;
  cursor:grab; font-size:12px; gap:7px; color:var(--l-text);
}
.piece-list .l-button.cap { padding-top:0; }
.piece-list .l-button .contour {
  fill:color-mix(in srgb,var(--piece) 13%,var(--l-surface)); stroke:color-mix(in srgb,var(--piece) 40%,var(--l-line));
}
.piece-list .l-button:is(:hover,:focus-visible) .contour {
  fill:color-mix(in srgb,var(--piece) 24%,var(--l-surface)); stroke:var(--piece);
}
.piece-list .l-button :not(.contour) { position:relative; }
.piece-list .l-button span { white-space:nowrap; text-overflow:ellipsis; overflow:hidden; }
.piece-list small { display:block; color:var(--l-text-2); text-align:center; padding:14px 0; }
.piece-menu { flex:1; display:flex; min-height:0; min-width:0; }
.piece-canvas {
  container:board / inline-size; position:relative; flex:1; width:100%; min-height:0; overflow:auto; overscroll-behavior:contain;
  padding:clamp(19px,3cqw,32px) clamp(13px,4cqw,36px) 64px; overflow-anchor:none;
  background-color:color-mix(in srgb,var(--l-bg) 54%,var(--l-surface));
  background-image:radial-gradient(circle,color-mix(in srgb,var(--l-text-3) 20%,transparent) .75px,transparent 1px);
  background-size:18px 18px; background-attachment:local;
}
.first-socket {
  position:relative; display:flex; justify-content:center; align-items:center; width:min(216px,100%);
  height:42px; color:var(--l-text-2);
}
.first-socket .contour { fill:color-mix(in srgb,var(--piece) 7%,var(--l-surface)); stroke-dasharray:5 3; }
.first-socket span { position:relative; }
@media (prefers-reduced-motion:no-preference) {
  .piece-removal { transition:background-color var(--l-fast); }
  .piece-removal span { transition:scale var(--l-fast) var(--l-ease), color var(--l-fast); }
  .piece-removal.active span { scale:1.06; }
  .piece-library > :last-child, .first-socket {
    animation:reveal var(--l-motion) var(--l-ease);
  }
  .piece-list .l-button { transition:translate var(--l-motion) var(--l-ease), scale var(--l-fast); }
  .piece-list .l-button:enabled:is(:hover,:focus-visible) { translate:3px 0; }
  .piece-list .l-button:enabled:active { scale:.97; cursor:grabbing; }
}
@keyframes reveal { from { opacity:.45; transform:translateY(5px); } }
</style>
