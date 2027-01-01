<script setup lang="ts">
import { computed, nextTick, ref, watch } from 'vue';
import { LButton, LInput, LSelect } from 'lattice-ui';
import { display, t } from '../../../electron/i18n';
import { vanillaDecision } from '../../../electron/platforms/bedrock/compatibility/vanilla';
import { isTag } from '../../../electron/platforms/bedrock/recipes/model';
import { beginDrag, resourceType } from '../drag';
import { useLoot } from '../loot/editor';
import { useRecipe } from './editor';
import ResourceGrid from '../resources/ResourceGrid.vue';
import { inventoryRow } from '../resources/inventory';
import { select, type Choice, type Origin } from '../resources/selection';
import { potionDragType, potionLabel } from './brewing';
import BottleIcon from './BottleIcon.vue';

const { library,external,locked } = useLoot();
const { profile,selected,editable,pick,board,label,rule,allowed,focusMaterials,bottleChoices,slotKey } = useRecipe();
const query = ref(''), origin = ref('all'), hover = ref(''), pending = ref('');
const initial = ('oak_planks stick cobblestone stone iron_ingot gold_ingot copper_ingot diamond emerald redstone coal flint string leather feather ' +
  'wheat apple carrot sugar slime_ball lapis_lazuli amethyst_shard honeycomb glowstone_dust paper book arrow bow iron_sword iron_pickaxe ' +
  'iron_axe iron_shovel bucket shears compass clock quartz netherite_ingot blaze_powder gunpowder glass_bottle potion raw_iron ' +
  'raw_gold raw_copper sand dirt gravel oak_log spruce_planks birch_planks obsidian stone_bricks glass iron_block diamond_block gold_block ' +
  'torch ender_pearl bone bamboo snowball clay_ball brick bread chest furnace crafting_table').split(' ').map(s => 'minecraft:'+s);
const specialized = computed(() => !!bottleChoices.value);
const filterTitle = computed(() => specialized.value ? t(selected.value.potion ? 'recipe.potionType' : 'recipe.bottles') :
  rule.value ? t(rule.value.label) : '');
const searchLabel = computed(() => t(specialized.value ? 'recipe.findPotion' : 'recipe.find'));
const origins = computed(() => [
  { value:'all',label:t('common.all') }, ...(['project','dependency','vanilla'] as const)
    .map(value => ({value,label:t(('loot.'+value) as 'loot.project')}))]);
const entries = computed<Choice[]>(() => {
  const term = query.value.trim().toLowerCase();
  if (bottleChoices.value) {
    return select(bottleChoices.value.map(id => inventoryRow({id,label:potionLabel(id),origin:'vanilla',kind:'item'})),{},term);
  }
  const index = library.value;
  const items = select(index.inventory.item.rows,{
    origins:origin.value==='all'?undefined:[origin.value as Origin],
    accept:r=>index.lookup.get(r.id)===r.entry && allowed(r.entry),
  },term);
  if (term) return items.sort((a,b) => Number(b.id.endsWith(':'+term))-Number(a.id.endsWith(':'+term)));
  const frequent = initial.map(id => index.inventory.item.exact(id)).filter((row): row is typeof items[number] =>
    !!row && row.origin === 'vanilla' && index.lookup.get(row.id)===row.entry && allowed(row.entry));
  return [...new Set([...items.filter(row => row.origin !== 'vanilla'),...(origin.value==='all' || origin.value==='vanilla' ? frequent : []),
    ...items.filter(row => row.thumbnail), ...items])];
});
const grid = ref<{reset:()=>void;viewport?:HTMLElement;focusFirst:()=>void}>();
const reset = () => grid.value?.reset();
const title = (row:Choice) => {
  const name = row.name === row.id || row.name === row.id.replace(/^minecraft:/,'') ? row.id : row.name+' / '+row.id;
  return name+'\n'+(pending.value===row.id ? hint.value : t(locked.value?'recipe.locked':'recipe.materialHint'));
};
const active = computed(() => isTag(selected.value?.value) ? '' : slotKey(selected.value?.value));
const focused = computed(() => {
  const id = hover.value;
  return specialized.value && id ? potionLabel(id) : library.value.lookup.get(id)?.label || id;
});
const missing = computed(()=>{
  if (entries.value.length || specialized.value || !['all','vanilla'].includes(origin.value)) return '';
  const term=query.value.trim().toLowerCase();
  const result=vanillaDecision(profile.value,term);
  return !result.allowed && result.status!=='unknown' ? display(result.reason!) : '';
});
const hint = computed(() => missing.value || (!editable.value ? t('recipe.locked') :
  pending.value ? t('recipe.useMaterial',{slot:label(selected.value)}) : t('recipe.materialHint')));
