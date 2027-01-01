<script setup lang="ts">
import { read, record } from '../../../electron/serialization/values';
import {InspectorIssue} from '../inspectorFeedback';
import ResourceInput from '../resources/ResourceInput.vue';
import {computed,ref,watch} from 'vue';
import {LButton,LSelect,LSwitch} from 'lattice-ui';
import {t,diagnostic,display} from '../../../electron/i18n';
import type {Catalog} from '../../../electron/platforms/bedrock/bedrock';
import {context,type Target} from '../../../electron/platforms/bedrock/compatibility/target';
import {bindingPlan,currentBindings,shapeCapability,shapeSlots,type BindingEdit} from '../../../electron/platforms/bedrock/blocks/shapes';
import type {Change} from '../../../electron/platforms/bedrock/blocks/materials';
import type {Draft} from './editor';
import {nativePicker} from '../native/resources';

const props=defineProps<{draft:Draft;target:Target;catalog:Catalog;scope:number;locked:boolean}>();
const emit=defineEmits<{edit:[changes:Change[]];locate:[path:string,inspect:boolean]}>();
const ctx=computed(()=>context(props.target,props.draft.format));
const current=computed(()=>{
  const body=props.draft.data;
  const local=props.scope<0?body:read(body,'permutations',props.scope);
  return currentBindings(record(read(local,'components')),record(body.components));
});
type Slot=BindingEdit['slot'];
const slot=ref<Slot>('culling');
const labels={culling:'native.shapeCulling',rules:'kind.culling',collision:'native.shapeSlot'} as const;
const options=computed(()=>shapeSlots.map(value=>({value,label:t(labels[value])})));
const value=ref(''),replace=ref(false);
const picker=computed(()=>nativePicker(props.catalog,slot.value==='rules'?'culling':'voxelShape'));
const declared=computed(()=>current.value[slot.value]);
const linked=computed(()=>picker.value.exact(value.value.trim()));
const inline=computed(()=>slot.value==='collision' && current.value.inline);
const inherited=computed(()=>props.scope>=0 && current.value.inherited[slot.value]);
const visible=computed(()=>!!(current.value.culling||current.value.collision||current.value.rules||
  shapeCapability(ctx.value,'culling').allowed || shapeCapability(ctx.value,'collision').allowed ||
  !current.value.fullBlock && shapeCapability(ctx.value,'rules').allowed));
function refresh() {
  value.value=typeof declared.value==='string'?declared.value:'';
  replace.value=false;
}
watch([slot,()=>props.draft.revision,()=>props.scope],refresh,{immediate:true});
const plan=computed(()=>{
  // Availability is not a draft error. Native diagnostics already cover saved bindings.
  if (!value.value.trim() || value.value.trim()===declared.value) return {};
  const gate=shapeCapability(ctx.value,slot.value);
  if (!gate.allowed) return {error:gate.reason?display(gate.reason):t('blocks.invalid')};
  if (slot.value!=='collision' && current.value.fullBlock) return {error:t('native.shapeDisabled')};
  try {
    return {changes:make('set')};
  } catch (e) {return {error:display(diagnostic(e))}}
});
function make(operation:BindingEdit['operation']) {
  return bindingPlan(props.draft.data,ctx.value,{slot:slot.value,operation,
    ...(props.scope>=0?{permutation:props.scope}:{}),...(operation==='set'?{id:value.value.trim(),
      ...(inline.value?{replaceInline:replace.value}:{})}:{})});
}
function use(id:string) {if (shapeSlots.some(s=>s===id)) slot.value=id as Slot}
</script>

<template>
  <details v-if="visible" class="bindings" data-voxel-bindings>
    <summary>{{ t('native.shapeLink') }}<small>{{ [current.culling,current.collision,current.rules].filter(Boolean).length }}</small></summary>
    <div class="choices">
      <LSelect data-shape-slot :options="options" :label="t('native.shapeWhere')" :model-value="slot" @update:model-value="use"/>
      <ResourceInput v-model="value" data-shape-id :provider="picker.provider" :disabled="locked"
        :label="t(labels[slot])" :placeholder="t('native.externalBinding')"/>
      <small v-if="inherited">{{ t(slot==='collision'?'native.shapeInherited':'native.shapeNote') }}</small>
      <LSwitch v-if="inline" v-model="replace" :disabled="locked" :label="t('native.shapeOverwrite')"/>
      <InspectorIssue v-if="plan.error" :message="plan.error"/>
      <small v-else-if="slot==='culling' && value && !current.rules && value!=='minecraft:empty'">{{ t('native.shapeRules') }}</small>
      <div class="actions">
        <LButton v-if="linked?.path" icon="folder" variant="subtle" :title="linked.path" @click="emit('locate',linked.path,true)">{{ t('common.open') }}</LButton>
        <LButton v-if="typeof declared==='string' && !inherited" variant="subtle" :disabled="locked" data-shape-clear
          @click="emit('edit',make('clear'))">{{ t('native.shapeClear') }}</LButton>
        <LButton data-shape-set :disabled="locked||!plan.changes" @click="plan.changes && emit('edit',plan.changes)">{{ t('native.shapeUse') }}</LButton>
      </div>
    </div>
  </details>
</template>

<style scoped>
.bindings{border-bottom:1px solid var(--l-line);padding:8px 12px;font-size:12px}
summary{cursor:pointer;font-weight:550;line-height:24px}
summary small{float:right}
.choices{display:grid;grid-template-columns:minmax(0,1fr);gap:6px;margin-top:6px}
.choices>:is(.l-switch,.l-check){justify-self:start}
.actions{display:flex;align-items:center;flex-wrap:wrap;gap:5px;justify-content:flex-end}
small{color:var(--l-text-2);line-height:1.45;overflow-wrap:anywhere}
</style>
