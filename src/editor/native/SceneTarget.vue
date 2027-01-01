<script setup lang="ts">
import {computed} from 'vue';
import {t} from '../../../electron/i18n';
import {writableScene} from '../../../electron/platforms/bedrock/native/dialogue';
import type {Field} from '../../../electron/platforms/bedrock/references/graph';
import type {NativeEditor} from './editor';
import {useNativePicker} from './resources';
import ResourceField from '../resources/ResourceField.vue';

const props=defineProps<{editor:NativeEditor;field:Field;command:string;revision:number}>();
const emit=defineEmits<{open:[path:string]}>();
const e=props.editor;
const picker=useNativePicker();
const token=computed(()=>writableScene(props.command));
const scenes=computed(()=>picker({...e.catalog,objects:e.catalog.objects.map(item=>item.path===e.path?
  {...item,nativeIds:e.data?.ids}:item)},'dialogue'));
function change(id:string|null) {
  const target=token.value;
  if(!target || props.revision!==e.state?.version)return;
  if(!id){e.issue=t('native.sceneRequired');return}
  if(id===target.value || !scenes.value.exact(id))return;
  e.sceneTarget(props.field,props.command,target,id,props.revision);
}
function locate(id:string) {
  const path=scenes.value.exact(id)?.path;
  if(path===e.path)e.selectScene(id);
  else if(path)emit('open',path);
}
</script>
<template>
  <div v-if="token" :data-command-target="token.action" class="scene-link">
    <small>{{ t(token.action==='open'?'native.openScene':'native.changeScene') }}</small>
    <ResourceField :key="revision" :label="t('kind.dialogue')" :provider="scenes.provider" :disabled="e.locked"
      :model-value="token.value" @update:model-value="change" @locate="locate"/>
  </div>
</template>
<style scoped>
.scene-link{display:grid;gap:3px;min-width:0;align-items:center}
small{color:var(--l-text-2)}
</style>
