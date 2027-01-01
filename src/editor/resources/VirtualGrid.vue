<script setup lang="ts" generic="T extends {id:string; key?:string}">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch, type VNode } from 'vue';
import { LGridContainer } from 'lattice-ui';

const props = defineProps<{
  entries: readonly T[];
  minWidth?: number;
  rowHeight?: number;
  gap: number;
  animated: boolean;
  resetKey?: string;
  disabled?: (row:T)=>boolean;
}>();
const emit = defineEmits<{ visible:[rows:readonly T[]] }>();
type Item = {row:T; index:number};
const slots = defineSlots<{ default(scope:Item):VNode[]; empty?():VNode[] }>();
const viewport = ref<HTMLElement>();
const width = ref(0), height = ref(0), top = ref(0);
const columns = computed(() => props.minWidth
  ? Math.max(1, Math.floor((width.value + props.gap) / (props.minWidth + props.gap))) : 1);
const tileHeight = computed(() => props.rowHeight ?? Math.max(1, (width.value + props.gap) / columns.value - props.gap));
const step = computed(() => tileHeight.value + props.gap);
const rows = computed(() => Math.ceil(props.entries.length / columns.value));
const overscan = 2;
// Keep the window the same size between row boundaries, including at the top
// and bottom. Fractional track widths must also be used for the scroll range.
const capacity = computed(() => height.value ? Math.ceil(height.value / step.value) + 1 + overscan * 2 : 0);
const first = computed(() => Math.max(0, Math.min(rows.value - capacity.value, Math.floor(top.value / step.value) - overscan)));
const start = computed(() => first.value * columns.value);
const visible = computed(() => props.entries.slice(start.value, start.value + capacity.value * columns.value));
const spacing = computed(() => ({
  height: Math.max(0, rows.value * step.value - props.gap) + 'px',
  paddingTop: first.value * step.value + 'px',
}));

// The slot runs in its own render effect. Leave surviving buttons in place:
// reinserting even a single row forces style and layout on the entire tray.
// CSS order and reading-flow follow the logical index, including for Tab.
const Cell = ({ row, index, render }:Item & {render:typeof slots.default}) => render({row,index});
type Tile = Item & {slot:number};
const keyOf = (row:T) => row.key ?? row.id;
let serial = 0;
const tiles = computed<Tile[]>((previous = []) => {
  // Match by resource key, since different packs may share a native ID.
  const incoming = new Map(visible.value.map((row, i) => [keyOf(row), {row, index:start.value+i}]));
  const retained = previous.map(({row}) => {
    const key = keyOf(row), item = incoming.get(key);
    incoming.delete(key);
    return item;
  });
  const pending = incoming.values();
  const pool:Tile[] = [];
  for (const [i,tile] of previous.entries()) {
    const item = retained[i] ?? pending.next().value;
    if (item) pool.push({...item,slot:tile.slot});
  }
  for (const item of pending) pool.push({...item,slot:serial++});
  return pool;
});
watch(tiles, (items, previous) => {
  // Never transfer keyboard focus to an unrelated item when recycling a button.
  const el = viewport.value, focused = el?.ownerDocument.activeElement;
  if (el && focused?.hasAttribute('data-resource-tile') && el.contains(focused)) {
    const old = previous?.find(tile => tile.index === Number(focused.getAttribute('data-resource-tile')))?.row;
    if (old && !items.some(({row}) => keyOf(row) === keyOf(old))) (focused as HTMLElement).blur();
  }
  emit('visible', visible.value);
}, {immediate:true});

// The detached world window has its own frame clock. A grid observer created
// by the opener can miss intermediate heights when search results change.
// There is no tile motion in this palette, so use the measured CSS tracks
// directly there and keep LGridContainer's animations in the main window.
const detached=ref(false);
const tracks=computed(()=>detached.value ? {
  style:{...spacing.value,display:'grid',position:'relative',boxSizing:'border-box',minWidth:0,
    gridTemplateColumns:`repeat(${columns.value}, minmax(0, 1fr))`,gap:props.gap+'px'},
} : {style:spacing.value,animated:props.animated,columns:columns.value,gap:props.gap});
let resize:ResizeObserver|undefined;
onMounted(() => {
  const el=viewport.value!;
  const owner=el.ownerDocument.defaultView??window;
  detached.value=owner!==window;
  resize=new owner.ResizeObserver(([{contentRect:box}]) => {
    if (!box.width || !box.height) return;
    width.value = box.width;
    height.value = box.height;
  });
  resize.observe(el);
});
onBeforeUnmount(() => resize?.disconnect());
watch([columns,step], ([cols,pitch], [oldCols,oldPitch]) => {
  if (!top.value) return;
  const row = top.value / oldPitch;
  const anchor = Math.floor(row) * oldCols;
  top.value = (Math.floor(anchor / cols) + row % 1) * pitch;
  nextTick(() => {
    const el = viewport.value;
    if (!el) return;
    el.scrollTop = top.value;
    top.value = el.scrollTop;
  });
});
function reset() {
  top.value = 0;
  if (viewport.value) viewport.value.scrollTop = 0;
}
watch(() => props.resetKey, reset);
function scroll(event:Event) {
  top.value = (event.currentTarget as HTMLElement).scrollTop;
}
function navigate(event:KeyboardEvent) {
  const el = viewport.value;
  if (!el || event.isComposing) return;
  const button = event.target as HTMLButtonElement;
  if (!button.hasAttribute('data-resource-tile')) return;
  const offsets:Record<string,number> = { ArrowRight:1, ArrowLeft:-1, ArrowDown:columns.value, ArrowUp:-columns.value };
  const delta = offsets[event.key];
  if (!delta && event.key !== 'Home' && event.key !== 'End') return;
  event.preventDefault();
  const index = event.key === 'Home' ? 0 : event.key === 'End' ? props.entries.length - 1 :
    Number(button.dataset.resourceTile) + delta;
  focusIndex(index, delta || (event.key === 'End' ? -1 : 1));
}
async function focusIndex(index:number, stride=1) {
  const el = viewport.value;
  if (!el) return;
  while (index >= 0 && index < props.entries.length && props.disabled?.(props.entries[index])) index += stride;
  if (index < 0 || index >= props.entries.length) return;
  const y = Math.floor(index / columns.value) * step.value;
  if (y < top.value || y + tileHeight.value > top.value + height.value) {
    el.scrollTop = y < top.value ? y : y + tileHeight.value - height.value;
    top.value = el.scrollTop;
  }
  await nextTick();
  el.querySelector<HTMLButtonElement>(`[data-resource-tile="${index}"]`)?.focus({preventScroll:true});
}
defineExpose({ reset, viewport, focusIndex });
</script>

<template>
  <div ref="viewport" class="tray" :style="{'--tile-h':tileHeight+'px'}" @scroll.passive="scroll" @keydown="navigate">
    <component :is="detached?'div':LGridContainer" class="tiles" v-bind="tracks">
      <Cell v-for="tile in tiles" :key="tile.slot" v-memo="[tile.row,tile.index,slots.default]"
        :row="tile.row" :index="tile.index" :render="slots.default"/>
    </component>
    <small v-if="!entries.length"><slot name="empty"/></small>
  </div>
</template>

<style scoped>
.tray { flex:1; min-height:0; overflow:auto; overflow-anchor:none; overscroll-behavior:contain; padding:1px 4px 1px 0; }
.tiles { grid-auto-rows:var(--tile-h); align-content:start; reading-flow:grid-rows; }
small { display:block; color:var(--l-text-2); padding:10px 0; font-size:12px; }
</style>
