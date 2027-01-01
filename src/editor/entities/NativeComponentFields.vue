<script setup lang="ts">
import {read as readField,array,record,finite,text as asText} from '../../../electron/serialization/values';
import {computed} from 'vue';
import {LButton,LNumber,LPropertyRow,LSelect,LSwitch} from 'lattice-ui';
import {object} from '../../../electron/platforms/bedrock/bedrock';
import {append,removeAt} from '../../../electron/platforms/bedrock/entities/edit';
import type {Path} from '../../../electron/platforms/bedrock/entities/schema';
import {atLeast,glossary,human,scalarValid,short,words,type FieldSpec} from '../../../electron/platforms/bedrock/discovery/native';
import {editShape,entityMode,focused} from '../../../electron/platforms/bedrock/discovery/entityForms';
import {locale} from '../../../electron/i18n';
import ItemReference from '../ItemReference.vue';
import {label,options,type EntityEditor} from './editor';
import {properties} from '../../../electron/platforms/bedrock/discovery/properties';
import PropertyNode from './PropertyNode.vue';
import {entityHost} from './fieldHost';
import FilterTree from './FilterTree.vue';

const {editor:e}=defineProps<{editor:EntityEditor}>();
const host=entityHost(e);
const eventFields=computed(()=>properties(e.ctx,'entity',e.component)?.fields);
const name=computed(()=>short(e.component));
const mode=computed(()=>entityMode(e.ctx,e.component));
const shape=computed(()=>editShape(e.ctx,e.component));
const data=computed(()=>record(e.components[e.component]));
const at=computed<Path>(()=>[...e.componentsPath,e.component]);
const path=(...keys:Path)=>[...at.value,...keys];
const events=computed(()=>Object.keys(e.data.events));
const bindings=computed(()=>name.value==='sittable'?['sit_event','stand_event']:name.value==='tameable'?['tame_event']:[]);
const companion=computed(()=>focused(e.component));
const help=computed(()=>glossary[name.value]?.[locale()==='zh-CN'?1:2]);
const fields=computed(()=>Object.entries(shape.value?.fields??{}).sort(([a],[b])=>Number(b==='priority')-Number(a==='priority')));
const custom=computed(()=>Object.keys(data.value).filter(k=>!Object.hasOwn(shape.value?.fields??{},k)&&
  !(companion.value&&shape.value?.complex.includes(k))));
const fieldLabel=(key:string)=>label(key)===key?human(key):label(key);
function read(key:string,f:FieldSpec){
  if(Object.hasOwn(data.value,key))return data.value[key];
  if(scalarValid(f,f.initial))return f.initial;
  // A few retail default sentinels are outside the range allowed for explicit values.
  return f.values?.[0]??(f.type==='boolean'?false:f.min??(f.gt===undefined?0:f.gt+1));
}
const minimum=(f:FieldSpec)=>f.min??(f.gt!==undefined?f.gt+(f.type==='integer'?1:.0001):-2147483648);
const maximum=(f:FieldSpec)=>f.max??(f.lt!==undefined?f.lt-(f.type==='integer'?1:.0001):2147483647);
function update(key:string,f:FieldSpec,value:unknown){
  if(value!==undefined&&!scalarValid(f,value))return;
  if(name.value==='behavior.follow_owner'&&['start_distance','stop_distance'].includes(key)){
    const next={...data.value,[key]:value};
    if((finite(next.start_distance)??10)<=(finite(next.stop_distance)??2))return e.notify(words('followRange'));
  }
  e.set(path(key),value);
}
function bind(k:string,v:string){
  const old=data.value[k];
  if(!v){
    if(!object(old)||Object.keys(old).every(f=>['event','target'].includes(f)))e.set(path(k),undefined);
  }else if(typeof old==='string')e.set(path(k),v);
  else if(old===undefined)e.set(path(k),{event:v,target:'self'});
  else if(object(old))e.set(path(k,'event'),v);
}
const items=computed<unknown[]>(()=>{
  const v=data.value.tame_items;
  return Array.isArray(v)?v:v===undefined?[]:[v];
});
const itemPath=(i:number)=>Array.isArray(data.value.tame_items)?path('tame_items',i):path('tame_items');
function addItem(){
  const v=data.value.tame_items;
  if(typeof v==='string')e.set(path('tame_items'),[v,'minecraft:bone']);
  else if(v===undefined||Array.isArray(v))e.edit(append(path('tame_items'),'minecraft:bone'));
}
function returnItem(i:number,value?:string){
  if(!atLeast(e.ctx,'1.21.130'))return;
  const row=items.value[i];
  if(object(row))e.set([...itemPath(i),'result_item'],value);
  else if(value&&typeof row==='string'){
    const next={item:row,result_item:value};
    e.set(itemPath(i),Array.isArray(data.value.tame_items)?next:[next]);
  }
}
const flags=['move','look','jump'];
const validFlags=computed(()=>data.value.control_flags===undefined||Array.isArray(data.value.control_flags)&&
  data.value.control_flags.every((f:unknown)=>typeof f==='string'&&flags.includes(f)));
