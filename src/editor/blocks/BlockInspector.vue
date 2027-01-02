<script setup lang="ts">
import { read, record, text } from '../../../electron/serialization/values';
import type {PlatformEntry} from '../../../electron/application/itemTargets';
import {scopeIcons} from '../platformOptions';
import type { Target } from '../../../electron/platforms/bedrock/compatibility/target';
import { computed, ref, watch } from 'vue';
import { LButton, LDialog, LInput, LPropertyRow, LSelect, LTooltip } from 'lattice-ui';
import { t, msg, type Text } from '../../../electron/i18n';
import { object, validId, validNamespace, type Catalog } from '../../../electron/platforms/bedrock/bedrock';
import { nameKey, translatedName } from '../../../electron/platforms/bedrock/languages';
import { blockKey, definitions, resolveState, cardinal, facing, type Selection, type StateValue } from '../../../electron/platforms/bedrock/blocks/state';
import { geometry, materials, type Change, type Face } from '../../../electron/platforms/bedrock/blocks/materials';
import BlockAppearance from './BlockAppearance.vue';
import LootLink from '../loot/LootLink.vue';
import BlockComponents from './BlockComponents.vue';
import ShapeBindings from './ShapeBindings.vue';
import BlockSounds from './BlockSounds.vue';
import BlockStates from './BlockStates.vue';
import type { Draft } from './editor';

const props = defineProps<{
  draft: Draft; target: Target; session: string; catalog: Catalog; locked: boolean; order?: string[];
  register: (path: string) => Promise<string>;
}>();
const emit = defineEmits<{
  platform:[entry:PlatformEntry]; createLoot: [id:string, bind:(path:string)=>boolean]; edit: [changes: Change[]]; reorder: [order: string[]]; name: [name: string]; localize: [key: string]; source: [];
  locate: [path: string, inspect?: boolean]; notify: [error: Text];
}>();
const face = defineModel<Face>('face');
const appearance = ref<InstanceType<typeof BlockAppearance>>();
defineExpose({ busy: computed(() => !!appearance.value?.busy) });
const selection = defineModel<Selection>('selection',{ required: true });
const desc = computed(() => record(props.draft.data.description));
const states = computed(() => definitions(desc.value));
const list = computed<unknown[]>(() => Array.isArray(props.draft.data.permutations) ? props.draft.data.permutations : []);
const scope = ref(-1);
const base = computed(() => record(props.draft.data.components));
const active = computed(() => {
  const row=scope.value<0 ? props.draft.data : list.value[scope.value];
  return object(row) ? row : undefined;
});
const local = computed(() => record(active.value?.components));
const override = computed(() => scope.value >= 0);
// A viewport drop must never write into an inactive or masked permutation.
const visibleScope = computed(() => {
  const { active, data, uncertain } = props.draft.resolved;
  return !uncertain.length && (!override.value || active.includes(scope.value))
    && data[geometry] === (local.value[geometry] ?? base.value[geometry])
    && data[materials] === (local.value[materials] ?? base.value[materials]);
});
const choices = computed(() => [
  { value: '-1', label: t('blocks.base') },
  ...list.value.map((p,i) => ({ value: String(i), label: t('blocks.permutation',{ index:i+1 }) +
    (props.draft.resolved.active.includes(i) ? ' (' + t('blocks.active') + ')' : ''), disabled: !object(p) })),
]);
watch(list, value => { if (scope.value >= value.length) scope.value = -1; });
const platform=computed(()=>props.catalog.platforms?.find(r=>r.kind==='block'&&r.path===props.draft.entry.path));
const translation = computed(() => {
  const v = base.value['minecraft:display_name'];
  return (typeof v === 'string' ? v : text(read(v,'value'))) || nameKey({ kind:'block', id:props.draft.id });
});
const displayName = computed(() => translatedName(props.catalog.languages,translation.value) ||
  (props.draft.entry.literal && translation.value) || props.draft.id.split(':').at(-1));
