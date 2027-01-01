<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { LButton, LInput, LNumber, LPropertyGroup, LPropertyRow, LSelect, LSwitch } from 'lattice-ui';
import { t } from '../../../electron/i18n';
import PreviewReference from '../PreviewReference.vue';
import Outliner from './Outliner.vue';
import UvEditor from './UvEditor.vue';
import ToolButton from './ToolButton.vue';
import type { ModelEditor } from './editor';
import { axes, center, nextName, slot, zero, type Point } from './model';
const {editor:m}=defineProps<{editor:ModelEditor}>();
defineEmits<{source:[];newMotion:[];open:[path:string];locate:[path:string]}>();
const uvClosed=ref(false), locator=ref('');
const ids=computed(()=>m.source?.map(row=>({label:row.id,value:row.id}))??[]);
const parents=computed(()=>{
  const s=m.selected,index=m.model;
  if(!index||!s)return [];
  const blocked=new Set(s.cube===undefined?index.branch(s.bone):[]);
  return [...(s.cube===undefined?[{value:'-1',label:t('voxel.root')}]:[]),
    ...index.bones.flatMap((b,i)=>blocked.has(i)?[]:[{value:String(i),label:b.name}])];
});
const dimensions=['texture_width','texture_height'] as const;
const live=computed(()=>{
  const s=m.selected,d=m.draft;
  return !s||!d||!m.model?undefined:s.cube===undefined?d.bones.get(s.bone):d.cubes.get(slot(m.model,s));
});
const vectors=computed(()=>{
  const value=live.value??m.cube??m.bone;
  if(!value)return [];
  const cube='origin' in value?value:undefined;
  return [...(cube?[{field:'origin',value:cube.origin},{field:'size',value:cube.size}] as const:[]),
    {field:'rotation',value:value.rotation??zero},{field:'pivot',value:value.pivot??(cube?center(cube):zero)}] as const;
});
function replace(v:Point,i:number,n:number) {
  const copy:Point=[...v];copy[i]=n;return copy;
}
function rename(event:Event){
  const input=event.target as HTMLInputElement;
  const name=input.value.trim();
  input.value=m.bone?.name??'';
  m.rename(name);
}
const locators=computed(()=>Object.keys(m.bone?.locators??{}));
const marker=computed(()=>m.bone?.locators?.[locator.value]);
const position=computed(()=>Array.isArray(marker.value)?marker.value:marker.value?.offset??zero);
watch(locators,list=>{if(!list.includes(locator.value))locator.value=list[0]??'';},{immediate:true});
function newLocator(){
  const name=nextName(locators.value,'locator');
  m.update('locators',{...m.bone?.locators,[name]:m.bone?.pivot??zero});
  locator.value=name;
}
function setLocator(offset?:Point) {
  const values={...m.bone?.locators};
  if(offset)values[locator.value]=Array.isArray(marker.value)?offset:{...marker.value,offset};
  else delete values[locator.value];
  m.update('locators',Object.keys(values).length?values:undefined);
}
const options=computed(()=>[{value:'',label:t('kind.animation')},...m.clips.map(({name},index)=>({value:String(index),label:name}))]);
function openMotion(value:string) {
  const clip=m.clips[Number(value)];
  if(value&&clip)void m.openMotion(clip.path,clip.name);
}
</script>
<template>
  <aside class="inspector semantic model-inspector">
    <div class="row">
      <LSelect v-if="ids.length>1" :label="t('kind.model')" :model-value="m.id" :options="ids" @update:model-value="m.choice=$event"/>
      <b v-else :title="m.id">{{m.id}}</b>
      <LButton class="source-switch" icon="code" icon-only variant="subtle" :label="t('workbench.source')" :title="t('workbench.source')" @click="$emit('source')"/>
    </div>
    <div class="row">
      <LSelect data-motion-link :label="t('kind.animation')" :model-value="''" :options="options" :disabled="!m.clips.length" @update:model-value="openMotion"/>
      <LButton icon="plus" icon-only variant="subtle" data-new-motion :label="t('voxel.newClip')" :title="t('voxel.newClip')" @click="$emit('newMotion')"/>
    </div>
    <Outliner v-if="m.model" :editor="m"/>
    <p v-else class="warning">{{t('voxel.fallback')}}</p>
    <LPropertyGroup v-if="m.model&&m.selected&&m.bone" :label="m.cube?t('voxel.cube')+' '+(m.selected.cube!+1):m.bone.name" :disabled="m.blocked">
      <LPropertyRow v-if="!m.cube" :label="t('voxel.name')">
        <LInput :model-value="m.bone.name" :label="t('voxel.name')" data-bone-name @change="rename" @keydown.enter="($event.target as HTMLInputElement).blur()"/>
      </LPropertyRow>
      <LPropertyRow :label="t('motion.parent')">
        <LSelect :label="t('motion.parent')" data-parent :model-value="String(m.cube?m.selected.bone:m.model.parents[m.selected.bone])"
          :options="parents" @update:model-value="m.move(m.selected!,Number($event))"/>
      </LPropertyRow>
      <div v-for="v in vectors" :key="v.field" class="vector" :data-vector="v.field">
        <span>{{t(`voxel.${v.field}`)}}</span>
        <LNumber v-for="(axis,i) in axes" :key="axis" :label="t(`voxel.${v.field}`)+' '+axis" :data-component="axis" :model-value="v.value[i]"
          :min="v.field==='size'?0:-1000000" :max="1000000" :precision="Math.max(2,(v.value[i].toFixed(6).replace(/0+$/,'').split('.')[1]??'').length)"
          :step="v.field==='rotation'?1:.25" modifiers @update:model-value="m.setVector(v.field,replace(v.value,i,$event))"/>
      </div>
      <div class="row">
        <span>{{t('voxel.inflate')}}</span>
        <LNumber :model-value="m.cube?.inflate??m.bone.inflate??0" :label="t('voxel.inflate')" :step=".05" :precision="3" :min="-1024" :max="1024"
          @update:model-value="m.update('inflate',$event)"/>
        <ToolButton v-if="m.cube" name="pivot" :label="t('voxel.center')" @click="m.setPivot()"/>
        <LButton icon="reset" icon-only variant="subtle" :label="t('voxel.reset')" :title="t('voxel.reset')" @click="m.update('rotation',undefined)"/>
      </div>
      <LPropertyRow :label="t('voxel.mirrorUV')">
        <LSwitch hide-label :label="t('voxel.mirrorUV')" :model-value="m.cube?.mirror??m.bone.mirror??false" @update:model-value="m.update('mirror',$event)"/>
      </LPropertyRow>
      <template v-if="!m.cube">
        <div class="row">
          <LSelect v-if="locators.length" v-model="locator" :label="t('voxel.locator')" :options="locators.map(value=>({value,label:value}))"/>
          <b v-else>{{t('voxel.locator')}}</b>
          <LButton icon="plus" icon-only variant="subtle" :label="t('voxel.addLocator')" :title="t('voxel.addLocator')" @click="newLocator"/>
          <LButton v-if="marker" icon="trash" icon-only variant="subtle" :label="t('common.delete')" @click="setLocator()"/>
        </div>
        <div v-if="marker" class="vector">
          <span>{{t('voxel.offset')}}</span>
          <LNumber v-for="(axis,i) in axes" :key="axis" :label="t('voxel.locator')+' '+axis" :data-component="axis" :model-value="position[i]"
            :min="-1000000" :max="1000000" :precision="3" :step=".25" @update:model-value="setLocator(replace(position,i,$event))"/>
        </div>
      </template>
    </LPropertyGroup>
    <LPropertyGroup :label="t('voxel.uv')" v-model:collapsed="uvClosed">
      <div class="row texture">
        <PreviewReference v-if="!m.appearance?.native" :label="t('kind.texture')" texture :importable="!m.locked" :value="m.texture" :options="m.swatches"
          @bind="m.bindTexture" @locate="$emit('locate',$event)"/>
        <LButton v-else icon="color" variant="subtle" :title="m.appearance.file" :disabled="!m.texture"
          @click="$emit('locate',m.appearance.file)">{{m.appearance.file.split('/').at(-1)}}</LButton>
        <ToolButton v-if="m.texture&&/\.png$/i.test(m.texture)" name="paint" :label="t('voxel.paint')" @click="$emit('open',m.texture)"/>
      </div>
      <div v-if="m.model" class="row dimensions">
        <span>{{t('voxel.dimensions')}}</span>
        <LNumber v-for="(field,i) in dimensions" :key="field" :model-value="m.model.geometry.description[field]??(i?32:64)"
          :label="field" :min="1" :max="65536" :disabled="m.locked" @update:model-value="m.edit([{keys:['description',field],value:$event}])"/>
      </div>
      <UvEditor v-if="m.cube&&!uvClosed" :editor="m"/>
    </LPropertyGroup>
  </aside>
