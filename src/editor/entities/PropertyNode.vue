<script setup lang="ts">
import {read,record,array,finite,isObject} from '../../../electron/serialization/values';
import {computed,ref} from 'vue';
import {LButton,LInput,LSelect} from 'lattice-ui';
import {fieldName,fieldInfo} from '../../../electron/platforms/bedrock/discovery/fieldInfo';
import {branchFor} from '../../../electron/platforms/bedrock/discovery/panels';
import {defaultFor,matchesType,type Property} from '../../../electron/platforms/bedrock/discovery/properties';
import {matches,words} from '../../../electron/platforms/bedrock/discovery/native';
import type {Path} from '../../../electron/platforms/bedrock/entities/schema';
import {t} from '../../../electron/i18n';
import {append,removeAt,batch,put} from '../../../electron/platforms/bedrock/entities/edit';
import PropertyValue from './PropertyValue.vue';
import type {FieldHost} from './fieldHost';
import FilterTree from './FilterTree.vue';

const p=defineProps<{host:FieldHost;spec:Property;value:unknown;path:Path;name:string;component:string;required?:boolean;root?:boolean;depth?:number}>();
const depth=computed(()=>(p.depth??0)+1);
const query=ref(''),expanded=ref(false),select=ref(0);
const itemChoice=ref('0'),mapChoice=ref('0');
const events=computed(()=>Object.keys(p.host.editor?.data.events??{}));
const node=computed(()=>{
  const choices=p.spec.choices;
  if(!choices)return p.spec;
  if(p.value===undefined)return choices[select.value]??choices[0];
  return branchFor(p.spec,p.value)??{type:'opaque'};
});
const type=computed(()=>node.value.type);
const supported=computed(()=>type.value!=='opaque'&&(p.value===undefined||matchesType(node.value,p.value)));
const container=computed(()=>['array','object','filter'].includes(type.value));
const caption=computed(()=>typeof p.path.at(-1)==='number'?'#'+(Number(p.path.at(-1))+1):fieldName(p.name));
const tip=computed(()=>fieldInfo(node.value,p.name,!!p.required,p.host.ctx.format??p.host.ctx.version,p.component));
const entries=computed(()=>Object.entries(node.value.fields??{}).filter(([k])=>!query.value||
  matches(query.value,k,fieldName(k,'zh-CN'),fieldName(k,'en-US'))));
