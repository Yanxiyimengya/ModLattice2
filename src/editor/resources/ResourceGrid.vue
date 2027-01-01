<script setup lang="ts" generic="T extends Choice">
import { computed, ref } from 'vue';
import { LButton, LIcon } from 'lattice-ui';
import type { Choice } from './selection';
import VirtualGrid from './VirtualGrid.vue';
import ResourceIcon from './ResourceIcon.vue';

const props=withDefaults(defineProps<{
  entries:readonly T[]; label:(row:T)=>string; active?:string; pending?:string; locked?:boolean;
  layout?:'gallery'|'square'|'slots'|'labels'|'list'; size?:number; resetKey?:string; disabled?:(row:T)=>boolean;
  tileAttrs?:(row:T)=>Record<string,string>;
}>(), {size:40,layout:'gallery'});
const emit=defineEmits<{ hover:[id:string]; choose:[row:T,event:MouseEvent|KeyboardEvent]; drag:[event:DragEvent,row:T]; cancel:[]; visible:[rows:readonly T[]] }>();
const materials = computed(() => props.layout === 'slots' || props.layout === 'labels');
const list = computed(() => props.layout === 'list');
const grid = ref<{reset:()=>void; viewport?:HTMLElement; focusIndex:(index:number)=>void}>();
// Resolve delegated events against the current index, even after the
// physical button has been reused for a different resource.
function entry(event:Event) {
  const button = (event.target as HTMLElement).closest<HTMLButtonElement>('[data-resource-tile]');
  if (button && !button.disabled) return props.entries[Number(button.dataset.resourceTile)];
}
function choose(event:MouseEvent|KeyboardEvent) {
  const row = entry(event);
  if (row && !('repeat' in event && event.repeat)) emit('choose',row,event);
}
function drag(event:DragEvent) {
  const row = entry(event);
  if (row && (materials.value || list.value)) emit('drag',event,row);
}
function hover(event:Event) {
  const row = entry(event);
  if (row) emit('hover',row.id);
}
function focusFirst() {
  if (!props.locked) grid.value?.focusIndex(0);
}
defineExpose({reset:() => grid.value?.reset(), viewport:computed(() => grid.value?.viewport), focusFirst});
</script>
<template>
  <VirtualGrid ref="grid" :entries="entries" :class="'resource-'+layout" :reset-key="resetKey" :disabled="disabled"
    :min-width="list ? undefined : layout==='labels' ? 148 : size" :gap="layout==='slots' || list ? 0 : 4"
    :row-height="layout==='square' || layout==='slots' ? undefined : size" :animated="layout!=='square' && !list"
    @visible="emit('visible',$event)" @dragstart="drag" @click="choose" @keydown.enter.stop.prevent="choose" @keydown.esc="emit('cancel')"
    @mouseenter.capture="hover" @focusin="hover" @focusout="emit('hover','')" @mouseleave="emit('hover','')">
    <template #default="{row,index}">
      <LButton :data-resource-tile="index" :style="{order:index}" :class="{'item-slot':layout==='slots'}" :data-material="materials?row.id:undefined" v-bind="tileAttrs?.(row)"
               :data-texture="!materials && !tileAttrs?row.id:undefined" variant="subtle"
               :aria-pressed="pending===row.id" :data-current="active===row.id || undefined"
               :title="label(row)" :label="row.id" :draggable="(materials || list) && !locked" :disabled="locked || disabled?.(row)">
        <slot :row="row"><ResourceIcon :item="row" eager/></slot>
        <span v-if="list || layout==='labels'" class="name" :innerText="row.name"/>
        <span v-if="materials && row.origin!=='vanilla'" :class="row.origin"></span>
        <LIcon v-if="materials && pending===row.id" name="check" class="mark"/>
      </LButton>
    </template>
    <template #empty><slot name="empty"/></template>
  </VirtualGrid>
</template>
<style scoped>
.tiles .l-button { height:100%; min-width:0; padding:3px; position:relative; border-radius:4px; background:var(--canvas);
  transition:background-color var(--l-fast), box-shadow var(--l-motion) var(--l-ease); }
.tiles .l-button[draggable=true]:not(:disabled) { cursor:grab; }
.tiles .l-button[data-current] { box-shadow:inset 0 -2px var(--l-accent); }
.tiles .l-button:hover { background:var(--l-hover); }
.tiles .l-button[aria-pressed=true] { background:var(--l-accent-soft); box-shadow:inset 0 0 0 1.5px var(--l-accent); cursor:pointer; }
.tray :deep(:is(.thumbnail,.loot-image,.bottle)) { height:calc(var(--tile-h) - 10px); width:calc(var(--tile-h) - 10px); transition:scale var(--l-motion) var(--l-ease); }
@media (prefers-reduced-motion:no-preference) {
  .tiles .l-button:enabled:is(:hover,:focus-visible) > :first-child { scale:1.1; }
}
.tray :deep(.l-button > *) { pointer-events:none; }
.tiles .mark { position:absolute; bottom:0; right:0; width:13px; height:13px; background:var(--l-accent); color:var(--canvas); border-radius:4px 0; }
.resource-labels .l-button { justify-content:flex-start; padding-inline:6px; }
.name { font-size:12px; white-space:normal; text-align:left; line-height:1.25; }
.resource-list { padding:4px; }
.resource-list .l-button { justify-content:flex-start; gap:7px; padding:0 5px; background:transparent; }
.resource-list .name { min-width:0; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; }
.project,.dependency { position:absolute; width:5px; height:5px; border-radius:50%; right:3px; top:3px; background:var(--l-accent); }
.dependency { background:var(--l-accent-amber); }
</style>
