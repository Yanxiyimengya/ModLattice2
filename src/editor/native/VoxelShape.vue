<script setup lang="ts">
import {computed} from 'vue';
import {LIcon,LSelect} from 'lattice-ui';
import {t} from '../../../electron/i18n';
import {asBox,collisionBox,voxelInfo} from '../../../electron/platforms/bedrock/native/voxel';
import type {NativeEditor} from './editor';
import VoxelPreview from './VoxelPreview.vue';

const props=defineProps<{editor:NativeEditor}>();
const e=props.editor;
const info=computed(()=>voxelInfo(e.data?.data));
const modes=computed(()=>[{value:'original',label:t('native.shapeOriginal')},{value:'collision',label:t('native.shapeCollision')}]);
const shown=computed(()=>info.value.boxes.map((b,i)=>{
  const box=i===e.selection?e.voxel.resize??asBox(e.voxel.draft)??b:b;
  return box&&e.voxel.mode==='collision'?collisionBox(box):box;
}));
</script>
<template>
  <section class="voxel-stage-host" data-native-voxel>
    <header>
      <h3>{{ t('native.shapeBoxes') }} <span>{{ info.count }} / 32</span></h3>
      <LIcon v-if="info.clips" name="alert" class="notice" :title="t('native.shapeClamp')"/>
      <span class="grow"/>
      <LSelect :model-value="e.voxel.mode" :label="t('native.shapeCollision')" :options="modes" data-voxel-mode
        @update:model-value="e.voxel.mode=$event==='collision'?'collision':'original'"/>
    </header>
    <VoxelPreview full :boxes="shown" :index="e.selection" :revision="e.state?.version"
      :editable="!e.locked&&!e.voxel.draft&&e.voxel.mode==='original'" @resize="e.voxel.resize=$event"
      @commit="(box,revision)=>e.changeBox({operation:'set',index:e.selection,...box},revision)" @select="!e.voxel.draft&&(e.selection=$event)"/>
  </section>
</template>
<style scoped>
.voxel-stage-host{display:grid;grid-template-rows:auto minmax(0,1fr);height:100%;min-height:240px;overflow:hidden}
header{display:flex;align-items:center;gap:8px;flex-wrap:wrap;padding:6px 10px;background:var(--l-surface);border-block-end:1px solid var(--l-line)}
h3{font-size:12px;font-weight:600;margin:0}
h3 span{font:12px var(--l-mono);color:var(--l-text-2);margin-left:6px}
.grow{flex:1}
header>:last-child{width:min(176px,100%)}
.notice{color:var(--l-accent-amber);font-size:11px}
</style>
