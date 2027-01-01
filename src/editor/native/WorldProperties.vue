<script setup lang="ts">
import {computed,ref} from 'vue';
import {LPropertyInspector,type PropertyField,type PropertyGroup} from 'lattice-ui';
import {t} from '../../../electron/i18n';
import {labels} from '../world/labels';
import {hourAtKey} from '../world/environmentFrame';
import type {NativeEditor} from './editor';

const {editor:e}=defineProps<{editor:NativeEditor}>();
const folded=ref(false);
const groups=computed<PropertyGroup[]>(()=>{
  const l=labels(),p=e.worldPreview,key=e.renderDraft?.time;
  const fields:PropertyField[]=[{id:'preview-hour',label:t('native.timeOfDay'),kind:'range',
    value:key===undefined?p.hour:hourAtKey(key),disabled:key!==undefined,min:0,max:24,precision:1,step:.1,defaultValue:15.5}];
  if(e.kind==='fog'||e.kind==='clientBiome'||e.kind==='biome')fields.push({
    id:'preview-chunks',label:t('native.fog.renderChunks'),kind:'number',value:p.chunks,min:2,max:96,precision:0,step:1,defaultValue:16});
  if(!e.previewMap)fields.push({id:'preview-water',label:l.waterSample,kind:'boolean',value:p.water});
  if(p.canDive||p.underwater)fields.push(
    {id:'preview-underwater',label:t('native.waterView'),kind:'boolean',value:p.underwater});
  fields.push({id:'preview-baseline',label:t('native.baseCompare'),kind:'boolean',value:p.baseline});
  return [{id:'preview',label:l.previewMap,fields,collapsed:folded.value}];
});
function change(_:string,{id,value}:PropertyField){
  const p=e.worldPreview;
  if(id==='preview-hour')p.hour=Number(value);
  if(id==='preview-chunks')p.chunks=Number(value);
  if(id==='preview-water')p.water=!!value;
  if(id==='preview-underwater')p.underwater=!!value;
  if(id==='preview-baseline')p.baseline=!!value;
}
</script>
<template>
  <LPropertyInspector data-preview-properties :model-value="groups" :label="labels().previewMap"
    @update:model-value="folded=!!$event[0].collapsed" @change="change"/>
</template>