const categories = computed(() => [
  { value:'construction', label:t('inspector.construction') }, { value:'items', label:t('inspector.items') },
  { value:'equipment', label:t('inspector.equipment') }, { value:'nature', label:t('inspector.nature') },
  { value:'none', label:t('inspector.hidden') },
]);
const pendingId = ref(''), confirm = ref(false);
function edit(changes: Change[]) {
  if (!props.locked && changes.length) emit('edit',changes.map(c => ({ keys: [blockKey,...c.keys], value:c.value })));
}
function createLoot() {
  if (props.locked || local.value['minecraft:loot']) return;
  const selected=scope.value;
  emit('createLoot',props.draft.id,path=>{
    if (props.locked || selected!==scope.value || local.value['minecraft:loot']) return false;
    component([{keys:['minecraft:loot'],value:path}]);
    return true;
  });
}
function component(changes: Change[]) {
  const prefix = override.value ? ['permutations',scope.value,'components'] : ['components'];
  edit(changes.map(c => ({ keys:[...prefix,...c.keys],value:c.value })));
}
function commit(event: Event, field: 'name' | 'id' | 'condition') {
  const input = event.target as HTMLInputElement;
  const value = input.value.trim();
  const old = field === 'id' ? props.draft.id : field === 'name' ? displayName.value ?? '' : text(active.value?.condition) ?? '';
  input.value = old;
  if (!value || old === value || props.locked) return;
  if (field === 'condition') return edit([{ keys:['permutations',scope.value,'condition'], value }]);
  if (field === 'id') {
    if (!validId(value) || !validNamespace(value.split(':')[0])) return emit('notify',msg('errors.identifier'));
    if (props.catalog.objects.some(o => o.kind === 'block' && o.path !== props.draft.entry.path && o.id === value))
      return emit('notify',msg('errors.idTaken'));
    pendingId.value = value;
    confirm.value = true;
  } else if (props.draft.entry.literal) {
    const path = ['components','minecraft:display_name'];
    if (object(base.value['minecraft:display_name'])) path.push('value');
    edit([{ keys:path,value }]);
  } else emit('name',value);
}
function rename() {
  const changes: Change[] = [{ keys:['description','identifier'],value:pendingId.value }];
  if (!Object.hasOwn(base.value,'minecraft:display_name'))
    changes.push({ keys:['components','minecraft:display_name'],value:translation.value });
  edit(changes);
  confirm.value = false;
}
function preview(key: string, value: StateValue) {
  const next = { ...selection.value,[key]:value };
  selection.value = next;
  scope.value = resolveState(props.draft.data,next).active.at(-1) ?? -1;
}
const stateLabel = (key: string) => key === cardinal || key === facing ? t('blocks.direction') : key.split(':').at(-1)!;
const blur = (e: KeyboardEvent) => (e.target as HTMLInputElement).blur();
const componentList=ref<InstanceType<typeof BlockComponents>>();
</script>
<template>
  <aside class="inspector semantic block-inspector">
    <section class="block-core" :aria-label="t('project.basic')">
      <div class="name-line">
        <LInput :label="t('inspector.name')" :title="t('library.gameName')" :model-value="displayName??''" :disabled="locked" @change="commit($event,'name')" @keydown.enter="blur"/>
        <LTooltip v-if="platform" :text="t('studio.scope.platform')">
          <LButton data-block-platform :data-scope="platform.scope" :icon="scopeIcons[platform.scope]" icon-only variant="subtle"
            :label="t('studio.scope.platform')" @click="emit('platform',platform)"/>
        </LTooltip>
        <LTooltip v-if="active && object(local)" :text="t('components.add')">
          <LButton data-block-add icon="plus" icon-only variant="subtle" :disabled="locked" :label="t('components.add')" @click="componentList?.open()"/>
        </LTooltip>
        <LTooltip :text="t('commands.localize')">
          <LButton variant="subtle" icon="list" icon-only :label="t('commands.localize')" @click="emit('localize',translation)"/>
        </LTooltip>
      </div>
      <LPropertyRow :label="t('blocks.id')">
        <LInput :label="t('blocks.id')" :model-value="draft.id" :disabled="locked" @change="commit($event,'id')" @keydown.enter="blur"/>
      </LPropertyRow>
      <LPropertyRow :label="t('inspector.category')">
        <LSelect :label="t('inspector.category')" :options="categories" :model-value="text(read(desc,'menu_category','category')) ?? 'none'" :disabled="locked"
                 @update:model-value="edit([{ keys:['description','menu_category','category'],value:$event }])"/>
      </LPropertyRow>
    </section>
    <section v-if="states.size || list.length" class="preview-states">
      <strong :title="t('blocks.previewOnly')">{{ t('blocks.preview') }}</strong>
      <LPropertyRow v-for="[key,values] in states" :key="key" :label="stateLabel(key)" :title="key">
        <LSelect :label="key" :options="values.map((v,i) => ({ value:String(i),label:String(v) }))"
                 :model-value="String(values.indexOf(draft.resolved.selection[key]))" :disabled="!values.length"
                 @update:model-value="preview(key,values[Number($event)])"/>
      </LPropertyRow>
      <LPropertyRow v-if="list.length" :label="t('blocks.editing')">
        <LSelect :label="t('blocks.editing')" :options="choices" :model-value="String(scope)" @update:model-value="scope = Number($event)"/>
      </LPropertyRow>
      <LInput v-if="override && active" :key="scope" :label="t('blocks.condition')" :model-value="String(active.condition ?? '')"
              :disabled="locked" @change="commit($event,'condition')" @keydown.enter="blur"/>
      <p v-if="draft.resolved.uncertain.length" class="warning">{{ t('blocks.partial') }}</p>
      <p v-else-if="override && !draft.resolved.active.includes(scope)" class="warning">{{ t('blocks.inactive') }}</p>
    </section>
    <template v-if="active && object(local)">
      <BlockAppearance :platform="platform?.scope" ref="appearance" :key="'appearance'+scope" v-model:face="face" :session="session" :target="target" :catalog="catalog" :id="draft.id"
                       :format="draft.format" :revision="draft.revision" :local="local" :base="base" :override="override" :locked="locked"
                       :register="register" :visible-scope="visibleScope" @edit="component" @source="emit('source')" @notify="emit('notify',$event)" @locate="(path, inspect) => emit('locate',path,inspect)"/>
      <ShapeBindings v-if="!platform||platform.scope==='bedrock'||override" :key="'shape'+scope" :draft="draft" :target="target" :catalog="catalog" :scope="scope" :locked="locked"
                     @edit="edit" @locate="(path,inspect)=>emit('locate',path,inspect)"/>
      <BlockSounds v-if="!platform||platform.scope==='bedrock'||override" :key="'sound'+scope" :draft="draft" :target="target" :catalog="catalog" :scope="scope" :locked="locked" @edit="edit"/>
      <LootLink kind="block" :data="local" :can-create="!locked" @create="createLoot" @change="(keys,value) => component([{keys,value}])" @source="emit('source')"/>
      <BlockComponents :permutation="override" :platform="platform?.scope" :catalog="catalog" ref="componentList" :key="'fields'+scope" :data="local" :target="target" :format="draft.format" :order="order" :locked="locked"
                       @edit="component" @reorder="emit('reorder',$event)" @source="emit('source')"/>
    </template>
    <LButton v-else variant="subtle" icon="code" @click="emit('source')">{{ t('blocks.native') }}</LButton>
    <BlockStates v-if="!platform||platform.scope==='bedrock'||states.size||list.length" :draft="draft" :target="target" :locked="locked" v-model:scope="scope" @edit="edit" @source="emit('source')"/>
    <LDialog v-model="confirm" :title="t('blocks.idConfirm')">
      <p>{{ draft.id }} → {{ pendingId }}</p>
      <p>{{ t('blocks.changedId') }}</p>
      <div class="block-actions">
        <LButton @click="confirm = false">{{ t('common.cancel') }}</LButton>
        <LButton variant="primary" @click="rename">{{ t('common.confirm') }}</LButton>
      </div>
    </LDialog>
  </aside>
</template>
<style>
.block-core, .preview-states { display: grid; grid-template-columns: minmax(0,1fr); gap: 6px; padding: 4px 5px 10px; }
.block-core .name-line { display: grid; grid-template-columns: minmax(0,1fr); grid-auto-flow:column; grid-auto-columns:auto; gap: 4px; align-items: center; }
.block-core .name-line input { font-weight: 550; }
.block-core .l-property-row input, .preview-states input { font-family: var(--l-mono); font-size: 12px; }
.preview-states { border-top: 1px solid var(--l-line); padding-top: 8px; }
.block-inspector .preview-states strong { font-size: 12px; color: var(--l-text-2); }
.block-inspector .l-property-row > *, .block-inspector .l-field { min-width: 0; max-width: 100%; }
.block-inspector .l-property-content { min-width: 0; }
.block-inspector .l-select select { text-overflow: ellipsis; }
.block-actions { display: flex; gap: 6px; justify-content: end; margin-top: 14px; }
</style>
