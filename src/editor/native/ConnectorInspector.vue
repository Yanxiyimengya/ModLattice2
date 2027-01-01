<script setup lang="ts">
import {computed,ref,watch} from 'vue';
import {LButton,LInput,LPropertyRow,LSelect} from 'lattice-ui';
import {t,diagnostic,display} from '../../../electron/i18n';
import {directions,type Direction,type LayoutAction} from '../../../electron/platforms/bedrock/native/structureLayout';
import type {StructureView} from '../../../electron/platforms/bedrock/native/structureView';
import {useNativePicker} from './resources';
import ResourceField from '../resources/ResourceField.vue';
import type {NativeEditor} from './editor';
import {InspectorIssue} from '../inspectorFeedback';
import type {Vec} from '../../../electron/platforms/bedrock/world/types';
const props=defineProps<{editor:NativeEditor;view:StructureView;point:Vec;index:number;connector:number}>();
const emit=defineEmits<{open:[path:string]}>();
const e=props.editor,pick=useNativePicker(),pools=computed(()=>pick(e.catalog,'templatePool'));
const link=computed(()=>props.view.connectors[props.connector]);
const target=computed(()=>pools.value.exact(link.value?.target_pool??''));
const facing=computed(()=>{
  const id=props.view.layers![0][props.index],face=props.view.palette[id]?.states.facing_direction;
  return (Object.keys(directions) as Direction[]).find(key=>directions[key]===face);
});
const options=(Object.keys(directions) as Direction[]).map(value=>({value,label:t(`native.${value}`)}));
const error=ref(''),confirm=ref(false),rawPool=ref(false);
watch([()=>props.index,()=>e.state?.version],()=>{error.value='';confirm.value=false;});
function apply(next:Partial<LayoutAction>){
  if(e.locked)return;
  try{
    e.structureEdit({action:link.value?'updateConnector':'connector',from:props.point,...next},e.state?.version);
    confirm.value=false;error.value='';
  }catch(err){error.value=display(diagnostic(err));}
}
const fields=[
  ['name','name','native.connectorName'],['target','target','native.connectorTarget'],
  ['target_pool','targetPool','native.connectorPool'],['final_state','finalState','native.connectorFinal'],
] as const;
</script>
<template>
  <template v-if="link">
    <div data-connector-edit class="row">
      <strong>{{ t('native.connectors') }}</strong>
      <LButton icon="trash" data-connector-remove variant="subtle" :icon-only="!confirm" :disabled="e.locked"
        :label="t('native.removeConnector')" :title="t('native.removeConnector')" @click="confirm?apply({action:'removeConnector'}):confirm=true">
        {{ confirm?t('native.removeConnector'):'' }}
      </LButton>
    </div>
    <LPropertyRow :label="t('native.direction')">
      <LSelect data-facing :model-value="facing??''" :options="options" :label="t('native.direction')" :disabled="e.locked" @update:model-value="apply({facing:$event as Direction})"/>
    </LPropertyRow>
    <LPropertyRow :label="t('scene.joint')">
      <LSelect data-port-joint :model-value="link.joint??''" :options="['rollable','aligned'].map(value=>({value,label:value}))"
        :label="t('scene.joint')" :disabled="e.locked" @update:model-value="apply({joint:$event as 'rollable'|'aligned'})"/>
    </LPropertyRow>
    <template v-for="[key,field,label] in fields" :key="key">
      <LPropertyRow v-if="key==='target_pool'&&pools.count" :label="t(label)">
        <ResourceField v-if="!rawPool" :label="t(label)" :provider="pools.provider" :model-value="link.target_pool??null"
          :display-name="link.target_pool" :disabled="e.locked" @locate="target?.path&&emit('open',target.path)"
          @update:model-value="apply({targetPool:$event||'minecraft:empty'})"/>
        <LInput v-else :data-port-field="key" :model-value="link[key]??''" :label="t(label)" :disabled="e.locked"
          @change="apply({[field]:($event.target as HTMLInputElement).value.trim()})"/>
        <template #actions>
          <LButton data-pool-raw :icon="rawPool?'folder':'code'" icon-only variant="subtle"
            :title="rawPool?t(label):t('workbench.source')" :label="rawPool?t(label):t('workbench.source')" @click="rawPool=!rawPool"/>
        </template>
      </LPropertyRow>
      <LPropertyRow v-else :label="t(label)">
        <LInput :data-port-field="key" :model-value="link[key]??''" :label="t(label)" :disabled="e.locked" :title="link[key]"
          @change="apply({[field]:($event.target as HTMLInputElement).value.trim()})"/>
      </LPropertyRow>
    </template>
  </template>
  <LButton v-else-if="!view.protected.includes(index)" icon="plus" data-connector-add variant="subtle"
    :disabled="e.locked||view.layers?.[1][index]!==-1" @click="apply({facing:'north'})">{{ t('native.createConnector') }}</LButton>
  <InspectorIssue v-if="error" :message="error"/>
</template>
<style scoped>
.row{display:flex;align-items:center;justify-content:space-between;min-width:0;gap:5px}
</style>
