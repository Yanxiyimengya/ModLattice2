<script setup lang="ts">
import {read,array,text as asText,finite,isObject} from '../../../electron/serialization/values';
import ResourceField from '../resources/ResourceField.vue';
import {computed,ref,watch} from 'vue';
import {LButton,LDialog,LInput,LMenu,LNumber,LPropertyRow,LPropertyGroup,LSelect,LSwitch} from 'lattice-ui';
import {suggestTexture} from '../../../electron/platforms/bedrock/animation/associations';
import {validAlias} from '../../../electron/platforms/bedrock/animationLinks';
import {resourceType} from '../drag';
import {object,plugin,type MotionKind} from '../../../electron/platforms/bedrock/bedrock';
import {entries} from '../../../electron/platforms/bedrock/controllers/model';
import {client,spawn} from '../../../electron/platforms/bedrock/entities/schema';
import {animate,assignMotion,changeName,removeAt} from '../../../electron/platforms/bedrock/entities/edit';
import {msg,t} from '../../../electron/i18n';
import {input,label,options,type EntityEditor} from './editor';
import PreviewReference from '../PreviewReference.vue';
import NativePicker from './NativePicker.vue';
import {spawnFields as spawnSeed,spawnBasics} from '../../../electron/platforms/bedrock/discovery/actions';
import {title,words} from '../../../electron/platforms/bedrock/discovery/native';
import {properties,type Property} from '../../../electron/platforms/bedrock/discovery/properties';
import PropertyNode from './PropertyNode.vue';
import {entityHost} from './fieldHost';
import FilterTree from './FilterTree.vue';
import {nativePicker} from '../native/resources';
import {makeProvider,type Selection} from '../resources/selection';
const {editor:e}=defineProps<{editor:EntityEditor}>();
const emit=defineEmits<{locate:[path:string,clip?:string,alias?:string];reveal:[path:string];create:[kind:MotionKind,alias:string]}>();
const d=[client,'description'];
const render=computed(()=>entries(e.desc.render_controllers));
const running=computed(()=>entries(read(e.entityMap,'scripts','animate')));
const trigger=(k:string)=>running.value.find(r=>r.name===k);
const draft=ref('');
watch(()=>e.side,()=>{draft.value='';});
const createOptions=computed(()=>{
  const kinds:MotionKind[]=e.side==='bp'?['behaviorController','behaviorAnimation']:['controller','animation'];
  return kinds.map(id=>({id,label:plugin(id).label}));
});
function create(kind:MotionKind){
  const alias=draft.value.trim();
  if(alias&&!validAlias(alias))return e.notify(msg('assets.invalidAlias'));
  if(alias&&(Object.hasOwn(e.maps,alias)||trigger(alias)))return e.notify(msg('assets.aliasTaken'));
  emit('create',kind,alias);
}
const dropping=ref<{ids:string[];alias?:string}>();
function drop(event:DragEvent,key?:string){
  const path=event.dataTransfer?.getData(resourceType);
  if(!path||e.locked)return;
  const entry=e.objects.find(o=>o.path===path);
  const ids=(entry?.controllers??entry?.animations??[]).filter(id=>e.picker.exact(id)?.path===path);
  if(ids.length<2&&e.picker.exact(path))return;
  event.preventDefault();event.stopPropagation();
  (event.target as HTMLElement).closest('.l-resource')?.dispatchEvent(new DragEvent('dragleave'));
  if(!ids.length)return e.notify(msg('mob.cannotLink'));
  dropping.value={ids,alias:key};
}
function bind(value:string|null,key?:string){
  if(key&&e.aliasUse.has(key)&&value===null)return e.notify(msg('mob.inUse',{name:key}));
  if(!value){if(key)e.edit(assignMotion(e.side,key,null));return;}
  const row=e.picker.exact(value);
  if(!row)return e.notify(msg('ac.resource',{id:value}));
  const name=key||draft.value.trim()||e.alias(row.id);
  if(!key&&Object.hasOwn(e.maps,name))return e.notify(msg('assets.aliasTaken'));
  if(e.edit(assignMotion(e.side,name,row.id)))draft.value='';
}
function locate(id:string,alias?:string){
  const target=e.picker.exact(id);
  if(target)emit('locate',target.path,target.id,alias);
}
const suggested=computed(()=>{
  if(!e.model?.path||!e.model.id)return;
  const path=suggestTexture(e.catalog,e.model.path,e.model.id);
  if(!path||path===e.texture?.path)return;
  return e.textures.find(t=>t.path===path);
});
function model(value:string|null){
  const item=e.models.find(row=>row.value===value||row.drop===value);
  if(!value)return e.set([...d,'geometry','default'],undefined);
  if(!item?.id||e.models.filter(m=>m.id===item.id).length!==1)return e.notify(msg('mob.cannotLink'));
  e.set([...d,'geometry','default'],item.id);
}
function texture(value:string|null){
  const item=e.textures.find(row=>row.value===value);
  if(!value)return e.set([...d,'textures','default'],undefined);
  if(!item?.id)return e.notify(msg('mob.cannotLink'));
  e.set([...d,'textures','default'],item.id);
}
const renders=computed(()=>nativePicker(e.catalog,'render').provider);
const materials=computed(()=>{
  const local=new Set(e.objects.flatMap(row=>!row.issue && row.defaultMaterial?[row.defaultMaterial]:[]));
  for(const value of Object.values(e.desc.materials??{}))if(typeof value==='string' && value)local.add(value);
  return makeProvider([...local].map(id=>({id,name:id,kind:'material',type:label('material'),origin:'project' as const})));
});
const effects=computed(()=>[
  {key:'particle_effects',label:label('particle'),provider:nativePicker(e.catalog,'particle').provider},
  {key:'sound_effects',label:label('sound'),provider:nativePicker(e.catalog,'sound').provider}
]);
function reveal(p:Selection,id:string) {
  const path=p.exact(id)?.path;
  if(path)emit('reveal',path);
}
function editEffect(key:string,name:string,event?:Event){
  const ids=new Set(Object.values(e.desc.animations??{}));
  const refs=e.objects.flatMap(o=>Object.entries(o.controllerEffects??{}).flatMap(([id,fx])=>ids.has(id)?fx[key]??[]:[]));
  const next=event?input(event).trim():null;
  if(event)(event.target as HTMLInputElement).value=name;
  e.edit(changeName([...d,key,name],next,refs));
}
const pendingFx=ref<{key:string;alias:string}>();
watch(()=>[e.path,e.page],()=>{pendingFx.value=undefined});
function addEffect(key:string){
  const name=key==='particle_effects'?'effect':'sound';
  let alias=name;
  for(let i=2;Object.hasOwn(e.desc[key]??{},alias);i++)alias=name+'_'+i;
  pendingFx.value={key,alias};
}
function applyEffect(value:string|null){
  const draft=pendingFx.value;
  if(!draft || !value || e.locked)return;
  const alias=draft.alias.trim();
  if(!validAlias(alias) || Object.hasOwn(e.desc[draft.key]??{},alias))return e.notify(msg('assets.invalidAlias'));
  if(e.set([...d,draft.key,alias],value))pendingFx.value=undefined;
}
const rule=computed(()=>{
  const row=read(e.spawns,'conditions',e.condition);
  return isObject(row)?row:undefined;
});
const rulePath=computed(()=>[spawn,'conditions',e.condition]);
const spawnFields=[
  ['weight','minecraft:weight','default',1],['lightMin','minecraft:brightness_filter','min',0],
  ['lightMax','minecraft:brightness_filter','max',15],['herdMin','minecraft:herd','min_size',1],['herdMax','minecraft:herd','max_size',1]
] as const;
const host=entityHost(e);
const spawnSpec=(id:string)=>properties(e.ctx,'spawn',id);
const extraBasics=computed(()=>['brightness_filter','weight','herd'].flatMap<{id:string;value:unknown;spec:Property}>(id=>{
  const value=rule.value?.['minecraft:'+id],spec=spawnSpec(id);
  if(!spec||!value)return [];
  if(Array.isArray(value))return [{id,value,spec}];
  const object=spec.choices?.find(x=>x.type==='object')??spec;
  const keys=new Set<string>(spawnFields.filter(row=>row[1]==='minecraft:'+id).map(row=>row[2]));
  return [{id,value:Object.fromEntries(Object.entries(value).filter(([k])=>!keys.has(k))),
    spec:{...object,required:[],fields:Object.fromEntries(Object.entries(object.fields??{}).filter(([k])=>!keys.has(k)))}}];
}));
const extraSpawn=(id:string)=>spawnSeed(id,e.ctx.version,e.id,Object.keys(e.data.events));
const installed=computed(()=>Object.keys(rule.value??{}).filter(k=>k.startsWith('minecraft:')).map(k=>k.slice(10)));
const available=(id:string)=>!!extraSpawn(id);
function addCondition(id:string){
  const seed=extraSpawn(id);
  if(seed&&!installed.value.includes(id))e.set([...rulePath.value,'minecraft:'+id],seed);
}
function removeCondition(){
  const i=e.condition;if(e.edit(removeAt([spawn,'conditions'],i)))e.condition=Math.max(0,i-1);
}
</script>
<template>
  <small v-if="e.linked&&!e.linked.ready">{{ label(e.linked.file?'cannotLink':'missingPart') }}</small>
  <template v-else-if="e.page==='appearance'">
    <div class="mob-appearance">
      <PreviewReference :importable="!e.locked" :label="label('model')" :options="e.models" :value="e.model?.value" :external="e.look.localModel" @bind="model" @locate="emit('locate',$event)"/>
      <PreviewReference texture :importable="!e.locked" :label="label('texture')" :options="e.textures" :value="e.texture?.path" :external="e.look.localTexture" @bind="texture" @locate="emit('locate',$event)"/>
      <div v-if="suggested" class="mob-suggestion">
        <small v-if="read(e.desc,'textures','default')">{{ t('mob.currentTexture',{name:asText(read(e.desc,'textures','default'))??''}) }}</small>
        <LButton data-match-texture icon="link" variant="subtle" :disabled="e.locked" :title="suggested.path"
          @click="texture(suggested.value)">{{ t('mob.useTexture',{name:suggested.label}) }}</LButton>
      </div>
      <LPropertyRow :label="label('material')">
        <ResourceField :provider="materials" :label="label('material')" :disabled="e.locked"
          :model-value="asText(read(e.desc,'materials','default'))??null" @update:model-value="e.set([...d,'materials','default'],$event??undefined)">
          <template #input>
            <LInput :disabled="e.locked" data-mob-material :label="label('material')" :model-value="asText(read(e.desc,'materials','default'))??''" @change="e.set([...d,'materials','default'],input($event))"/>
          </template>
        </ResourceField>
      </LPropertyRow>
      <strong>{{ label('render') }}</strong>
      <template v-for="r in render" :key="r.index+r.name">
        <ResourceField v-if="r.simple" data-mob-render :label="label('render')" :provider="renders" :model-value="r.name" :disabled="e.locked"
          @locate="reveal(renders,$event)" @update:model-value="$event ? e.set([...d,'render_controllers',r.index],r.expression===undefined?$event:{[$event]:r.expression}) : e.edit(removeAt([...d,'render_controllers'],r.index))"/>
        <small v-else>{{ r.name }}</small>
      </template>
      <ResourceField v-if="!render.length" :label="label('render')" :provider="renders" :disabled="e.locked" :model-value="null"
        @locate="reveal(renders,$event)" @update:model-value="$event && e.set([...d,'render_controllers'],[$event])"/>
    </div>
    <LPropertyGroup v-for="fx in effects" :key="fx.key" :label="fx.label">
      <div v-for="(value,key) in e.desc[fx.key]" :key="key" class="mob-record">
        <div class="mob-line">
          <LInput :data-fx-name="fx.key" :label="label('alias')" :model-value="String(key)" @change="editEffect(fx.key,String(key),$event)"/>
          <LButton icon="close" icon-only variant="subtle" :label="label('remove')" @click="editEffect(fx.key,String(key))"/>
        </div>
        <template v-if="typeof value==='string'">
          <ResourceField :label="fx.label" :provider="fx.provider" :disabled="e.locked" :model-value="value||null"
            @locate="reveal(fx.provider,$event)" @update:model-value="$event ? e.set([...d,fx.key,String(key)],$event) : editEffect(fx.key,String(key))">
            <template #input>
              <LInput :data-mob-fx="fx.key" :label="fx.label" :model-value="value" :disabled="e.locked" @change="input($event).trim()?e.set([...d,fx.key,String(key)],input($event).trim()):editEffect(fx.key,String(key))"/>
            </template>
          </ResourceField>
        </template>
      </div>
      <div v-if="pendingFx?.key===fx.key" class="mob-record">
        <div class="mob-line">
          <LInput v-model="pendingFx.alias" :data-fx-name="fx.key" :label="label('alias')"/>
          <LButton icon="close" icon-only variant="subtle" :label="t('common.cancel')" @click="pendingFx=undefined"/>
        </div>
        <ResourceField :label="fx.label" :provider="fx.provider" :disabled="e.locked" :model-value="null" @update:model-value="applyEffect">
          <template #input>
            <LInput :data-mob-fx="fx.key" :label="fx.label" :disabled="e.locked" model-value="" @change="applyEffect(input($event).trim())"/>
          </template>
        </ResourceField>
      </div>
      <LButton v-else icon="plus" variant="subtle" :data-new-fx="fx.key" @click="addEffect(fx.key)">{{ fx.label }}</LButton>
    </LPropertyGroup>
  </template>
  <template v-else-if="e.page==='motions'">
    <div class="mob-line">
      <LInput v-model="draft" data-mob-alias :label="label('alias')" :placeholder="label('alias')"/>
      <LMenu :items="createOptions" :label="label('binding')" @select="create($event as MotionKind)">
        <template #trigger="{toggle}"><LButton variant="subtle" data-mob-create-motion icon="plus" :title="label('binding')" @click="toggle">{{ label('binding') }}</LButton></template>
      </LMenu>
    </div>
    <div @drop.capture="drop($event)">
      <ResourceField :import-kind="e.side" :disabled="e.locked" data-mob-motion :provider="e.picker.provider" :types="e.picker.types" :model-value="null" :label="label('animation')" @update:model-value="bind($event)" @locate="locate"/>
    </div>
    <LDialog :model-value="!!dropping" :title="t('ac.definition')" @update:model-value="dropping=undefined">
      <LButton v-for="id in dropping?.ids" :key="id" data-drop-choice variant="subtle" @click="bind(id,dropping?.alias);dropping=undefined">{{ id }}</LButton>
    </LDialog>
    <section v-for="(value,k) in e.maps" :key="k" class="mob-record" :data-mob-binding="k">
      <div class="mob-line">
        <span class="mob-alias" :title="String(value)" @dblclick="locate(value,String(k))">
          <code>{{ k }}</code>
        </span>
        <template v-if="typeof value==='string' && e.picker.exact(value)">
          <LButton icon="folder" icon-only variant="subtle" :label="t('workbench.locate')" :title="t('workbench.locate')" :data-reveal-ref="k"
            @click="emit('reveal',e.picker.exact(value)!.path)"/>
          <LButton icon="arrowUpRight" variant="subtle" icon-only :label="t('workbench.goTo')" :title="t('workbench.goTo')" :data-motion-ref="k" @click="locate(value,String(k))"/>
        </template>
        <LButton variant="subtle" icon="close" icon-only :label="label('remove')" @click="bind(null,String(k))"/>
      </div>
      <template v-if="typeof value==='string'">
        <div @drop.capture="drop($event,String(k))" @dblclick="locate(value,String(k))">
        <ResourceField :import-kind="e.side" :disabled="e.locked" :title="value" :provider="e.picker.provider" :types="e.picker.types" :model-value="value" :label="label('animation')" @update:model-value="bind($event,String(k))" @locate="emit('reveal',e.picker.exact(value)!.path)"/>
        </div>
        <LSwitch data-auto :label="label('autoplay')" :model-value="!!trigger(String(k))" @update:model-value="e.edit(animate(e.side,String(k),$event?'':null))"/>
        <LInput v-if="trigger(String(k))" data-auto-expression :model-value="String(trigger(String(k))?.expression??'')" :label="label('condition')" :placeholder="label('condition')+' / MoLang'" @change="e.edit(animate(e.side,String(k),input($event)))"/>
      </template>
      <small v-else>{{ label('readonly') }}</small>
    </section>
  </template>
  <template v-else-if="e.page==='spawn'">
    <LPropertyRow :label="label('population')">
      <LSelect data-population :label="label('population')" :options="options(['animal','monster','water_animal','ambient','underground_water_animal'])" :model-value="asText(read(e.spawns,'description','population_control'))??''" @update:model-value="e.set([spawn,'description','population_control'],$event)"/>
    </LPropertyRow>
    <template v-if="object(rule)">
      <div class="mob-line">
        <LSwitch :label="label('surface')" :model-value="!!rule['minecraft:spawns_on_surface']" @update:model-value="e.set([...rulePath,'minecraft:spawns_on_surface'],$event?{}:undefined)"/>
        <LButton icon="trash" icon-only variant="subtle" :label="label('remove')" :disabled="array(e.spawns.conditions).length<2" @click="removeCondition"/>
      </div>
      <LPropertyRow v-for="[name,key,field,initial] in spawnFields" :key="name" :label="label(name)">
        <LNumber v-if="!Array.isArray(rule[key])" :data-spawn="name" :label="label(name)" :model-value="finite(read(rule,key,field))??initial" :min="0" :max="name.startsWith('light')?15:1e6" :precision="0" @update:model-value="e.set([...rulePath,key,field],$event)"/>
      </LPropertyRow>
      <details v-for="entry in extraBasics" :key="entry.id" :data-spawn-more="entry.id">
        <summary>{{ title('spawn',entry.id) }} / {{ words('more') }}</summary>
        <PropertyNode :host="host" :path="[...rulePath,'minecraft:'+entry.id]" :spec="entry.spec"
          :name="entry.id" :component="entry.id" :value="entry.value" root/>
      </details>
      <NativePicker kind="spawn" :omit="[...installed,...spawnBasics]" :available="available" @choose="addCondition"/>
      <div v-for="id in installed.filter(k=>!spawnBasics.includes(k))" :key="id" class="mob-record">
        <div class="mob-line">
          <strong>{{ title('spawn',id) }}</strong>
          <LButton v-if="available(id)" icon="trash" icon-only variant="subtle" :label="label('remove')" @click="e.set([...rulePath,'minecraft:'+id],undefined)"/>
        </div>
        <PropertyNode v-if="spawnSpec(id)" :host="host" :spec="spawnSpec(id)!" :value="rule['minecraft:'+id]"
          :name="id" :component="id" :path="[...rulePath,'minecraft:'+id]" root/>
        <small v-else>{{ label('readonly') }}</small>
      </div>
      <FilterTree :editor="e" subject="biome" :path="[...rulePath,'minecraft:biome_filter']" :value="rule['minecraft:biome_filter']"/>
    </template>
  </template>
</template>
<style scoped>
.mob-suggestion { display:grid; gap:4px; margin:0 5px 8px; overflow-wrap:anywhere; }
.mob-suggestion .l-button { min-width:0; justify-self:start; max-width:100%; overflow:hidden; }
.mob-appearance { display:grid; grid-template-columns:minmax(0,1fr); gap:7px; }
.mob-alias { cursor:pointer; overflow:hidden; white-space:nowrap; text-overflow:ellipsis; }
.mob-alias code { font-weight:600; color:var(--l-text); }
.mob-alias:hover code { color:var(--l-accent); }
[data-drop-choice] { display:flex; width:100%; justify-content:start; }
</style>
