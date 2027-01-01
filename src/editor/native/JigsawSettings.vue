<script setup lang="ts">
import {computed} from 'vue';
import {LInput,LNumber,LPropertyGroup,LSelect} from 'lattice-ui';
import {t} from '../../../electron/i18n';
import {capability} from '../../../electron/platforms/bedrock/compatibility/bedrock';
import {context} from '../../../electron/platforms/bedrock/compatibility/target';
import {obj} from '../../../electron/platforms/bedrock/native/check';
import {labels} from '../world/labels';
import type {NativeEditor} from './editor';

const props=defineProps<{editor:NativeEditor}>();
const e=props.editor,l=computed(labels);
const root=computed(()=>e.data?.root??'minecraft:jigsaw');
const body=computed(()=>e.data?.body);
const version=computed(()=>e.state?.version);

const adaptations=['none','bury','beard_thin','beard_box','encapsulate'];
const projections=computed(()=>capability(context(e.target,e.data?.data?.format_version),'jigsaw.heightmap_none').allowed?
  ['none','world_surface','ocean_floor']:['world_surface','ocean_floor']);
const anchors=['absolute','above_bottom','below_top','from_sea'] as const;

const opts=(values:readonly string[],current?:unknown)=>{
  const list=typeof current==='string'&&current&&!values.includes(current)?[current,...values]:values;
  return list.map(value=>({value,label:value}));
};

const maxDepth=computed(()=>Number.isInteger(body.value?.max_depth)?body.value.max_depth:undefined);
const startJigsaw=computed(()=>typeof body.value?.start_jigsaw_name==='string'?body.value.start_jigsaw_name:'');

const distObj=computed(()=>obj(body.value?.max_distance_from_center)?body.value.max_distance_from_center:undefined);
const distNum=computed(()=>Number.isInteger(body.value?.max_distance_from_center)?body.value.max_distance_from_center:undefined);

const padObj=computed(()=>obj(body.value?.dimension_padding)?body.value.dimension_padding:undefined);
const padNum=computed(()=>Number.isInteger(body.value?.dimension_padding)?body.value.dimension_padding:undefined);

const heightNum=computed(()=>Number.isInteger(body.value?.start_height)?body.value.start_height as number:undefined);
const height=computed(()=>{
  const h=body.value?.start_height;
  if(!obj(h))return;
  if(h.type==='constant'&&obj(h.value)){
    const value=h.value,anchor=anchors.find(a=>Object.hasOwn(value,a));
    if(anchor&&Number.isInteger(h.value[anchor]))return {type:'constant' as const,anchor,value:h.value[anchor] as number};
  }
  if(h.type==='uniform'&&obj(h.min)&&obj(h.max)){
    const {min,max}=h;
    const a=anchors.find(k=>Object.hasOwn(min,k)),b=anchors.find(k=>Object.hasOwn(max,k));
    if(a&&a===b&&Number.isInteger(h.min[a])&&Number.isInteger(h.max[b]))
      return {type:'uniform' as const,anchor:a,min:h.min[a] as number,max:h.max[b] as number};
  }
});

