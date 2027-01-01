<script setup lang="ts">
import {InspectorIssue} from '../inspectorFeedback';
import { computed, ref, watch, nextTick } from 'vue';
import OperationField from '../composition/OperationField.vue';
import { LButton, LNumber, LSelect, LInput, LPropertyRow, LSwitch } from 'lattice-ui';
import { t } from '../../../electron/i18n';
import { object } from '../../../electron/platforms/bedrock/bedrock';
import type { Block, Parameter, Value } from '../../../electron/composition/tree';
import { valid, weightShare } from '../../../electron/platforms/bedrock/loot/definitions';
import type { Board } from '../composition/board';
import NumberField from '../composition/NumberField.vue';
import Glyph from '../composition/Glyph.vue';
import BlockParameters from '../composition/BlockParameters.vue';
import ItemImage from './ItemImage.vue';
import ResourceSlot from './ResourceSlot.vue';
import ItemReference from '../ItemReference.vue';
import ToolRange from './ToolRange.vue';
import { useLoot } from './editor';

const props = defineProps<{ board: Board }>();
const emit = defineEmits<{ source: [] }>();
const { resource, lootKey, locked, change, issues, external, catalog, locate } = useLoot();
const model = props.board.model;
const row = computed(() => {
  void props.board.tree;
  return model.row(props.board.selected) ?? model.row(props.board.tree.id)!;
});
const block = computed(() => row.value.block);
const spec = computed(() => model.registry.get(block.value.type));
const label = (b: Block) => model.registry.get(b.type).label;
const parents = computed(() => {
  const labels = [];
  for (let r = model.row(row.value.parent); r?.depth; r = model.row(r.parent)) {
    const b = r.block;
    labels.unshift(b.type === 'pool' ? label(b) + ' ' + (r.index+1)
      : b.type === 'item' ? resource(lootKey(b))?.label ?? String(b.params.name || t('loot.unset')) : label(b));
  }
  return labels.join('  /  ');
});
const share = computed(() => {
  const parent = model.row(row.value.parent)?.block;
  if (parent && row.value.slot === 'entries') return weightShare(parent, block.value);
});
const marker = computed(() => {
  const b = block.value;
  return String(b.params.condition ?? b.params.function ?? b.params.type ?? (b.params.tiers ? 'tiers' : b.type));
});
const value = (field: Parameter) => block.value.params[field.key];
function update(field: Parameter, v?: Value) { change(block.value.id, field, v); }
const enchants = computed(() => Array.isArray(block.value.params.enchantments)
  ? block.value.params.enchantments.filter(object) as Record<string, Value>[] : []);
