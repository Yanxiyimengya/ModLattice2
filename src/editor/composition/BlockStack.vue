<script setup lang="ts">
import { computed, inject } from 'vue';
import { LButton } from 'lattice-ui';
import type { Block, Definition, Row } from '../../../electron/composition/tree';
import { stackHost, type Open } from './board';
import PuzzleOutline from './PuzzleOutline.vue';
import Glyph from './Glyph.vue';

const props = defineProps<{ row: Row; open: Open }>();
type Cap = { row: Row; definition: Definition };
defineSlots<{
  icon(scope: Cap): unknown;
  body(scope: Cap): unknown;
  preview(scope: { block: Block; definition: Definition }): unknown;
}>();
const host = inject(stackHost)!;
const { view, word } = host;
const registry = view.model.registry;
const block = computed(() => props.row.block);
const spec = computed(() => registry.get(block.value.type));
const size = computed(() => Object.values(block.value.slots).reduce((n,list) => n+list.length,0));
const folded = computed(() => size.value > 0 && view.folded.has(block.value.id));
const active = computed(() => host.target?.parent === block.value.id ? host.target : undefined);
const available = computed(() => Object.entries(spec.value.slots ?? {}).filter(([key,slot]) =>
  active.value?.slot === key || block.value.slots[key]?.length || slot.emptyLabel
).map(([key]) => key));
const sockets = computed(() => folded.value ? available.value.filter(key => key === active.value?.slot) : available.value);
const first = computed(() => props.row.depth === 1 && !props.row.index &&
  Object.keys(registry.get(view.tree.type).slots ?? {}).find(k => view.tree.slots[k]?.length) === props.row.slot);
const issue = computed(() => host.issues?.get(block.value.id));
function sequence(key: string) {
  const list: (Block | null)[] = folded.value ? [] : [...(block.value.slots[key] ?? [])];
  if (active.value?.slot === key) list.splice(active.value.index,0,null);
  return list;
}
const childRow = (child: Block) => view.model.row(child.id)!;
</script>

<template>
  <div :class="row.depth ? { puzzle:true, chosen:view.selected===block.id, source:host.drag?.id===block.id,
         target:!!active, valid:host.offers.has(block.id), denied:host.denied===block.id, folded } : 'scripts'"
       :data-owner="row.depth ? block.id : undefined" :data-tone="spec.tone" :data-profile="!sockets.length ? spec.shape : 'stack'"
       :draggable="!!row.depth && !host.locked"
       @dragstart.stop="row.depth && host.begin($event,block)"
       @click.stop="host.select(block.id)" @contextmenu.stop.prevent="host.popup($event,block.id,open)">
    <template v-if="row.depth">
      <PuzzleOutline :shape="spec.shape" :sockets="sockets" :flat-top="row.depth===1"/>
      <div class="piece-body" :class="{ enclosing:sockets.length, angular:spec.shape==='predicate' }"
           :data-block="block.id" :data-type="block.type" role="treeitem"
           :aria-level="row.depth" :aria-selected="view.selected===block.id"
           :aria-expanded="size ? !folded : undefined"
           :tabindex="view.selected===block.id || (view.selected===view.tree.id && first) ? 0 : -1"
           :style="{ '--depth': row.depth }" @focus.self="host.select(block.id)" @keydown.self="host.keys($event,row,open)">
        <LButton v-if="size" class="fold" variant="subtle" icon-only icon="chevronDown" :aria-expanded="!folded"
                 :label="folded ? word('expand'):word('collapse')" @click.stop="host.toggle(row)"/>
        <slot name="icon" :row="row" :definition="spec"/>
        <slot name="body" :row="row" :definition="spec"/>
        <span v-if="issue" class="problem" :title="issue">!</span>
        <span v-if="folded" class="fold-count">{{ size }}</span>
      </div>
    </template>
    <Transition v-for="key in available" :key="key" :css="false"
                @enter="(el,done) => host.socket(el,done,true)" @leave="(el,done) => host.socket(el,done,false)">
      <div v-if="sockets.includes(key)" :class="row.depth ? 'socket' : 'root-slot'" :data-slot="key" role="group">
        <div v-if="!block.slots[key]?.length && active?.slot!==key" class="vacant" :data-empty="key">
          <PuzzleOutline :flat-top="row.depth===0"/> <span>{{ spec.slots![key].emptyLabel }}</span>
        </div>
        <template v-for="child in sequence(key)" :key="child?.id ?? null">
          <BlockStack v-if="child" :row="childRow(child)" :open="open">
            <template #icon="p"><slot name="icon" v-bind="p"/></template>
            <template #body="p"><slot name="body" v-bind="p"/></template>
            <template #preview="p"><slot name="preview" v-bind="p"/></template>
          </BlockStack>
          <div v-else-if="host.drag" class="insertion" :data-preview="key" :data-index="active?.index"
               :data-tone="registry.get(host.drag.type).tone" :data-profile="registry.get(host.drag.type).shape" :aria-label="word('insert')">
            <PuzzleOutline :shape="registry.get(host.drag.type).shape" :flat-top="row.depth===0"/>
            <slot name="preview" :block="host.drag" :definition="registry.get(host.drag.type)">
              <Glyph :definition="registry.get(host.drag.type)"/>{{ registry.get(host.drag.type).label }}
            </slot>
          </div>
        </template>
      </div>
    </Transition>
  </div>
