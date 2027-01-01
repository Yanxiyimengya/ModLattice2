<script setup lang="ts">
import {InspectorIssue} from '../inspectorFeedback';
import {referenceRegistry} from '../resources/propertyRegistry';
import {computed,ref,watch} from 'vue';
import {LButton,LPropertyInspector,type PropertyField,type PropertyGroup} from 'lattice-ui';
import {t,display,diagnostic} from '../../../electron/i18n';
import {colorHex,localLightPlan,type LocalLightEdit} from '../../../electron/platforms/bedrock/native/renderTrack';
import {useNativePicker} from './resources';
import type {NativeEditor} from './editor';

const nativePicker=useNativePicker();
const props=defineProps<{editor:NativeEditor}>();
const emit=defineEmits<{open:[string]}>();
const e=props.editor;
const table=computed(()=>e.data?.body??{});
const keys=computed(()=>Object.keys(table.value));
const entries=computed(()=>[...keys.value.map(k=>({label:k,value:k})),{value:'+',label:t('native.lightNew')}]);
const selected=ref('');
const row=computed(()=>table.value[selected.value]);
const adding=computed(()=>selected.value==='+');
const picker=computed(()=>nativePicker(e.catalog,'block',e.path));
const types=computed(()=>[{value:'point_light',label:t('native.lightDynamic')},{value:'static_light',label:t('native.lightStatic')}]);
const block=ref(''),color=ref('#FFFFFF'),type=ref<'static_light'|'point_light'>('point_light');
const revision=ref<number>(),confirm=ref(false),problem=ref('');
const edit=computed<LocalLightEdit>(()=>({operation:'set',block:block.value.trim(),type:type.value,color:color.value.toUpperCase()}));
const changed=computed(()=>adding.value?!!edit.value.block:edit.value.type!==row.value?.light_type||
  colorHex(row.value?.light_color)!==edit.value.color);
const issue=computed(()=>{
  if (adding.value && Object.hasOwn(table.value,edit.value.block)) return t('native.lightDup');
  if (changed.value) try {localLightPlan(e.data?.data,e.target,edit.value)} catch(err){return display(diagnostic(err))}
  return problem.value;
});
function reset() {
  if (selected.value!=='+'&&!keys.value.includes(selected.value)) selected.value=keys.value[0]??'+';
  block.value=adding.value?'':selected.value;
  color.value=colorHex(row.value?.light_color)??'#FFFFFF';
  type.value=row.value?.light_type==='static_light'?'static_light':'point_light';
  revision.value=e.state?.version;
  confirm.value=false;
  problem.value='';
}
function select(value:string) {selected.value=value;reset()}
watch(()=>e.path,()=>{selected.value=''});
watch(()=>e.selection,i=>{if(keys.value[i])select(keys.value[i])});
watch(selected,key=>{const i=keys.value.indexOf(key);if(i>=0)e.selection=i});
watch([selected,color,block,type],()=>{
  e.lightPreview=color.value;
  e.lightBlock=block.value.trim();
  problem.value='';
});
watch([()=>e.path,()=>e.state?.version],reset,{immediate:true,flush:'sync'});
function apply(remove=false) {
  if (e.locked) return;
  if (remove&&!confirm.value) {confirm.value=true;return;}
  const id=block.value.trim();
  try {
    e.changeRendering(remove?{operation:'remove',block:id}:edit.value,revision.value);
    select(remove?'':id);
  } catch (error) {problem.value=display(diagnostic(error))}
}
function locate(id:string) {
  const file=picker.value?.exact(id)?.path;
  if (file) emit('open',file);
}
const registry=referenceRegistry('light-block',()=>picker.value.provider);
const folded=ref(false);
const groups=computed<PropertyGroup[]>(()=>{
  const fields:PropertyField[]=[{id:'light-choice',kind:'enum',label:t('native.lightList'),value:selected.value,options:entries.value}];
  if(adding.value){
    fields.push({id:'light-block',kind:'text',label:t('native.lightNew'),value:block.value});
  }
  fields.push({id:'light-type',kind:'enum',label:t('native.lightType'),value:type.value,options:types.value},
    {id:'light-color',kind:'color',label:t('native.lightColor'),value:color.value});
  return [{id:'local-light',label:t('native.lightTable'),fields,collapsed:folded.value}];
});
function change(_:string,{id,value}:PropertyField){
  if(id==='light-choice')select(String(value));
  if(id==='light-block')block.value=String(value??'');
  if(id==='light-type')type.value=value==='static_light'?'static_light':'point_light';
  if(id==='light-color')color.value=String(value);
}
</script>
<template>
  <section data-local-lights>
    <LPropertyInspector :model-value="groups" :registry="registry" :label="t('native.lightTable')" :disabled="e.locked"
      @action="locate(block)" @change="change" @update:model-value="folded=!!$event[0].collapsed"/>
    <template v-if="!folded">
    <InspectorIssue v-if="issue" :message="issue"/>
    <footer>
      <LButton v-if="!adding" icon="trash" variant="subtle" :disabled="e.locked" data-light-remove @click="apply(true)">
        {{ t(confirm?'native.featureConfirm':'native.del') }}
      </LButton>
      <LButton v-if="picker?.exact(block)?.path" variant="subtle" @click="locate(block)">{{ t('native.lightOpen') }}</LButton>
      <LButton variant="subtle" :disabled="!changed&&!confirm" @click="reset">{{ t('common.reset') }}</LButton>
      <LButton data-light-apply icon="check" variant="primary" :disabled="e.locked||!changed||!!issue" @click="apply()">
        {{ t(adding?'native.lightNew':'native.apply') }}
      </LButton>
    </footer>
    </template>
  </section>
</template>
<style scoped>
footer{display:flex;gap:5px;justify-content:end;flex-wrap:wrap;margin:5px 0 9px}
small{color:var(--l-accent-amber);font-size:12px}
</style>
