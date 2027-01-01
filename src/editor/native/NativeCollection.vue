<script setup lang="ts">
import { read, text, array } from '../../../electron/serialization/values';
import {computed,ref,watch,nextTick} from 'vue';
import {LInput,LButton,LDialog} from 'lattice-ui';
import {t} from '../../../electron/i18n';
import {at,entryList,collection,rootOf,hasDomainList,ruleSeed,referenceValue} from './presentation';
import {useNativePicker} from './resources';
import ResourceInput from '../resources/ResourceInput.vue';
import ResourceField from '../resources/ResourceField.vue';
import OrderedRows from './OrderedRows.vue';
import ItemImage from '../loot/ItemImage.vue';
import type {NativeEditor} from './editor';
import NativeMedia from './NativeMedia.vue';
import {poolWeight} from '../../../electron/platforms/bedrock/native/preview';

import {setToken,renameKey} from '../../../electron/platforms/bedrock/native/featureSource';

const props=defineProps<{editor:NativeEditor}>();
const emit=defineEmits<{open:[path:string]}>();
const e=props.editor,make=useNativePicker();
const sampleAdd=ref<InstanceType<typeof ResourceField>>();
const samples=computed(()=>e.kind==='soundDefinitions'?make(e.catalog,'audio'):undefined);
const spec=computed(()=>collection(e.kind)!);
const domain=computed(()=>hasDomainList(e.kind));
const path=computed(()=>rootOf(e).concat(spec.value.path));
const entries=computed(()=>entryList(e)),current=computed(()=>entries.value[e.selection]);
const sorted=ref(false),query=ref(''),limit=ref(32),panel=ref<HTMLElement>();
const weights=computed(()=>e.kind==='structureSet'||e.kind==='templatePool');
const sum=computed(()=>e.data?.summary.weights.reduce((n,row)=>n+row.weight,0)??0);
function weight(row:unknown){return poolWeight(e.kind,row)??0}
const filtered=computed(()=>{
  const q=query.value.trim().toLowerCase();
  const result=entries.value.filter(r=>!q||r.caption?.toLowerCase().includes(q)||r.label.toLowerCase().includes(q)||JSON.stringify(r.value).toLowerCase().includes(q));
  return sorted.value?result.sort((a,b)=>(a.caption??a.label).localeCompare(b.caption??b.label)):result;
});
const visible=computed(()=>filtered.value.some(row=>row.index===e.selection));
const removable=computed(()=>visible.value&&e.kind!=='craftingCatalog'&&
  (!['aimCategories','structureSet'].includes(e.kind!)||entries.value.length>1));
