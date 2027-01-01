<script setup lang="ts">
import { read, record } from '../../../electron/serialization/values';
import type { Target } from '../../../electron/platforms/bedrock/compatibility/target';
import { capability } from '../../../electron/platforms/bedrock/compatibility/bedrock';
import { context } from '../../../electron/platforms/bedrock/compatibility/target';
import { computed, ref } from 'vue';
import { LButton, LDialog, LPropertyGroup, LPropertyRow, LSelect, LTooltip } from 'lattice-ui';
import { object, strictJson, validId } from '../../../electron/platforms/bedrock/bedrock';
import { t } from '../../../electron/i18n';
import { angles, cardinal, conditionFor, definitions, headings, placement, stateValues } from '../../../electron/platforms/bedrock/blocks/state';
import type { Change } from '../../../electron/platforms/bedrock/blocks/materials';
import type { Draft } from './editor';
import MultiBlock from './MultiBlock.vue';
import FormInput from '../FormInput.vue';

const props = defineProps<{ draft: Draft; target: Target; locked: boolean }>();
const emit = defineEmits<{ edit: [changes: Change[]]; source: [] }>();
const scope = defineModel<number>('scope',{ required:true });
const desc = computed(() => record(props.draft.data.description));
const permutations = computed<unknown[]>(() => Array.isArray(props.draft.data.permutations) ? props.draft.data.permutations : []);
const direction = computed(() => {
  const rule=read(desc.value,'traits',placement);
  return object(rule)?rule:undefined;
});
const states = computed(() => definitions(desc.value));
const collapsed = ref(!states.value.size && !permutations.value.length);
const guarded = computed(() => props.locked || !capability(context(props.target,props.draft.format),'block.placement').allowed);
const editing = ref(false);
const original = ref('');
const name = ref('');
const values = ref('');
const remove = ref(false);
const removeName = ref('');
const removePath = ref<(string | number)[]>([]);
const nameProblem = computed(() => {
  if (!editing.value) return '';
  if (!validId(name.value)) return t('blocks.invalidStateName');
  return !original.value && states.value.has(name.value) ? t('blocks.duplicate') : '';
});
const valuesProblem = computed(() => {
  if (!editing.value) return '';
  try {
    return stateValues(strictJson(values.value)).length ? '' : t('blocks.invalidStateValues');
  } catch {
    return t('errors.invalidJson');
  }
});
const blocked = computed(() => props.locked || !!nameProblem.value || !!valuesProblem.value);
function open(key = '') {
  original.value = key;
  name.value = key || props.draft.id.split(':')[0] + ':';
  values.value = key ? JSON.stringify(read(desc.value,'states',key)) : '[false, true]';
  editing.value = true;
}
function saveState() {
  if (blocked.value || !editing.value) return;
  const path = ['description','states',name.value];
  const raw = strictJson(values.value);
  const old = read(desc.value,'states',name.value);
  if (object(old) && Array.isArray(raw) || Array.isArray(old) && object(raw)) {
    emit('edit',[{ keys: path, value: undefined },{ keys: path, value: raw }]);
  } else emit('edit',[{ keys:path,value:raw }]);
  editing.value = false;
}
function ask(keys: (string|number)[], label: string) {
  removePath.value = keys;
  removeName.value = label;
  remove.value = true;
}
function erase() {
  if (props.locked) return;
  const path = removePath.value;
  if (path[0] === 'permutations') scope.value = -1;
  emit('edit',[{ keys: path, value: undefined }]);
  remove.value = false;
}
function addPermutation() {
  const key = [...states.value.keys()].find(k => Object.hasOwn(props.draft.resolved.selection,k));
  if (!key) return;
  const p = { condition: conditionFor(key,props.draft.resolved.selection[key]), components:{} };
  const i = permutations.value.length;
  emit('edit',[{ keys:['permutations',i], value:p }]);
  scope.value = i;
}
function addDirection() {
  if (guarded.value || direction.value) return;
  const changes: Change[] = [{ keys: ['description','traits',placement],
    value: { enabled_states:[cardinal], y_rotation_offset:180 } }];
  headings.forEach((heading,index) => changes.push({
    keys: ['permutations',permutations.value.length + index],
    value: { condition: conditionFor(cardinal,heading), components: { 'minecraft:transformation': { rotation: [0,angles[heading],0] } } },
  }));
  emit('edit',changes);
}
const uses = (key: string) => permutations.value.some(p => object(p) && typeof p.condition === 'string' && p.condition.includes(key));
const offsets = [0,90,180,270].map(v => ({ value:String(v), label:v + '°' }));
</script>

