<script setup lang="ts">
import { ref, watch } from 'vue';
import { LButton } from 'lattice-ui';
import type { Block, Row } from '../../../electron/composition/tree';
import { t, type SimpleKey } from '../../../electron/i18n';
import { isItem, isChoice } from '../../../electron/platforms/bedrock/trade/definitions';
import { resourceType } from '../drag';
import type { Action, Board } from '../composition/board';
import BlockWorkspace from '../composition/BlockWorkspace.vue';
import Glyph from '../composition/Glyph.vue';
import ItemImage from '../loot/ItemImage.vue';
import ItemLibrary from '../loot/ItemLibrary.vue';
import LibraryTabs from '../loot/LibraryTabs.vue';
import { useLoot } from '../loot/editor';
import Exchange from './Exchange.vue';
import { interval, useTrade } from './editor';

const props = defineProps<{ board:Board }>();
const emit = defineEmits<{ inspect:[]; source:[] }>();
const { locked, resource, notify, locate, open } = useLoot();
const { issues, item, create, path, itemId, tradeDock } = useTrade();
const { model } = props.board;
const word = (id:string) => id === 'remove' ? t('common.remove') : t(('loot.' + id) as SimpleKey);
const title = (id:string) => t(('trade.' + id) as SimpleKey);
const browsing = ref(false), search = ref(''), side = ref<'want'|'give'>('want');
watch(() => props.board.selected, id => {
  const b = model.row(id)?.block;
  if (b && (isItem(b) || isChoice(b))) side.value = b.type.startsWith('give') ? 'give' : 'want';
  if (b?.type === 'trade') side.value = b.slots.wants?.length && !b.slots.gives?.length ? 'give' : 'want';
});
function external(transfer: DataTransfer) {
  const asset = resource(transfer.getData(resourceType));
  if (asset?.kind === 'item') return create(side.value,asset.id);
}
async function copyPath(value:string) {
  try { await navigator.clipboard.writeText(value); notify(t('loot.copied')); }
  catch { notify(t('workbench.copyFailed')); }
}
function actions(block: Block) {
  const list: Action[] = [];
  const file = isItem(block) && item(block)?.path;
  if (file) list.push({id:'locate',label:t('loot.locate'),invoke:() => locate(file)},
    {id:'open',label:t('common.open'),invoke:() => open(file)});
  const id = path.value;
  if (id) list.push({id:'copyPath',label:t('trade.copyPath'),invoke:() => copyPath(id)});
  list.push({id:'source',label:t('loot.source'),invoke:() => emit('source')});
  return list;
}
function hasChoice(b:Block) {
  return b.slots.wants?.some(isChoice) || b.slots.gives?.some(isChoice);
}
function name({ block:b,index }: Row) {
  const d = model.registry.get(b.type);
  if (b.type === 'tier' || b.type === 'group') return d.label + ' ' + (index+1);
  if (isItem(b)) return item(b)?.label || String(b.params.item ?? '—');
  if (d.hidden || b.type === 'test') return String(b.params.function ?? b.params.test ?? b.type);
  return d.label;
}
function summary({ block:b,index }: Row) {
  const p = b.params, s = b.slots;
  const d = model.registry.get(b.type);
  if (b.type === 'tier') {
    if (!s.trades?.length && !s.groups?.length) return t('trade.emptyTier');
    if (!index) return t('trade.first');
    return p.total_exp_required !== undefined ? p.total_exp_required + ' XP' : '';
  }
  if (b.type === 'group') return t('trade.pick',{ n:Number(p.num_to_select ?? 1),total:s.trades?.length ?? 0 });
  if (isChoice(b)) return '1 / ' + (s.choice?.length || 0);
  if (isItem(b)) return '× ' + interval(p.quantity);
  if (d.group === 'filters' && p.test) return String(p.operator ?? '=') + ' ' + String(p.value ?? '');
  const first = d.parameters?.[0], value = first && p[first.key];
  if (b.type === 'enchant_book_for_trading') return t('trade.base_cost') + ' ' + p.base_cost;
  if (first && value !== undefined && first.control !== 'toggle')
    return Array.isArray(value) ? '× ' + value.length : first.control === 'range' ? interval(value) : String(value);
  return '';
}
</script>
<template>
  <BlockWorkspace v-model:dock="tradeDock" class="trade-workspace" :board="board" :create="create" :word="word" :title="title" :issues="issues"
                  :locked="locked" :external="external" :actions="actions" @reject="notify" @select="emit('inspect')">
    <template #library-header>
      <LibraryTabs v-model="browsing" :definition="model.registry.get('trade')"/>
      <div v-if="browsing" class="sides">
        <LButton v-for="k in (['want','give'] as const)" :key="k" variant="subtle" :aria-pressed="side===k" @click="side=k">
          {{ t(k==='want'?'trade.pay':'trade.receive') }}
        </LButton>
      </div>
    </template>
    <template v-if="browsing" #library="{insert}">
      <ItemLibrary v-model="search" @pick="insert(create(side,$event))"/>
    </template>
    <template #icon="{row,definition}">
      <ItemImage v-if="isItem(row.block)" :id="itemId(row.block)"/>
      <Glyph v-else-if="row.block.type!=='trade'" :definition="definition"/>
    </template>
    <template #body="{row}">
      <template v-if="row.block.type==='trade'">
        <Exchange :trade="row.block"/>
        <small v-if="!hasChoice(row.block)" class="uses">{{ t('trade.uses',{ n:Number(row.block.params.max_uses ?? 12) }) }}</small>
      </template>
      <template v-else>
        <small v-if="isItem(row.block)" class="role">{{ t(row.block.type==='want'?'trade.pay':'trade.receive') }}</small>
        <strong :title="String(row.block.params.item ?? name(row))">{{ name(row) }}</strong>
        <span v-if="summary(row)" class="stat" :title="summary(row)" :key="summary(row)">{{ summary(row) }}</span>
      </template>
    </template>
    <template #empty>{{ t('trade.emptyTable') }}</template>
  </BlockWorkspace>
</template>
<style scoped>
.sides { display:flex; gap:4px; margin:0 7px 6px; }
.sides .l-button { flex:1; font-size:12px; }
.sides [aria-pressed=true] { color:var(--l-accent); background:var(--l-accent-soft); }
.trade-workspace :deep([data-type=trade]) { height:48px; min-width:200px; max-width:calc(100cqw - 32px - var(--depth) * var(--frame)); }
strong,.stat { white-space:nowrap; overflow:hidden; text-overflow:ellipsis; min-width:0; }
strong { font-size:12.5px; font-weight:550; }
[data-type=tier] strong { font-size:13px; font-weight:650; }
.stat { font-variant-numeric:tabular-nums; border-radius:var(--l-radius); background:color-mix(in srgb,var(--l-input) 56%,transparent);
  padding:2px 7px; flex:none; max-width:54%; font-size:11.5px; }
.uses,.role { color:var(--l-text-2); font-size:11px; }
.uses { margin-left:6px; }
@container board (width < 570px) { .uses { display:none; } }
@media (prefers-reduced-motion:no-preference) {
  [aria-selected=true] .stat { animation:updated var(--l-motion) var(--l-ease); }
}
@keyframes updated { from { background:var(--l-accent-soft); color:var(--l-accent); scale:.94; } }
</style>