const adding = ref(false);
const newEnchant = ref<HTMLElement>();
watch(() => block.value.id, () => { adding.value = false; });
function startEnchant() {
  adding.value = true;
  nextTick(() => newEnchant.value?.querySelector('input')?.focus());
}
function addEnchant(field:Parameter, event:Event) {
  const name = (event.target as HTMLInputElement).value.trim();
  if (!name) return;
  const list = [...enchants.value, {enchantment:name}];
  if (!valid(field,list)) return update(field,list);
  update(field,list);
  adding.value = false;
}
function enchant(field:Parameter,index:number,key?:string,value?:Value) {
  const list = enchants.value.slice();
  if (!key) list.splice(index,1);
  else {
    const row = { ...list[index] };
    if (value === undefined) delete row[key];
    else row[key] = value;
    list[index] = row;
  }
  update(field,list.length ? list : undefined);
}
function enchantId(field:Parameter,index:number,event:Event) {
  const input = event.target as HTMLInputElement;
  const name = input.value.trim();
  input.value = String(enchants.value[index].enchantment);
  enchant(field,index,'enchantment',name);
}
function commit(field: Parameter, event: Event) {
  const input = event.target as HTMLInputElement;
  const next = input.value.trim();
  input.value = String(value(field) ?? '');
  update(field,next || (field.optional || field.control==='item' || field.control==='table' ? undefined : next));
}
</script>
<template>
  <aside class="inspector loot-inspector" :data-selected-type="block.type" :key="block.id">
    <header>
      <small v-if="parents" :title="parents">{{ parents }}</small>
      <div>
        <ItemImage v-if="block.type==='item'" :id="lootKey(block)"/>
        <Glyph v-else :definition="spec"/>
        <strong>{{ block.type==='pool' ? spec.label + ' ' + (row.index + 1) : spec.label }}</strong>
        <LButton v-if="block.type.startsWith('native.')" icon="code" variant="subtle" icon-only :label="t('loot.source')" @click="emit('source')"/>
      </div>
      <code>{{ marker }}</code>
    </header>
    <InspectorIssue v-if="issues.has(block.id)" :message="issues.get(block.id)"/>
    <InspectorIssue v-if="external?.incomplete" warning :message="t('loot.noAssets')"/>
    <div class="fields">
      <BlockParameters :board="board" v-slot="{field}">
      <div :key="field.key" :data-param="field.key" class="parameter">
        <LPropertyRow v-if="field.optional && ['limit','add'].includes(field.key)" :label="field.label">
          <LButton v-if="value(field)===undefined" icon="plus" :disabled="locked" :label="t('common.add')"
                   @click="update(field,field.key==='limit'?1:true)">{{ t('common.add') }}</LButton>
          <template v-else>
            <LNumber v-if="field.key==='limit'" :label="field.label" :min="field.min" :max="field.max" :step="1" :disabled="locked"
                     :model-value="Number(value(field))" @update:model-value="update(field,$event)"/>
            <LSwitch v-else hide-label :label="field.label" :disabled="locked" :model-value="Boolean(value(field))"
                     @update:model-value="update(field,$event)"/>
            <LButton icon="close" icon-only variant="subtle" :label="t('common.remove')" :disabled="locked" @click="update(field)"/>
          </template>
        </LPropertyRow>
        <template v-else-if="field.control==='item' || field.control==='table'">
          <label>{{ field.label }}</label>
          <ResourceSlot :kind="field.control==='item' ? 'item' : 'loot'" :value="String(value(field) ?? '')" :label="field.label"
                        optional :grid="field.control==='item'" @pick="id => update(field,id)">
            <LInput :label="field.control==='item' ? t('loot.itemId') : t('loot.changePath')" :disabled="locked"
                    :model-value="String(value(field) ?? '')" @change="commit(field,$event)"/>
          </ResourceSlot>
          <small v-if="field.control==='table' && value(field) && !resource(String(value(field)))">{{ t('loot.external') }}</small>
        </template>
        <LSelect v-else-if="field.control==='stateName'" :label="field.label" :model-value="String(value(field))"
          :options="[{value:'cluster_count',label:'cluster_count'}]" disabled/>
        <OperationField v-else-if="field.control==='record'" :catalog="catalog" :locked="locked" :field="field" :value="value(field)" @change="update(field,$event)"/>
        <LSelect v-else-if="field.control==='comparison'" :label="field.label" :model-value="String(value(field)??'==')" :disabled="locked"
          :options="['==','!='].map(value=>({value,label:value}))" @update:model-value="update(field,$event)"/>
        <ToolRange v-else-if="field.control==='toolRange'" :value="value(field)" :label="field.label" :disabled="locked"
                   @change="update(field,$event)"/>
        <template v-else-if="field.control==='enchantments'">
          <div class="enchantment-title">
            <label>{{ field.label }}</label>
            <LButton variant="subtle" icon="plus" icon-only :label="t('loot.addEnchant')" :disabled="locked"
                     @click="startEnchant"/>
          </div>
          <div v-if="adding" ref="newEnchant" class="enchantment-title">
            <LInput model-value="" :label="t('loot.enchantId')" :placeholder="t('loot.enchantId')" :disabled="locked"
                    @change="addEnchant(field,$event)" @keydown.esc.stop="adding=false"/>
            <LButton variant="subtle" icon="close" icon-only :label="t('common.cancel')" @click="adding=false"/>
          </div>
          <template v-for="(entry,i) in enchants" :key="i">
            <div class="enchantment-title">
              <LInput :label="t('loot.enchantId')" :model-value="String(entry.enchantment)" :disabled="locked"
                      @change="enchantId(field,i,$event)"/>
              <LButton variant="subtle" icon="close" icon-only :label="t('common.remove')" :disabled="locked" @click="enchant(field,i)"/>
            </div>
            <ToolRange :value="entry.levels" :label="t('loot.toolLevel')" :disabled="locked"
                       @change="enchant(field,i,'levels',$event)"/>
          </template>
        </template>
        <NumberField v-else-if="field.control==='number' || field.control==='range'" :field="field" :value="value(field)"
                     :locked="locked" @change="update(field,$event)"/>
        <LPropertyRow v-else :label="field.label">
          <ItemReference v-if="(field.key==='entity_type'||block.type==='set_actor_id') && catalog.target"
            kind="entity" :value="String(value(field)??'') || null" :resources="catalog.objects" :target="catalog.target"
            :label="field.label" :disabled="locked" :removable="false" @change="update(field,$event)" @locate="locate"/>
          <LSwitch v-else-if="field.control==='toggle'" hide-label :label="field.label" :disabled="locked"
                   :model-value="Boolean(value(field))" @update:model-value="update(field,$event)"/>
          <LInput v-else :label="field.label" :disabled="locked" :model-value="String(value(field) ?? '')" @change="commit(field,$event)"/>
        </LPropertyRow>
      </div>
      </BlockParameters>
      <div v-if="share!==undefined" class="info" :title="t('loot.shareHint')">{{ t('loot.share') }}
        <b>{{ Math.round(share*1000)/10 }}%</b>
      </div>
    </div>
  </aside>
</template>
<style scoped>
header { padding: 6px 3px 12px; border-bottom:1px solid var(--l-line); }
.enchantment-title { display:flex; align-items:center; justify-content:space-between; gap:5px; }
.enchantment-title > :first-child { flex:1; min-width:0; }
header div, .info { display:flex; align-items:center; gap:8px; }
header strong { font-size:14px; flex:1; }
header code { font:11px var(--l-mono); color:var(--l-text-2); user-select:text; }
header small { display:block; color:var(--l-text-2); margin-bottom:5px; text-overflow:ellipsis; overflow:hidden; white-space:nowrap; }
.fields,.parameter { display:grid; grid-template-columns:minmax(0,1fr); gap:7px; }
.fields { padding:13px 3px; gap:12px; }
.parameter > .l-number { width: 100%; max-width: none; }
.parameter :deep(.l-property-row) { min-width: 0; }
.parameter :deep(.l-input input) { font:11px var(--l-mono); }
p,.info,small { color:var(--l-text-2); font-size:12px; line-height:1.55; margin:0; }
.warning { padding:8px 4px 0; color:var(--l-accent-amber); }
.info { justify-content:space-between; border-top:1px solid var(--l-line); padding:10px 1px 0; }
.info b { font-variant-numeric:tabular-nums; font-weight:600; color:var(--l-text); }
.parameter:focus-within > label { color:var(--l-accent); }
.parameter > label { transition:color var(--l-fast); }
@media (prefers-reduced-motion:no-preference) {
  header, .fields, .warning { animation:inspect var(--l-motion) var(--l-ease) backwards; }
  .fields { animation-delay:25ms; }
}
@keyframes inspect { from { opacity:.4; translate:0 5px; } }
</style>