<template>
  <LPropertyGroup class="block-states" v-model:collapsed="collapsed" :label="t('blocks.states')">
    <template v-for="[key, options] in states" :key="key">
      <div v-if="Object.hasOwn(record(desc.states),key)" class="state-line">
        <LButton class="state-name" variant="subtle" :disabled="locked" @click="open(key)">{{ key }}</LButton>
        <LTooltip :text="uses(key) ? t('blocks.inUse') : t('common.remove')">
          <LButton icon-only icon="trash" variant="subtle" :label="t('common.remove')" :disabled="locked || uses(key)"
                   @click="ask(['description','states',key],key)"/>
        </LTooltip>
        <small>{{ options.join(', ') || t('blocks.invalidState') }}</small>
      </div>
    </template>
    <LButton class="add-state" icon="plus" :disabled="guarded" @click="open()">{{ t('blocks.addState') }}</LButton>
    <LTooltip v-if="!direction" :text="t('blocks.directionHelp')">
      <LButton class="add-direction" variant="subtle" icon="reset" :disabled="guarded" @click="addDirection">{{ t('blocks.addDirection') }}</LButton>
    </LTooltip>
    <LPropertyRow v-else :label="t('blocks.yOffset')">
      <LSelect :label="t('blocks.yOffset')" :model-value="String(direction.y_rotation_offset ?? 0)" :options="offsets" :disabled="guarded"
               @update:model-value="emit('edit',[{ keys:['description','traits',placement,'y_rotation_offset'],value:Number($event) }])"/>
    </LPropertyRow>
    <MultiBlock :draft="draft" :target="target" :locked="locked" @edit="emit('edit',$event)"/>
    <div v-for="(p,i) in permutations" :key="i" class="state-line" :data-permutation="i">
      <LButton class="state-name" :aria-pressed="i === scope" variant="subtle" @click="scope = i">
        {{ t('blocks.permutation',{ index:i+1 }) }}{{ draft.resolved.active.includes(i) ? ' (' + t('blocks.active') + ')' : '' }}
      </LButton>
      <LButton variant="subtle" icon="trash" icon-only :disabled="locked" :label="t('common.remove')"
               @click="ask(['permutations',i],t('blocks.permutation',{ index:i+1 }))"/>
      <small>{{ read(p,'condition') }}</small>
    </div>
    <LButton v-if="states.size" class="add-permutation" icon="plus" :disabled="guarded || !Object.keys(draft.resolved.selection).length"
             @click="addPermutation">{{ t('blocks.addPermutation') }}</LButton>
    <LDialog v-model="editing" class="state-dialog" :title="original ? t('blocks.editState') : t('blocks.addState')">
      <form class="state-form" @submit.prevent="saveState">
        <FormInput v-model="name" :label="t('blocks.state')" :disabled="!!original" :resource="draft.entry.path" :reason="nameProblem"/>
        <FormInput v-model="values" :label="t('blocks.values')" :resource="draft.entry.path" :reason="valuesProblem"/>
        <p>{{ t('blocks.stateHint') }}</p>
        <div class="block-actions">
          <LButton type="button" @click="editing = false">{{ t('common.cancel') }}</LButton>
          <LButton type="submit" variant="primary" :disabled="blocked">{{ t('common.confirm') }}</LButton>
        </div>
      </form>
    </LDialog>
    <LDialog v-model="remove" :title="t('blocks.remove',{ name:removeName })">
      <div class="block-actions">
        <LButton @click="remove = false">{{ t('common.cancel') }}</LButton>
        <LButton variant="danger" :disabled="locked" @click="erase">{{ t('common.remove') }}</LButton>
      </div>
    </LDialog>
  </LPropertyGroup>
</template>
<style scoped>
.state-line { display: grid; grid-template-columns: minmax(0,1fr) auto; gap: 2px; align-items: center; }
.state-name { justify-self: start; max-width: 100%; min-width: 0; overflow: hidden; text-overflow: ellipsis; }
.state-line small { grid-column: 1/-1; margin: 0 6px; font-size: 11px; }
.state-line [aria-pressed=true] { background: var(--l-accent-soft); }
.state-dialog { width: var(--l-dialog-md); }
.state-form { display: grid; gap: 10px; }
p { font-size: 12px; line-height: 1.5; color: var(--l-text-2); }
</style>
