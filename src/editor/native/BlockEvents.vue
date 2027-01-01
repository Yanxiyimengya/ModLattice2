<script setup lang="ts">
import {InspectorIssue} from '../inspectorFeedback';
import ResourceInput from '../resources/ResourceInput.vue';
import {computed,ref,watch} from 'vue';
import {LButton,LInput,LSelect} from 'lattice-ui';
import {diagnostic,display,t} from '../../../electron/i18n';
import {blockEventPlan,type EventEdit} from '../../../electron/platforms/bedrock/blocks/catalog';
import {sampleKeys} from '../../../electron/platforms/bedrock/compatibility/catalogKeys';
import {obj} from '../../../electron/platforms/bedrock/native/check';
import type {NativeEditor} from './editor';
import {nativePicker} from './resources';
const props=defineProps<{editor:NativeEditor}>();
const e=props.editor;
const doc=computed(()=>e.data?.data??{});
const groups=computed(()=>obj(doc.value.block_sounds)?doc.value.block_sounds:{});
const group=ref(''),event=ref('step'),sound=ref(''),parent=ref('');
const row=computed(()=>groups.value[group.value.trim()]);
const current=computed(()=>row.value?.events?.[event.value]);
const original=computed(()=>obj(current.value)?current.value.sound:current.value);
const local=computed(()=>Object.keys(groups.value).map(value=>({value,label:value})));
const pick=computed(()=>nativePicker(e.catalog,'sound'));
const bases=computed(()=>new Set([...Object.keys(groups.value),...sampleKeys(e.catalog.target,'blockSound')]));
const parents=computed(()=>[{value:'',label:t('native.shapeUnbound')},
  ...[...bases.value].filter(value=>value!==group.value.trim()).map(value=>({value,label:value}))]);
const sequence=computed(()=>{
  const local=Object.keys(row.value?.events??{});
  const seen=new Set(local);
  return [...local,...[...sampleKeys(e.catalog.target,'blockEvent')].filter(k=>!seen.has(k))]
    .map(value=>({value,label:value+(seen.has(value)?' / '+t('native.occurs'):'')}));
});
const issue=ref('');
const raw=computed(()=>current.value===undefined?'':JSON.stringify(current.value).slice(0,420));
function reset() {
  sound.value=typeof original.value==='string'?original.value:'';
  parent.value=typeof row.value?.base==='string'?row.value.base:'';
  issue.value='';
}
watch(()=>e.path,()=>{group.value=local.value[0]?.value??''},{immediate:true});
watch(()=>e.selection,i=>{if(local.value[i])group.value=local.value[i].value});
watch(group,key=>{const i=local.value.findIndex(item=>item.value===key);if(i>=0)e.selection=i});
watch(sound,id=>{e.sound=id});
watch(group,()=>{event.value=Object.keys(row.value?.events??{})[0]??'step';reset()},{immediate:true});
watch([event,()=>e.state?.version],reset);
const operation=computed<EventEdit>(()=>({operation:'set',group:group.value.trim(),event:event.value,sound:sound.value.trim()}));
const next=computed(()=>{
  if (!group.value.trim()||!sound.value.trim() || sound.value.trim()===original.value || !e.catalog.target) return {};
  try { blockEventPlan(doc.value,e.catalog.target,operation.value);return {allowed:true} }
  catch(error) {return {error:display(diagnostic(error))}}
});
function apply(op:EventEdit['operation']) {
  const value:EventEdit={group:group.value.trim(),operation:op};
  if (op==='inherit') value.base=parent.value;
  else if (op!=='detach') value.event=event.value;
  if (op==='set') value.sound=sound.value.trim();
  try {e.patchBlockCatalog(value,e.state?.version);issue.value=''}
  catch (error) {issue.value=display(diagnostic(error))}
}
</script>
<template>
  <section class="overrides" data-block-events>
    <header><h3 :title="t('native.blockEventsInfo')">{{ t('native.blockEvents') }}</h3></header>
    <div class="pair">
      <LSelect v-if="local.length" :options="local" :model-value="group" :label="t('native.blockLocal')" @update:model-value="group=$event"/>
      <LInput v-model="group" data-event-group :label="t('native.blockGroup')" :placeholder="t('native.blockNewGroup')"/>
    </div>
    <div v-if="row" class="pair">
      <LSelect v-model="parent" :options="parents" :disabled="e.locked" :label="t('native.blockGroupBase')"/>
      <LButton :disabled="e.locked||parent===(row.base??'')" @click="apply(parent?'inherit':'detach')">{{ t(parent?'native.blockGroupBase':'native.blockRemove') }}</LButton>
    </div>
    <label>{{ t('native.blockEvent') }}
      <LSelect v-model="event" :options="sequence" data-event-name :label="t('native.blockEvent')"/>
    </label>
    <code v-if="raw">{{ original===''?t('native.blockSilence')+' / ':'' }}{{ raw }}</code>
    <ResourceInput v-model="sound" :disabled="e.locked" :label="t('native.soundValue')" :provider="pick.provider"
      :placeholder="t('native.soundValue')" data-event-sound/>
    <small v-if="obj(current)">{{ t('native.blockBasePitch') }}</small>
    <InspectorIssue v-if="issue||next.error" :message="issue||next.error"/>
    <div class="actions">
      <LButton variant="subtle" data-event-clear :disabled="e.locked||current===undefined" @click="apply('clear')">{{ t('native.blockRemove') }}</LButton>
      <LButton variant="subtle" data-event-silent :disabled="e.locked||!group.trim()||original===''" @click="apply('silent')">{{ t('native.blockSilence') }}</LButton>
      <LButton variant="primary" data-event-apply :disabled="e.locked||!next.allowed" @click="apply('set')">{{ t('native.blockOverrideSet') }}</LButton>
    </div>
  </section>
</template>
<style scoped>
@import './catalogForm.css';
label>*{flex:1;min-width:160px}
code{background:var(--canvas);padding:8px 10px;border-radius:5px}
</style>