const editing=ref<'add'|'rename'|'remove'>(),name=ref(''),resource=ref<string|null>(null),version=ref(0);
const picker=computed(()=>spec.value.reference?make(e.catalog,spec.value.reference):undefined);
const keyPicker=computed(()=>spec.value.keyType?make(e.catalog,spec.value.keyType):undefined);
const keyed=computed(()=>spec.value.dictionary||['languageNames','aimCategories'].includes(e.kind!));
const safe=computed(()=>{
  if(!editing.value||e.locked||version.value!==e.state?.version)return false;
  if(editing.value==='remove')return !!current.value;
  if(editing.value==='add'&&picker.value&&!resource.value)return false;
  const key=name.value.trim();
  if(keyed.value&&(!key||['__proto__','prototype','constructor','format_version'].includes(key)||entries.value.some(r=>r.label===key)))return false;
  return !spec.value.dictionary||!Object.hasOwn(at(e.data?.data,path.value)??{},key);
});
function edit(mode:'add'|'rename'|'remove'){
  if(e.locked||!e.state||domain.value||mode==='rename'&&!visible.value||mode==='remove'&&!removable.value)return;
  name.value=mode==='rename'?current.value?.label??'':'';
  resource.value=null;version.value=e.state.version;editing.value=mode;
}
function select(i:number){
  e.selection=Math.max(0,i);e.focus=[];
}
function apply(){
  if(!safe.value)return;
  const key=name.value.trim(),n=entries.value.length;
  if(editing.value==='remove'){
    e.edit(current.value.path,undefined,version.value);select(Math.min(e.selection,n-2));
  }else if(editing.value==='rename'){
    const previous=current.value.path;
    e.transform(raw=>{
      const bom=Number(raw.startsWith('\uFEFF'));
      return raw.slice(0,bom)+renameKey(raw.slice(bom),previous,key);
    },version.value);
  }else if(spec.value.seed){
    const data=at(e.data?.data,path.value);
    if(!data||typeof data!=='object'||Array.isArray(data)===!!spec.value.dictionary)return;
    const k=Array.isArray(data)?data.length:key;
    e.edit(path.value.concat(k),spec.value.seed(key,resource.value??''),version.value);
    query.value='';limit.value=Math.max(n+1,limit.value);select(n);
  }
  editing.value=undefined;
}
const movable=computed(()=>!e.locked&&!spec.value.dictionary&&!sorted.value&&!query.value&&e.kind!=='craftingCatalog');
const drag=ref<{index:number;revision:number}>();
function move(from:number,to:number,revision=e.state?.version){
  if(!movable.value||revision===undefined||revision!==e.state?.version||to<0||to>=entries.value.length||from===to)return;
  e.reorder(path.value,from,to,revision);select(to);
}
function keyboard(ev:KeyboardEvent){
  if((ev.target as HTMLElement).closest('input,textarea,select,[role=dialog]'))return;
  const delta=ev.key==='ArrowDown'?1:ev.key==='ArrowUp'?-1:0;
  if(delta){
    ev.preventDefault();
    if(ev.altKey)move(e.selection,e.selection+delta);
    else {
      const i=filtered.value.findIndex(r=>r.index===e.selection)+delta;
      if(filtered.value[i]){limit.value=Math.max(limit.value,i+1);select(filtered.value[i].index)}
    }
    nextTick(()=>panel.value?.querySelector<HTMLElement>('[aria-pressed=true][data-entry]')?.focus());
  }else if(ev.key==='Delete'&&current.value&&e.kind!=='craftingCatalog')edit('remove');
  else if(ev.key==='F2'&&spec.value.dictionary&&current.value)edit('rename');
  else if(ev.key==='Insert'&&spec.value.seed)edit('add');
}
watch(query,()=>{
  limit.value=32;
  const first=filtered.value[0];
  if(first&&!filtered.value.some(row=>row.index===e.selection))select(first.index);
});
watch(()=>entries.value.length,n=>{if(e.selection>=n)select(n-1)});
watch(()=>e.path,()=>select(0));
watch(()=>e.data?.version,()=>{
  if(e.focus.length&&at(current.value?.value,e.focus)===undefined)e.focus=[];
});
function focus(list:string,index:number){e.focus=index<0?[]:[list,index]}
function addSample(id:string|null) {
  const row=current.value,sounds=read(row?.value,'sounds');
  if(!row||!id||!samples.value?.exact(id)||!Array.isArray(sounds)||!e.state)return;
  const i=sounds.length;
  e.edit(row.path.concat('sounds',i),referenceValue('audio',id),e.state.version);
  focus('sounds',i);
}
function sampleDetails(i:number) {
  const row=current.value,value=read(row?.value,'sounds',i);
  if(!row||!e.state||typeof value!=='string')return;
  e.transform(raw=>{
    const bom=Number(raw.startsWith('\uFEFF'));
    return raw.slice(0,bom)+setToken(raw.slice(bom),row.path.concat('sounds',i),JSON.stringify({name:value,volume:1}));
  },e.state.version);
  focus('sounds',i);
}
</script>
<template>
  <section ref="panel" class="collection" data-native-collection :data-native-weights="weights||undefined">
    <div class="tools">
      <LInput type="search" v-model="query" icon="search" :label="t('native.filter')" :placeholder="t('native.filter')"/>
      <LButton icon="sliders" variant="subtle" :aria-pressed="sorted" icon-only :label="t(sorted?'native.sourceOrder':'native.alphabetical')" :title="t(sorted?'native.sourceOrder':'native.alphabetical')" @click="sorted=!sorted"/>
      <LButton v-if="spec.seed" icon="plus" icon-only :disabled="e.locked" :label="t('native.addRow')" :title="t('native.addRow')" @click="edit('add')"/>
      <LButton v-if="spec.dictionary&&!domain" variant="subtle" icon="more" icon-only :disabled="e.locked||!visible" :label="t('native.renameEntry')" :title="t('native.renameEntry')" @click="edit('rename')"/>
      <LButton v-if="!domain&&e.kind!=='craftingCatalog'" icon="trash" variant="subtle" icon-only :disabled="e.locked||!removable" :label="t('native.removeRow')" :title="t('native.removeRow')" @click="edit('remove')"/>
    </div>
    <div class="entries" @keydown="keyboard">
      <LButton v-for="row in filtered.slice(0,limit)" :key="row.key" :data-entry="row.index" variant="subtle" :aria-pressed="e.selection===row.index"
        :draggable="movable" @dragstart="drag={index:row.index,revision:e.state!.version};$event.dataTransfer?.setData('application/x-native-order',String(row.index))"
        @dragover="drag&&$event.preventDefault()" @drop="drag&&move(drag.index,row.index,drag.revision);drag=undefined" @dragend="drag=undefined" @click="select(row.index)">
        <span :class="{weight:weights}" class="line">
          <span :title="row.label">{{ row.caption??row.label }}</span>
          <template v-if="weights">
            <span class="band"><i v-if="sum" :style="{width:100*weight(row.value)/sum+'%'}"/></span>
            <b>{{ weight(row.value)||'—' }}</b>
            <small>{{ sum&&weight(row.value) ? (100*weight(row.value)/sum).toFixed(2)+'%' : '—' }}</small>
          </template>
          <small v-else-if="typeof read(row.value,'category')==='string'">{{ read(row.value,'category') }}</small>
        </span>
      </LButton>
      <LButton v-if="filtered.length>limit" variant="subtle" data-more-weights @click="limit+=32">{{ t('native.more') }} ({{ limit }}/{{ filtered.length }})</LButton>
      <small v-if="!filtered.length">{{ t('native.noneFound') }}</small>
    </div>
    <template v-if="current">
      <NativeMedia v-if="e.kind==='soundEvents' && e.sound" :editor="e" :value="{sound:e.sound}" @open="emit('open',$event)"/>
      <div v-if="e.kind==='blockCatalog'" class="materials">
        <ItemImage :id="String(current.key)"/>
        <code>{{ current.label }}</code>
      </div>
      <NativeMedia v-if="e.kind==='flipbook'||e.kind==='soundDefinitions'||e.kind==='musicDefinitions'" :key="current.key" :editor="e" :value="current.value" @open="emit('open',$event)"/>
      <OrderedRows v-if="samples&&Array.isArray(read(current.value,'sounds'))" :editor="e" :path="current.path.concat('sounds')"
        :label="t('native.sampleDetails')" :selected="Number(e.focus[1])" @select="focus('sounds',$event)" @append="sampleAdd?.browse()">
        <template #tools>
          <ResourceField ref="sampleAdd" :key="e.state!.version" :model-value="null" :provider="samples.provider" :label="t('native.addRow')" :disabled="e.locked" @update:model-value="addSample"/>
        </template>
        <template #default="{index,value}">
          <div class="sample">
            <LButton variant="subtle" :aria-pressed="e.focus[1]===index" @click="focus('sounds',index)">{{ typeof value==='string'?value:read(value,'name') }}</LButton>
            <LButton v-if="typeof value==='string'" variant="subtle" icon-only icon="sliders" :disabled="e.locked" :title="t('native.sampleWrap')" :label="t('native.sampleWrap')" @click="sampleDetails(index)"/>
          </div>
        </template>
      </OrderedRows>
      <OrderedRows v-if="e.kind==='processorList'&&read(current.value,'processor_type')==='minecraft:rule'" :editor="e" :path="current.path.concat('rules')"
        label="rules" :seed="ruleSeed" :min="1" puzzle :selected="Number(e.focus[1])" @select="focus('rules',$event)">
        <template #default="{index,value}">
          <LButton variant="subtle" class="rule-row" @click="focus('rules',index)">
            <ItemImage v-if="typeof read(value,'input_predicate','block')==='string'" :id="text(read(value,'input_predicate','block'))??''"/>
            <span>{{ read(value,'input_predicate','block')??read(value,'input_predicate','predicate_type') }} → {{ read(value,'output_state','name') }}</span>
            <ItemImage v-if="typeof read(value,'output_state','name')==='string'" :id="text(read(value,'output_state','name'))??''"/>
          </LButton>
        </template>
      </OrderedRows>
      <OrderedRows v-if="e.kind==='craftingCatalog'&&Array.isArray(read(current.value,'groups'))" :editor="e" :path="current.path.concat('groups')"
        label="groups" :seed="{items:[]}" :min="1" :selected="Number(e.focus[1])" @select="focus('groups',$event)">
        <template #default="{index,value}">
          <LButton variant="subtle" :aria-pressed="e.focus[1]===index" @click="focus('groups',index)">
            {{ read(value,'group_identifier','name')??current.label }}
          </LButton>
          <div v-if="Array.isArray(read(value,'items'))" class="materials">
            <LButton v-for="(item,i) in array(read(value,'items'))" :key="i" variant="subtle" :title="String(item)" @click="focus('groups',index)">
              <ItemImage v-if="typeof item==='string'" :id="item"/>
            </LButton>
          </div>
        </template>
      </OrderedRows>
    </template>
    <LDialog :model-value="!!editing" :title="t(editing==='remove'?'native.removeRow':editing==='rename'?'native.renameEntry':'native.addRow')" @update:model-value="editing=undefined">
      <form @submit.prevent="apply">
        <code v-if="editing==='remove'">{{ current?.label }}</code>
        <template v-else>
          <ResourceInput v-if="keyPicker" v-model="name" no-sub-inspector :label="t('native.name')" :placeholder="t('native.name')" :provider="keyPicker.provider"/>
          <LInput v-else-if="keyed" v-model="name" :label="t('native.name')" :placeholder="t('native.name')"/>
          <ResourceField v-if="editing==='add'&&picker" no-sub-inspector v-model="resource" :provider="picker.provider" :label="t('native.value')"/>
        </template>
        <div class="l-dialog-actions">
          <LButton @click="editing=undefined">{{ t('common.cancel') }}</LButton>
          <LButton type="submit" variant="primary" :disabled="!safe">{{ t('native.apply') }}</LButton>
        </div>
      </form>
    </LDialog>
  </section>
