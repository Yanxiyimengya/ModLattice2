<script setup lang="ts">
import {computed,ref,watch} from 'vue';
import {LButton,LInput,LSelect,LSwitch} from 'lattice-ui';
import {t} from '../../../electron/i18n';
import {placementPasses} from '../../../electron/platforms/bedrock/native/registry';
import {coordinateOrders,distributions} from '../../../electron/platforms/bedrock/native/featureChecks';
import {steps} from '../../../electron/platforms/bedrock/native/worldChecks';
import type {Field} from '../../../electron/platforms/bedrock/references/graph';
import type {NativeEditor} from './editor';

const props=defineProps<{editor:NativeEditor;path:Field;value:unknown;readonly?:boolean}>();
const text=ref(''),dirty=ref(false),invalid=ref(false);
const name=computed(()=>String(props.path.at(-1)));
const enums:Record<string,readonly string[]>={placement_pass:placementPasses,coordinate_eval_order:coordinateOrders,
  distribution:distributions,step:steps,spread_type:['linear','triangular'],render_distance_type:['fixed','render']};
const options=computed(()=>{
  const list=Object.hasOwn(enums,name.value)?enums[name.value]:undefined;
  if (!list || typeof props.value!=='string' || !list.includes(props.value)) return;
  return list.map(value=>({value,label:value}));
});
const locked=computed(()=>props.readonly || props.editor.locked || props.value===null ||
  typeof props.value==='number' && Number.isInteger(props.value) && !Number.isSafeInteger(props.value));
let revision:number|undefined;
function reset() {
  text.value=String(props.value);
  dirty.value=invalid.value=false;
  revision=undefined;
}
watch([()=>props.value,()=>JSON.stringify(props.path),()=>props.editor.path],reset,{immediate:true});
function typing(value:string) {
  revision??=props.editor.state?.version;
  dirty.value=true;
  invalid.value=false;
  text.value=value;
}
function apply() {
  if (!dirty.value || locked.value) return;
  if (revision!==props.editor.state?.version) return reset();
  let value:string|number=text.value;
  if (typeof props.value==='number') {
    value=Number(text.value);
    if (!/^-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?$/.test(text.value.trim()) ||
      !Number.isFinite(value) || Number.isInteger(value) && !Number.isSafeInteger(value)) {
      invalid.value=true;
      return;
    }
  }
  if (value!==props.value) props.editor.edit(props.path,value,revision);
  dirty.value=false;
  revision=undefined;
}
</script>
<template>
  <LSwitch v-if="typeof value==='boolean'" :label="name" :model-value="value" :disabled="locked" @update:model-value="editor.edit(path,$event)"/>
  <LSelect v-else-if="options" :label="name" :options="options" :model-value="String(value)" :disabled="locked" @update:model-value="editor.edit(path,$event)"/>
  <div v-else class="scalar" :data-native-value="path.join('/')" @keydown.enter.stop.prevent="apply" @keydown.esc.stop.prevent="reset" @change="apply" @focusout="apply">
    <i v-if="/^#[0-9a-fA-F]{6}$/.test(text)" :style="{backgroundColor:text}"/>
    <LInput :label="name" :model-value="text" :invalid="invalid" :readonly="locked"
      :title="invalid?t('native.invalidValue'):locked?t('native.readOnly'):text" @update:model-value="typing"/>
    <LButton v-if="invalid" icon="close" icon-only variant="subtle" :label="t('native.restore')" @click="reset"/>
  </div>
</template>
<style scoped>
.scalar{display:flex;align-items:center;gap:6px;min-width:0}
.scalar :deep(.l-field){flex:1;min-width:0}
i{width:18px;height:18px;flex:none;border-radius:4px;border:1px solid var(--l-line)}
</style>