function setField(key:string,value:unknown){
  if(!e.locked&&version.value!==undefined)e.edit([root.value,key],value,version.value);
}
function setNested(path:(string|number)[],value:unknown){
  if(!e.locked&&version.value!==undefined)e.edit([root.value,...path],value,version.value);
}
function setAnchor(nextAnchor:string){
  const h=height.value;
  if(!h||nextAnchor===h.anchor)return;
  if(h.type==='constant')setField('start_height',{type:'constant',value:{[nextAnchor]:h.value}});
  else setField('start_height',{type:'uniform',min:{[nextAnchor]:h.min},max:{[nextAnchor]:h.max}});
}
</script>
<template>
  <LPropertyGroup v-if="body" :label="l.jigsawParams" data-jigsaw-settings>
    <div v-if="maxDepth!==undefined" class="row">
      <span>{{ l.maxDepth }}</span>
      <LNumber data-jigsaw-depth :label="l.maxDepth" :model-value="maxDepth" :min="0" :max="20" :step="1" :precision="0"
        :disabled="e.locked" @update:model-value="setField('max_depth',$event)"/>
    </div>
    <div class="row">
      <span>{{ l.startJigsaw }}</span>
      <LInput data-jigsaw-start-name :label="l.startJigsaw" :model-value="startJigsaw" :disabled="e.locked"
        :placeholder="t('native.link.empty')" @change="setField('start_jigsaw_name',($event.target as HTMLInputElement).value.trim()||undefined)"/>
    </div>
    <template v-if="distObj">
      <div v-if="Number.isInteger(distObj.horizontal)" class="row">
        <span>{{ l.maxDistanceH }}</span>
        <LNumber data-jigsaw-dist-h :label="l.maxDistanceH" :model-value="distObj.horizontal" :min="1" :max="128" :step="1" :precision="0"
          :disabled="e.locked" @update:model-value="setNested(['max_distance_from_center','horizontal'],$event)"/>
      </div>
      <div v-if="Number.isInteger(distObj.vertical)" class="row">
        <span>{{ l.maxDistanceV }}</span>
        <LNumber data-jigsaw-dist-v :label="l.maxDistanceV" :model-value="distObj.vertical" :min="1" :max="2147483647" :step="1" :precision="0"
          :disabled="e.locked" @update:model-value="setNested(['max_distance_from_center','vertical'],$event)"/>
      </div>
    </template>
    <div v-else-if="distNum!==undefined" class="row">
      <span>{{ l.maxDistance }}</span>
      <LNumber data-jigsaw-dist :label="l.maxDistance" :model-value="distNum" :min="1" :max="128" :step="1" :precision="0"
        :disabled="e.locked" @update:model-value="setField('max_distance_from_center',$event)"/>
    </div>
    <div v-if="body.terrain_adaptation!==undefined" class="row">
      <span>{{ l.terrainAdapt }}</span>
      <LSelect data-jigsaw-terrain :label="l.terrainAdapt" :model-value="String(body.terrain_adaptation)"
        :options="opts(adaptations,body.terrain_adaptation)" :disabled="e.locked" @update:model-value="setField('terrain_adaptation',$event)"/>
    </div>
    <div v-if="body.heightmap_projection!==undefined" class="row">
      <span>{{ l.heightProj }}</span>
      <LSelect data-jigsaw-projection :label="l.heightProj" :model-value="String(body.heightmap_projection)"
        :options="opts(projections,body.heightmap_projection)" :disabled="e.locked" @update:model-value="setField('heightmap_projection',$event)"/>
    </div>
    <template v-if="padObj">
      <div v-if="Number.isInteger(padObj.top)" class="row">
        <span>{{ l.dimPadTop }}</span>
        <LNumber :label="l.dimPadTop" :model-value="padObj.top" :min="0" :max="4096" :step="1" :precision="0"
          :disabled="e.locked" @update:model-value="setNested(['dimension_padding','top'],$event)"/>
      </div>
      <div v-if="Number.isInteger(padObj.bottom)" class="row">
        <span>{{ l.dimPadBottom }}</span>
        <LNumber :label="l.dimPadBottom" :model-value="padObj.bottom" :min="0" :max="4096" :step="1" :precision="0"
          :disabled="e.locked" @update:model-value="setNested(['dimension_padding','bottom'],$event)"/>
      </div>
    </template>
    <div v-else-if="padNum!==undefined" class="row">
      <span>{{ l.dimPadding }}</span>
      <LNumber :label="l.dimPadding" :model-value="padNum" :min="0" :max="4096" :step="1" :precision="0"
        :disabled="e.locked" @update:model-value="setField('dimension_padding',$event)"/>
    </div>
    <div v-if="heightNum!==undefined" class="row">
      <span>{{ l.startHeight }}</span>
      <LNumber data-jigsaw-height :label="l.startHeight" :model-value="heightNum" :min="-32768" :max="32767" :step="1" :precision="0"
        :disabled="e.locked" @update:model-value="setField('start_height',$event)"/>
    </div>
    <template v-else-if="height">
      <div class="row">
        <span>{{ l.heightAnchor }}</span>
        <LSelect :label="l.heightAnchor" :model-value="height.anchor" :options="opts(anchors)" :disabled="e.locked"
          @update:model-value="setAnchor"/>
      </div>
      <div v-if="height.type==='constant'" class="row">
        <span>{{ l.startHeight }}</span>
        <LNumber data-jigsaw-height :label="l.startHeight" :model-value="height.value" :min="-32768" :max="32767" :step="1" :precision="0"
          :disabled="e.locked" @update:model-value="setNested(['start_height','value',height.anchor],$event)"/>
      </div>
      <template v-else>
        <div class="row">
          <span>{{ l.heightMin }}</span>
          <LNumber :label="l.heightMin" :model-value="height.min" :min="-32768" :max="32767" :step="1" :precision="0"
            :disabled="e.locked" @update:model-value="setNested(['start_height','min',height.anchor],$event)"/>
        </div>
        <div class="row">
          <span>{{ l.heightMax }}</span>
          <LNumber :label="l.heightMax" :model-value="height.max" :min="-32768" :max="32767" :step="1" :precision="0"
            :disabled="e.locked" @update:model-value="setNested(['start_height','max',height.anchor],$event)"/>
        </div>
      </template>
    </template>
  </LPropertyGroup>
</template>
<style scoped>
.row{display:grid;grid-template-columns:var(--l-property-label-width,84px) minmax(0,1fr);align-items:center;gap:8px;font-size:12px}
.row>span{color:var(--l-text-2);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.row>:last-child{min-width:0;width:100%;max-width:none}
</style>
