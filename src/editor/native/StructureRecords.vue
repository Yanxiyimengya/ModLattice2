<script setup lang="ts">
import {computed,ref,watch} from 'vue';
import {LButton,LSelect,LPropertyRow} from 'lattice-ui';
import {t,display,diagnostic} from '../../../electron/i18n';
import type {StructureView} from '../../../electron/platforms/bedrock/native/structureView';
import {resourceDecision} from '../../../electron/platforms/bedrock/compatibility/resources';
import {protectedId} from '../../../electron/platforms/bedrock/world/types';
import type {NativeEditor} from './editor';
import NativeValue from './NativeValue.vue';
import ResourceInput from '../resources/ResourceInput.vue';
import {useNativePicker} from './resources';
import {InspectorIssue} from '../inspectorFeedback';

const props=defineProps<{editor:NativeEditor;view:StructureView;selected?:number}>();
const e=props.editor,pick=useNativePicker(),blocks=computed(()=>pick(e.catalog,'block'));
const slot=ref('0'),adding=ref(false),name=ref(''),error=ref('');
const record=computed(()=>props.view.palette[+slot.value]);
const options=computed(()=>props.view.palette.map((b,i)=>({value:String(i),label:i+' '+b.name})));
const locked=computed(()=>!record.value||record.value.opaque||record.value.name.startsWith('minecraft:')&&protectedId(record.value.name)||
  props.view.protected.some(i=>!props.view.layers||props.view.layers.some(row=>row[i]===+slot.value)));
const count=computed(()=>props.view.layers?.reduce((n,row)=>n+row.filter(i=>i===+slot.value).length,0));
watch(()=>props.selected,i=>{if(i!==undefined&&i>=0)slot.value=String(i);},{immediate:true});
watch(()=>e.state?.version,()=>{error.value='';if(!record.value)slot.value='0';});
function add(){
  const block=name.value.trim();
  try{
    if(block.startsWith('minecraft:')&&protectedId(block)){error.value=t('native.protected');return;}
    const id=props.view.palette.length;
    e.structureEdit({action:'palette',block},e.state?.version);
    slot.value=String(id);adding.value=false;name.value='';error.value='';
  }catch(err){error.value=display(diagnostic(err));}
}
</script>
<template>
  <details class="records" data-native-records>
    <summary>{{ t('scene.states') }} ({{ view.palette.length }})</summary>
    <div class="row">
      <LSelect v-model="slot" :label="t('scene.states')" :options="options"/>
      <LButton v-if="view.layout" icon-only icon="plus" data-palette-add :label="t('native.paletteAdd')" :title="t('native.paletteAdd')"
        :aria-pressed="adding" :disabled="e.locked" @click="adding=!adding;error=''"/>
    </div>
    <template v-if="adding">
      <ResourceInput v-model="name" data-layout-block :label="t('native.defaultBlock')" :provider="blocks.provider"
        :disabled="e.locked" :placeholder="view.palette[0]?.name" @update:model-value="error=''"/>
      <InspectorIssue v-if="error" :message="error"/>
      <LButton data-add-record :disabled="e.locked||!name.trim()" @click="add">{{ t('native.apply') }}</LButton>
    </template>
    <template v-else-if="record">
      <small v-if="count!==undefined">{{ count }}</small>
      <NativeValue :editor="e" :path="['palette',+slot,'name']" :value="record.name" :readonly="locked"/>
      <code v-if="Object.keys(record.states).length">{{ JSON.stringify(record.states) }}</code>
    </template>
    <template v-if="!view.layers">
      <LPropertyRow v-for="(c,i) in view.connectors" :key="i" :label="t('native.connectors')+' #'+c.index">
        <template v-for="field in (['name','target','target_pool','final_state'] as const)" :key="field">
          <NativeValue v-if="c[field]!==undefined" :editor="e" :path="['connectors',i,field]" :value="c[field]" :readonly="!resourceDecision(e.target,'jigsaw').allowed"/>
        </template>
      </LPropertyRow>
    </template>
    <template v-for="(loot,i) in view.loot" :key="'loot'+i">
      <LPropertyRow v-if="!view.layers||!view.blockEntities?.some(b=>b.loot===i)" :label="t('kind.loot')+' #'+(i+1)">
        <NativeValue :editor="e" :path="['loot',i]" :value="loot"/>
      </LPropertyRow>
    </template>
  </details>
</template>
<style scoped>
.records{font-size:12px;min-width:0;padding:6px;overflow-wrap:anywhere}
summary{cursor:pointer}
.records>*+*{margin-top:6px}
.row{display:grid;grid-template-columns:minmax(0,1fr) auto;gap:5px}
small,code{color:var(--l-text-2);display:block}
</style>
