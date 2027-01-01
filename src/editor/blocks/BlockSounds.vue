<script setup lang="ts">
import { read } from '../../../electron/serialization/values';
import {InspectorIssue} from '../inspectorFeedback';
import ResourceInput from '../resources/ResourceInput.vue';
import {computed,ref,watch} from 'vue';
import {LButton} from 'lattice-ui';
import type {Catalog} from '../../../electron/platforms/bedrock/bedrock';
import {t,diagnostic,display} from '../../../electron/i18n';
import {context,type Target} from '../../../electron/platforms/bedrock/compatibility/target';
import {capability} from '../../../electron/platforms/bedrock/compatibility/bedrock';
import {blockSoundPlan,soundKey} from '../../../electron/platforms/bedrock/blocks/catalog';
import type {Change} from '../../../electron/platforms/bedrock/blocks/materials';
import type {Draft} from './editor';
import {nativePicker} from '../native/resources';
const props=defineProps<{draft:Draft;target:Target;catalog:Catalog;scope:number;locked:boolean}>();
const emit=defineEmits<{edit:[changes:Change[]]}>();
const current=computed(()=>{
  const body=props.draft.data;
  const local=props.scope<0?body:read(body,'permutations',props.scope);
  const group=read(local,'components',soundKey,'sound');
  return {local:group,shown:group??read(body,'components',soundKey,'sound')};
});
const ctx=computed(()=>context(props.target,props.draft.format));
const gate=computed(()=>capability(ctx.value,'block.sound'));
const picker=computed(()=>nativePicker(props.catalog,'blockSound'));
const name=ref(''),problem=ref('');
watch([()=>props.draft.revision,()=>props.scope],()=>{
  name.value=typeof current.value.shown==='string'?current.value.shown:'';
  problem.value='';
},{immediate:true});
function commit(operation:'set'|'clear'){
  try {
    const edit={operation,...(operation==='set'?{group:name.value.trim()}:{}),...(props.scope>=0?{permutation:props.scope}:{})};
    emit('edit',blockSoundPlan(props.draft.data,ctx.value,edit));
  } catch (error) {problem.value=display(diagnostic(error))}
}
</script>
<template>
  <details v-if="gate.allowed||current.shown!==undefined" class="sound" data-block-sound>
    <summary :title="t('native.blockSoundInfo')">{{ t('native.blockComponent') }} <code>{{ current.shown||'—' }}</code></summary>
    <div class="edit">
      <small v-if="current.local===undefined && current.shown">{{ t('native.blockSoundInherited') }}</small>
      <ResourceInput v-model="name" :provider="picker.provider" :disabled="locked||!gate.allowed" data-component-group
        :label="t('native.blockGroup')" :placeholder="t('native.blockGroup')"/>
      <InspectorIssue v-if="problem || gate.reason" :message="problem || display(gate.reason!)"/>
      <div class="actions">
        <LButton v-if="current.local!==undefined" :disabled="locked" variant="subtle" @click="commit('clear')">{{ t('native.blockRemove') }}</LButton>
        <LButton data-component-sound :disabled="locked||!gate.allowed||!name.trim()||name.trim()===current.local" @click="commit('set')">{{ t('native.apply') }}</LButton>
      </div>
    </div>
  </details>
</template>
<style scoped>
.sound{border-bottom:1px solid var(--l-line);padding:8px 12px;font-size:12px}
summary{cursor:pointer;font-weight:550;line-height:24px}
code{font:11px var(--l-mono);float:right;max-width:50%;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.edit{display:grid;grid-template-columns:minmax(0,1fr);gap:6px;margin-top:6px}
small,code{color:var(--l-text-2);line-height:1.45;overflow-wrap:anywhere}
.actions{display:flex;justify-content:flex-end;gap:5px;flex-wrap:wrap}
</style>