watch([query,origin],() => { reset(); hover.value = ''; pending.value = ''; });
watch([selected,locked],() => { pending.value = ''; });
function resetFilters() {
  origin.value = 'all';
  query.value = hover.value = pending.value = '';
  reset();
}
watch(() => specialized.value ? board.value?.type : rule.value?.tag,resetFilters);
watch(focusMaterials,async () => {
  resetFilters();
  await nextTick();
  grid.value?.viewport?.closest('.materials')?.querySelector<HTMLInputElement>('input[type=search]')?.focus();
});
function firstMatch(e:KeyboardEvent) {
  if (e.isComposing || e.repeat || !editable.value || !entries.value.length) return;
  if (e.key === 'Enter' && entries.value.length === 1) {
    e.preventDefault();
    choose(entries.value[0].id);
  } else if (e.key === 'ArrowDown') {
    e.preventDefault();
    grid.value?.focusFirst();
  }
}
function choose(id:string) {
  if (!editable.value) return;
  if (id === active.value) { pending.value = ''; return; }
  if (selected.value?.value !== undefined && pending.value !== id) { pending.value = id; return; }
  pending.value = '';
  pick(selected.value,id);
}
function drag(e:DragEvent, row:Choice) {
  pending.value = '';
  beginDrag(e,selected.value.potion ? potionDragType : resourceType,row.path || row.id);
}
</script>

<template>
  <section class="materials" @keydown.esc="pending=''">
    <header>
      <strong :title="external?.incomplete && !specialized ? t('loot.noAssets') : undefined">{{ t('recipe.materials') }} <span>{{ entries.length }}</span></strong>
      <span v-if="filterTitle" class="filter" :title="rule?.tag || filterTitle">{{ filterTitle }}</span>
      <div class="status" :class="{pending}" role="status">
        <!-- Update the existing text node as icons pass under a stationary pointer. -->
        <span :title="pending ? hint : hover" :innerText="pending ? hint : focused"/>
        <LButton v-if="pending" icon-only icon="close" variant="subtle" :label="t('common.cancel')" @click="pending=''"/>
      </div>
      <LSelect v-if="!specialized && !rule?.fixed" :model-value="origin" :options="origins" :label="t('recipe.tray')" @update:model-value="origin=$event"/>
      <LInput class="query" type="search" v-model="query" icon="search" @keydown="firstMatch" :label="searchLabel" :placeholder="searchLabel"/>
    </header>
    <ResourceGrid ref="grid" :entries="entries" :label="title" :layout="specialized?'labels':'slots'" :size="36" :pending="pending"
      :active="active" :locked="locked" @drag="drag" @choose="choose($event.id)" @hover="hover=$event" @cancel="pending=''">
      <template v-if="specialized" #default="{row}"><BottleIcon :id="row.id"/></template>
      <template #empty><span v-if="external || specialized">{{ missing || t('loot.noMatch') }}</span></template>
    </ResourceGrid>
  </section>
</template>

<style scoped>
.materials { flex:1; min-width:0; min-height:0; display:flex; flex-direction:column; padding:0 10px 6px;
  background:var(--strip); font-size:12px; }
header { display:flex; align-items:center; gap:8px; padding:8px 0; --l-control-h:26px; }
strong { font-weight:550; white-space:nowrap; }
strong span { margin-left:4px; font:11px var(--l-mono); color:var(--l-text-2); }
.filter,.status span { white-space:nowrap; overflow:hidden; text-overflow:ellipsis; font-size:11px; }
.status { display:flex; min-width:0; align-items:center; flex:1; color:var(--l-text-2); }
.status .l-button { flex:none; }
.filter,.pending { color:var(--l-accent); }
header .query { width:min(44%,240px); min-width:0; }
header :deep(.l-select) { width:112px; }
.materials :deep(.item-slot) { --unit:calc(var(--tile-h) / 18); padding:0; }
.materials :deep(.item-slot :is(.loot-image,.thumbnail)) { width:88.89%; height:88.89%; }
@container bench (width < 510px) { strong span { display:none; } }
@container bench (width < 580px) {
  .filter:has(~ .l-select),header:has(.pending) strong { display:none; }
  header { gap:5px; }
  header :deep(.l-select) { width:86px; }
}
@container bench (width < 400px) {
  strong,.status:not(.pending),header:has(.pending) .filter { display:none; }
  header .query { flex:1; }
}
@container bench (height < 420px) { header { padding:5px 0; } }
</style>
