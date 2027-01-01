<script setup lang="ts">
import { read } from '../../../electron/serialization/values';
import {InspectorIssue} from '../inspectorFeedback';
import ResourceInput from '../resources/ResourceInput.vue';
import {computed,ref,watch} from 'vue';
import {LButton,LSelect,LSwitch} from 'lattice-ui';
import {t,display,diagnostic} from '../../../electron/i18n';
import {blockEntry,blockFaces,blockFields,catalogPlan,type CatalogEdit} from '../../../electron/platforms/bedrock/blocks/catalog';
import {obj} from '../../../electron/platforms/bedrock/native/check';
import {useNativePicker} from './resources';
import type {NativeEditor} from './editor';

const nativePicker=useNativePicker();
const props=defineProps<{editor:NativeEditor}>();
const e=props.editor;
const doc=computed(()=>e.data?.data??{});
const existing=computed(()=>Object.keys(doc.value).filter(k=>k!=='format_version'));
const id=ref(''),field=ref<CatalogEdit['field']>('textures'),face=ref<NonNullable<CatalogEdit['face']>|'all'>('all');
const name=ref(''),enabled=ref(false),replace=ref(false),problem=ref('');
const entry=computed(()=>blockEntry(doc.value,id.value.trim()));
const row=computed(()=>entry.value.row);
const source=computed(()=>read(row.value,field.value));
const at=computed(()=>face.value==='all'?source.value:obj(source.value)?source.value[face.value]:undefined);
const textures=computed(()=>field.value==='textures'||field.value==='carried_textures');
const arrayMode=computed(()=>obj(source.value) && face.value==='all');
const typeNames={textures:'native.worldTexture',carried_textures:'native.inventoryTexture',
  sound:'native.blockSound',isotropic:'native.blockIsotropic'} as const;
const fields=computed(()=>blockFields.map(value=>({label:t(typeNames[value]),value})));
const sides=computed(()=>[{value:'all',label:t('native.blockUniform')},...blockFaces.map(value=>({value,
  label:value==='*'?t('native.blockFaceAll'):value==='side'?t('native.blockFaceSide'):
    t(value==='up'?'native.multiUp':value==='down'?'native.multiDown':`native.${value}`)}))]);
const idOptions=computed(()=>existing.value.map(value=>({label:value,value})));
const blocks=computed(()=>nativePicker(e.catalog,'block'));
const lookup=computed(()=>nativePicker(e.catalog,field.value==='sound'?'blockSound':'terrain'));
const full=computed(()=>id.value.includes(':')?id.value:'minecraft:'+id.value);
const aliasLabel=computed(()=>t(field.value==='sound'?'native.blockGroup':'native.blockAlias'));
const showing=computed(()=>Object.entries(row.value??{}).filter(([key])=>fields.value.some(r=>r.value===key))
  .map(([key,v])=>({key:key as CatalogEdit['field'],text:typeof v==='string'?v:JSON.stringify(v).slice(0,360)})));
watch(()=>e.path,()=>{id.value=existing.value[0]??''},{immediate:true});
watch(()=>e.selection,i=>{if(existing.value[i])id.value=existing.value[i]});
watch(id,key=>{const i=existing.value.indexOf(key);if(i>=0)e.selection=i});
watch(field,()=>{face.value='all'});
watch([id,field,face,()=>e.state?.version],()=>{
  name.value=typeof at.value==='string'?at.value:'';
  enabled.value=at.value===true;
  problem.value='';
  replace.value=false;
},{immediate:true});
function edit(operation:CatalogEdit['operation']):CatalogEdit {
  const value=field.value==='isotropic'?{enabled:enabled.value}:{alias:name.value.trim()};
  return {operation,id:id.value.trim(),field:field.value,...(textures.value && face.value!=='all'?{face:face.value}:{}),
    ...(operation==='set'?{...value,...(replace.value?{replace:true}:{})}:{})};
}
const proposed=computed(()=>{
  if (!id.value.trim() || (field.value==='isotropic'?enabled.value===at.value:!name.value.trim()||name.value.trim()===at.value)) return {};
  try {catalogPlan(doc.value,edit('set'));return {allowed:true}}
  catch(error) {return {error:display(diagnostic(error))}}
});
function commit(operation:CatalogEdit['operation']) {
  try {e.patchBlockCatalog(edit(operation),e.state?.version)}
  catch (error) {problem.value=display(diagnostic(error))}
}
</script>

<template>
  <section class="overrides" data-block-catalog>
    <header><h3 :title="t('native.blockOverrideInfo')">{{ t('native.blockOverride') }}</h3><small>{{ t('native.blockOverrideRow',{count:existing.length}) }}</small></header>
    <LSelect v-if="existing.length" :options="idOptions" :label="t('native.blockLocal')" :model-value="entry.key"
      data-override-existing @update:model-value="id=$event"/>
    <ResourceInput v-model="id" :resolved="full" :provider="blocks.provider" :label="t('blocks.id')"
      :placeholder="t('native.blockPick')" data-override-block/>
    <div class="mapping" v-if="showing.length">
      <button type="button" v-for="line in showing" :key="line.key" :aria-pressed="line.key===field" @click="field=line.key">
        <small>{{ t(typeNames[line.key]) }}</small><code>{{ line.text }}</code>
      </button>
    </div>
    <div class="pair">
      <LSelect v-model="field" data-override-field :label="t('native.blockOverride')" :options="fields"/>
      <LSelect v-if="textures" v-model="face" data-override-face :label="t('native.aliasFaces')" :options="sides"/>
    </div>
    <LSwitch v-if="field==='isotropic'" v-model="enabled" :label="t('native.blockIsotropic')" :disabled="e.locked"/>
    <ResourceInput v-else v-model="name" data-override-value :label="aliasLabel" :placeholder="aliasLabel"
      :provider="lookup.provider" :disabled="e.locked"/>
    <LSwitch v-if="arrayMode" v-model="replace" :disabled="e.locked" :label="t('native.blockReplace')"/>
    <InspectorIssue v-if="problem||proposed.error" :message="problem||proposed.error"/>
    <div class="actions">
      <LButton variant="subtle" data-override-clear :disabled="e.locked||at===undefined||entry.duplicate" @click="commit('clear')">{{ t('native.blockRemove') }}</LButton>
      <LButton variant="primary" data-override-apply :disabled="e.locked||!proposed.allowed" @click="commit('set')">{{ t('native.blockOverrideSet') }}</LButton>
    </div>
  </section>
</template>
<style scoped>
@import './catalogForm.css';
.mapping{border:1px solid var(--l-line);padding:4px;border-radius:7px}
.mapping button{display:grid;grid-template-columns:minmax(76px,25%) minmax(0,1fr);gap:6px;text-align:left;color:inherit;
  border:none;background:transparent;padding:6px;border-radius:4px;width:100%;cursor:pointer}
.mapping button:hover,.mapping button[aria-pressed=true]{background:color-mix(in srgb,var(--l-text) 7%,transparent)}
</style>
