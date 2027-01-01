<script setup lang="ts">
import ResourceInput from '../resources/ResourceInput.vue';
import {computed,ref,watch} from 'vue';
import {LButton,LDialog,LInput,LNumber} from 'lattice-ui';
import {t} from '../../../electron/i18n';
import {capability} from '../../../electron/platforms/bedrock/compatibility/bedrock';
import {id} from '../../../electron/platforms/bedrock/native/check';
import {poolChoices} from '../../../electron/platforms/bedrock/native/jigsaw';
import {needsProcessor,structureId} from '../../../electron/platforms/bedrock/native/registry';
import type {Field} from '../../../electron/platforms/bedrock/references/graph';
import {nativePicker} from './resources';
import type {NativeEditor} from './editor';
const props=defineProps<{editor:NativeEditor}>();
defineEmits<{jump:[path:Field]}>();
const e=props.editor;
const target=computed(()=>e.catalog.target??{version:''});
const pool=computed(()=>e.kind==='templatePool');
const alias=computed(()=>e.kind==='jigsaw');
const field=computed(()=>pool.value?'elements':alias.value?'pool_aliases':'structures');
const rows=computed(()=>e.data?.body?.[field.value]);
const editable=computed(()=>!e.locked && (Array.isArray(rows.value) || rows.value===undefined));
const aliases=computed(()=>alias.value?poolChoices(rows.value):[]);
const enabled=computed(()=>!alias.value||capability(target.value,'jigsaw.pool_aliases').allowed);
const allowEmpty=computed(()=>pool.value&&capability(target.value,'jigsaw.empty_pool_element').allowed);
const mandatory=computed(()=>pool.value && needsProcessor(target.value.version));
const picker=computed(()=>nativePicker(e.catalog,alias.value?'templatePool':pool.value?'structure':'jigsaw',e.path));
const processors=computed(()=>nativePicker(e.catalog,'processorList'));
const show=ref(false),empty=ref(false),name=ref(''),value=ref(''),processor=ref(''),weight=ref(1);
const label=computed(()=>t(pool.value?'native.link.addPool':alias.value?'native.link.addAlias':'native.link.addStructure'));
const title=computed(()=>empty.value?t('native.link.addEmpty'):label.value);
const subtitle=computed(()=>t(pool.value?'native.link.element':alias.value?'native.link.target':'native.link.structure'));
const overlap=computed(()=>alias.value && aliases.value.some(a=>a.alias===name.value));
let revision:number|undefined;
function open(isEmpty=false) {
  revision=e.state?.version;
  empty.value=isEmpty;
  weight.value=1;
  name.value=value.value=processor.value='';
  show.value=true;
}
watch(()=>e.path,()=>{show.value=false;});
const next=computed(()=>{
  if (!editable.value || !enabled.value || !empty.value && !id(value.value)) return;
  if (alias.value) return id(name.value)?{type:'direct',alias:name.value,target:value.value}:undefined;
  const n=weight.value;
  if (!Number.isInteger(n) || n<1 || n>200) return;
  if (!pool.value) return {weight:n,structure:value.value};
  if (empty.value) return allowEmpty.value?{weight:n,element:{element_type:'minecraft:empty_pool_element'}}:undefined;
  if ((mandatory.value || processor.value) && !id(processor.value)) return;
  return {weight:n,element:{element_type:'minecraft:single_pool_element',location:structureId(value.value).replace(':','/'),
    ...(processor.value?{processors:processor.value}:{})}};
});
function add() {
  if (!next.value || !e.data?.root || revision!==e.state?.version) return;
  const path=[e.data.root,field.value];
  if (rows.value===undefined) e.edit(path,[next.value],revision);
  else e.edit([...path,rows.value.length],next.value,revision);
  show.value=false;
}
</script>
<template>
  <section v-if="enabled" class="pool-actions">
    <strong v-if="aliases.length">{{ t('native.link.aliasList') }}</strong>
    <div v-for="(item,i) of aliases.slice(0,24)" :key="i" class="binding">
      <LButton variant="subtle" :title="item.field.join(' / ')" @click="$emit('jump',item.field)">
        {{ item.alias }} → {{ item.target }}
      </LButton>
      <small v-if="item.group">{{ t('native.link.group',{index:item.group.index+1,weight:item.group.weight}) }}</small>
      <small v-if="item.weight">{{ t('native.link.weight',{weight:item.weight}) }}</small>
    </div>
    <div class="actions">
      <LButton data-pool-add icon="plus" :disabled="!editable" @click="open()">{{ label }}</LButton>
      <LButton v-if="allowEmpty" data-pool-empty icon="plus" :title="t('native.link.emptyHint')" :disabled="!editable"
        @click="open(true)">{{ t('native.link.addEmpty') }}</LButton>
    </div>
    <LDialog class="bedrock-edit" v-model="show" :title="title" :close-on-backdrop="false">
      <form class="pool-entry" @submit.prevent="add">
        <label v-if="alias">{{ t('native.link.aliasName') }}
          <LInput data-pool-alias v-model="name" :label="t('native.link.aliasName')"/>
        </label>
        <small v-if="overlap">{{ t('native.link.overlap') }}</small>
        <template v-if="!empty">
          <div class="reference">{{ subtitle }}
            <ResourceInput data-pool-target v-model="value" :label="subtitle" no-sub-inspector :provider="picker.provider"/>
          </div>
          <template v-if="pool">
            <div class="reference">{{ t('native.link.processor') }}
              <ResourceInput data-pool-processor v-model="processor" :label="t('native.link.processor')" no-sub-inspector
                :provider="processors.provider"/>
            </div>
            <small v-if="mandatory">{{ t('native.processorNeeded') }}</small>
          </template>
        </template>
        <small v-else>{{ t('native.link.emptyHint') }}</small>
        <label v-if="!alias">{{ t('native.weight') }}<LNumber data-pool-weight v-model="weight" :label="t('native.weight')" :min="1" :max="200" :precision="0"/></label>
        <details v-if="next"><summary>JSON</summary><code>{{ JSON.stringify(next) }}</code></details>
        <small v-if="revision!==e.state?.version">{{ t('documents.changed') }}</small>
        <div class="l-dialog-actions">
          <LButton @click="show=false">{{ t('common.cancel') }}</LButton>
          <LButton type="submit" data-pool-apply variant="primary" :disabled="!next || revision!==e.state?.version">{{ t('native.apply') }}</LButton>
        </div>
      </form>
    </LDialog>
  </section>
</template>
<style scoped>
.pool-actions,.pool-entry{display:grid;gap:7px;grid-template-columns:minmax(0,1fr);font-size:12px}
.pool-entry label,.reference{display:grid;grid-template-columns:84px minmax(0,1fr);align-items:center;gap:8px;min-width:0;font-size:12px;color:var(--l-text-2)}
.pool-entry{gap:12px;width:100%;min-width:0}
.actions,.binding{display:flex;align-items:center;gap:8px;flex-wrap:wrap}
.binding .l-button{height:auto;min-width:0;white-space:normal;overflow-wrap:anywhere;text-align:left;padding-inline:0;color:var(--l-accent)}
small,code{color:var(--l-text-2);font-size:11.5px;overflow-wrap:anywhere;line-height:1.5}
code{display:block;user-select:text;font-family:var(--l-mono)}
</style>
