<script setup lang="ts">
import {computed,ref,watch} from 'vue';
import {LNumber,LButton,LPropertyGroup,LInput} from 'lattice-ui';
import {t} from '../../../electron/i18n';
import {obj} from '../../../electron/platforms/bedrock/native/check';
import {renameKey} from '../../../electron/platforms/bedrock/native/featureSource';
import type {Field,Registry} from '../../../electron/platforms/bedrock/references/graph';
import ResourceField from '../resources/ResourceField.vue';
import {useNativePicker} from './resources';
import {at} from './presentation';
import type {NativeEditor} from './editor';

const props=defineProps<{editor:NativeEditor;path:Field;keys:Registry;values?:Registry}>();
const emit=defineEmits<{open:[path:string]}>();
const e=props.editor,picker=useNativePicker();
const data=computed(()=>at(e.data?.data,props.path));
const keys=computed(()=>picker(e.catalog,props.keys));
const values=computed(()=>props.values?picker(e.catalog,props.values):undefined);
const query=ref(''),key=ref<string|null>(null),limit=ref(20);
const label=computed(()=>String(props.path.at(-1)));
const rows=computed(()=>Object.entries(data.value??{}).map(([k,v])=>({k,v,revision:e.state!.version}))
  .filter(row=>row.k.toLowerCase().includes(query.value.toLowerCase())));
const valid=(id:string|null):id is string=>!!id&&!!keys.value.exact(id)&&!Object.hasOwn(data.value??{},id)&&
  !['__proto__','constructor','prototype'].includes(id);
function replace(old:string,next:string|null,version:number){
  if(!next)return put(old,undefined,version);
  if(!valid(next))return;
  e.transform(raw=>{
    const bom=Number(raw.startsWith('\uFEFF'));
    return raw.slice(0,bom)+renameKey(raw.slice(bom),props.path.concat(old),next);
  },version);
}
function put(k:string,v:string|number|null|undefined,version:number) {
  if(e.locked||version!==e.state?.version||!Object.hasOwn(data.value??{},k)&&!valid(k))return;
  if(typeof v==='string'&&!values.value?.exact(v))return;
  e.edit(props.path.concat(k),v??undefined,version);
}
function add(k:string|null,v?:string|null) {
  if(!valid(k)||!e.state)return;
  if(values.value&&!v){key.value=k;return}
  put(k,v??1,e.state.version);query.value='';
}
function locate(id:string,value=false) {
  const path=(value?values:keys).value?.exact(id)?.path;
  if(path)emit('open',path);
}
watch([()=>e.state?.version,()=>JSON.stringify(props.path)],()=>key.value=null);
</script>
<template>
  <LPropertyGroup v-if="e.state&&(data===undefined||obj(data))" :label="label" :data-native-map="label">
    <LInput v-if="rows.length>8||query" v-model="query" type="search" icon="search" :label="t('native.filter')" :placeholder="t('native.filter')"/>
    <div v-for="{k,v,revision} of rows.slice(0,limit)" :key="k+':'+revision" class="entry">
      <ResourceField :disabled="e.locked" :provider="keys.provider" :model-value="k" :label="label"
        @update:model-value="replace(k,$event,revision)" @locate="locate"/>
      <LButton icon="trash" icon-only variant="subtle" :disabled="e.locked" :label="t('native.removeRow')" :title="t('native.removeRow')" @click="put(k,undefined,revision)"/>
      <ResourceField v-if="values&&typeof v==='string'" :disabled="e.locked" :provider="values.provider" :model-value="v" :label="k"
        @update:model-value="put(k,$event,revision)" @locate="locate($event,true)"/>
      <LNumber v-else-if="!values&&typeof v==='number'" :min="-Number.MAX_SAFE_INTEGER" :max="Number.MAX_SAFE_INTEGER" :disabled="e.locked" :model-value="v" :label="k" @update:model-value="put(k,$event,revision)"/>
      <small v-else>{{ t('native.readOnly') }}</small>
    </div>
    <LButton v-if="rows.length>limit" variant="subtle" @click="limit+=20">{{ t('native.more') }}</LButton>
    <div class="add" :key="e.state.version" data-map-add>
      <ResourceField :disabled="e.locked" :provider="keys.provider" :model-value="key" :label="t('native.addRow')"
        @update:model-value="$event?add($event):key=null"/>
      <ResourceField v-if="values&&key" :disabled="e.locked" :provider="values.provider" :model-value="null" :label="t('native.value')"
        @update:model-value="add(key,$event)"/>
    </div>
  </LPropertyGroup>
</template>
<style scoped>
.entry,.add{display:grid;gap:4px;grid-template-columns:minmax(0,1fr) auto}
.entry+.entry,.entry+.add{border-top:1px solid var(--l-line);padding-top:6px}
.entry>:last-child,.add>*{grid-column:1/-1}
</style>
