<script setup lang="ts">
import {read,text} from '../../electron/serialization/values';
import { playerArmor } from '../../electron/platforms/bedrock/items/presets';
import type { Target } from '../../electron/platforms/bedrock/compatibility/target';
import { t } from '../../electron/i18n';
import { computed } from 'vue';
import { LButton, LIcon, LInput, LPropertyGroup, LPropertyRow, LSelect, LTooltip } from 'lattice-ui';
import { type Item, type Property } from './items';
import AssetSlot from './AssetSlot.vue';
import AnimationBinding from './AnimationBinding.vue';
import type { AnimationLink } from '../../electron/platforms/bedrock/animationLinks';
import Components from './Components.vue';
import ItemOverrideFields from './ItemOverrideFields.vue';
import {oldItem} from '../../electron/platforms/bedrock/items/overrides';
import { type Entry } from '../../electron/platforms/bedrock/bedrock';
import { assetProvider } from './resources/selection';
import ItemReference from './ItemReference.vue';
import { inspectorFolds } from './preferences';
import {tabs,type PlatformEntry,type Tab} from '../../electron/application/itemTargets';
import type { Slot } from './drag';
const props = defineProps<{ resource: string; order?: string[]; resources: Entry[]; item: Item; shared?: boolean; platform?:PlatformEntry; tabLocked?:boolean; png?: string; path?: string; target: Target; model?: string; material?: string; canBind: boolean; locked: boolean }>();
const folded = inspectorFolds('item.' + props.resource);
const emit = defineEmits<{ javaTab:[value:Tab]; reorder: [order: string[]]; pick: [slot: Slot]; bind: [slot: Slot, path: string]; locate: [path: string, inspect?: boolean, clip?: string]; localize: []; name: [value: string]; source: [];
  animation: [link: AnimationLink]; edit: [changes: { keys: (string|number)[]; value: unknown }[]]; change: [key: Property, value: string | number | boolean] }>();
const piece = computed(() => playerArmor(text(read(props.item.components,'minecraft:wearable','slot'))));
const tabOptions=computed(()=>tabs.map(value=>({value,label:t(`studio.scope.${value}`)})));
const legacy=computed(()=>props.item.override && oldItem(props.item.override));
const bones = {helmet:'head',chestplate:'body, rightArm, leftArm',leggings:'rightLeg, leftLeg',boots:'rightLeg, leftLeg'};
const attachment = computed(() => props.resources.find(row => row.attachment?.items.includes(props.item.id)));
// Share one catalog index across the icon, model and material pickers.
const provider = computed(()=>assetProvider(props.resources));
const categories = computed(() => {
  const values = [
    { value: 'items', label: t('inspector.items') }, { value: 'equipment', label: t('inspector.equipment') }, { value: 'nature', label: t('inspector.nature') },
    { value: 'construction', label: t('inspector.construction') }, { value: 'none', label: t('inspector.hidden') },
  ];
  const category = props.item.category;
  if (!values.some(o => o.value === category)) values.push({ value: category, label: category });
  return values;
});
function field(event: Event, key: 'name') {
  const input = event.target as HTMLInputElement;
  const value = input.value.trim();
  input.value = String(props.item[key]);
  if (value && value !== props.item[key]) {
    emit('name',value);
  }
}
</script>

