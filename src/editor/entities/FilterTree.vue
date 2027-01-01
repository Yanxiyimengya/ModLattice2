<script setup lang="ts">
import {read as field,array,record,text as asText} from '../../../electron/serialization/values';
import {computed} from 'vue';
import {LButton,LSelect,LMenu} from 'lattice-ui';
import {object} from '../../../electron/platforms/bedrock/bedrock';
import {family,combinations,type Path} from '../../../electron/platforms/bedrock/entities/schema';
import {batch,combine,append,put} from '../../../electron/platforms/bedrock/entities/edit';
import {label,options,type EntityEditor} from './editor';
import NativePicker from './NativePicker.vue';
import ItemReference from '../ItemReference.vue';
import {testSeed,equipmentSlots,testDomain} from '../../../electron/platforms/bedrock/discovery/actions';
import {tests as specs,title} from '../../../electron/platforms/bedrock/discovery/native';
import Scalar from './Scalar.vue';
import ChoiceInput from './ChoiceInput.vue';
import BiomeCondition from '../native/BiomeCondition.vue';
const {editor:e,path,value,subject='self',depth=0}=defineProps<{
  editor:EntityEditor;path:Path;value:unknown;subject?:string;depth?:number;expanded?:boolean
}>();
const mode=computed(()=>combinations.find(k=>Array.isArray(field(value,k))));
const children=computed<unknown[]|undefined>(()=>mode.value?array(field(value,mode.value)):Array.isArray(value)?value:undefined);
const childPath=computed(()=>mode.value?[...path,mode.value]:path);
const modes=combinations.map(value=>({value,label:label(value)}));
const available=computed(()=>[
  {id:'leaf',label:label('leaf')},...modes.map(o=>({id:o.value,label:label('nest')+' / '+o.label})),
  ...Object.keys(e.data.properties).map(k=>({id:'p/'+k,label:k}))
]);
function add(key:string){
  const id=key.slice(2),p=record(e.data.properties[id]);
  const basic=subject==='biome'?{test:'has_biome_tag',value:'plains'}:family('player',subject);
  const row=key.startsWith('p/')&&typeof p.type==='string'?{test:p.type+'_property',domain:id,subject:'self',operator:'==',value:p.type==='enum'?field(p,'values',0):p.type==='bool'?false:typeof p.default==='number'?p.default:0}
    :key==='leaf'?basic:{[key]:[basic]};
  if(value===undefined)e.set(path,row);
  else if(children.value)e.edit(append(childPath.value,row));
  else e.edit(batch(combine(path,'all_of'),append([...path,'all_of'],row)));
}
function remove(){
  let at=path;
  // Unwrap empty, plain combinations only. Preserve any sibling extensions.
  while(typeof at.at(-1)==='number'){
    const json=e.linked?.json??e.source;
    const parent=at.slice(0,-1), read=(p:Path)=>field(json,...p);
    if(array(read(parent)).length!==1)break;
    if(!combinations.some(k=>k===parent.at(-1))){at=parent;break;}
    const container=parent.slice(0,-1);
    if(Object.keys(read(container)??{}).length!==1)break;
    at=container;
  }
  e.set(at,undefined);
}
const subjects=['self','other','damager','target','player','parent','owner'];
const seed=(id:string)=>id==='has_property'&&subject!=='biome'?Object.keys(e.data.properties)[0]:testSeed(id,e.ctx.version,subject==='biome');
const selectable=(id:string)=>seed(id)!==undefined;
function changeTest(id:string){
  if(!object(value)||id===value.test)return;
  const next=seed(id);
  if(next===undefined||!['boolean','number','string','undefined'].includes(typeof value.value))return;
  const changes=[put([...path,'test'],id),put([...path,'value'],next)];
  const domain=testDomain(id);
  if(domain!==undefined||Object.hasOwn(value,'domain'))changes.push(put([...path,'domain'],domain));
  if(typeof value.operator==='string'&&value.operator&&!['==','!=','equals','not'].includes(value.operator))changes.push(put([...path,'operator'],'=='));
  e.edit(batch(...changes));
}
</script>
<template>
  <section class="mob-filter" :class="{expanded}" :data-depth="depth">
    <div class="mob-line">
      <LSelect v-if="mode" :label="label('filters')" :model-value="mode" :options="modes" @update:model-value="e.edit(combine(path,$event))"/>
      <strong v-else>{{ label(depth?'condition':'filters') }}</strong>
      <LButton v-if="!depth&&!expanded" data-filter-expand icon="arrowUpRight" icon-only variant="subtle"
        :label="label('viewFilter')" :title="label('viewFilter')" @click="e.filter={path,subject}"/>
      <LMenu :label="label('newCondition')" :items="available" @select="add">
        <template #trigger="{toggle}"><LButton data-filter-add variant="subtle" icon="plus" icon-only :label="label('newCondition')" :title="label('newCondition')" @click="toggle"/></template>
      </LMenu>
      <LButton v-if="value!==undefined" icon="close" icon-only variant="subtle" :label="label('remove')" @click="remove"/>
    </div>
    <template v-if="children && depth<12">
      <FilterTree v-for="(row,i) in children" :key="i" :editor="e" :path="[...childPath,i]" :value="row" :subject="subject" :depth="depth+1" :expanded="expanded"/>
    </template>
    <template v-else-if="object(value)&&typeof value.test==='string'">
      <div class="mob-line"><NativePicker kind="filter" :available="selectable" @choose="changeTest"/><small>{{ title('filter',value.test) }}</small></div>
      <div class="filter-test">
        <ChoiceInput data-filter-test :value="value.test" :label="label('test')" :items="['is_family','has_tag','is_daytime','in_water','has_target','on_ground','has_component','is_biome','has_biome_tag'].filter(selectable)" @change="changeTest"/>
        <ChoiceInput v-if="subject!=='biome'||value.subject" :value="asText(value.subject)??'self'" :label="label('subject')" :items="subjects" @change="e.set([...path,'subject'],$event)"/>
      </div>
      <LSelect v-if="testDomain(value.test)==='any'" :label="label('domain')" :model-value="String(value.domain??'any')"
        :options="options(typeof value.domain==='number'?[String(value.domain),...equipmentSlots]:equipmentSlots)"
        @update:model-value="equipmentSlots.includes($event)&&e.set([...path,'domain'],$event)"/>
      <ChoiceInput v-else-if="value.test==='is_game_rule'" :label="label('domain')" :value="asText(value.domain)??''"
        :items="['domobspawning','dodaylightcycle','mobgriefing','keepinventory']" @change="e.set([...path,'domain'],$event)"/>
      <ChoiceInput v-else-if="value.domain!==undefined||value.test.endsWith('_property')" data-filter-domain :label="label('domain')" :value="asText(value.domain)??''" :items="Object.keys(e.data.properties)" @change="e.set([...path,'domain'],$event)"/>
      <div class="mob-line filter-value">
        <LSelect :label="label('operator')" :model-value="asText(value.operator)??'=='" :options="options([...new Set([asText(value.operator)??'==','==','!=','<','>','<=','>='])])" @update:model-value="e.set([...path,'operator'],$event)"/>
        <BiomeCondition v-if="['has_biome_tag','is_biome'].includes(value.test) && typeof value.value==='string'"
          data-filter-value :catalog="e.catalog" :value="value.value" :type="value.test==='is_biome'?'biomeType':'biomeTag'" :locked="e.locked"
          @change="e.set([...path,'value'],$event)"/>
        <ItemReference v-else-if="['has_equipment','has_damaged_equipment'].includes(value.test)" kind="stack" :label="title('filter',value.test)"
          :value="asText(value.value)??null" :resources="e.catalog.objects" :target="e.ctx" :disabled="e.locked" :removable="false" @change="e.set([...path,'value'],$event)"/>
        <Scalar v-else data-filter-value :value="value.value" :choices="value.test==='has_property'?Object.keys(e.data.properties):specs[value.test]?.values" :integer="specs[value.test]?.type==='Integer'" :flexible="!specs[value.test]?.type" @change="e.set([...path,'value'],$event)"/>
      </div>
    </template>
    <small v-else-if="value!==undefined">{{ label('readonly') }}</small>
  </section>
</template>
<style scoped>
.mob-filter { display:grid; grid-template-columns:minmax(0,1fr); gap:5px; border-left:2px solid var(--l-accent-soft); padding:4px 0 4px 6px; min-width:0; }
.mob-filter.expanded { min-width:185px; }
.mob-filter.expanded>.filter-test { grid-template-columns:repeat(2,minmax(0,1fr)); }
@container mob (width > 585px) {
  .mob-filter.expanded:has(>.filter-test) { display:flex;align-items:center; }
  .expanded>.filter-test,.expanded>.filter-value { flex:2; min-width:0; }
  .expanded>.l-field { flex:1; min-width:0; }
}
.mob-filter .mob-filter { border-color:var(--l-line-strong); }
.mob-filter .mob-filter:nth-of-type(even){ border-color:var(--l-accent); }
.mob-filter strong { font-size:12px; font-weight:500; color:var(--l-text-2); }
.filter-test { display:grid; grid-template-columns:repeat(auto-fit,minmax(min(125px,100%),1fr));gap:5px; }
.mob-filter .filter-value>:first-child { flex:0 0 61px; }
.filter-value>:last-child { flex:1;min-width:0; }
</style>
