<script setup lang="ts">
import {read,array,record,text as asText,finite} from '../../../electron/serialization/values';
import {computed,ref} from 'vue';
import {LButton,LInput,LSelect,LNumber,LPropertyRow,LMenu} from 'lattice-ui';
import {object} from '../../../electron/platforms/bedrock/bedrock';
import {append,changeName,removeAt,move} from '../../../electron/platforms/bedrock/entities/edit';
import {input,label,options,type EntityEditor} from './editor';
import NativePicker from './NativePicker.vue';
import {title} from '../../../electron/platforms/bedrock/discovery/native';
import FilterTree from './FilterTree.vue';
import Scalar from './Scalar.vue';
const {editor:e}=defineProps<{editor:EntityEditor}>();
const at=computed(()=>e.action.path),node=computed(()=>e.action.value);
// Vanilla silverfish uses a map of existing group names to empty objects.
function mappedGroups(op:string){
  const v=node.value[op];
  if(op!=='remove'||!object(v)||Object.hasOwn(v,'component_groups'))return [];
  return Object.keys(v).filter(k=>Object.hasOwn(e.data.groups,k)&&object(v[k])&&!Array.isArray(v[k])&&!Object.keys(v[k]).length);
}
const groupOptions=computed(()=>options(Object.keys(e.data.groups)));
const propertyItems=computed(()=>Object.keys(e.data.properties).filter(id=>!Object.hasOwn(node.value.set_property??{},id)).map(id=>({id,label:id})));
const groups=(op:string)=>array(read(node.value,op,'component_groups'));
const command=computed(()=>read(node.value,'queue_command','command'));
const choices=(key:string|number)=>{
  const value=read(e.data.properties,key,'values');
  return Array.isArray(value)?array(value).filter(v=>typeof v==='string'):undefined;
};
const response=ref('');
const candidates=computed(()=>{
  const k=response.value;
  if(mappedGroups(k).length)return [];
  if(k==='add'||k==='remove')return Object.keys(e.data.groups).filter(g=>!groups(k).includes(g));
  if(k==='trigger')return Object.keys(e.data.events).filter(id=>id!==e.event);
  return propertyItems.value.map(p=>p.id);
});
function chooseResponse(k:string){
  if(k==='randomize'||k==='sequence')return add(k);
  response.value=k;
}
function commit(id:string){
  if(!id)return;
  const k=response.value;
  if(k==='trigger')setTrigger(id);
  else if(k==='set_property')e.set([...at.value,k,id],read(e.data.properties,id,'default'));
  else selectGroup(k,id);
  response.value='';
}
function queuePart(event:Event,index?:number){
  const text=input(event).trim();
  if(!text||text.startsWith('/'))return;
  const p=[...at.value,'queue_command','command'];
  if(index===undefined)e.edit(append(p,text));
  else e.set([...p,index],text);
}
function queue(event:Event){
  const text=input(event).trim();
  if(text&&!text.startsWith('/')){e.set([...at.value,'queue_command','command'],text);response.value='';}
}
function add(key:string){
  const value=key==='randomize'?{weight:1}:{};
  if(e.edit(append([...at.value,key],value))){
    const path=JSON.stringify([...at.value,key,array(node.value[key]).length-1]);
    e.branch=e.actionTree.findIndex(a=>JSON.stringify(a.path)===path);
  }
}
const parent=computed(()=>at.value.slice(0,-1));
function shift(by:-1|1){
  const dest=JSON.stringify([...parent.value,e.action.index+by]);
  if(e.edit(move(parent.value,e.action.index,by)))e.branch=e.actionTree.findIndex(a=>JSON.stringify(a.path)===dest);
}
function remove(){if(e.edit(removeAt(parent.value,e.action.index)))e.branch=0;}
function selectGroup(op:string,value:string){
  if(value&&!groups(op).includes(value))e.edit(append([...at.value,op,'component_groups'],value));
}
function removeGroup(op:string,i:number){
  const target=record(node.value[op]);
  if(array(target.component_groups).length===1&&Object.keys(target).length===1)e.set([...at.value,op],undefined);
  else e.edit(removeAt([...at.value,op,'component_groups'],i));
}
function setTrigger(id:string){
  if(object(node.value.trigger))e.set([...at.value,'trigger','event'],id||undefined);
  else e.set([...at.value,'trigger'],id||undefined);
}
</script>
<template>
  <div class="mob-line">
    <strong>{{ label(e.action.sequence||'actions') }}</strong>
    <template v-if="e.action.depth">
      <LButton variant="subtle" icon="chevronDown" class="mob-up" icon-only :label="label('up')" :disabled="!e.action.index" @click="shift(-1)"/>
      <LButton variant="subtle" icon="chevronDown" icon-only :label="label('down')" :disabled="!e.actionTree.some(a=>JSON.stringify(a.path)===JSON.stringify([...parent,e.action.index+1]))" @click="shift(1)"/>
      <LButton variant="subtle" icon="trash" icon-only :label="label('remove')" @click="remove"/>
    </template>
  </div>
  <LPropertyRow v-if="e.action.sequence==='randomize'" :label="label('weight')">
    <LNumber :min="0" :max="1e7" :step=".5" :label="label('weight')" :model-value="finite(node.weight)??1" @update:model-value="e.set([...at,'weight'],$event)"/>
  </LPropertyRow>
  <div class="mob-line">
    <LButton v-for="kind in ['sequence','randomize']" :key="kind" variant="subtle" icon="plus" :data-branch="kind" @click="add(kind)">{{ label(kind) }}</LButton>
  </div>
  <NativePicker kind="event" :available="id=>id!=='queue_command'||!node.queue_command" @choose="chooseResponse"/>
  <div v-if="response" class="mob-line">
    <LInput v-if="response==='queue_command'" :label="title('event',response)" :model-value="''" @change="queue"/>
    <LSelect v-else :label="title('event',response)" :options="options(['',...candidates])" :model-value="''" @update:model-value="commit"/>
    <LButton icon="close" icon-only variant="subtle" :label="label('remove')" @click="response=''"/>
  </div>
  <LPropertyRow v-if="node.queue_command" :label="title('event','queue_command')">
    <LInput v-if="typeof command==='string'" :label="title('event','queue_command')" :model-value="command" @change="queue"/>
    <template v-else-if="Array.isArray(command)">
      <div v-for="(line,i) in command" :key="i" class="mob-line">
        <LInput v-if="typeof line==='string'" :label="title('event','queue_command')" :model-value="line" @change="queuePart($event,Number(i))"/>
        <small v-else>{{ label('readonly') }}</small>
        <LButton v-if="command.length>1" icon="close" icon-only variant="subtle" :label="label('remove')"
          @click="e.edit(removeAt([...at,'queue_command','command'],Number(i)))"/>
      </div>
      <LInput :label="title('event','queue_command')" :model-value="''" @change="queuePart($event)"/>
    </template>
    <small v-else>{{ label('readonly') }}</small>
    <template #actions><LButton icon="close" icon-only variant="subtle" :label="label('remove')" @click="e.set([...at,'queue_command'],undefined)"/></template>
  </LPropertyRow>
  <FilterTree :editor="e" :value="node.filters" :path="[...at,'filters']"/>
  <template v-for="op in ['add','remove']" :key="op">
    <template v-if="mappedGroups(op).length">
      <LPropertyRow v-for="key in mappedGroups(op)" :key="key" :label="label('groupRemove')">
        <LSelect :label="label(op)" :model-value="key"
          :options="groupOptions.filter(o=>o.value===key||!Object.hasOwn(record(node[op]),o.value))"
          @update:model-value="e.edit(changeName([...at,op,key],$event))"/>
        <template #actions><LButton icon="close" icon-only variant="subtle" :label="label('remove')" @click="e.set([...at,op,key],undefined)"/></template>
      </LPropertyRow>
    </template>
    <LPropertyRow v-else :label="label(op==='add'?'groupAdd':'groupRemove')">
      <LSelect :data-group-action="op" :label="label(op)" :model-value="''" :disabled="!groupOptions.length"
        :options="[{value:'',label:'＋'},...groupOptions.filter(o=>!groups(op).includes(o.value))]" @update:model-value="selectGroup(op,$event)"/>
    </LPropertyRow>
    <div v-for="(g,i) in groups(op)" :key="i" class="mob-line">
      <code>{{ (op==='add'?'+ ':'− ')+g }}</code>
      <LButton variant="subtle" icon="close" icon-only :label="label('remove')" @click="removeGroup(op,Number(i))"/>
    </div>
  </template>
  <div class="mob-line">
    <strong>{{ label('assign') }}</strong>
    <LMenu :items="propertyItems" :label="label('assign')" @select="id=>e.set([...at,'set_property',id],read(e.data.properties,id,'default'))">
      <template #trigger="{toggle}"><LButton data-property-add icon="plus" variant="subtle" icon-only :label="label('assign')" :disabled="!propertyItems.length" @click="toggle"/></template>
    </LMenu>
  </div>
  <div v-for="(v,k) in node.set_property" :key="k" class="mob-record">
    <div class="mob-line">
      <code>{{ k }}</code>
      <LButton variant="subtle" icon="close" icon-only :label="label('remove')" @click="e.set(Object.keys(record(node.set_property)).length===1?[...at,'set_property']:[...at,'set_property',String(k)],undefined)"/>
    </div>
    <Scalar data-assignment :value="v" :choices="choices(k)" flexible @change="e.set([...at,'set_property',String(k)],$event)"/>
  </div>
  <LPropertyRow :label="label('trigger')">
    <LSelect data-trigger-event :options="options(['',...Object.keys(e.data.events).filter(k=>k!==e.event)])"
      :model-value="asText(read(node,'trigger','event'))??asText(node.trigger)??''" :label="label('trigger')" @update:model-value="setTrigger"/>
  </LPropertyRow>
  <LInput v-if="object(node.trigger)" :model-value="asText(node.trigger.target)??'self'" :label="label('target')" @change="e.set([...at,'trigger','target'],input($event))"/>
</template>