<template>
  <aside class="inspector semantic item-inspector">
    <ItemOverrideFields v-if="item.override" :spec="item.override" :components="item.components" :target="target" :locked="locked"
                        :png="png" :path="path"
                        @edit="emit('edit',$event)" @source="emit('source')"/>
    <header v-if="!legacy" class="basic" :aria-label="t('project.basic')">
      <div class="identity" :data-item-scope="platform?.scope??(shared?'common':'bedrock')">
        <span class="tile">
          <img v-if="png" :src="png" :alt="t('inspector.iconPreview')"/><LIcon v-else name="layers"/>
          <span v-if="platform?.scope==='java'" class="scope" :title="t('studio.scope.java')" :aria-label="t('studio.scope.java')" role="img"><LIcon name="code"/></span>
          <span v-else-if="shared" class="scope" :title="t('studio.sharedItem')" :aria-label="t('studio.sharedItem')" role="img"><LIcon name="layers"/></span>
        </span>
        <LInput class="item-name" :model-value="item.name" :label="t('inspector.name')" :placeholder="t('inspector.name')"
                :title="item.name" :disabled="locked" @change="field($event, 'name')" @keydown.enter="($event.target as HTMLInputElement).blur()"/>
        <LTooltip :text="t('commands.localize')">
          <LButton variant="subtle" icon="list" icon-only :label="t('commands.localize')" @click="emit('localize')"/>
        </LTooltip>
        <small :title="item.id">{{ item.id }}</small>
      </div>
      <LPropertyRow v-if="platform?.scope!=='java'" :label="t('inspector.category')">
        <LSelect :model-value="item.category" :label="t('inspector.category')" :options="categories" :disabled="locked"
                 @update:model-value="emit('change', 'category', $event)"/>
      </LPropertyRow>
      <LPropertyRow v-if="platform&&platform.scope!=='bedrock'" :label="platform.scope==='common'?'Java':t('studio.scope.tab')">
        <LSelect data-tab-inspector :model-value="platform.tab??'auto'" :options="tabOptions" :label="t('studio.scope.tab')"
          :disabled="locked||tabLocked" @update:model-value="emit('javaTab',$event)"/>
      </LPropertyRow>
    </header>
    <LPropertyGroup v-if="!legacy" class="appearance" :label="t('inspector.appearance')" :disabled="locked"
                    :collapsed="folded.has('appearance')" @update:collapsed="folded.set('appearance', $event)">
      <template v-if="canBind">
        <AssetSlot :provider="provider" slot-id="icon" :label="t('inspector.icon')" :path="path" :bound="!!item.icon" :locked="locked || !item.canEditIcon"
                   @bind="(s,p) => emit('bind',s,p)" @pick="emit('pick',$event)" @locate="emit('locate',$event)"/>
        <AssetSlot :provider="provider" slot-id="model" :label="piece?t('components.armorModel'):t('inspector.model')" :path="model" :locked="locked"
                   @bind="(s,p) => emit('bind',s,p)" @pick="emit('pick',$event)" @locate="emit('locate',$event)"/>
        <AssetSlot :provider="provider" v-if="model" slot-id="material" :label="t('inspector.material')" :path="material" :locked="locked"
                   @bind="(s,p) => emit('bind',s,p)" @pick="emit('pick',$event)" @locate="emit('locate',$event)"/>
      </template>
      <LPropertyRow v-else :label="t('inspector.iconKey')">
        <ItemReference kind="icon" :resources="resources" :target="target" :value="item.icon||null" :removable="false"
          :label="t('inspector.iconKey')" :disabled="locked || !item.canEditIcon" @change="emit('change','icon',$event)"
          @locate="emit('locate',$event)"/>
      </LPropertyRow>
    </LPropertyGroup>
    <AnimationBinding v-if="!legacy && canBind && model && attachment" :key="attachment.path" :armor="!!piece" :resources="resources" :attachment="attachment"
                      :locked="locked" :collapsed="folded.has('animation')" @update:collapsed="folded.set('animation', $event)"
                      @apply="emit('animation', $event)" @locate="(path, clip) => emit('locate', path, true, clip)"/>
    <Components v-if="!legacy" :platform="platform?.scope??(shared?'common':'bedrock')" kind="item" :resources="resources" @locate="emit('locate',$event)" :resource="resource" :order="order" reorderable @reorder="emit('reorder', $event)" :data="item.components" :locked="locked" :target="target" :format="item.format"
                @edit="emit('edit',$event)" @source="emit('source')"/>
  </aside>
</template>

<style scoped>
.basic { display: grid; grid-template-columns: minmax(0, 1fr); gap: 7px; padding: 4px 5px 10px; }
.basic .identity { display: grid; grid-template-columns: auto minmax(0,1fr) auto; align-items: center; padding: 0 4px 0 0; gap: 4px 6px; }
.tile { position:relative; grid-row:span 2; width: 50px; height: 50px; display: grid; place-items: center;
  background: var(--canvas); border: 1px solid var(--l-line); border-radius: var(--l-control-radius); }
.tile img { width: 38px; height: 38px; object-fit: contain; image-rendering: pixelated; }
.scope { position:absolute; right:-2px; bottom:-2px; display:grid; place-items:center; width:16px; height:16px;
  border-radius:4px; color:var(--l-accent); background:var(--canvas); border:1px solid var(--l-line); }
.scope :deep(svg) { width:12px; height:12px; }
.identity .item-name { min-width:0; width:100%; max-width:none; }
.item-name :deep(input) { font-size:13px; font-weight:550; }
.identity small { grid-column:2/-1; min-width:0; color:var(--l-text-2); font:11px/1.35 var(--l-mono); overflow-wrap:anywhere; user-select:text; }
.item-inspector .appearance { margin-bottom: 5px; }
@container l-inspector (max-width: 252px) {
  .tile { grid-row:1; width:32px; height:32px; }
  .tile img { width:26px; height:26px; }
  .identity small { grid-column:1/-1; }
}
</style>
