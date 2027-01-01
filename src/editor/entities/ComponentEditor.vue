<script setup lang="ts">
import {read,finite,text as asText} from '../../../electron/serialization/values';
import {computed} from 'vue';
import {LButton,LInput,LNumber,LPropertyRow,LSelect,LSwitch} from 'lattice-ui';
import {object} from '../../../electron/platforms/bedrock/bedrock';
import {display} from '../../../electron/i18n';
import {capability,componentDecision} from '../../../electron/platforms/bedrock/compatibility/bedrock';
import {append,removeAt,put,batch} from '../../../electron/platforms/bedrock/entities/edit';
import {locomotion} from '../../../electron/platforms/bedrock/entities/movement';
import {numberField,pushMigration,numFields,flagFields,componentDefaults,swimWith,family,targeting,retaliate,damage,targetRow,triggerRow,type Path} from '../../../electron/platforms/bedrock/entities/schema';
import {input,label,pieces,options,type EntityEditor} from './editor';
import NativeComponentFields from './NativeComponentFields.vue';
import {branchFor,uncovered} from '../../../electron/platforms/bedrock/discovery/panels';
import {properties} from '../../../electron/platforms/bedrock/discovery/properties';
import {attributeKeys,internal,editShape,specialFields} from '../../../electron/platforms/bedrock/discovery/entityForms';
import PropertyNode from './PropertyNode.vue';
import {entityHost} from './fieldHost';
import {focused} from '../../../electron/platforms/bedrock/discovery/entityForms';
import FilterTree from './FilterTree.vue';
import Scalar from './Scalar.vue';
import ChoiceInput from './ChoiceInput.vue';
const {editor:e}=defineProps<{editor:EntityEditor}>();
const host=entityHost(e);
const detailed=computed(()=>!componentDefaults[e.component]&&!attributeKeys.includes(e.component)&&!internal(e.component)?properties(e.ctx,'entity',e.component):undefined);
const key=computed(()=>e.component.replace(/^minecraft:/,''));
const c=computed(()=>e.components[e.component]);
const at=computed(()=>[...e.componentsPath,e.component]);
const defs=computed(()=>componentDefaults[e.component]??{});
const fields=computed(()=>[...key.value.startsWith('behavior.')?['priority']:[],...numFields[key.value]??[]]);
const support=computed(()=>componentDecision(e.ctx,e.ctx.format??'','entity',e.component));
const conversion=computed(()=>e.component==='minecraft:pushable'?pushMigration(e.components,e.ctx):undefined);
function migrate(){
  const names=conversion.value;
  if(!names||e.locked)return;
  const path=e.componentsPath;
  const convert=batch(put(at.value,undefined),...names.map(name=>put([...path,name],{})));
  if(e.edit(convert)&&names.length)e.choose(e.groupMode?'inGroup':'components',names[0]);
}
function fieldLabel(field:string){
  const {unit}=numberField(key.value,field);
  return label(field)+(unit?' / '+(unit==='blocks'?label('blocks'):unit):'');
}
const flags=computed(()=>flagFields[key.value]??[]);
const listKey=computed(()=>[retaliate,targeting,swimWith].includes(e.component)?'entity_types':e.component===damage||key.value==='environment_sensor'?'triggers':'');
const schema=computed(()=>properties(e.ctx,'entity',e.component));
const scalarFields=computed(()=>fields.value.filter(f=>typeof numberValue(f)==='number'));
const additional=computed(()=>{
  if(detailed.value||!support.value.allowed||internal(e.component))return;
  const spec=schema.value;
  const dedicated=focused(e.component)||!componentDefaults[e.component];
  const owned=dedicated?[...Object.keys(editShape(e.ctx,e.component)?.fields??{}),...specialFields[key.value]??[],'control_flags']:
    [...scalarFields.value,...flags.value.filter(k=>typeof read(c.value,k)==='boolean'||read(c.value,k)===undefined),
      ...(key.value==='attack'&&Array.isArray(read(c.value,'damage'))?['damage']:[]),listKey.value,...({
      'behavior.swim_up_for_breath':['material_type'],type_family:['family'],timer:['time_down_event']
    } as Record<string,string[]>)[key.value]??[]];
  return uncovered(spec,c.value,owned);
});
const native=computed(()=>read(c.value,listKey.value));
const rows=computed<unknown[]>(()=>Array.isArray(native.value)?native.value:object(native.value)?[native.value]:[]);
const listPath=computed(()=>[...at.value,listKey.value]);
const rowPath=(i:number):Path=>Array.isArray(native.value)?[...listPath.value,i]:listPath.value;
const timerEvent=computed(()=>uncovered(schema.value?.fields?.time_down_event,read(c.value,'time_down_event'),['event','filters']));
const supplements=computed(()=>{
  const list=schema.value?.fields?.[listKey.value];
  if(!list)return [];
  const selected=branchFor(list,native.value);
  const item=Array.isArray(native.value)?selected?.item:selected;
  return rows.value.map(row=>{
    const owned=e.component===damage?['cause','deals_damage','damage_modifier','damage_multiplier','on_damage']:
      ['filters',...(e.component===targeting||read(row,'max_dist')!==undefined?['max_dist']:[]),...(key.value==='environment_sensor'?['event']:[])];
    const extra=uncovered(item,row,owned);
    const event=uncovered(item?.fields?.on_damage,read(row,'on_damage'),['event','filters']);
    return {extra,event};
  });
});
const damageTypes=computed(()=>['yes','no',...(capability(e.ctx,'entity.damage_sensor.deals_damage_enum').allowed?['effects']:[])].map(value=>({value,label:label(value)})));
function deals(i:number,value:string){
  const useString=capability(e.ctx,'entity.damage_sensor.deals_damage_enum').allowed;
  e.set([...rowPath(i),'deals_damage'],value==='effects'?'no_but_side_effects_apply':useString?value:value==='yes');
}
const eventKeys=computed(()=>['',...Object.keys(e.data.events)]);
function eventValue(path:Path,key:string){e.set(path,key||undefined);}
function add(){
  const row=e.component===swimWith?{filters:family()}:e.component===damage?triggerRow():key.value==='environment_sensor'?{filters:{test:'is_daytime',value:true},event:e.event}:targetRow();
  e.edit(append(listPath.value,row));
}
function numberValue(field:string){
  return read(c.value,field)??locomotion[key.value]?.[field]??(['priority','within_radius'].includes(field)?0:defs.value[field]??1);
}
</script>
<template>
  <template v-if="e.component">
    <div class="mob-line">
      <strong>{{ label(e.component) }}</strong>
      <LButton data-mob-remove-component icon="trash" icon-only variant="subtle" :label="label('remove')" @click="e.set(at,undefined)"/>
    </div>
    <code class="mob-id">{{ e.component }}</code>
    <template v-if="!support.allowed && support.reason">
      <small role="alert">{{ display(support.reason) }}</small>
      <LButton v-if="conversion" data-push-convert icon="check" @click="migrate">{{ label(conversion.length?'migrate':'noPush') }}</LButton>
    </template>
    <PropertyNode v-else-if="detailed" :host="host" :spec="detailed" :value="c" :path="at" :component="key" :name="key" root/>
    <NativeComponentFields v-else-if="object(c)&&(focused(e.component)||!componentDefaults[e.component])" :editor="e"/>
    <template v-else-if="object(c)&&componentDefaults[e.component]">
      <template v-for="field in scalarFields" :key="field">
        <LPropertyRow :label="fieldLabel(field)">
          <LNumber :data-field="field" :label="label(field)" :min="numberField(key,field).min" :max="numberField(key,field).max"
            :precision="numberField(key,field).precision" :step="numberField(key,field).step"
            :model-value="Number(numberValue(field))" @update:model-value="e.set([...at,field],$event)"/>
          <template v-if="numberField(key,field).optional && Object.hasOwn(c,field) && typeof c[field]==='number'" #actions>
            <LButton icon="close" icon-only variant="subtle" :label="label('remove')" @click="e.set([...at,field],undefined)"/>
          </template>
        </LPropertyRow>
      </template>
      <div v-if="key==='attack'&&Array.isArray(c.damage)" class="mob-line">
        <LNumber v-for="(n,i) in c.damage" :key="i" :label="label(i?'upper':'lower')" :model-value="n" :min="0" @update:model-value="e.set([...at,'damage',i],$event)"/>
      </div>
      <template v-for="flag in flags" :key="flag">
        <LSwitch v-if="c[flag]===undefined||typeof c[flag]==='boolean'" :label="label(flag)" :data-field="flag" :model-value="!!(c[flag]??locomotion[key]?.[flag]??defs[flag]??false)" @update:model-value="e.set([...at,flag],$event)"/>
      </template>
      <LPropertyRow v-if="key==='behavior.swim_up_for_breath' && (c.material_type===undefined || typeof c.material_type==='string')" :label="label('material_type')">
        <LSelect :label="label('material_type')" :options="options([...new Set(['water','lava','any',c.material_type??'water'])])"
          :model-value="c.material_type??'water'" @update:model-value="e.set([...at,'material_type'],$event)"/>
      </LPropertyRow>
      <LInput v-if="key==='type_family'&&Array.isArray(c.family)" data-mob-family :label="label('family')" :model-value="c.family.join(', ')" @change="e.set([...at,'family'],pieces(input($event)))"/>
      <LPropertyRow v-if="key==='timer'" :label="label('trigger')">
        <LSelect :label="label('events')" :options="options(eventKeys)" :model-value="asText(read(c,'time_down_event','event'))??asText(c.time_down_event)??''" @update:model-value="eventValue(typeof c.time_down_event==='string'?[...at,'time_down_event']:[...at,'time_down_event','event'],$event)"/>
      </LPropertyRow>
      <FilterTree v-if="key==='timer'&&object(c.time_down_event)" :editor="e" :path="[...at,'time_down_event','filters']" :value="c.time_down_event.filters"/>
      <PropertyNode v-if="key==='timer'&&timerEvent" :host="host" v-bind="timerEvent" :path="[...at,'time_down_event']" :component="key" name="time_down_event" root/>
      <div v-if="listKey" class="mob-line">
        <strong>{{ label(e.component===damage?'causes':listKey==='entity_types'?'targets':'events') }}</strong>
        <LButton data-mob-add-rule icon="plus" icon-only variant="subtle" :label="label('add')" @click="add"/>
      </div>
      <div v-for="(row,i) in rows" :key="i" class="mob-record" :data-rule="i">
        <div class="mob-line">
          <ChoiceInput v-if="e.component===damage" data-damage-cause :label="label('cause')" :value="asText(read(row,'cause'))??'none'" :items="['all','entity_attack','fall','fire','fire_tick','drowning','projectile','lava','magic','entity_explosion','suffocation','void']" @change="e.set([...rowPath(i),'cause'],$event)"/>
          <code v-else>{{ i+1 }}</code>
          <LButton icon="close" icon-only variant="subtle" :label="label('remove')" @click="Array.isArray(native)?e.edit(removeAt(listPath,i)):e.set(listPath,undefined)"/>
        </div>
        <template v-if="object(row)">
          <template v-if="e.component===damage">
            <LPropertyRow :label="label('deals_damage')">
              <LSelect data-mob-deals :label="label('deals_damage')" :options="damageTypes" :model-value="row.deals_damage==='no_but_side_effects_apply'?'effects':row.deals_damage===true||row.deals_damage==='yes'?'yes':'no'" @update:model-value="deals(i,$event)"/>
            </LPropertyRow>
            <LPropertyRow v-for="f in ['damage_multiplier','damage_modifier']" :key="f" :label="label(f)">
              <Scalar :value="row[f]??(f==='damage_multiplier'?1:0)" @change="e.set([...rowPath(i),f],$event)"/>
            </LPropertyRow>
            <LPropertyRow :label="label('trigger')">
              <LSelect data-damage-event :options="options(eventKeys)" :label="label('events')" :model-value="asText(read(row,'on_damage','event'))??''" @update:model-value="eventValue([...rowPath(i),'on_damage','event'],$event)"/>
            </LPropertyRow>
            <FilterTree :editor="e" :path="[...rowPath(i),'on_damage','filters']" :value="read(row,'on_damage','filters')" subject="damager"/>
          </template>
          <template v-else>
            <LPropertyRow v-if="e.component===targeting||row.max_dist!==undefined" :label="label('max_dist')">
              <LNumber data-target-distance :model-value="finite(row.max_dist)??16" :min="0" :max="100000" :label="label('max_dist')" @update:model-value="e.set([...rowPath(i),'max_dist'],$event)"/>
            </LPropertyRow>
            <LPropertyRow v-if="key==='environment_sensor'" :label="label('trigger')">
              <LSelect :options="options(eventKeys)" :model-value="asText(row.event)??''" :label="label('events')" @update:model-value="eventValue([...rowPath(i),'event'],$event)"/>
            </LPropertyRow>
            <FilterTree :editor="e" :value="row.filters" :path="[...rowPath(i),'filters']" :subject="listKey==='entity_types'?'other':'self'"/>
          </template>
          <PropertyNode v-if="supplements[i]?.event" :host="host" v-bind="supplements[i].event!" :path="[...rowPath(i),'on_damage']" :component="key" name="on_damage" root/>
          <PropertyNode v-if="supplements[i]?.extra" :host="host" v-bind="supplements[i].extra!" :path="rowPath(i)" :component="key" :name="listKey" root/>
        </template>
      </div>
    </template>
    <small v-else>{{ label('readonly') }}</small>
    <PropertyNode v-if="additional" :key="e.component" :host="host" :spec="additional.spec"
      :value="additional.value" :path="at" :component="key" :name="key" root/>
  </template>
</template>
