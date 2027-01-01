<script setup lang="ts">
import {InspectorIssue} from '../inspectorFeedback';
import { computed } from 'vue';
import { LButton, LInput, LPropertyRow, LSelect, LSwitch } from 'lattice-ui';
import type { Block, Parameter, Value } from '../../../electron/composition/tree';
import { strictJson } from '../../../electron/platforms/bedrock/bedrock';
import { t } from '../../../electron/i18n';
import { filterOptions, isItem } from '../../../electron/platforms/bedrock/trade/definitions';
import type { Board } from '../composition/board';
import Glyph from '../composition/Glyph.vue';
import NumberField from '../composition/NumberField.vue';
import OperationField from '../composition/OperationField.vue';
import {operationField} from '../../../electron/platforms/bedrock/discovery/properties';
import BlockParameters from '../composition/BlockParameters.vue';
import ItemImage from '../loot/ItemImage.vue';
import ResourceSlot from '../loot/ResourceSlot.vue';
import ItemReference from '../ItemReference.vue';
import { useLoot } from '../loot/editor';
import { useTrade } from './editor';

const props = defineProps<{ board:Board }>();
const emit = defineEmits<{ source:[] }>();
const { issues, change, itemId } = useTrade();
const { locked, notify, external, catalog, locate } = useLoot();
const { model } = props.board;
const row = computed(() => {
  void props.board.tree;
  return model.row(props.board.selected) ?? model.row(props.board.tree.id)!;
});
const block = computed(() => row.value.block);
const spec = computed(() => model.registry.get(block.value.type));
function show(field:Parameter) {
  const v = block.value.params[field.key];
  if (field.control === 'list' || field.control === 'scalar' && typeof v === 'string' &&
      /^(true|false|-?\d+(\.\d+)?|".*")$/.test(v)) return JSON.stringify(v) ?? '';
  return String(v ?? '');
}
function update(field: Parameter, value?: Value) { change(block.value,field,value); }
function commit(field: Parameter, event: Event) {
  const input = event.target as HTMLInputElement;
  const raw = input.value.trim();
  input.value = show(field);
  if (!raw && field.optional) return update(field);
  try {
    const typed = field.control === 'list' || field.control === 'scalar' && /^(true|false|-?\d+(\.\d+)?|".*")$/.test(raw);
    update(field,typed ? strictJson(raw) : raw);
  } catch { notify(t('loot.badValue')); }
}
function id(b: Block,field: Parameter) {
  const v = String(b.params[field.key] ?? '');
  return v && field.control === 'item' ? itemId(b) : v;
}
</script>
<template>
  <aside :key="block.id" class="inspector trade-inspector" :data-selected-type="block.type">
    <header>
      <div>
        <ItemImage v-if="isItem(block)" :id="itemId(block)"/>
        <Glyph v-else :definition="spec"/>
        <strong>{{ block.type==='table' ? t('kind.trade') : spec.hidden ? block.params.function ?? block.type : spec.label }}</strong>
        <LButton variant="subtle" icon-only icon="code" :label="t('loot.source')" @click="emit('source')"/>
      </div>
    </header>
    <InspectorIssue v-if="issues.has(block.id)" :message="issues.get(block.id)"/>
    <InspectorIssue v-if="external?.incomplete && isItem(block)" warning :message="t('loot.noAssets')"/>
    <div class="fields">
      <BlockParameters :board="board" v-slot="{ field, value }">
        <div :data-param="field.key" class="parameter">
          <template v-if="field.control==='item' || field.control==='table'">
            <label>{{ field.label }}</label>
            <ResourceSlot :kind="field.control==='item'?'item':'loot'" :value="id(block,field)" :label="field.label"
                          @pick="update(field,$event)">
              <LInput :disabled="locked" :label="field.key" :model-value="show(field)" @change="commit(field,$event)"/>
            </ResourceSlot>
          </template>
          <NumberField v-else-if="field.control==='number' || field.control==='range'" :field="field" :value="value"
                       :locked="locked" @change="update(field,$event)"/>
          <OperationField v-else-if="field.control==='list'&&operationField(field.key)" :catalog="catalog" :locked="locked" :field="field" :value="value" @change="update(field,$event)"/>
          <LPropertyRow v-else-if="field.control==='list'" :label="field.label">
            <LInput :label="field.key" :disabled="locked" :model-value="show(field)" @change="commit(field,$event)"/>
          </LPropertyRow>
          <LPropertyRow v-else :label="field.label">
            <ItemReference v-if="block.type==='set_actor_id' && field.key==='id' && catalog.target"
              kind="entity" :value="show(field)||null" :resources="catalog.objects" :target="catalog.target"
              :label="field.label" :disabled="locked" removable @change="update(field,$event)" @clear="update(field)" @locate="locate"/>
            <LSwitch v-else-if="field.control==='toggle'" :disabled="locked" hide-label :label="field.label"
                     :model-value="Boolean(value ?? field.initial)" @update:model-value="update(field,$event)"/>
            <LSelect v-else-if="Object.hasOwn(filterOptions,field.key)" :label="field.key" :disabled="locked"
                     :options="filterOptions[field.key].map(v=>({ value:v,label:v }))" :model-value="String(value ?? field.initial)"
                     @update:model-value="update(field,$event)"/>
            <LInput v-else :disabled="locked" :label="field.key" :model-value="show(field)" :placeholder="String(field.initial ?? '')"
                    @change="commit(field,$event)"/>
          </LPropertyRow>
        </div>
      </BlockParameters>
    </div>
  </aside>
</template>
<style scoped>
header { padding:4px 3px 10px; border-bottom:1px solid var(--l-line); }
header div { display:flex; align-items:center; gap:7px; }
strong { font-size:14px; flex:1; overflow-wrap:anywhere; }
code { display:block; user-select:text; font:11px/1.5 var(--l-mono); color:var(--l-text-2); overflow-wrap:anywhere; }
.fields,.parameter { display:grid; grid-template-columns:minmax(0,1fr); gap:7px; }
.fields { padding:14px 3px; gap:12px; }
.parameter :deep(.l-property-row) { min-width:0; }
.parameter :deep(.l-input input) { font:11px var(--l-mono); }
.parameter > .l-number { width:100%; max-width:none; }
p,small { color:var(--l-text-2); font-size:12px; line-height:1.65; margin:0; }
[role=alert] { padding:8px 3px 0; color:var(--l-accent-amber); overflow-wrap:anywhere; }
@media (prefers-reduced-motion:no-preference) {
  header,.fields { animation:inspect var(--l-motion) var(--l-ease); }
}
@keyframes inspect { from { opacity:.45; translate:0 4px; } }
</style>
