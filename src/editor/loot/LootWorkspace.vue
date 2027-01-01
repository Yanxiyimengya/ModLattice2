<script setup lang="ts">
import { ref } from 'vue';
import LibraryTabs from './LibraryTabs.vue';
import ItemLibrary from './ItemLibrary.vue';
import { t, type SimpleKey } from '../../../electron/i18n';
import { object } from '../../../electron/platforms/bedrock/bedrock';
import { type Block, type Row } from '../../../electron/composition/tree';
import { containerCommand } from '../../../electron/platforms/bedrock/loot/references';
import { weightShare } from '../../../electron/platforms/bedrock/loot/definitions';
import { resourceType } from '../drag';
import BlockWorkspace from '../composition/BlockWorkspace.vue';
import Glyph from '../composition/Glyph.vue';
import type { Action, Board } from '../composition/board';
import ItemImage from './ItemImage.vue';
import { useLoot } from './editor';

const props = defineProps<{ board: Board }>();
const emit = defineEmits<{ inspect: []; source: [] }>();
const { resource, lootKey, create, cycle, locked, issues, locate, notify, open, currentPath, lootDock } = useLoot();
const model = props.board.model;
const word = (id: string) => id === 'remove' ? t('common.remove') : t(('loot.' + id) as SimpleKey);
const browsing = ref(false), search = ref('');
function external(transfer: DataTransfer) {
  const id = transfer.getData(resourceType);
  const row = id && resource(id);
  if (row && row.kind !== 'trade' && (row.kind !== 'loot' || !cycle(row.id))) return create(row.kind === 'item' ? 'item' : 'loot_table', row.id);
}
async function copy(value: string) {
  try { await navigator.clipboard.writeText(value); notify(t('loot.copied')); }
  catch { notify(t('workbench.copyFailed')); }
}
function actions(block: Block) {
  const result: Action[] = [];
  const source = currentPath.value;
  if (source && (block.type === 'table' || block.type === 'pool')) {
    result.push({ id:'copyPath',label:t('loot.copyPath'),invoke:() => copy(source) });
    const command = containerCommand(source);
    if (command) result.push({ id:'container',label:t('loot.copyContainer'),invoke:() => copy(command) });
  }
  const path = ['item','loot_table'].includes(block.type) && resource(lootKey(block))?.path;
  if (path) {
    result.push({ id:'locate', label:t('loot.locate'), invoke:() => locate(path) });
    result.push({ id:'open', label:t('common.open'), invoke:() => open(path) });
  }
  result.push({ id:'source', label:t('loot.source'), invoke:() => emit('source') });
  return result;
}
function title(row: Row) {
  const b = row.block, p = b.params;
  if (b.type === 'pool') return t('loot.pool') + ' ' + (row.index+1);
  if (b.type === 'item' || b.type === 'loot_table') return p.name ? resource(lootKey(b))?.label ?? String(p.name) : t('loot.unset');
  if (b.type.startsWith('native.')) return String(p.condition || p.function || p.type || (p.tiers ? t('loot.tiers') : t('loot.unknown')));
  return model.registry.get(b.type).label;
}
function summary(row: Row) {
  const b = row.block, p = b.params;
  if (b.type === 'pool') return p.rolls === undefined ? '' : t('loot.rollLabel') + ' × ' + interval(p.rolls);
  if (['item','empty','loot_table'].includes(b.type)) return t('loot.weight') + '  ' + (p.weight ?? 1);
  if (b.type.startsWith('native.')) return t('loot.unknown');
  if (typeof p.chance === 'number') return Math.round(p.chance*10000)/100 + '%';
  const field = model.registry.get(b.type).parameters?.[0];
  if (!field || field.control === 'toggle') return '';
  return field.key === 'levels' ? 'Lv. ' + interval(p.levels) : interval(p[field.key]);
}
const interval = (value: unknown) => object(value) ? value.min + ' – ' + value.max : String(value ?? '').replace(/^minecraft:/,'');
function ratio(row: Row) {
  if (row.slot !== 'entries') return;
  const pool = model.row(row.parent)?.block;
  if (!pool || (pool.slots.entries?.length ?? 0) < 2) return;
  const n = weightShare(pool,row.block);
  if (n !== undefined) return Math.round(n*1000)/10 + '%';
}
</script>
<template>
  <BlockWorkspace v-model:dock="lootDock" :board="board" :word="word" :title="word" :create="create" :external="external" :actions="actions"
                  :issues="issues" :locked="locked" @reject="notify" @select="emit('inspect')">
    <template #library-header>
      <LibraryTabs v-model="browsing" :definition="model.registry.get('pool')"/>
    </template>
    <template v-if="browsing" #library="{insert}">
      <ItemLibrary v-model="search" @pick="insert(create('item',$event))"/>
    </template>
    <template #preview="{block,definition}">
      <ItemImage v-if="block.type==='item'" :id="lootKey(block)"/>
      <Glyph v-else :definition="definition"/>
      <span>{{ block.type==='item' ? resource(lootKey(block))?.label ?? definition.label : definition.label }}</span>
    </template>
    <template #icon="{ row, definition }">
      <ItemImage v-if="row.block.type === 'item' && row.block.params.name" :id="lootKey(row.block)"/>
      <ItemImage v-else-if="row.block.type === 'match_tool' && row.block.params.item" :id="String(row.block.params.item)"/>
      <Glyph v-else :definition="definition"/>
    </template>
    <template #body="{ row }">
      <strong :title="String(row.block.params.name || row.block.type)">{{ title(row) }}</strong>
      <span v-if="summary(row)" :key="summary(row)" class="stat" :title="summary(row)">{{ summary(row) }}</span>
      <span v-if="ratio(row)" class="share" :title="t('loot.shareHint')">{{ ratio(row) }}</span>
    </template>
    <template #empty>{{ t('loot.needPool') }}</template>
  </BlockWorkspace>
</template>
<style scoped>
strong, .stat, .insertion span { min-width:0; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; }
strong { font-weight:550; font-size:12.5px; }
[data-type=pool] strong { font-size:13px; font-weight:650; }
.stat, .share { font-variant-numeric:tabular-nums; font-size:11.5px; white-space:nowrap; }
.stat {
  margin-left:4px; flex-shrink:0; max-width:48%; border-radius:var(--l-radius); color:var(--l-text);
  background:color-mix(in srgb,var(--l-input) 56%,transparent); padding:2px 7px;
}
.share { font-size:11px; color:var(--l-text-2); }
.insertion span { max-width:160px; }
@media (prefers-reduced-motion:no-preference) {
  [aria-selected=true] .stat { animation:stat-in calc(1.5 * var(--l-motion)) var(--l-ease); }
}
@keyframes stat-in { from { scale:.94; color:var(--l-accent); background:var(--l-accent-soft); } }
@container board (width < 390px) {
  .share { display:none; }
  .stat { margin-left:2px; padding-inline:5px; }
}
</style>
