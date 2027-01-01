<script setup lang="ts">
import {computed,ref,watch} from 'vue';
import {LButton,LSelect,LDialog,LPropertyGroup} from 'lattice-ui';
import {t} from '../../../electron/i18n';
import {patch} from '../../../electron/platforms/bedrock/bedrock';
import {setToken} from '../../../electron/platforms/bedrock/native/featureSource';
import {layerName} from './presentation';
import {textureLayers} from '../../../electron/platforms/bedrock/native/renderChecks';
import ResourceField from '../resources/ResourceField.vue';
import type {Selection} from '../resources/selection';
import type {NativeEditor} from './editor';

const props=defineProps<{editor:NativeEditor;images:Selection}>();
const e=props.editor,root='minecraft:texture_set';
const pairs=[['normal','heightmap'],['metalness_emissive_roughness','metalness_emissive_roughness_subsurface']];
const selected=ref(''),constant=ref(false),image=ref<string|null>(null),confirm=ref(false);
const other=computed(()=>pairs.find(pair=>pair.includes(selected.value))?.find(k=>k!==selected.value&&e.data?.body?.[k]!==undefined));
const hasConstant=computed(()=>selected.value==='color'||selected.value.startsWith('metalness_'));
const next=computed(()=>!constant.value?image.value&&layerName(image.value,props.images.rows,e.data?.body?.[selected.value]):
  selected.value==='color'?[255,255,255,255]:selected.value.endsWith('subsurface')?[0,0,220,0]:[0,0,220]);
const remove=computed(()=>!!selected.value&&selected.value!=='color'&&e.data?.body?.[selected.value]!==undefined);
watch([()=>e.state?.version,selected],()=>{constant.value=false;image.value=null;confirm.value=false});
function apply(){
  if(e.locked||!e.data||!next.value||!selected.value)return;
  const key=selected.value,value=next.value,previous=e.data.body?.[key],clear=other.value;
  if((previous!==undefined||clear)&&!confirm.value){confirm.value=true;return}
  e.transform(raw=>{
    if(clear)raw=patch(raw,[root,clear],undefined,e.path);
    if(previous===undefined)return patch(raw,[root,key],value,e.path);
    const bom=Number(raw.startsWith('\uFEFF'));
    return raw.slice(0,bom)+setToken(raw.slice(bom),[root,key],JSON.stringify(value));
  },e.data.version);
  selected.value='';
}
</script>
<template>
  <LPropertyGroup :label="t('kind.textureSet')" data-native-layers>
    <div class="slot">
      <LSelect v-model="selected" :disabled="e.locked" :label="t('native.add')" :options="[{value:'',label:t('native.add')},...Object.keys(textureLayers).map(k=>({label:k,value:k}))]"/>
      <LButton v-if="remove" icon-only icon="trash" :disabled="e.locked" :label="t('native.del')" :title="t('native.del')" @click="e.edit([root,selected],undefined,e.state?.version)"/>
    </div>
    <template v-if="selected">
      <LSelect v-if="hasConstant" :model-value="constant?'constant':'image'" :label="t('native.value')" :disabled="e.locked" :options="[{label:t('native.imageLayer'),value:'image'},{label:t('native.constantLayer'),value:'constant'}]" @update:model-value="constant=$event==='constant'"/>
      <ResourceField v-if="!constant" v-model="image" :label="selected" :provider="images" :disabled="e.locked"/>
      <LButton icon="plus" :disabled="e.locked||!next" @click="apply">{{ t('native.apply') }}</LButton>
    </template>
    <LDialog v-model="confirm" :title="t('native.confirmReplace')">
      <code>{{ other??selected }} → {{ selected }} / {{ next }}</code>
      <div class="l-dialog-actions">
        <LButton @click="confirm=false">{{ t('common.cancel') }}</LButton>
        <LButton variant="primary" @click="apply">{{ t('native.apply') }}</LButton>
      </div>
    </LDialog>
  </LPropertyGroup>
</template>
<style scoped>.slot{display:flex;min-width:0;gap:4px}.slot>:first-child{flex:1;min-width:0}code{overflow-wrap:anywhere}</style>
