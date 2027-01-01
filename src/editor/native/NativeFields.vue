<script setup lang="ts">
import { read } from '../../../electron/serialization/values';
import ResourceField from '../resources/ResourceField.vue';
import {computed,ref,watch} from 'vue';
import {LButton,LDialog,LInput} from 'lattice-ui';
import {strictJson} from '../../../electron/platforms/bedrock/bedrock';
import {t} from '../../../electron/i18n';
import type {Field,Registry} from '../../../electron/platforms/bedrock/references/graph';
import {useNativePicker} from './resources';
import type {NativeEditor} from './editor';
import NativeValue from './NativeValue.vue';
import SceneTarget from './SceneTarget.vue';
import {dialogueField,writableScene} from '../../../electron/platforms/bedrock/native/dialogue';

const nativePicker=useNativePicker();
const props=defineProps<{editor:NativeEditor}>();
const emit=defineEmits<{open:[path:string]}>();
const e=props.editor;
const location=ref<Field>([]),query=ref(''),limit=ref(30);
const adding=ref(false),key=ref(''),literal=ref(''),invalid=ref(false);
const data=computed(()=>e.data?.data);
const at=(v:unknown,p:Field)=>read(v,...p);
const container=(v:unknown):v is Record<string,unknown> | unknown[]=>v!==null && typeof v==='object';
const current=computed(()=>at(data.value,location.value));
const array=computed(()=>Array.isArray(current.value));
const addLabel=computed(()=>t(array.value?'native.append':'native.add'));
function choose(path:Field) {
  location.value=path;
  query.value='';
  limit.value=30;
}
watch(()=>e.data?.root,root=>choose(root && container(read(data.value,root))?[root]:[]),{immediate:true});
watch(current,v=>{if (!container(v) && location.value.length) choose(location.value.slice(0,-1))});
watch(query,()=>{limit.value=30});
const references=computed(()=>{
  const refs=new Map<string,Registry>();
  for (const l of e.data?.links??[]) if (!l.key && !l.companion &&
    !(l.type==='biome' && l.field.includes('minecraft:replace_biomes'))) refs.set(JSON.stringify(l.field),l.type==='biome' && l.field.at(-1)==='value'?'biomeType':l.type);
  const blocked=new Set<string>();
  for (const {use} of e.report?.dependencies??[]) {
    const key=JSON.stringify(use.field);
    if(use.key||use.companion)continue;
    if(use.span || dialogueField(use.field) || at(data.value,use.field)!==use.value ||
       refs.has(key) && refs.get(key)!==use.type)blocked.add(key);
    else refs.set(key,use.type);
  }
  for(const key of blocked)refs.delete(key);
  return refs;
});
const choices=computed(()=>{
  const result=new Map<Registry,ReturnType<typeof nativePicker>>();
  for (const type of new Set(references.value.values())) {
    if (!['script','uiVariable','uiControl'].includes(type)) result.set(type,nativePicker(e.catalog,type,e.path));
  }
  return result;
});
const multiChoice=computed(()=>{
  const link=e.data?.links.find(row=>row.multi);
  if (link) return {key:JSON.stringify(link.field),picker:nativePicker(e.catalog,'block',e.path,link.multi)};
});
interface Row {
  field:Field;key:string;value:unknown;revision:number;count?:number;name:string;picker?:ReturnType<typeof nativePicker>;
}
const rows=computed(()=>{
  const output:Row[]=[];
  const filter=query.value.trim().toLowerCase();
  function walk(v:unknown,p:Field,depth:number) {
    if (!container(v) || depth>40) return;
    for (const [k,value] of Object.entries(v)) {
      if (output.length>limit.value) break;
      const field=p.concat(Array.isArray(v)?Number(k):k);
      const key=JSON.stringify(field);
      const name=filter?field.slice(location.value.length).join(' / '):k;
      const group=container(value);
      if (!filter || name.toLowerCase().includes(filter) || !group && String(value).toLowerCase().includes(filter)) {
        const type=references.value.get(key);
        const picker=multiChoice.value?.key===key?multiChoice.value.picker:
          typeof value==='string' && type && !dialogueField(field) && e.kind!=='textureSet'?choices.value.get(type):undefined;
        output.push({key,field,value,name,picker,revision:e.state!.version,count:group?Object.keys(value).length:undefined});
      }
      if (filter && group) walk(value,field,depth+1);
    }
  }
  walk(current.value,location.value,0);
  return output;
});
let revision:number|undefined;
function startAdd() {
  invalid.value=false;
  key.value=literal.value='';
  revision=e.data?.version;
  adding.value=true;
}
function add() {
  if (e.locked || revision!==e.data?.version) {adding.value=false;return}
  const holder=current.value;
  if (!container(holder))return;
  const name=Array.isArray(holder)?holder.length:key.value.trim();
  if (typeof name==='string' && (!name || Object.hasOwn(holder,name) || ['__proto__','constructor','prototype'].includes(name))) {
    invalid.value=true;return;
  }
  try {
    const value=strictJson(literal.value);
    // Unrepresentable literals must be entered in the lossless source editor.
    JSON.stringify(value,(_k,v)=>{
      if (typeof v==='number' && (!Number.isFinite(v) || Number.isInteger(v) && !Number.isSafeInteger(v))) throw Error();
      return v;
    });
    e.edit([...location.value,name],value,revision);
    adding.value=false;
  } catch {invalid.value=true}
}
function pick(row:Row,id:string|null) {
  if (!id || !row.picker || dialogueField(row.field) || row.revision!==e.state?.version ||
      at(data.value,row.field)!==row.value) return;
  const item=row.picker.exact(id);
  if (!item) return;
  let value=item.id;
  if (e.kind==='templatePool' && row.field.at(-1)==='location' && !String(row.value).includes(':'))
    value=value.replace(':','/');
  if (['flipbook','uiScreen','uiVariables','textureList'].includes(e.kind??'')) value=value.replace(/\.(png|tga)$/i,'');
  if (e.kind==='uiDefs') value='ui/'+value+'.json';
  if (e.kind==='soundDefinitions') value=value.replace(/\.(?:ogg|wav)$/i,'');
  e.edit(row.field,value,row.revision);
}
function reveal(row:Row,id:string) {
  const match=row.picker?.exact(id);
  if (match?.path) emit('open',match.path);
}
function jump(path:Field) {
  choose(container(at(data.value,path))?path:path.slice(0,-1));
}
defineExpose({jump});
</script>
<template>
  <div class="native-fields" data-native-fields>
    <div class="heading">
      <strong>{{ t('native.params') }}</strong>
      <LInput v-model="query" type="search" icon="search" :label="t('native.filter')" :placeholder="t('native.filter')"/>
      <LButton data-native-add icon="plus" :label="addLabel" :title="addLabel" icon-only :disabled="e.locked || !container(current)" @click="startAdd"/>
    </div>
    <div class="crumbs">
      <LButton variant="subtle" data-native-root @click="choose([])">{{ t('native.root') }}</LButton>
      <template v-for="(name,i) in location" :key="i">
        <span>›</span>
        <LButton variant="subtle" :title="String(name)" @click="choose(location.slice(0,i+1))">{{ name }}</LButton>
      </template>
    </div>
    <div v-for="row in rows.slice(0,limit)" :key="row.key" class="field" :data-native-field="row.field.join('/')">
      <code :title="row.name">{{ row.name }}</code>
      <LButton v-if="row.count!==undefined" variant="subtle" icon="chevronRight" class="into"
        @click="choose(row.field)">{{ t('native.children',{count:row.count}) }}</LButton>
      <div v-else class="control">
        <ResourceField v-if="row.picker?.count" :key="row.revision" :label="row.name" :disabled="e.locked"
          :provider="row.picker.provider" :model-value="String(row.value)||null"
          @update:model-value="pick(row,$event)" @locate="reveal(row,$event)">
          <template #input><NativeValue :editor="e" :value="row.value" :path="row.field"/></template>
        </ResourceField>
        <template v-else>
          <NativeValue :editor="e" :value="row.value" :path="row.field"
            :readonly="dialogueField(row.field)&&typeof row.value==='string'&&!writableScene(row.value)"/>
          <SceneTarget v-if="dialogueField(row.field) && typeof row.value==='string'" :editor="e" :key="row.revision"
            :field="row.field" :command="row.value" :revision="row.revision" @open="$emit('open',$event)"/>
        </template>
      </div>
      <LButton variant="subtle" icon="close" icon-only :label="t('native.del')" :title="t('native.del')"
        :disabled="e.locked" @click="e.edit(row.field,undefined)"/>
    </div>
    <p v-if="!rows.length">{{ t('native.noneFound') }}</p>
    <LButton v-if="rows.length>limit" variant="subtle" @click="limit+=40">{{ t('native.more') }}</LButton>
    <LDialog class="bedrock-edit" v-model="adding" :title="addLabel" :close-on-backdrop="false">
      <form class="add-native" @submit.prevent="add">
        <label v-if="!array">{{ t('native.name') }}<LInput data-native-key v-model="key" :label="t('native.name')"/></label>
        <label>{{ t('native.value') }}<LInput data-native-literal v-model="literal" :label="t('native.value')"/></label>
        <p>{{ t('native.syntax') }}</p>
        <p v-if="invalid" role="alert">{{ t('native.invalidValue') }}</p>
        <div class="l-dialog-actions">
          <LButton @click="adding=false">{{ t('common.cancel') }}</LButton>
          <LButton type="submit" variant="primary" :disabled="!literal || !array && !key">{{ t('native.apply') }}</LButton>
        </div>
      </form>
    </LDialog>
  </div>