function toggle(flag:string,on:boolean){
  const old=array(data.value.control_flags).filter(f=>typeof f==='string');
  const value=on?[...old,flag]:old.filter(f=>f!==flag);
  e.set(path('control_flags'),value.length?value:undefined);
}
const range=computed(()=>data.value.look_time);
const modern=computed(()=>atLeast(e.ctx,'1.26.0'));
const bounds=['min','max'];
const validRange=computed(()=>range.value===undefined||(object(range.value)||Array.isArray(range.value)&&range.value.length===2)
  &&bounds.every((k,i)=>Number.isFinite(readField(range.value,Array.isArray(range.value)?i:k))));
function setRange(i:number,v:number){
  const current=range.value;
  if(current===undefined)e.set(path('look_time'),modern.value?{min:i?2:v,max:i?v:4}:[i?2:v,i?v:4]);
  else e.set(path('look_time',Array.isArray(current)?i:bounds[i]),v);
}
const bound=(i:number)=>finite(readField(range.value,Array.isArray(range.value)?i:bounds[i]))??(i?4:2);
</script>
<template>
  <template v-if="shape&&mode!=='restricted'">
    <small v-if="mode==='editOnly'||!companion&&shape.complex.some(k=>k!=='control_flags')">{{ words('partial') }}</small>
    <small v-if="!fields.length&&!shape.complex.length&&!custom.length">{{ words('marker') }}</small>
    <LPropertyRow v-for="[key,f] in fields" :key="key" :label="fieldLabel(key)" :title="help??key">
      <small v-if="!scalarValid(f,read(key,f))">{{ label('readonly') }}</small>
      <LSwitch hide-label v-else-if="f.type==='boolean'" :data-field="key" :label="fieldLabel(key)" :model-value="Boolean(read(key,f))" @update:model-value="update(key,f,$event)"/>
      <LSelect v-else-if="f.values" :data-field="key" :label="fieldLabel(key)" :options="options(f.values)" :model-value="String(read(key,f))" @update:model-value="update(key,f,$event)"/>
      <LNumber v-else :data-field="key" :label="fieldLabel(key)" :model-value="Number(read(key,f))" :min="minimum(f)" :max="maximum(f)"
        :precision="f.type==='integer'?0:undefined" :step="f.type==='integer'?1:.01" @update:model-value="update(key,f,$event)"/>
      <template v-if="!shape.required.includes(key)&&Object.hasOwn(data,key)&&scalarValid(f,data[key])" #actions>
        <LButton variant="subtle" icon="close" icon-only :label="label('remove')" @click="update(key,f,undefined)"/>
      </template>
    </LPropertyRow>
    <template v-if="name==='tameable'">
      <div class="mob-line">
        <strong>{{ label('tame_items') }}</strong>
        <LButton icon="plus" variant="subtle" icon-only data-tame-add :label="label('add')" @click="addItem"/>
      </div>
      <div v-for="(row,i) in items" :key="i" class="mob-record" :data-tame-item="i">
        <template v-if="typeof row==='string'||object(row)&&typeof row.item==='string'">
          <ItemReference :value="typeof row==='string'?row:asText(readField(row,'item'))??null" kind="stack" :resources="e.objects" :target="e.ctx"
            :label="label('tame_items')" :removable="items.length>1" :disabled="e.locked"
            @change="e.set(typeof row==='string'?itemPath(i):[...itemPath(i),'item'],$event)"
            @clear="e.edit(removeAt(path('tame_items'),i))"/>
          <template v-if="atLeast(e.ctx,'1.21.130')&&(typeof row==='string'||row.result_item===undefined||typeof row.result_item==='string')">
            <small>{{ label('result_item') }}</small>
            <ItemReference :value="typeof row==='string'?null:asText(readField(row,'result_item'))??null" kind="stack" :resources="e.objects" :target="e.ctx" removable
              :label="label('result_item')" :disabled="e.locked" @change="returnItem(i,$event)" @clear="returnItem(i)"/>
          </template>
          <small v-else-if="object(row)">{{ label('readonly') }}</small>
          <small v-if="object(row)&&Object.keys(row).some(k=>!['item','result_item'].includes(k))">{{ words('partial') }}</small>
        </template>
        <small v-else>{{ label('readonly') }}</small>
      </div>
    </template>
    <template v-for="k in bindings" :key="k">
      <PropertyNode v-if="object(data[k])&&eventFields?.[k]" :host="host" :name="k" :component="name"
        :spec="eventFields[k]" :value="data[k]" :path="path(k)"/>
      <LPropertyRow v-else :label="label(k)">
        <LSelect v-if="data[k]===undefined||typeof data[k]==='string'" :data-field="k" :label="label(k)"
          :options="options([...new Set(['',...events,asText(data[k])??''])])" :model-value="asText(data[k])??''" @update:model-value="bind(k,$event)"/>
        <small v-else>{{ label('readonly') }}</small>
      </LPropertyRow>
    </template>
    <small v-if="bindings.length&&!events.length">{{ words('needsEvent') }}</small>
    <FilterTree v-if="name==='behavior.trade_with_player'" :editor="e" :path="path('filters')" :value="data.filters"/>
    <template v-if="name==='behavior.look_at_trading_player'">
      <div class="mob-line">
        <strong>{{ label('look_time') }}</strong>
        <LButton v-if="range!==undefined&&validRange&&Object.keys(range??{}).length===2" icon="close" icon-only variant="subtle" :label="label('remove')" @click="e.set(path('look_time'),undefined)"/>
      </div>
      <div v-if="validRange" class="mob-line">
        <LNumber v-for="(b,i) in bounds" :key="b" :label="label(i?'upper':'lower')" :data-field="'look_time.'+b"
          :min="i?bound(0):0" :max="i?1e7:bound(1)" :step=".1" :model-value="bound(i)" @update:model-value="setRange(i,$event)"/>
      </div>
      <small v-else>{{ label('readonly') }}</small>
    </template>
    <details v-if="shape.complex.includes('control_flags')">
      <summary>{{ label('control_flags') }}</summary>
      <small>{{ validFlags?words('flags'):label('readonly') }}</small>
      <div v-if="validFlags" class="mob-line">
        <LSwitch v-for="flag in flags" :key="flag" :label="flag" :model-value="array(data.control_flags).includes(flag)" @update:model-value="toggle(flag,$event)"/>
      </div>
    </details>
    <small v-if="custom.length">{{ words('unknownFields') }} / {{ custom.join(', ') }}</small>
  </template>
  <small v-else>{{ label('readonly') }}</small>
</template>
