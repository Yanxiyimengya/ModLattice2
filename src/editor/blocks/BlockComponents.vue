<script setup lang="ts">
import { read, record } from '../../../electron/serialization/values';
import type { Target } from '../../../electron/platforms/bedrock/compatibility/target';
import { computed, h, ref } from 'vue';
import type {Scope} from '../../../electron/application/itemTargets';
import {miningTicks,otherMiningField} from '../../../electron/platforms/bedrock/blocks/mining';
import {componentKeys,supportsComponent} from '../../../electron/platforms/bedrock/componentContract';
import {uncovered} from '../../../electron/platforms/bedrock/discovery/panels';
import {createPropertyEditorRegistry,LButton,LNumber,LPropertyInspector, type PropertyGroup, type PropertyField, type MenuItem } from 'lattice-ui';
import { t } from '../../../electron/i18n';
import { object,type Catalog } from '../../../electron/platforms/bedrock/bedrock';
import {maskedTintAllowed} from '../../../electron/platforms/bedrock/blocks/renderMethods';
import {properties as nativeProperties} from '../../../electron/platforms/bedrock/discovery/properties';
import {blockTemplate} from '../../../electron/platforms/bedrock/discovery/templates';
import {blockedReason,separate} from '../../../electron/platforms/bedrock/discovery/catalog';
import {title} from '../../../electron/platforms/bedrock/discovery/native';
import PropertyNode from '../entities/PropertyNode.vue';
import type {FieldHost} from '../entities/fieldHost';
import { booleanVariant, componentFields, components, initial, unavailable, validField, hint, type Rule, type Field } from '../../../electron/platforms/bedrock/components';
import { context } from '../../../electron/platforms/bedrock/compatibility/target';
import { boxHeight, boxFits } from '../../../electron/platforms/bedrock/compatibility/boxes';
import { validColor } from '../../../electron/platforms/bedrock/blocks/diagnostics';
import { type Change, type Data } from '../../../electron/platforms/bedrock/blocks/materials';
import {revealComponent} from '../componentTools';
import ComponentPicker from '../ComponentPicker.vue';
import MachineEditor from './MachineEditor.vue';
import {machineKey,machineProblem,newMachine,type MachineConfig} from '../../../electron/application/blockComponents';

declare module 'lattice-ui' {
  interface PropertyExtensions {
    'component.tree':{value:string};
    'component.machine':{value:string};
    'component.repairNumber':{value:number;component:string;original:string;min:number;max:number;step:number};
  }
}
const props = defineProps<{ permutation?:boolean; platform?:Scope; catalog:Catalog; data: Data; target: Target; format: string; order?: string[]; locked: boolean }>();
const emit = defineEmits<{ edit: [changes: Change[]]; reorder: [order: string[]]; source: [] }>();
const rejectedTint=ref(false);
const nativeHost:FieldHost={
  get ctx(){return context(props.target,props.format)},get catalog(){return props.catalog},get locked(){return props.locked},
  set(keys,value){
    if(props.locked)return;
    rejectedTint.value=false;
    const key=String(keys.at(-1));
    if(['alpha_masked_tint','tint_method','render_method'].includes(key)){
      const material=record(read(props.data,...keys.slice(0,-1)));
      if(!maskedTintAllowed({...material,[key]:value})){rejectedTint.value=true;return}
    }
    emit('edit',[{keys,value}]);
  },
};
const extraSpec=(id:string)=>nativeProperties(nativeHost.ctx,'block',id);
const rules = new Map(components.filter(r => r.kind === 'block').map(r => [r.key, r]));
const folded = ref(new Set<string>());
const opened = ref(false);
const host=ref<HTMLElement>();
const available=(key:string)=>supportsComponent('block',key,props.platform);
const treeOnly=(key:string,value:unknown)=>key==='minecraft:collision_box'&&
  (Array.isArray(value)||object(value)&&('min' in value||'max' in value));
