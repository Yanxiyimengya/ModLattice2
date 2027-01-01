<script setup lang="ts">
import {computed} from 'vue';
import {LButton} from 'lattice-ui';
import DialogueStudio from './DialogueStudio.vue';
import {t} from '../../../electron/i18n';
import VoxelShape from './VoxelShape.vue';
import EnvironmentPreview from './EnvironmentPreview.vue';
import CameraStage from './CameraStage.vue';
import FeaturePipeline from './FeaturePipeline.vue';
import GenerationWorkspace from './GenerationWorkspace.vue';
import {hasEnvironment} from './presentation';
import type {NativeEditor} from './editor';
import type {UIEditor} from './uiEditor';

const props=defineProps<{editor:NativeEditor;ui:UIEditor}>();
defineEmits<{open:[path:string];source:[]}>();
const e=props.editor;
const view=computed(()=>e.data);
const preview=computed(()=>view.value?.summary);
const mapOnly=computed(()=>hasEnvironment(e.kind)&&!!view.value&&!!preview.value);
</script>
<template>
  <div v-if="e.kind" data-native-workspace class="native-workspace">
    <DialogueStudio v-if="view&&e.kind==='dialogue'" :key="e.path" :editor="e" @source="$emit('source')" @open="$emit('open',$event)"/>
    <CameraStage v-else-if="view&&e.kind==='camera'&&e.data?.body?.inherit_from==='minecraft:free'" :key="e.path" class="map-only" :editor="e"/>
    <EnvironmentPreview v-else-if="mapOnly" :key="e.path" class="map-only" :editor="e"/>
    <GenerationWorkspace v-else-if="view&&['templatePool','jigsaw','structureSet'].includes(e.kind)" :key="e.path" :editor="e" @open="$emit('open',$event)"/>
    <VoxelShape v-else-if="view&&e.kind==='voxelShape'" :key="e.path" class="map-only" :editor="e"/>
    <FeaturePipeline v-else-if="view&&(e.kind==='feature'||e.kind==='featureRule')" :key="e.path" class="map-only" :editor="e" @open="$emit('open',$event)"/>
    <div v-else class="fallback">
      <small v-if="e.kind==='structure'&&view">{{ t('native.largeView') }}</small>
      <LButton icon="code" @click="$emit('source')">{{ t(e.kind==='structure'?'native.sourceNBT':'workbench.source') }}</LButton>
    </div>
  </div>
</template>
<style scoped>
.native-workspace{width:100%;height:100%;min-width:0;min-height:0;overflow:auto;container:native / inline-size;background:var(--canvas)}
.native-workspace>.map-only{width:100%;height:100%;min-height:200px}
.fallback{display:grid;place-content:center;justify-items:center;gap:10px;height:100%;padding:24px}
small{color:var(--l-text-2);font-size:12px}
</style>
