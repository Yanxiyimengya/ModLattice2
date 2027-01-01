<script setup lang="ts">
import { read } from '../../../electron/serialization/values';
import {computed,ref} from 'vue';
import {LButton,LInput,LPropertyGroup} from 'lattice-ui';
import {t} from '../../../electron/i18n';
import type {Field,Registry} from '../../../electron/platforms/bedrock/references/graph';
import ResourceField from '../resources/ResourceField.vue';
import {matcher} from '../resources/selection';
import {referenceValue} from './presentation';
import {useNativePicker} from './resources';
import type {NativeEditor} from './editor';

const props=defineProps<{editor:NativeEditor;field:Field;type:Registry;label:string}>();
const emit=defineEmits<{open:[path:string]}>();
const e=props.editor,make=useNativePicker();
const picker=computed(()=>make(e.catalog,props.type));
const query=ref('');
const next=ref<InstanceType<typeof ResourceField>>();
const active=computed(()=>read(e.data?.data,...props.field));
const items=computed<string[]>(()=>Array.isArray(active.value)?active.value:[]);
const supported=computed(()=>active.value===undefined||Array.isArray(active.value)&&items.value.every(v=>typeof v==='string'));
const rows=computed(()=>{
  const q=query.value.trim().toLowerCase(),match=matcher(q);
  return items.value.map((id,i)=>({id,i,version:e.state!.version})).filter(({id})=>{
    if(typeof id!=='string')return false;
    if(!q||id.toLowerCase().includes(q))return true;
    const row=picker.value.exact(id);
    return row && match(row);
  });
});
const limit=ref(32);
const drag=ref<{index:number;revision:number}>();
function set(i:number,id:string|null,version:number) {
  if(e.locked||version!==e.state?.version||!supported.value)return;
  if(id===null){if(i<items.value.length)e.edit([...props.field,i],undefined,version);return}
  const row=picker.value.exact(id);
  if(!row)return;
  const targetId=referenceValue(props.type,row.id,items.value[i]);
  if(active.value===undefined)e.edit(props.field,[targetId],version);
  else e.edit([...props.field,i],targetId,version);
  query.value='';
}
function locate(id:string) {
  const file=picker.value.exact(id)?.path;
  if(file)emit('open',file);
}
function move(index:number,to:number,revision:number) {
  if(e.locked||query.value||to<0||to>=items.value.length)return;
  e.reorder(props.field,index,to,revision);
}
function drop(event:DragEvent,to:number) {
  if(!drag.value)return;
  event.preventDefault();move(drag.value.index,to,drag.value.revision);drag.value=undefined;
}
</script>
<template>
  <LPropertyGroup :label="label" data-native-refs>
    <template v-if="supported && e.state">
      <LInput v-if="items.length>8||query" v-model="query" type="search" icon="search" :label="t('native.filter')" :placeholder="t('native.filter')"/>
      <div v-for="{id,i,version} in rows.slice(0,limit)" :key="version+'-'+i" class="ref-row" :data-native-ref-row="i"
        @dragover="drag && $event.preventDefault()" @drop="drop($event,i)"
        @keydown.alt.up.prevent="move(i,i-1,version)" @keydown.alt.down.prevent="move(i,i+1,version)">
        <span :draggable="!e.locked&&!query" @dragstart="drag={index:i,revision:version};$event.dataTransfer?.setData('application/x-native-row',String(i))"
          @dragend="drag=undefined">{{ i+1 }}</span>
        <ResourceField :label="label" :provider="picker.provider" :disabled="e.locked"
          :model-value="picker.exact(id)?.id??id" @update:model-value="set(i,$event,version)" @locate="locate"/>
        <LButton icon="chevronDown" variant="subtle" icon-only class="up" :label="t('native.moveEarlier')" :title="t('native.moveEarlier')"
          :disabled="e.locked||!!query||!i" @click="move(i,i-1,version)"/>
        <LButton icon="chevronDown" variant="subtle" icon-only :label="t('native.moveLater')" :title="t('native.moveLater')"
          :disabled="e.locked||!!query||i===items.length-1" @click="move(i,i+1,version)"/>
        <LButton icon="trash" variant="subtle" icon-only :label="t('native.removeRow')" :title="t('native.removeRow')"
          :disabled="e.locked" @click="set(i,null,version)"/>
      </div>
      <LButton v-if="rows.length>limit" variant="subtle" @click="limit+=32">{{ t('native.more') }}</LButton>
      <div class="append" :key="e.state.version" data-native-append>
        <ResourceField ref="next" :label="t('native.addRow')" :provider="picker.provider" :disabled="e.locked"
          :model-value="null" @update:model-value="set(items.length,$event,e.state!.version)"/>
        <LButton icon="plus" icon-only :label="t('native.addRow')" :title="t('native.addRow')" :disabled="e.locked" @click="next?.browse()"/>
      </div>
    </template>
    <small v-else>{{ t('native.noCommandEdit') }}</small>
  </LPropertyGroup>
</template>
<style scoped>
.ref-row,.append{display:grid;grid-template-columns:16px minmax(0,1fr) repeat(3,22px);gap:2px;align-items:center}
.ref-row>span{font:11px var(--l-mono);cursor:grab;color:var(--l-text-2)}
.ref-row .l-button{padding:2px;width:22px}
.up :deep(svg){transform:rotate(180deg)}
.append{grid-template-columns:minmax(0,1fr) auto;gap:4px}
</style>
