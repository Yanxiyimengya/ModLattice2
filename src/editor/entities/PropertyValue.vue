<script setup lang="ts">
import {computed} from 'vue';
import {LNumber,LSelect,LSwitch,LInput} from 'lattice-ui';
import {stepOf} from '../../../electron/platforms/bedrock/discovery/fieldInfo';
import {matchesType,valid,type Property} from '../../../electron/platforms/bedrock/discovery/properties';
import {inventory,title,words} from '../../../electron/platforms/bedrock/discovery/native';
import {useNativePicker} from '../native/resources';
import ResourceField from '../resources/ResourceField.vue';
import ItemReference from '../ItemReference.vue';
import {options,input} from './editor';
import type {FieldHost} from './fieldHost';

const props=defineProps<{host:FieldHost;spec:Property;value:unknown;name:string;label:string;tip:string}>();
const emit=defineEmits<{change:[v:unknown]}>();
const pick=useNativePicker();
const provider=computed(()=>{
  const kind=props.spec.hint??props.spec.type;
  return ['entity','block','loot','terrain','biome'].includes(kind)?pick(props.host.catalog,kind as 'entity'):undefined;
});
const choices=computed(()=>{
  const kind=props.spec.type,e=props.host.editor;
  const keys=kind==='event'?Object.keys(e?.data.events??{}):kind==='group'?Object.keys(e?.data.groups??{}):
    kind==='property'?Object.keys(e?.data.properties??{}):props.spec.values;
  if(props.spec.hint==='geometry')return options([...new Set([String(props.value??'minecraft:geometry.full_block'),'minecraft:geometry.full_block',
    'minecraft:geometry.cross',...props.host.catalog.objects.filter(x=>x.kind==='model'&&x.id).map(x=>x.id!)])]);
  if(kind==='component')return Object.keys(inventory.entity).map(id=>({label:title('entity',id),value:'minecraft:'+id}));
  if(!keys)return;
  return options([...new Set([...(typeof props.value==='string'?[props.value]:['']),...keys])]);
});
const minimum=computed(()=>props.spec.sentinel??props.spec.min??(props.spec.gt!==undefined?props.spec.gt+(props.spec.type==='integer'?1:.000001):-2147483648));
const maximum=computed(()=>props.spec.max??(props.spec.lt!==undefined?props.spec.lt-(props.spec.type==='integer'?1:.000001):2147483647));
function update(v:unknown){
  if(!props.host.locked&&valid(props.spec,v))emit('change',v);
}
</script>
<template>
  <div class="property-value" :data-field="name" :title="tip">
    <small v-if="value!==undefined&&!matchesType(spec,value)">{{ words('mixed') }}</small>
    <ItemReference v-else-if="spec.type==='item'" kind="stack" :label="label" :value="typeof value==='string'?value:null"
      :resources="host.catalog.objects" :target="host.ctx" :disabled="host.locked" :removable="false" @change="update"/>
    <ResourceField v-else-if="provider" :provider="provider.provider" :label="label" :model-value="typeof value==='string'?value:null"
      :disabled="host.locked" @update:model-value="update"/>
    <LSelect v-else-if="choices" :label="label" :options="choices" :disabled="host.locked" :model-value="String(value??'')" @update:model-value="update"/>
    <LSwitch v-else-if="spec.type==='boolean'" hide-label :label="label" :disabled="host.locked" :model-value="!!value" @update:model-value="update"/>
    <LNumber v-else-if="spec.type==='integer'||spec.type==='number'" :label="label" :model-value="Number(value)"
      :disabled="host.locked" :min="minimum" :max="maximum" :precision="spec.type==='integer'?0:undefined" :step="stepOf(spec,name)" @update:model-value="update"/>
    <LInput v-else-if="spec.type==='string'" :label="label" :model-value="String(value??'')" :disabled="host.locked" @change="update(input($event))"/>
    <small v-else>{{ words('mixed') }}</small>
  </div>
</template>
<style scoped>
.property-value{min-width:0;max-width:100%}.property-value>:deep(*){max-width:100%}
</style>
