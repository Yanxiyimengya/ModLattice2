<script setup lang="ts">
import { computed, ref, onBeforeUnmount } from 'vue';
import { LButton, LIcon } from 'lattice-ui';
import { t, display } from '../../../electron/i18n';
import { amount, isTag, reference, type Slot } from '../../../electron/platforms/bedrock/recipes/model';
import { brewingPotions } from '../../../electron/platforms/bedrock/recipes/presets';
import { beginDrag, resourceType } from '../drag';
import ItemImage from '../loot/ItemImage.vue';
import { useLoot } from '../loot/editor';
import { useRecipe } from './editor';
import BottleIcon from './BottleIcon.vue';
import { potionDragType } from './brewing';

const props = defineProps<{ slot:Slot }>();
const emit = defineEmits<{ popup:[event:MouseEvent,slot:Slot] }>();
const { resource,notify,external } = useLoot();
const { board,inputs,selected,hovered,focused,clipboard,issues,label,select,update,pick,copySlot,pasteSlot,stepCount,moveFocus,slotKey,editable:canEdit } = useRecipe();
const over = ref(false);
const tag = computed(() => isTag(props.slot.value));
const id = computed(() => reference(props.slot.value));
const icon = computed(() => slotKey(props.slot.value));
const bottle = computed(() => props.slot.potion || board.value?.type === 'brewing_container' && props.slot.role !== 'reagent');
const missing = computed(() => !!(external.value && !external.value.incomplete && id.value && !tag.value && !bottle.value && !resource(icon.value)));
const problem = computed(() => issues.value.find(i => i.slot === props.slot.id));
const title = computed(() => [label(props.slot),id.value ? (tag.value ? '#' : '') + id.value : t('recipe.empty'),
  problem.value && display(problem.value.message)].filter(Boolean).join(', '));
const moveType = 'application/x-modlattice-recipe-slot';
const movable = computed(() => canEdit.value && !props.slot.output && !props.slot.potion &&
  !['smithing_transform','smithing_trim','brewing_container'].includes(board.value!.type));
function begin(e:DragEvent) {
  if (!movable.value || !id.value) return e.preventDefault();
  beginDrag(e,moveType,props.slot.id);
}
function dragover(e:DragEvent) {
  const dt = e.dataTransfer;
  if (!dt || !canEdit.value) return;
  const move = dt.types.includes(moveType);
  if (move ? !movable.value : !dt.types.includes(props.slot.potion ? potionDragType : resourceType)) return;
  e.preventDefault();
  dt.dropEffect = move && !(e.altKey || e.ctrlKey) ? 'move' : 'copy';
  over.value = true;
}
function drop(e:DragEvent) {
  const dt = e.dataTransfer;
  over.value = false;
  if (!dt || !canEdit.value) return;
  const potion = dt.getData(potionDragType);
  if (potion || props.slot.potion) {
    if (!props.slot.potion || !brewingPotions.includes(potion)) return;
    pick(props.slot,potion);
    return select(props.slot);
  }
  const source = inputs.value.find(s => s.id === dt.getData(moveType));
  if (source && movable.value && source.value && source.id !== props.slot.id) {
    select(props.slot);
    update(props.slot,source.value,(e.altKey || e.ctrlKey) ? undefined : source);
  } else if (!source) {
    const row = resource(dt.getData(resourceType));
    if (row?.kind !== 'item') return notify(t('recipe.incompatible'));
    select(props.slot);
    pick(props.slot,row.id);
  }
}
function clear() { if (canEdit.value && props.slot.value) update(props.slot); }
function navigate(dx:number, dy:number, e:KeyboardEvent) {
  const next = moveFocus(props.slot, dx, dy);
  if (!next || next.id === props.slot.id) return;
  hovered.value = '';
  select(next);
  const root = (e.currentTarget as HTMLElement | null)?.closest('.recipe-workspace');
  root?.querySelector<HTMLElement>(`.recipe-cell[data-slot="${next.id}"]`)?.focus();
}
function shortcut(e:KeyboardEvent) {
  if (!(e.ctrlKey || e.metaKey) || e.altKey) return;
  const k = e.key.toLowerCase();
  if (k === 'c' && props.slot.value) { e.preventDefault(); e.stopPropagation(); copySlot(props.slot); }
  else if (k === 'v' && canEdit.value && clipboard.value) { e.preventDefault(); e.stopPropagation(); pasteSlot(props.slot); }
}
function middleClick(e:MouseEvent) {
  if (e.button !== 1) return;
  select(props.slot);
  if (props.slot.value) copySlot(props.slot);
  else if (canEdit.value && clipboard.value) pasteSlot(props.slot);
}
function adjustCount(e:WheelEvent) {
  if (e.ctrlKey || e.metaKey || !canEdit.value || !props.slot.counts || !props.slot.value || !e.deltaY) return;
  e.preventDefault();
  stepCount(props.slot, (e.deltaY < 0 ? 1 : -1) * (e.shiftKey ? 8 : 1));
}
function leave() {
  if (hovered.value === props.slot.id) hovered.value = '';
}
function blur() {
  if (focused.value === props.slot.id) focused.value = '';
}
onBeforeUnmount(() => { leave(); blur(); });
</script>