</template>
<style scoped>
.scripts, .root-slot, .socket, .puzzle { display:flex; flex-direction:column; align-items:flex-start; width:max-content; }
.scripts,.root-slot { gap:24px; }
.puzzle {
  position:relative; isolation:isolate; pointer-events:none; cursor:grab; transition:opacity var(--l-fast);
  --l-control-h:20px; --frame:clamp(16px,4cqw,21px);
}
.puzzle[draggable=false] { cursor:default; }
.puzzle > .contour :deep(path) { pointer-events:visiblePainted; }
.socket { margin:0 0 15px var(--frame); }
.socket[inert] { clip-path:inset(-2px -3px 0 -2px); }
.piece-body, .insertion, .vacant {
  position:relative; display:flex; align-items:center; gap:8px; padding:4px 14px 0;
  height:36px; min-width:130px; white-space:nowrap; pointer-events:auto;
}
.piece-body {
  max-width:clamp(192px,calc(100cqw - 64px - (var(--depth) - 1) * var(--frame)),410px);
  outline:none; scroll-margin:14px;
}
.piece-body.enclosing { min-width:min(215px,60cqw); height:39px; }
.piece-body[aria-level="1"] { min-width:min(245px,70cqw); height:42px; padding-top:0; }
.piece-body.angular { padding-inline:19px; }
.fold.l-button { width:19px; margin:0 -3px 0 -9px; flex:none; padding:0; color:var(--piece); }
.fold :deep(.l-icon) { transition:rotate var(--l-motion) var(--l-ease); }
.fold[aria-expanded=false] :deep(.l-icon) { rotate:-90deg; }
.fold-count { color:var(--piece); font-variant-numeric:tabular-nums; font-weight:600; }
.puzzle:where(:hover:not(:has(.puzzle:hover))) > .contour { fill:color-mix(in srgb,var(--piece) 30%,var(--l-surface)); stroke:var(--piece); }
.puzzle.chosen, .puzzle.target, .puzzle.denied { z-index:1; }
.puzzle.chosen > .contour, .puzzle:has(> .piece-body:focus-visible) > .contour {
  stroke:var(--l-accent); stroke-width:2px;
}
.puzzle.valid:where(:not(.chosen)) > .contour { stroke:var(--piece); stroke-width:1.5px; }
.puzzle.target > .contour { stroke:var(--l-accent); stroke-width:2px; }
.puzzle.denied > .contour { stroke:var(--l-danger); stroke-width:2px; }
.problem { color:var(--l-danger); font-weight:700; }
.source { opacity:.35; }
.insertion,.vacant { justify-content:center; min-width:170px; color:var(--l-text-2); }
.vacant > .contour {
  fill:color-mix(in srgb,var(--piece) 5%,var(--l-bg)); stroke:color-mix(in srgb,var(--piece) 48%,var(--l-line)); stroke-dasharray:4 3;
}
.insertion { min-width:182px; font-weight:600; color:var(--l-accent); z-index:2; }
.root-slot > :is(.insertion,.vacant) { padding-top:0; }
.insertion > .contour {
  fill:color-mix(in srgb,var(--l-accent) 15%,var(--l-surface)); stroke:var(--l-accent); stroke-width:2px;
  stroke-dasharray:6 3; filter:drop-shadow(0 0 4px var(--l-accent-soft));
}
.insertion > :not(.contour),.vacant > span { position:relative; }
@media (prefers-reduced-motion:no-preference) {
  .chosen > .piece-body { animation:snap-in var(--l-motion) var(--l-ease); }
  .insertion > .contour { animation:connect calc(3 * var(--l-motion)) var(--l-ease); }
  .insertion > :not(.contour), .fold-count { animation:snap-in var(--l-motion) var(--l-ease); }
}
@keyframes connect { from { stroke-dashoffset:18; fill-opacity:.2; } }
@keyframes snap-in { from { opacity:.25; translate:0 -4px; } }
@container board (width < 405px) {
  .piece-body { gap:5px; padding-inline:10px; max-width:max(160px,calc(100cqw - 30px - (var(--depth) - 1) * var(--frame))); }
  .piece-body.angular { padding-inline:15px; }
  .piece-body.enclosing,.piece-body[aria-level="1"] { min-width:min(184px,69cqw); }
  .insertion,.vacant { min-width:140px; }
}
</style>
