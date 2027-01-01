<script setup lang="ts">
import { computed } from 'vue';
import { LButton, LNumber, LPropertyGroup, LPropertyRow, LSelect, LSwitch } from 'lattice-ui';
import { componentDecision } from '../../electron/platforms/bedrock/compatibility/bedrock';
import type { Target } from '../../electron/platforms/bedrock/compatibility/target';
import { t } from '../../electron/i18n';
import { correctValue,oldItem,saturation,stockFields,stockKeys,stockValue,type StockField,type StockItem } from '../../electron/platforms/bedrock/items/overrides';

const props=defineProps<{spec:StockItem;components:Record<string,unknown>;target:Target;locked:boolean;png?:string;path?:string}>();
const emit=defineEmits<{edit:[changes:{keys:(string|number)[];value:unknown}[]];source:[]}>();
const labels={
  max_stack_size:'components.maxStack', use_duration:'native.overrideTicks', max_damage:'native.overrideDamage',
  hand_equipped:'components.handEquipped', stacked_by_data:'components.stacked_by_data', foil:'native.overrideFoil',
  nutrition:'components.nutrition', saturation_modifier:'components.saturation_modifier', can_always_eat:'components.can_always_eat',
  is_meat:'native.overrideMeat', cooldown_time:'native.overrideCooldown', max_slots:'components.max_slots',
  allow_nested_storage_items:'components.allow_nested_storage_items', max_weight_limit:'components.max_weight_limit',
  emit_vibrations:'components.emit_vibrations', swing_duration:'components.swing_duration',
} as const;
const levels=saturation.map(value=>({value,label:value}));
const fields=computed(()=>stockFields(props.spec).flatMap(row=>{
  const value=stockValue(props.components,row);
  if (value===undefined || !correctValue(row,value)) return [];
  if (!oldItem(props.spec) && componentDecision(props.target,props.spec.format,'item',row.component).allowed) return [];
  const id=row.field && row.field!=='value'?row.field:row.component.slice(10);
  return [{row,value,id,label:t(labels[id as keyof typeof labels])}];
}));
function set(row:StockField,value:unknown) {
  if (!props.locked && correctValue(row,value) && stockValue(props.components,row)!==value)
    emit('edit',[{keys:stockKeys(row),value}]);
}
</script>

<template>
  <section class="stock" data-override-fields>
    <strong>{{ t('native.overrideMode') }}</strong>
    <small>{{ t('native.overrideNotice',{id:spec.name,format:spec.format}) }}</small>
    <small v-if="spec.canonical && spec.canonical!==spec.name">{{ t('native.overrideCommand',{id:spec.canonical}) }}</small>
    <small v-if="png && spec.preview && !path" class="reference" data-stock-reference :title="spec.preview.file">
      {{ t(spec.preview.declared?'native.overrideIcon':'native.overrideGuess',{key:spec.preview.key,version:target.version}) }}
    </small>
    <small v-else-if="png && path && oldItem(spec)" data-stock-project>{{ t('native.overrideProject',{path}) }}</small>
    <small v-else-if="!png && !path && oldItem(spec)">{{ t('native.overrideNoPreview') }}</small>
    <LPropertyGroup v-if="fields.length" :label="t('native.overrideNumeric')" :disabled="locked">
      <LPropertyRow v-for="{row,id,value,label} in fields" :key="id" :label="label" :data-override-key="id" :title="stockKeys(row).slice(2).join('.')">
        <LSwitch v-if="row.type==='boolean' && typeof value==='boolean'" hide-label :label="label" :model-value="value" :disabled="locked" @update:model-value="set(row,$event)"/>
        <LSelect v-else-if="row.type==='saturation' && typeof value==='string'" :label="label" :model-value="value" :options="levels" :disabled="locked" @update:model-value="set(row,$event)"/>
        <LNumber v-else-if="typeof value==='number'" :label="label" :model-value="value" :min="row.min" :max="row.max??Number.MAX_SAFE_INTEGER"
                 :precision="row.type==='integer'?0:4" :step="row.type==='integer'?1:0.05" :disabled="locked" @update:model-value="set(row,$event)"/>
      </LPropertyRow>
    </LPropertyGroup>
    <LButton icon="code" variant="subtle" @click="emit('source')">{{ t('components.inSource') }}</LButton>
  </section>
</template>

<style scoped>
.stock { display:grid;grid-template-columns:minmax(0,1fr);gap:6px;padding:5px;overflow-wrap:anywhere }
.stock small { color:var(--l-text-2);line-height:1.55 }
.stock > button { justify-self:start }
</style>
