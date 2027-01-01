<script setup lang="ts">
import {computed,ref,watch} from 'vue';
import {LButton,LInput} from 'lattice-ui';
import {words} from './quest';
import ResourceField from '../resources/ResourceField.vue';
import {useNativePicker} from './resources';
import type {NativeEditor} from './editor';

const props=defineProps<{editor:NativeEditor;label:string;kind?:'stack'|'dialogue'|'function'|'sound';hints?:string[]}>();
const value=defineModel<string>({required:true});
const l=computed(words),raw=ref(false),pick=useNativePicker();
const options=computed(()=>{
  const e=props.editor;
  if(!props.kind)return;
  const catalog=props.kind==='dialogue'?{...e.catalog,objects:e.catalog.objects.map(item=>item.path===e.path?
    {...item,nativeIds:e.data?.ids,issue:undefined}:item)}:e.catalog;
  return pick(catalog,props.kind);
});
watch(()=>props.kind,()=>raw.value=false);
</script>
<template>
  <div class="qvalue">
    <ResourceField v-if="options?.count&&!raw" no-sub-inspector :label="label" :provider="options.provider"
      :model-value="value||null" :display-name="value||undefined" @update:model-value="value=$event??''"/>
    <LInput v-else data-quest-value :label="label" v-model="value" :placeholder="label"/>
    <LButton v-if="options?.count" data-quest-raw icon-only variant="subtle" :icon="raw?'folder':'code'"
      :title="raw?l.pick:l.advanced" :label="raw?l.pick:l.advanced" @click="raw=!raw"/>
  </div>
  <div v-if="!kind&&hints?.length" class="hints">
    <LButton v-for="s in hints.slice(0,8)" :key="s" variant="subtle" @click="value=s">{{ s }}</LButton>
  </div>
</template>
<style scoped>
.qvalue{display:grid;min-width:0;gap:4px;grid-template-columns:minmax(0,1fr) auto;align-items:center}
.hints{display:flex;flex-wrap:wrap;gap:3px}
.hints .l-button{font:11px var(--l-mono);height:22px;padding:2px 6px}
</style>