const native=computed(()=>{
  const plans=new Map<string,{spec:NonNullable<ReturnType<typeof extraSpec>>;value:unknown}>();
  for(const [key,value] of Object.entries(props.data)){
    if(separate('block',key)||!available(key))continue;
    const schema=extraSpec(key);
    if(!schema)continue;
    const rule=rules.get(key);
    if(!rule||treeOnly(key,value)){
      plans.set(key,{spec:schema,value});
      continue;
    }
    const owned=componentFields(rule,props.format).map(f=>f.path??(f.color?'color':'value'));
    const rest=uncovered(schema,value,owned,componentKeys('block',key,props.platform??'bedrock'));
    if(rest)plans.set(key,rest);
  }
  return plans;
});
const registry=createPropertyEditorRegistry();
registry.register('component.machine',{render:({control})=>h(MachineEditor,{
  config:props.data[machineKey] as MachineConfig,disabled:!!control.disabled||props.locked,catalog:props.catalog,
  onSave:(value:MachineConfig)=>{
    if(!props.locked&&!machineProblem(value))emit('edit',[{keys:[machineKey],value}]);
  }
})});
registry.register('component.tree',{render:({field})=>{
  const key=field.value,plan=native.value.get(key);
  return plan&&h(PropertyNode,{key,host:nativeHost,spec:plan.spec,value:plan.value,component:key,name:key,path:[key],root:true});
}});
registry.register('component.repairNumber',{
  render:({control,field,update})=>h(LNumber,{...control,modelValue:field.value,min:field.min,max:field.max,step:field.step,'onUpdate:modelValue':update}),
  actions:({control,field})=>h(LButton,{icon:'check',iconOnly:true,variant:'subtle',label:t('common.confirm'),disabled:control.disabled,
    title:field.original+' → '+field.value,onClick:()=>emit('edit',edit(field.component,field.id,field.value))})
});
const unknown=computed(()=>Object.keys(props.data).filter(key=>!rules.has(key)&&!native.value.has(key)&&!separate('block',key)));
const keys = computed(() => {
  const rank = new Map((props.order ?? []).map((key,i) => [key,i]));
  return Object.keys(props.data).filter(k => rules.has(k)||native.value.has(k)).sort((a,b) => (rank.get(a) ?? Infinity)-(rank.get(b) ?? Infinity));
});
const mode = (v: unknown) => v === false ? 'disabled' : v === true ? 'enabled' : 'custom';
const variants = ['enabled','disabled','custom'];
const label = (v: string) => t('blocks.' + v as 'blocks.enabled');
const source = (id: string, label: string): PropertyField => ({ kind: 'text', id, label, value: t('components.inSource'), disabled: true });
function property(f: Field, component: unknown, id:string): PropertyField {
  const base = { id: f.path ?? 'value', label: f.color?t('blocks.colorValue'):t(f.label) };
  const leaf=f.path ? read(component,f.path) : component;
  const v=f.path && leaf===undefined ? f.vector ?? f.initial : leaf;
  if (f.color) {
    const color = object(v) ? v.color : v;
    if ((typeof color==='string'||Array.isArray(color)) && validColor(color)) return { ...base, kind: 'color', alpha: false,
      value: Array.isArray(color) ? '#' + color.map(n => n.toString(16).padStart(2,'0')).join('') : color };
  } else if (f.vector) {
    if (Array.isArray(v) && v.length === 3 && v.every(Number.isFinite)) return { ...base, kind: 'vector',
      value: [v[0],v[1],v[2]], min: f.min ?? -4096, max: f.max ?? 4096, step: f.step, modifiers: f.step !== 90 };
  } else if (f.options && typeof v==='string' && f.options.includes(v)) {
    return { ...base, kind: 'enum', value: v, options: f.options.map(value => ({ value, label: f.label.startsWith('components.discovery.') ? t(('components.discovery.'+value) as 'components.discovery.shape') : label(value) })) };
  } else if (typeof f.initial==='boolean'&&typeof v==='boolean') {
    return {...base,kind:'boolean',value:v};
  } else if (typeof f.initial==='number'&&!object(v)&&!Array.isArray(v)) {
    const options={min:f.min??0,max:f.max??Number.MAX_SAFE_INTEGER,step:f.step??1};
    const mining=id==='minecraft:destructible_by_mining';
    const other=mining?read(component,otherMiningField(props.format)):undefined;
    if(other!==undefined||leaf===undefined&&mining||typeof v!=='number'||!validField(f,v)){
      const proposed=typeof leaf==='number'?leaf:typeof other==='number'?other*(miningTicks(props.format)?20:.05):f.initial;
      return {...base,...options,kind:'component.repairNumber',component:id,invalid:true,original:String(leaf??other??'—'),
        value:Math.max(options.min,Math.min(options.max,proposed))};
    }
    return { ...base,...options,kind:'number',value:v,modifiers:!!f.step };
  }
  return source(base.id,base.label);
}
const height = (key:string) => boxHeight(context(props.target,props.format),key);
const fieldsOf=(rule:Rule)=>componentFields(rule,props.format);
const effective = (key:string,field:Field) => field.vector && key.endsWith('_box') ? {...field,max:height(key)} : field;
function properties(rule: Rule, value: unknown): PropertyField[] {
  const result: PropertyField[] = [];
  if (booleanVariant(rule) && (typeof value === 'boolean' || object(value))) {
    const extended = object(value) && Object.keys(value).some(key => !fieldsOf(rule).some(f => f.path === key));
    result.push({ kind: 'enum', id: 'variant', label: t('blocks.mode'), value: mode(value), disabled: extended,
      options: variants.map(value => ({ value, label: label(value) })) });
    if (typeof value === 'boolean') return result;
  }
  if (rule.fields[0].path && !object(value)) return [source('value',rule.label)];
  result.push(...fieldsOf(rule).map(field => property(effective(rule.key,field),value,rule.key)));
  return result;
}
const groups = computed<PropertyGroup[]>(() => keys.value.map(id => {
  const rule=rules.get(id),value=props.data[id];
  const fields=rule&&!(treeOnly(id,value)&&native.value.has(id))?properties(rule,value):[];
  if(id===machineKey&&!machineProblem(value))fields.push({kind:'component.machine',id:'layout',label:t('components.machineUI'),value:id});
  if(native.value.has(id))fields.push({kind:'component.tree',label:title('block',id),id:'native',value:id});
  const blocked=!available(id)||!!(rule&&unavailable(rule,props.target,props.format));
  return {id,label:rule?.label??title('block',id),collapsed:folded.value.has(id),fields:blocked?fields.map(f=>({...f,disabled:true})):fields};
}));
function collapse(next: PropertyGroup[]) {
  for (const g of next) if (g.collapsed) folded.value.add(g.id); else folded.value.delete(g.id);
}
function validate(id: string, proposal: { id: string; value: unknown }) {
  if (proposal.id === 'variant'||proposal.id==='native') return;
  const rule = rules.get(id)!;
  const field = fieldsOf(rule).find(f => (f.path ?? 'value') === proposal.id)!;
  if (!validField(effective(id,field),proposal.value)) return field.color ? t('blocks.color') : hint(field,rule);
  if (field.vector && id.endsWith('_box') && !boxFits({ ...record(props.data[id]), [proposal.id]: proposal.value },height(id))) return t('compatibility.bounds',{height:height(id)});
  const next = { ...record(props.data[id]), [proposal.id]: proposal.value };
  if(id===machineKey&&machineProblem(next))return t('components.recipeProblem');
  if (id === 'minecraft:movable' && next.sticky === 'same' && next.movement_type !== 'push_pull') return t('blocks.sticky');
}
function edit(id: string, field: string, value: unknown): Change[] {
  if (!available(id)||unavailable(rules.get(id)!,props.target,props.format)) return [];
  const component = props.data[id];
  const keys = field === 'value' ? [id] : [id,field];
  if (field === 'variant') {
    const next = value === 'custom' ? initial(rules.get(id)!,props.target,props.format) : value === 'enabled';
    // A deliberate boolean/object variant change is one undo stop. Never
    // coerce an object with extension fields through the variant selector.
    return [{ keys: [id], value: undefined }, { keys: [id], value: next }];
  }
  if (id === 'minecraft:map_color' && typeof value === 'string') {
    if (object(component)) keys.push('color');
    if (Array.isArray(read(component,'color') ?? component)) value = [1,3,5].map(i => parseInt(String(value).slice(i,i+2),16));
  }
  if(id==='minecraft:destructible_by_mining'){
    const other=otherMiningField(props.format);
    if(read(component,other)!==undefined)return [{keys:[id,other],value:undefined},{keys,value}];
  }
  return [{ keys, value }];
}
function menu(group: PropertyGroup, index: number): MenuItem[] {
  return [
    { id: 'reset', label: t('common.reset'), icon: 'reset', disabled: !rules.has(group.id)||group.fields.every(f=>f.id==='native')||group.fields.some(f => f.disabled || f.id === 'variant' && f.value !== 'custom') },
    { id: 'up', label: t('components.up'), disabled: index === 0 },
    { id: 'down', label: t('components.down'), disabled: index + 1 === groups.value.length },
    { id: 'source', label: t('workbench.source'), icon: 'code' },
    { id: 'remove', label: t('common.remove'), icon: 'trash' },
  ];
}
function action(id: string, command: string) {
  if (props.locked) return;
  if (command === 'source') return emit('source');
  if (command === 'remove') return emit('edit',[{ keys:[id],value:undefined }]);
  if(command==='reset'&&id===machineKey)return emit('edit',[{keys:[id],value:newMachine()}]);
  if (command === 'reset') return emit('edit',fieldsOf(rules.get(id)!).flatMap(f => edit(id,f.path ?? 'value',f.vector ?? f.initial)));
  const order = [...keys.value], index = order.indexOf(id), to = index + (command === 'up' ? -1 : 1);
  if (to >= 0 && to < order.length) {
    [order[index], order[to]] = [order[to], order[index]];
    emit('reorder',order);
  }
}
defineExpose({open:()=>{opened.value=true;}});
function add(items: Rule[]) {
  if (props.locked || items.some(r => !available(r.key)||Object.hasOwn(props.data,r.key) || blockedReason(r,props.target,props.format))) return;
  for (const rule of items) folded.value.delete(rule.key);
  emit('edit',items.map(r => ({ keys:[r.key],value:rules.has(r.key)?initial(r,props.target,props.format):blockTemplate(nativeHost.ctx,r.key) })));
  revealComponent(host.value,items[0].key);
}
</script>
<template>
  <section ref="host" class="component-list block-components">
    <LPropertyInspector :registry="registry" :label="t('components.installed')" :model-value="groups" :disabled="locked" :validate="validate"
                        :group-menu="menu" reorderable @reorder="emit('reorder',$event.order)" @update:model-value="collapse"
                        @group-action="action" @change="(id, field) => emit('edit',edit(id,field.id,field.value))"/>
    <small v-if="rejectedTint" role="alert">{{ t('blocks.maskTint') }}</small>
    <LButton v-for="key in unknown" :key="key" variant="subtle" class="unknown" icon="code" @click="emit('source')">{{ key }}</LButton>
    <ComponentPicker :platform="platform" v-model="opened" kind="block" :data="data" :target="target" :format="format" :locked="locked"
                     :permutation="permutation" :sdk="catalog.indexedScript" @add="add"/>
  </section>
</template>
<style scoped>
.block-components :deep([data-field="native"]){display:block;padding:0}
.block-components :deep([data-field="native"]>.l-property-label){display:none}
.block-components :deep([data-field="native"]>.l-property-value){display:block;width:100%}
.unknown { max-width: 100%; margin-top: 4px; overflow: hidden; }
</style>
