<script setup lang="ts">
import {computed} from 'vue';
import {LNumber,LPropertyGroup,LPropertyRow} from 'lattice-ui';
import {t} from '../../../electron/i18n';
import {structureIndex,type StructureView} from '../../../electron/platforms/bedrock/native/structureView';
import {directions,type Direction} from '../../../electron/platforms/bedrock/native/structureLayout';
import {resourceDecision} from '../../../electron/platforms/bedrock/compatibility/resources';
import type {Vec} from '../../../electron/platforms/bedrock/world/types';
import {labels} from '../world/labels';
import JointPreview from './JointPreview.vue';
import type {Tiles} from '../world/tiles';
import {horizontalFace} from '../../../electron/platforms/bedrock/native/jointPreview';
import ResourceField from '../resources/ResourceField.vue';
import NativeValue from './NativeValue.vue';
import StorageEditor from './StorageEditor.vue';
import {canStore} from '../../../electron/platforms/bedrock/native/containers';
import ConnectorInspector from './ConnectorInspector.vue';
import {useNativePicker} from './resources';
import type {NativeEditor} from './editor';
const props=defineProps<{editor:NativeEditor;view:StructureView;point?:Vec;actor?:number;tiles?:Tiles}>();
defineEmits<{open:[path:string]}>();
const e=props.editor,l=computed(labels),pick=useNativePicker();
const selected=computed(()=>props.point?structureIndex(props.view.size,...props.point):-1);
const connector=computed(()=>props.view.connectors.findIndex(c=>c.index===selected.value));
const link=computed(()=>props.view.connectors[connector.value]);
const portFields={name:'native.connectorName',target:'native.connectorTarget',target_pool:'native.connectorPool',final_state:'native.connectorFinal'} as const;
const facing=computed(()=>{
  const block=props.view.palette[props.view.layers?.[0]?.[selected.value]??-1];
  const face=block?.states.facing_direction;
  const direction=(Object.keys(directions) as Direction[]).find(d=>directions[d]===face);
  return direction?t(`native.${direction}`):face??'—';
});
const jigsaw=computed(()=>resourceDecision(e.target,'jigsaw').allowed);
const container=computed(()=>props.view.blockEntities?.findIndex(b=>b.index===selected.value)??-1);
const record=computed(()=>props.view.blockEntities?.[container.value]);
const entity=computed(()=>props.actor===undefined?undefined:props.view.actors?.[props.actor]);
const types=computed(()=>pick(e.catalog,'entity'));
function number(field:'position'|'rotation',k:number,n:number){
  const actor=entity.value;
  if(!actor?.[field]||props.actor===undefined||!Number.isFinite(n))return;
  const value=Math.fround(field==='position'?n+props.view.origin[k]:n);
  if(field==='position'&&(value<props.view.origin[k]||value>=props.view.origin[k]+props.view.size[k]))return;
  e.edit(['actors',props.actor,field,k],value,e.state?.version);
}
</script>
<template>
  <LPropertyGroup v-if="entity&&actor!==undefined" data-actor-editor :label="t('kind.entity')+' #'+(actor+1)">
    <code>{{ entity.identifier??l.unknown }}</code>
    <ResourceField v-if="entity.simple" :label="t('kind.entity')" :provider="types.provider" :disabled="e.locked"
      :model-value="entity.identifier??null" @update:model-value="$event&&types.exact($event)&&e.edit(['actors',actor!,'identifier'],$event,e.state?.version)"/>
    <template v-if="entity.position">
      <LPropertyRow v-for="(v,i) in entity.position" :key="i" :label="'XYZ'[i]">
        <LNumber :data-position="i" :label="'XYZ'[i]" :model-value="v-view.origin[i]" :step=".25" :precision="3" :disabled="e.locked"
          :min="0" :max="view.size[i]-.001" @update:model-value="number('position',i,$event)"/>
      </LPropertyRow>
    </template>
    <LPropertyRow v-for="(v,i) in entity.rotation" :key="'r'+i" :label="i?'Pitch':'Yaw'">
      <LNumber :data-rotation="i" :label="l.rotation" :model-value="v" :step="5" :precision="2" :disabled="e.locked"
        :min="i?-90:-360" :max="i?90:360" @update:model-value="number('rotation',i,$event)"/>
    </LPropertyRow>
    <LPropertyRow v-if="entity.customName!==undefined" :label="l.customName">
      <NativeValue :editor="e" :value="entity.customName" :path="['actors',actor,'customName']"/>
    </LPropertyRow>
  </LPropertyGroup>
  <div v-if="point&&!record&&canStore(view,selected)" class="storage-tools">
    <StorageEditor :key="selected" :editor="e" :view="view" :index="selected"/>
  </div>
  <LPropertyGroup v-if="record" data-block-entity :label="record.id">
    <StorageEditor v-if="record.container" :key="selected" :editor="e" :view="view" :index="selected"/>
    <LPropertyRow v-else-if="record.items!==undefined" :label="l.contents"><code>{{ record.items }}</code></LPropertyRow>
    <LPropertyRow v-if="record.customName!==undefined" :label="l.customName">
      <NativeValue :editor="e" :value="record.customName" :path="['blockEntities',container,'customName']"
        :readonly="!['Chest','Barrel','ShulkerBox'].includes(record.id)"/>
    </LPropertyRow>
    <LPropertyRow v-if="record.loot!==undefined&&!record.container" :label="t('kind.loot')">
      <NativeValue :editor="e" :value="view.loot[record.loot]" :path="['loot',record.loot]"/>
    </LPropertyRow>
  </LPropertyGroup>
  <div v-if="point&&(link||view.layout&&jigsaw&&!record)" class="connector-tools">
    <strong v-if="link&&(!view.layout||!jigsaw)">{{ t('native.connectors') }} ({{ facing }})</strong>
    <ConnectorInspector v-if="view.layout&&jigsaw" :key="selected" :editor="e" :view="view" :point="point" :index="selected" :connector="connector" @open="$emit('open',$event)"/>
    <template v-if="link">
      <JointPreview v-if="jigsaw&&horizontalFace(view,selected)>=0" :key="selected" :editor="e" :view="view" :link="link" :tiles="tiles" @open="$emit('open',$event)"/>
      <template v-for="(label,k) in portFields" :key="k">
        <LPropertyRow v-if="(!view.layout||!jigsaw)&&link[k]!==undefined" :label="t(label)" :title="k">
          <NativeValue v-if="!view.layout&&jigsaw" :editor="e" :value="link[k]" :path="['connectors',connector,k]"/>
          <code v-else>{{ link[k]||'—' }}</code>
        </LPropertyRow>
      </template>
    </template>
  </div>
</template>
<style scoped>
.connector-tools{display:grid;gap:6px;min-width:0;font-size:12px}
.storage-tools,.connector-tools{padding:4px 8px 10px}
.connector-tools code{overflow-wrap:anywhere;white-space:normal}
</style>