<template>
  <LButton variant="subtle" class="recipe-cell item-slot" :data-slot="slot.id" :label="title"
           :aria-pressed="selected?.id === slot.id" :class="{over,output:slot.output,problem:problem || missing, empty:!id}" :draggable="movable && !!id"
           @click="select(slot)" @dblclick="select(slot,true)" @contextmenu.prevent.stop="emit('popup',$event,slot)"
           @mouseenter="hovered=slot.id" @mousemove="hovered=slot.id" @mouseleave="leave"
           @focus="($event.target as HTMLElement).matches(':focus-visible') && (focused=slot.id)" @blur="blur"
           @auxclick.prevent.stop="middleClick" @wheel="adjustCount"
           @keydown="shortcut" @keydown.delete.stop.prevent="clear" @keydown.backspace.stop.prevent="clear"
           @keydown.f2.stop.prevent="select(slot,true)" @keydown.enter.stop.prevent="!$event.repeat && select(slot,true)"
           @keydown.up.stop.prevent="navigate(0,-1,$event)" @keydown.down.stop.prevent="navigate(0,1,$event)"
           @keydown.left.stop.prevent="navigate(-1,0,$event)" @keydown.right.stop.prevent="navigate(1,0,$event)"
           @dragstart.stop="begin" @dragover.stop="dragover" @dragleave="over=false" @drop.stop.prevent="drop">
    <span class="slot-back" aria-hidden="true"/>
    <BottleIcon v-if="bottle" :id="id"/>
    <template v-else-if="id">
      <svg v-if="tag" viewBox="0 0 24 24" class="tag" fill="none" stroke="currentColor" stroke-width="1.7">
        <path d="M3 3h9l10 10-9 9L3 12z"/><circle cx="8" cy="8" r="1.4"/>
      </svg>
      <span v-else-if="missing" class="missing">?</span>
      <ItemImage v-else :id="icon"/>
      <b v-if="amount(slot.value)>1">{{ amount(slot.value) }}</b>
      <span v-if="tag" class="token" :class="{long:(id.split(':').at(-1)?.length??0)>10}">{{ id.split(':').at(-1) }}</span>
    </template>
    <LIcon v-else name="plus" class="placeholder"/>
  </LButton>
</template>

<style scoped>
.recipe-cell.l-button {
  width:var(--slot-size,var(--cell)); height:var(--slot-size,var(--cell));
  padding:0; gap:0; min-width:0; min-height:0;
}
.recipe-cell :deep(*) { pointer-events:none; }
.recipe-cell[draggable=true] { cursor:grab; }
.recipe-cell .placeholder { opacity:0; width:32%; height:32%; }
.recipe-cell:is(:hover,:focus-visible,.over,[aria-pressed=true]) .placeholder { opacity:.85; }

.recipe-cell :deep(:is(.loot-image,.thumbnail)), .recipe-cell > .l-icon:not(.placeholder) {
  width:calc(16 * var(--unit)); height:calc(16 * var(--unit));
}
.recipe-cell .tag { width:46%; height:46%; margin-bottom:16px; }
.recipe-cell .token { position:absolute; inset:auto 2px 3px; font:10px var(--l-mono); text-shadow:1px 1px #222; text-overflow:ellipsis; overflow:hidden; }
.recipe-cell .token.long { font-size:9px; line-height:10px; white-space:normal; overflow-wrap:anywhere; max-height:20px; }
.recipe-cell b { position:absolute; right:var(--unit); bottom:0; font:700 clamp(12px,calc(var(--cell) * .3),30px) var(--l-mono);
  color:white; text-shadow:2px 2px #222,-1px 0 #333,0 -1px #333; z-index:3; }
.recipe-cell .missing { font:700 26px var(--l-mono); }
</style>