const known=computed(()=>entries.value.filter(([k])=>Object.hasOwn(p.value??{},k)||node.value.required?.includes(k)));
const absent=computed(()=>entries.value.filter(([k,s])=>!s.existing&&!Object.hasOwn(p.value??{},k)&&!node.value.required?.includes(k)));
const extras=computed(()=>Object.keys(p.value??{}).filter(k=>!Object.hasOwn(node.value.fields??{},k)));
const nested=computed(()=>({host:p.host,component:p.component,depth:depth.value}));
const owner=computed(()=>p.host.editor?.id??'');
const seed=(s:Property)=>defaultFor(s,owner.value,events.value);
const keyType=computed<Property>(()=>({type:node.value.keyType??'string'}));
const insertion=computed(()=>node.value.item?.choices?.[Number(itemChoice.value)]??node.value.item);
const newMapValue=computed(()=>node.value.map?.choices?.[Number(mapChoice.value)]??node.value.map);
function creationOptions(choices:Property[]){
  return choices.map(option).filter((_,i)=>!choices[i].existing);
}
function option(s:Property,i:number){
  const names=s.fields?.type?.values;
  return {value:String(i),label:names?.length===1?names[0]:fieldName(s.type)+(s.fields?' ('+Object.keys(s.fields).slice(0,2).map(k=>fieldName(k)).join(', ')+')':'')};
}
const fresh=computed(()=>seed(node.value));
const repair=computed(()=>{
  if(supported.value||!['number','string','boolean'].includes(typeof p.value))return;
  const spec=p.spec.choices?.find(s=>!s.existing&&s.type!=='opaque')??node.value;
  if(!['number','integer','string','boolean'].includes(spec.type))return;
  const value=seed(spec);
  if(value!==undefined)return {spec,value};
});
const selected=(i:string)=>{select.value=Number(i)};
function set(v:unknown){
  if(p.host.locked)return;
  const editor=p.host.editor;
  if(editor&&v!==undefined){
    const current=editor.components['minecraft:'+p.component];
    if(p.component==='rideable'&&isObject(current)&&typeof v==='number'){
      if(p.name==='controlling_seat'&&v>=(finite(current.seat_count)??1)||
        p.name==='seat_count'&&(v<=(finite(current.controlling_seat)??0)||Array.isArray(current.seats)&&current.seats.length<v))
        return editor.notify(words('invalidPair'));
    }
    if((p.component==='transformation'&&p.name==='into'||['addrider','behavior.summon_entity'].includes(p.component)&&p.name==='entity_type')
        &&v===editor.id)return editor.notify(words('invalidPair'));
  }
  if(['min','max','min_size','max_size','min_variant','max_variant','min_activation_range','max_activation_range','range_min','range_max'].includes(p.name)&&v!==undefined){
    const other=p.name.includes('min')?p.name.replace('min','max'):p.name.replace('max','min');
    const doc=p.host.editor?.linked?.json??p.host.editor?.source;
    const parent=record(read(doc,...p.path.slice(0,-1)));
    const num=(x:unknown)=>node.value.values?node.value.values.findIndex(value=>value===x):Number(x);
    if(parent?.[other]!==undefined&&(p.name.includes('min')?num(v)>num(parent[other]):num(v)<num(parent[other])))
      return p.host.editor?.notify(words('badRange'));
  }
  p.host.set(p.path,v);
}
function add(){
  if(fresh.value===undefined)return;
  set(fresh.value);
}
function changeSeats(i:number,entry?:unknown){
  const e=p.host.editor;
  if(!e||p.component!=='rideable'||p.name!=='seats')return false;
  const at=p.path.slice(0,-1),current=e.components['minecraft:rideable'];
  // Only synchronize straightforward one-row-per-seat models. Some actors use conditional seats.
  if(!isObject(current)||!Array.isArray(p.value)||current.seat_count!==p.value.length||p.value.some((x:unknown)=>read(x,'min_rider_count')!==undefined||read(x,'max_rider_count')!==undefined))return false;
  const count=p.value.length+(entry===undefined?-1:1);
  if((finite(current.controlling_seat)??0)>=count){e.notify(words('invalidPair'));return true}
  e.edit(batch(entry===undefined?removeAt(p.path,i):append(p.path,entry),put([...at,'seat_count'],count)));
  return true;
}
function addRow(){
  const f=insertion.value;if(!Array.isArray(p.value)||!f||p.host.locked)return;
  const v=p.name==='seats'&&p.component==='rideable'?{position:[0,1,0]}:
    p.component==='addrider'&&p.name==='riders'?{entity_type:owner.value==='minecraft:chicken'?'minecraft:pig':'minecraft:chicken'}:seed(f);if(v===undefined)return;
  if(changeSeats(-1,v))return;
  if(p.component==='addrider'&&p.name==='riders'&&p.host.editor){
    const e=p.host.editor,ride=e.components['minecraft:rideable']??e.data.components['minecraft:rideable'];
    if(!isObject(ride)||p.value.length>=(finite(ride.seat_count)??1))return e.notify(words('needsSeat'));
  }
  if(p.host.append)p.host.append(p.path,v);else set([...p.value,v]);
}
function removeRow(i:number){
  if(!Array.isArray(p.value)||p.host.locked||changeSeats(i))return;
  // removeAt omits an empty optional field. Required arrays must retain their key.
  if(p.value.length===1&&(p.required||p.root)){set([]);return}
  if(p.host.remove)p.host.remove(p.path,i);else set(p.value.filter((_:unknown,j:number)=>j!==i));
}
function addKey(key:unknown){
  if(typeof key!=='string'||!key||Object.hasOwn(p.value??{},key)||['__proto__','constructor','prototype'].includes(key)||!node.value.map)
    return p.host.editor?.notify(words('inUse'));
  const v=seed(newMapValue.value!);
  if(v!==undefined)p.host.set([...p.path,key],v);
}
const canList=computed(()=>typeof p.value==='string'&&p.spec.choices?.some(x=>x.type==='array'&&x.item&&matchesType(x.item,p.value)));
const promote=computed(()=>typeof p.value==='string'&&p.spec.choices?.some(x=>x.fields?.item));
const little=computed(()=>['item','entity','block','event','property','component','loot'].includes(type.value));
</script>
<template>
  <section class="native-node" :class="{root}" :data-native-field="name" :data-native-kind="type" :title="root?undefined:tip">
    <div v-if="!root||!container" class="line" :class="{stack:little,repair:!!repair}" :aria-invalid="repair?true:undefined">
      <span class="caption" :title="tip">{{ caption }}<sup v-if="required"> *</sup></span>
      <template v-if="repair">
        <PropertyValue :host="host" :name="name" :spec="repair.spec" :label="caption" :tip="tip" :value="repair.value" @change="set"/>
        <LButton icon="check" icon-only variant="subtle" :disabled="host.locked" :label="t('common.reset')" :title="String(value)+' → '+String(repair.value)" @click="set(repair.value)"/>
      </template>
      <small v-else-if="!supported">{{ words('mixed') }}</small>
      <template v-else-if="value===undefined">
        <LSelect v-if="spec.choices" :options="creationOptions(spec.choices)" :label="caption" :model-value="String(select)" @update:model-value="selected"/>
        <PropertyValue v-if="little" :host="host" :name="name" :spec="node" :label="caption" :tip="tip" :value="undefined" @change="set"/>
        <LButton v-else :data-create-value="name" icon="plus" variant="subtle" icon-only :disabled="host.locked||fresh===undefined" :label="t('common.add')" @click="add"/>
      </template>
      <PropertyValue v-else-if="!container" :host="host" :name="name" :spec="node" :value="value" :label="caption" :tip="tip" @change="set"/>
      <span v-else-if="type==='array'" class="count">{{ array(value).length }}</span>
      <LButton v-if="canList" variant="subtle" icon="plus" icon-only :label="words('toList')" :title="words('toList')" @click="set([value])"/>
      <LButton v-if="promote" variant="subtle" icon="sliders" icon-only :label="words('promote')" :title="words('promote')" @click="set({item:value})"/>
      <LButton v-if="!root&&!required&&value!==undefined&&supported" :data-unset="name" variant="subtle" icon="close" icon-only
        :label="t('common.remove')" @click="set(undefined)"/>
    </div>
    <template v-if="value!==undefined&&supported&&depth<15">
      <FilterTree v-if="type==='filter'&&host.editor" :editor="host.editor" :path="path" :value="value"/>
      <div v-else-if="type==='object'" :class="{children:!root}">
        <LInput v-if="root&&Object.keys(node.fields??{}).length>6" v-model="query" type="search" :label="words('search')" :placeholder="words('search')"/>
        <PropertyNode v-for="[k,f] in known" :key="k" v-bind="nested" :path="[...path,k]" :name="k" :spec="f" :value="read(value,k)" :required="node.required?.includes(k)"/>
        <template v-if="node.map">
          <div v-for="k in extras" :key="k" class="record">
            <div class="line">
              <PropertyValue v-if="host.rename" :host="host" :name="k" :label="words('key')" :tip="k" :value="k" :spec="keyType" @change="typeof $event==='string'&&host.rename?.([...path,k],$event)"/>
              <code v-else>{{ k }}</code>
              <LButton variant="subtle" icon="close" icon-only :label="t('common.remove')" @click="host.set([...path,k],undefined)"/>
            </div>
            <PropertyNode v-if="node.map.type!=='object'||Object.keys(node.map.fields??{}).length||Object.keys(record(read(value,k))).length"
              v-bind="nested" :path="[...path,k]" :name="name==='offspring_pairs'?'baby_type':name" :spec="node.map" :value="read(value,k)" required root/>
          </div>
          <small>{{ words('newKey') }}</small>
          <LSelect v-if="node.map.choices" v-model="mapChoice" :label="words('newAs')" :options="creationOptions(node.map.choices)"/>
          <PropertyValue :key="extras.join(',')" :host="host" name="newKey" :label="words('newKey')" :tip="tip" :value="undefined" :spec="keyType" @change="addKey"/>
        </template>
        <small v-else-if="extras.length">{{ words('unknownFields') }} / {{ extras.join(', ') }}</small>
        <small v-if="root&&!entries.length&&!node.map&&!extras.length&&!query">{{ words('marker') }}</small>
        <template v-if="absent.length">
          <LButton v-if="!query" class="optional" :data-optional="name" variant="subtle" :icon="expanded?'chevronDown':'plus'" :label="words('options')" @click="expanded=!expanded">
            {{ words('options') }} / {{ absent.length }}
          </LButton>
          <template v-if="expanded||query">
            <PropertyNode v-for="[k,f] in absent" :key="k" v-bind="nested" :path="[...path,k]" :name="k" :spec="f" :value="undefined"/>
          </template>
        </template>
      </div>
      <div v-else-if="type==='array'&&node.item" class="children">
        <div v-for="(v,i) in value" :key="i" class="record">
          <PropertyNode v-bind="nested" required :name="name" :spec="node.tuple?.[Number(i)]??node.item" :value="v" :path="[...path,Number(i)]"/>
          <LButton v-if="array(value).length>(node.minItems??0)" variant="subtle" icon="close" :label="t('common.remove')" @click="removeRow(Number(i))">{{ t('common.remove') }}</LButton>
        </div>
        <LSelect v-if="node.item.choices&&!node.tuple" v-model="itemChoice" :label="words('newAs')" :options="creationOptions(node.item.choices)"/>
        <LButton v-if="node.maxItems===undefined||array(value).length<node.maxItems" :data-insert="name" variant="subtle" icon="plus" :label="words('newItem')" @click="addRow">{{ words('newItem') }}</LButton>
      </div>
    </template>
  </section>
</template>
<style scoped>
.repair .caption{color:var(--l-danger)}
.native-node,.children,.record{display:grid;gap:5px;min-width:0;grid-template-columns:minmax(0,1fr)}
.native-node{overflow-wrap:anywhere;font-size:12px}
.line{display:flex;align-items:center;gap:4px;min-width:0}
.line>.property-value{flex:1 1 96px;min-width:0}
.line.stack{flex-wrap:wrap}.stack>.caption{width:100%;flex-basis:100%}
.caption{flex:1;min-width:0;color:var(--l-text-2)}sup{color:var(--l-accent)}
.children,.record{border-left:2px solid var(--l-accent-soft);padding-left:6px}
.native-node small{color:var(--l-text-2)}.root{margin-block:6px}
.optional{justify-self:start}.record{padding-block:3px}.count{font-variant-numeric:tabular-nums}
</style>
