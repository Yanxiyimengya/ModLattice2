<script setup lang="ts">
import {computed,ref,watch} from 'vue';
import {LButton,LNumber,LPropertyGroup,LSelect} from 'lattice-ui';
import {diagnostic,display,t} from '../../../electron/i18n';
import {voxelInfo,voxelPlan,type Box,type BoxEdit} from '../../../electron/platforms/bedrock/native/voxel';
import {InspectorIssue} from '../inspectorFeedback';
import type {NativeEditor} from './editor';

const props=defineProps<{editor:NativeEditor}>();
const e=props.editor;
const info=computed(()=>voxelInfo(e.data?.data));
const source=computed(()=>info.value.boxes[e.selection]);
const draft=ref<Box>();
const revision=ref<number>();
const problem=ref('');
const readonly=computed(()=>e.id?.startsWith('minecraft:'));
const locked=computed(()=>e.locked||readonly.value);
const changed=computed(()=>JSON.stringify(draft.value)!==JSON.stringify(source.value));
const keys=['min','max'] as const;

function update(){
  const box=source.value;
  draft.value=box?{min:[...box.min],max:[...box.max]}:undefined;
  e.voxel.draft=undefined;
  revision.value=e.state?.version;
  problem.value='';
}
watch([()=>e.state?.version,()=>e.selection,()=>e.path],()=>{
  if(e.selection>=info.value.boxes.length)e.selection=Math.max(0,info.value.boxes.length-1);
  update();
},{immediate:true,flush:'sync'});

function setCoord(key:'min'|'max',axis:number,val:number){
  if(!draft.value)return;
  problem.value='';draft.value[key][axis]=val;
  e.voxel.draft=changed.value?{min:[...draft.value.min],max:[...draft.value.max]}:undefined;
}

const options=computed(()=>info.value.boxes.map((box,i)=>({
  value:String(i),
  label:t('native.shapeBox',{index:i+1})+(box?' ('+box.max.map((v,n)=>Number((v-box.min[n]).toFixed(5))).join('×')+')':''),
})));
const change=computed<BoxEdit>(()=>({operation:'set',index:e.selection,...draft.value}));
const issue=computed(()=>{
  if(!source.value)return t('native.shapeBad');
  if(readonly.value)return t('native.shapeReserved');
  if(changed.value)try{voxelPlan(e.data?.data,change.value);}catch(error){return display(diagnostic(error));}
  return problem.value;
});
function apply(operation:BoxEdit['operation']){
  if(locked.value)return;
  try{
    const count=info.value.count;
    const edit:BoxEdit=operation==='set'?change.value:operation==='add'?{operation,min:[0,0,0],max:[16,16,16]}:
      {operation,index:e.selection};
    e.changeBox(edit,revision.value);
    if(operation==='duplicate'||operation==='add')e.selection=count;
    update();
  }catch(error){problem.value=display(diagnostic(error));}
}
</script>
<template>
  <LPropertyGroup :label="t('native.shapeBoxes')+' ('+info.count+'/32)'" data-voxel-inspector>
    <LSelect data-voxel-index :label="t('native.shapeBoxes')" :options="options" :model-value="String(e.selection)"
      :disabled="changed" @update:model-value="e.selection=Number($event)"/>
    <div class="ops">
      <LButton v-for="op of (['add','duplicate','remove'] as const)" :key="op" :data-voxel-action="op"
        :icon="op==='add'?'plus':op==='duplicate'?'copy':'trash'" variant="subtle"
        :disabled="locked||changed||(op==='remove'?info.count<2:info.count>=32)||(!source&&op==='duplicate')"
        @click="apply(op)">{{ t(op==='add'?'native.shapeAdd':op==='remove'?'native.shapeDrop':'native.shapeClone') }}</LButton>
    </div>
    <div v-if="draft" class="coords">
      <div v-for="key of keys" :key="key" class="axes">
        <code>{{ key }}</code>
        <div v-for="(axis,i) of ['X','Y','Z']" :key="axis" class="axis-row">
          <span>{{ axis }}</span>
          <LNumber :data-voxel-coordinate="key+i" :model-value="(e.voxel.resize??draft)[key][i]" :label="key+' '+axis"
            :disabled="locked" :min="-30" :max="30" :step="1" :precision="5" @update:model-value="setCoord(key,i,$event)"/>
        </div>
      </div>
    </div>
    <InspectorIssue v-if="issue" :message="issue"/>
    <div class="actions">
      <LButton variant="subtle" :disabled="!changed" @click="update">{{ t('common.reset') }}</LButton>
      <LButton data-voxel-apply icon="check" variant="primary" :disabled="locked||!!issue||!changed" @click="apply('set')">{{ t('native.apply') }}</LButton>
    </div>
  </LPropertyGroup>
</template>
<style scoped>
.ops,.actions{display:flex;align-items:center;gap:5px;flex-wrap:wrap}
.actions{justify-content:flex-end}
.coords{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:10px;padding:2px 0}
.axes{display:grid;min-width:0;gap:5px}
.axes>code{font:600 11.5px var(--l-mono);color:var(--l-text)}
.axis-row{display:grid;grid-template-columns:14px minmax(0,1fr);align-items:center;gap:4px}
.axis-row>span{font:11.5px var(--l-mono);color:var(--l-text-2)}
.coords :deep(.l-number){min-width:0;width:100%;max-width:none}
.coords :deep(.l-number button){width:20px}
.coords :deep(.l-numeric-input){padding-inline:3px}
@container native (width < 300px){.coords{grid-template-columns:minmax(0,1fr)}}
small{color:var(--l-text-2);font-size:11.5px;line-height:1.45}
</style>