</template>
<style scoped>
.native-fields{min-width:0;container:fields / inline-size}
.heading,.crumbs{display:flex;align-items:center;gap:6px}
.heading{padding-block:8px;gap:10px}
.heading strong{font-size:13px;white-space:nowrap;margin-right:auto}
.heading :deep(.l-field){max-width:240px;min-width:48px}
.crumbs{flex-wrap:wrap;margin:0 -6px 8px;color:var(--l-text-2)}
.crumbs .l-button{max-width:100%;overflow:hidden;white-space:nowrap;text-overflow:ellipsis;font-size:12px}
.field{display:grid;grid-template-columns:var(--l-property-label-width,84px) minmax(0,1fr) auto;gap:8px;
  align-items:center;border-top:1px solid var(--l-line);min-height:36px;padding-block:4px}
.control{display:grid;gap:5px;min-width:0}
code{font:12px/1.45 var(--l-mono);overflow-wrap:anywhere;user-select:text}
.into{justify-self:start;color:var(--l-text-2)}
.field>.l-button:last-child{opacity:.45}
.field:hover>.l-button,.field:focus-within>.l-button{opacity:1}
.add-native{display:grid;gap:12px;width:100%;min-width:0}
.add-native label{display:grid;grid-template-columns:72px minmax(0,1fr);align-items:center;gap:8px}
p{padding:8px 0;font-size:12px;color:var(--l-text-2)}
[role=alert]{color:var(--l-accent-amber)}
</style>