</template>
<style scoped>
.collection{display:grid;gap:9px;min-width:0;grid-template-columns:minmax(0,1fr)}
.sample{display:flex;align-items:center;gap:4px;min-width:0}
.sample>:first-child{justify-content:start;flex:1;min-width:0;overflow-wrap:anywhere;white-space:normal;height:auto}
.tools,.materials{display:flex;gap:5px;align-items:center}
.tools>:first-child{flex:1;min-width:0}
.entries{display:grid;grid-template-columns:minmax(0,1fr);max-height:42vh;overflow:auto;gap:2px;padding-block:2px}
.entries>.l-button{display:flex;min-height:32px;height:auto;justify-content:start;white-space:normal;text-align:left}
.line{display:flex;justify-content:space-between;gap:10px;min-width:0;width:100%;align-items:center}
.line>:first-child{min-width:0;overflow-wrap:anywhere}
.line.weight{display:grid;grid-template-columns:minmax(0,1fr) 28% 36px 57px}
.line b,.line small{text-align:right;font-variant-numeric:tabular-nums}
.band{height:7px;border-radius:4px;overflow:hidden;background:var(--l-line)}
.band i{display:block;background:var(--l-accent);height:100%}
small{color:var(--l-text-2)}
[aria-pressed=true]{background:color-mix(in srgb,var(--l-accent) 11%,transparent);color:var(--l-accent)}
.materials{flex-wrap:wrap;gap:1px}.materials .l-button{width:40px;height:40px}
.rule-row{display:flex;align-items:center;gap:5px}
.rule-row :deep(img){width:16px;height:16px;flex:none}
form{display:grid;gap:10px}
</style>
