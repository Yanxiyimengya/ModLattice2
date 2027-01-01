<script setup lang="ts">
import {computed,ref} from 'vue';
import {LNumber,LSelect,LButton,LPropertyRow} from 'lattice-ui';
import {t} from '../../../electron/i18n';
import {structureIndex,type StructureView} from '../../../electron/platforms/bedrock/native/structureView';
import {compatibleLayers} from '../../../electron/platforms/bedrock/world/stateRules';
import {protectedId,type Vec} from '../../../electron/platforms/bedrock/world/types';
import type {NativeEditor} from './editor';

const props=defineProps<{editor:NativeEditor;view:StructureView;point?:Vec;region?:[Vec,Vec]}>();
const emit=defineEmits<{select:[point:Vec];region:[box:[Vec,Vec]];fail:[err:unknown]}>();
const e=props.editor;
const start=computed<Vec>(()=>props.region?.[0]??props.point??[0,0,0]);
const at=computed(()=>structureIndex(props.view.size,...start.value));
const layers=computed(()=>props.view.layers!);
const reserved=computed(()=>new Set(props.view.protected.flatMap(i=>layers.value.map(row=>row[i]))));
const locked=computed(()=>e.locked||props.view.connectors.some(c=>c.index===at.value)||
  layer.value==='1'&&props.view.protected.includes(at.value));
const layer=ref('0'),choice=ref('-1');
const current=computed(()=>String(layers.value[+layer.value][at.value]));
const options=computed(()=>[{label:t('native.primary'),value:'0'},{label:t('native.secondary'),value:'1'}]);
const choices=computed(()=>{
  const {palette}=props.view;
  const primary=palette[layers.value[0][at.value]];
  const ctx={target:e.target,source:e.catalog.objects};
  const valid=(n:number)=>layer.value==='0'?true:compatibleLayers(ctx,primary,palette[n]);
  return [{value:'-1',label:'−1 '+t('native.unchanged'),disabled:!valid(-1)},...palette.map((b,i)=>({
    value:String(i),label:i+' '+b.name.replace(/^minecraft:/,'')+(Object.keys(b.states).length?' ('+Object.values(b.states).join('/')+')':''),
    disabled:!!b.opaque||reserved.value.has(i)||b.name.startsWith('minecraft:')&&protectedId(b.name)||!valid(i),
  }))];
});
function coordinate(i:number,value:number,end=false){
  const p=[...(end?props.region![1]:start.value)] as Vec;p[i]=value;
  if(props.region)emit('region',end?[start.value,p]:[p,props.region[1]]);
  else emit('select',p);
}
function apply(id:string){
  if(locked.value||!choices.value.some(x=>x.value===id&&!x.disabled))return;
  try{e.structureEdit({action:'fill',layer:+layer.value,from:start.value,to:props.region?.[1],palette:+id},e.state?.version);}
  catch(err){emit('fail',err);}
}
</script>
<template>
  <details class="layers" data-cell-layers>
    <summary>{{ t('native.layers') }}</summary>
    <div :class="['axes',{range:region}]">
      <label v-for="(axis,i) in ['X','Y','Z']" :key="axis"><span>{{ axis }}{{ region?'₁':'' }}</span>
        <LNumber :data-cell-axis="axis" :label="axis" :model-value="start[i]" :min="0" :max="view.size[i]-1" :precision="0"
          :disabled="view.size[i]===1" @update:model-value="coordinate(i,$event)"/>
      </label>
      <LButton v-if="!point&&!region" icon="vector3" icon-only data-cell-locate :label="t('native.originCell')" :title="t('native.originCell')" @click="emit('select',start)"/>
      <LButton v-else-if="point" data-cell-region icon="layers" icon-only :title="t('scene.select')" :label="t('scene.select')" @click="emit('region',[point,point])"/>
    </div>
    <div v-if="region" class="axes">
      <label v-for="(axis,i) in ['X','Y','Z']" :key="axis"><span>{{ axis }}₂</span>
        <LNumber :data-fill-axis="axis" :label="t('native.fillEnd')+' '+axis" :model-value="region[1][i]" :min="0" :max="view.size[i]-1" :precision="0"
          :disabled="view.size[i]===1" @update:model-value="coordinate(i,$event,true)"/>
      </label>
      <LButton icon="vector3" icon-only data-cell-locate :label="t('native.originCell')" :title="t('native.originCell')" @click="emit('select',start)"/>
    </div>
    <div v-if="point||region" class="fields">
      <LPropertyRow :label="t('native.layers')">
        <LSelect data-structure-layer :label="t('native.layers')" :model-value="layer" :options="options" @update:model-value="layer=$event;choice='-1'"/>
      </LPropertyRow>
      <LPropertyRow :label="t('native.cell')">
        <LSelect data-structure-cell :label="t('native.cell')" :model-value="region?choice:current" :options="choices" :disabled="locked"
          @update:model-value="region?choice=$event:apply($event)"/>
      </LPropertyRow>
      <LButton v-if="region" data-structure-fill :disabled="locked||!choices.some(x=>x.value===choice&&!x.disabled)" @click="apply(choice)">{{ t('native.fill') }}</LButton>
    </div>
  </details>
</template>
<style scoped>
.layers{font-size:12px;padding:4px 8px;color:var(--l-text-2)}
summary{cursor:pointer}
.axes,.fields{display:grid;gap:5px;padding-top:5px;align-items:center}
.axes{grid-template-columns:repeat(3,minmax(0,1fr)) auto}
.axes.range{padding-right:32px;grid-template-columns:repeat(3,minmax(0,1fr))}
.axes label{display:grid;grid-template-columns:15px minmax(0,1fr);align-items:center;min-width:0;gap:3px}
.axes label span{font:11px var(--l-mono)}
.axes :deep(.l-number){width:100%;min-width:0}
.axes :deep(.l-number button){display:none}
.axes :deep(input){min-width:0;padding-inline:2px}
.fields{grid-template-columns:minmax(0,1fr)}
</style>