</template>
<style scoped>
.model-inspector {--l-control-h:25px;--l-property-label-width:26%;--tool-size:25px;padding:5px 7px 10px; font-size:12px;}
.model-inspector :deep(.l-property-content:not([hidden])) {grid-template-columns:minmax(0,1fr);gap:5px;padding:5px;}
.row,.vector {display:flex;align-items:center;min-width:0;gap:4px;}
.row > b,.row > :deep(.l-select),.row > :deep(.l-number),.texture > :deep(.preview-reference) {flex:1;min-width:0;max-width:none;margin:0;}
.row > b {font-weight:550;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;padding-inline:4px;}
.vector {display:grid;grid-template-columns:26% repeat(3,minmax(0,1fr));gap:3px;}
.vector > span,.row > span {color:var(--l-text-2);font-size:12px;}
.row > span {width:26%;}
.vector :deep(.l-number) {width:100%;min-width:0;max-width:none;border-bottom:2px solid var(--axis);}
.vector :deep(.l-number button),.dimensions :deep(.l-number button) {display:none;}
.vector :deep(input),.dimensions :deep(input) {padding:0 2px;min-width:0;text-align:center;font-variant-numeric:tabular-nums;font-size:11.5px;}
[data-component=X] {--axis:var(--l-accent-rose);}
[data-component=Y] {--axis:var(--l-accent-teal);}
[data-component=Z] {--axis:var(--l-accent-steel);}
@container l-inspector (width<230px) {
  .vector {grid-template-columns:repeat(3,minmax(0,1fr));}
  .vector > span {grid-column:1/-1;}
}
</style>
