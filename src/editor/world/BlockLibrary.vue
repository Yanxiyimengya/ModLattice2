<script setup lang="ts">
import {computed,ref,watch} from 'vue';
import {LButton,LInput,LSegmentedControl} from 'lattice-ui';
import {storageId,storageTypes} from '../../../electron/platforms/bedrock/native/containers';
import {makeProvider,select} from '../resources/selection';
import ResourceGrid from '../resources/ResourceGrid.vue';
import BlockIcon from './BlockIcon.vue';
import type {Tiles} from './tiles';
import {blockAliases,blockName} from '../../../electron/platforms/bedrock/compatibility/blockNames';
import type {TargetLike} from '../../../electron/platforms/bedrock/compatibility/target';
import {locale,t} from '../../../electron/i18n';
import {labels} from './labels';
import {useLoot} from '../loot/editor';
const props=defineProps<{target?:TargetLike;material:string;tiles?:Tiles;names:string[];addons:Set<string>;embedded:boolean}>();
defineEmits<{pick:[name:string];folder:[]}>();
const mode=defineModel<'recent'|'all'|'addons'>('mode',{required:true});
const query=defineModel<string>('query',{required:true});
const inventory=useLoot(),l=computed(labels);
const tabs=computed(()=>[
  {value:'recent',label:l.value.quick},{value:'all',label:l.value.library},
  ...(props.addons.size?[{value:'addons',label:l.value.addons}]:[]),
]);
function aliases(id:string){
  if(id==='minecraft:lava'||id==='minecraft:water')return [l.value.liquids.split('|')[Number(id==='minecraft:lava')]];
  if(id==='minecraft:jigsaw')return [t('native.connectors'),t('kind.jigsaw'),l.value.connectorAlias];
  const type=storageId(id);
  if(!type)return [];
  const index=type==='ShulkerBox'?3:storageTypes.findIndex(k=>'minecraft:'+k===id);
  const label=l.value.storageTypes.split('|')[index];
  const keys=[l.value.storage,label??'',id.slice(10).replaceAll('_',' ')];
  if(index>=0&&index<2)keys.push(l.value.chestNames.split('|')[index]);
  if(index===3){
    const colors='undyed white orange magenta light_blue yellow lime pink gray light_gray cyan purple blue brown green red black'.split(' ');
    const color=colors.indexOf(id.slice(10,-12));
    if(color>=0)keys.push(l.value.dyes.split('|')[color]+label);
  }
  return keys;
}
function display(id:string){
  const name=props.target&&blockName(props.target,id);
  return name?(locale()==='zh-CN'?name.zh:name.en):inventory.resource(id)?.label??id;
}
const palette=computed(()=>makeProvider(props.names.map(id=>{
  const terms=props.target&&id.startsWith('minecraft:')?blockAliases(props.target,id):undefined;
  return {id,kind:'block',type:'block',origin:props.addons.has(id)?'project' as const:'vanilla' as const,
    name:display(id),keywords:inventory.resource(id)?.searchNames,tags:terms?.tags,aliases:[...aliases(id),...terms?.aliases??[]]};
})));
const filtered=computed(()=>query.value ? select(palette.value.rows,{},query.value.includes(':')?query.value:query.value.replaceAll('_',' ')) : palette.value.rows);
const grid=ref<{reset:()=>void;focusFirst:()=>void}>();
watch([query,mode],()=>grid.value?.reset());
</script>
<template>
  <div class="chosen" :aria-busy="!tiles?.icons[material]"><BlockIcon :name="material" :tiles="tiles"/>
    <div><strong>{{ display(material) }}</strong><code :title="material">{{ material.replace(/^minecraft:/,'') }}</code></div>
    <LButton data-world-choose-textures variant="subtle" icon="folder" icon-only :label="l.textures" :title="l.textures" @click="$emit('folder')"/>
  </div>
  <LSegmentedControl v-model="mode" data-world-library :label="l.materials" :options="tabs"/>
  <LInput v-model="query" :label="l.search" :placeholder="l.search" icon="search" type="search"
    @keydown.down="!$event.isComposing && grid?.focusFirst()"/>
  <ResourceGrid layout="square" ref="grid" class="materials" :entries="filtered" :pending="material" :size="embedded?37:43"
    :label="row=>row.name+' / '+row.id" :tile-attrs="row=>({'data-material':row.id,'data-ws-action':''})"
    @choose="palette.exact($event.id) && $emit('pick',$event.id)">
    <template #default="{row}"><BlockIcon :name="row.id" :tiles="tiles"/></template>
  </ResourceGrid>
</template>
<style scoped>
.chosen strong,.chosen code{display:block;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.chosen strong{font-size:12px;font-weight:550}
</style>
