<script setup lang="ts">
import {supportsComponent} from '../../../electron/platforms/bedrock/componentContract';
import {read,array,text as asText} from '../../../electron/serialization/values';
import {computed,nextTick,ref,watch} from 'vue';
import {needsLocalEvent} from '../../../electron/platforms/bedrock/discovery/templates';
import {LDialog,LButton,LInput,LNumber,LPropertyGroup,LPropertyRow,LSwitch,LMenu,LSelect} from 'lattice-ui';
import type {MotionKind} from '../../../electron/platforms/bedrock/bedrock';
import {t,msg} from '../../../electron/i18n';
import {root,kinds,spawn,spawnCondition} from '../../../electron/platforms/bedrock/entities/schema';
import {object} from '../../../electron/platforms/bedrock/bedrock';
import type {Target} from '../../../electron/platforms/bedrock/compatibility/target';
import ComponentPicker from '../ComponentPicker.vue';
import {entityChoices,entityMatches} from './choices';
import type {Rule} from '../../../electron/platforms/bedrock/components';
import Components from '../Components.vue';
import TradeLink from '../trade/TradeLink.vue';
import LootLink from '../loot/LootLink.vue';
import {append} from '../../../electron/platforms/bedrock/entities/edit';
import {forms,input,label,pieces,type EntityEditor} from './editor';
import ComponentEditor from './ComponentEditor.vue';
import Bindings from './Bindings.vue';
import Scalar from './Scalar.vue';
import LifeStages from './LifeStages.vue';
import EventEditor from './EventEditor.vue';
const {editor:e}=defineProps<{editor:EntityEditor;target:Target;resource:string;order?:string[]}>();
const emit=defineEmits<{
  source:[];localize:[];name:[value:string];locate:[path:string,clip?:string,alias?:string];
  create:[kind:MotionKind,alias:string]; reveal:[path:string];
  reorder:[order:string[]];edit:[changes:{keys:(string|number)[];value:unknown}[]]
}>();
const platform=computed(()=>e.catalog.platforms?.find(r=>r.path===e.path)?.scope);
const base=computed(()=>Object.fromEntries(Object.entries(e.data.components).filter(([key])=>['minecraft:health','minecraft:movement','minecraft:collision_box'].includes(key))));
const name=computed(()=>e.page==='events'?e.event:e.page==='properties'?e.prop:e.page==='groups'?e.group:'');
const choices=(v:unknown)=>Array.isArray(v)?array(v).filter(name=>typeof name==='string'):undefined;
const property=computed(()=>e.data.properties[e.prop]);
function rename(ev?:Event){
  if(e.page!=='events'&&e.page!=='groups'&&e.page!=='properties')return;
  const next=ev?input(ev).trim():null;
  if(ev)(ev.target as HTMLInputElement).value=name.value;
  e.rename(e.page,name.value,next);
}
const host=ref<HTMLElement>();
const folded=ref(false);
const search=ref('');
const pendingHook=ref(''),localEvent=ref('');
function bindHook(){
  if(!pendingHook.value||!Object.hasOwn(e.data.events,localEvent.value))return;
  e.addComponent(pendingHook.value,localEvent.value);
  pendingHook.value='';
}
watch(()=>e.id,()=>{pendingHook.value=''});
function addComponent([rule]:Rule[]){
  if(!rule||e.locked||!supportsComponent('entity',rule.key,platform.value))return;
  search.value='';
  if(!e.groupMode)e.open('components');
  if(needsLocalEvent(rule.key)){
    if(!Object.keys(e.data.events).length)return e.notify(msg('components.discovery.needsEvent'));
    pendingHook.value=rule.key;localEvent.value='';return;
  }
  e.addComponent(rule.key);
  requestAnimationFrame(()=>{
    const row=host.value?.querySelector<HTMLElement>('[data-mob-row][aria-pressed=true]');
    row?.scrollIntoView({block:'nearest'});
    const field=host.value?.querySelector<HTMLElement>('[data-mob-remove-component]')?.closest('fieldset');
    const input=field?.querySelector<HTMLElement>('[data-field] input');
    // Preserve document undo immediately after adding a component.
    (row??field)?.focus({preventScroll:true});
    (input??field?.querySelector('[data-mob-remove-component]'))?.scrollIntoView({block:'nearest'});
  });
}
const list=computed(()=>Object.keys(e.page==='properties'?e.data.properties:e.components)
  .filter(id=>entityMatches(id,search.value)));
watch([list,()=>e.component,()=>e.prop],()=>{
  if(!search.value.trim()||!list.value.length||!['components','properties'].includes(e.page))return;
  const isProp=e.page==='properties';
  if(!list.value.includes(isProp?e.prop:e.component))e.choose(isProp?'properties':'components',list.value[0]);
});
const sections=computed(()=>e.page==='events'||e.page==='groups'?[e.page,...forms]:forms);
function heading(key:string){
  const title=label(key==='overview'?'summary':key);
  return ['components','properties','groups','events'].includes(key)?title+' ('+Object.keys(e.data[key]).length+')':title;
}
function newProp(kind:string){
  e.addNamed('properties',kind);
  search.value='';
  void nextTick(()=>{const el=host.value?.querySelector<HTMLInputElement>('[data-mob-name] input');el?.focus();el?.select();});
}
watch(()=>e.page,()=>{
  search.value='';folded.value=false;
  void nextTick(()=>host.value?.querySelector('[data-mob-form="'+e.page+'"]')?.scrollIntoView({block:'nearest'}));
});
function change(key:EntityEditor['page'],closed:boolean){
  if(closed && (key==='events'||key==='groups'))e.open('overview');
  else if(closed){folded.value=true;e.filter=undefined;}
  else{folded.value=false;e.open(key);}
}
const conditions=computed(()=>(Array.isArray(e.spawns.conditions)?e.spawns.conditions:[]).map((r:unknown,i:number)=>({
  value:String(i),label:label('condition')+' '+(i+1)+(read(r,'minecraft:biome_filter','value')?' ('+read(r,'minecraft:biome_filter','value')+')':'')
})));
</script>
<template>
  <aside ref="host" class="inspector semantic mob-inspector" @keydown.enter="($event.target as HTMLElement).tagName==='INPUT'&&($event.target as HTMLElement).blur()">
    <LButton v-if="!e.id" icon="code" @click="emit('source')">{{ label('source') }}</LButton>
    <template v-else>
      <header :title="e.path">
        <div class="mob-line">
          <LInput data-mob-label :label="t('inspector.name')" :title="t('library.gameName')" :disabled="e.locked" :model-value="e.entry?.gameName??''" @change="emit('name',input($event))"/>
          <LButton icon="list" variant="subtle" icon-only :label="t('commands.localize')" :title="t('commands.localize')" @click="emit('localize')"/>
        </div>
        <code class="mob-id" :title="e.id">{{ e.id }}</code>
      </header>
      <LPropertyGroup v-for="p in sections" :key="p" :data-mob-form="p" :label="heading(p)"
        :collapsed="folded||p!==e.page" @update:collapsed="change(p,$event)">
        <fieldset v-if="!folded&&p===e.page" class="mob-fields" tabindex="-1" :disabled="e.locked" :key="e.page+'/'+e.side">
          <template v-if="e.page==='overview'">
        <LSwitch v-for="[key,title] in [['is_spawnable','egg'],['is_summonable','summon']]" :key="key" :data-field="key" :label="label(title)" :model-value="!!read(e.body,'description',key)" @update:model-value="e.set([root,'description',key],$event)"/>
        <LifeStages :editor="e" :key="e.id"/>
        <Components :platform="platform" kind="entity" @pick-entity="e.picking=true" :resource="resource" :data="base" :order="order" :format="asText(e.source?.format_version)??''" :target="target" :locked="e.locked" reorderable
          @reorder="emit('reorder',$event)" @edit="emit('edit',$event)" @source="emit('source')"/>
        <TradeLink :data="e.data.components" @change="(keys,v)=>e.set([root,'components',...keys],v)" @source="emit('source')"/>
        <LootLink kind="entity" :data="e.data.components" @change="(keys,v)=>e.set([root,'components',...keys],v)" @source="emit('source')"/>
      </template>
      <template v-else>
        <div v-if="e.page==='motions'" class="mob-sides">
          <LButton v-for="side in (['bp','rp'] as const)" :key="side" :data-mob-side="side" variant="subtle" :icon="side==='bp'?'code':'color'"
            :aria-pressed="side===e.side" :title="label(side==='bp'?'server':'client')" @click="e.side=side">{{ side.toUpperCase() }}</LButton>
        </div>
        <div v-if="e.linked?.file" class="mob-line">
          <span class="mob-spacer"/>
          <LButton icon="code" icon-only variant="subtle" :label="label('source')" :title="e.linked.file.path" @click="emit('locate',e.linked.file.path)"/>
        </div>
        <template v-if="e.linked&&!e.linked.ready">
          <small v-if="e.linked.duplicate">{{ label('duplicate') }}</small>
          <small v-else-if="e.part==='client'&&!e.hasRP">{{ label('noRP') }}</small>
          <LButton v-else-if="!e.linked.file" data-mob-create-part icon="plus" :title="e.part==='client'?label('fallback'):undefined" @click="e.createPart(e.part!)">{{ label(e.part==='client'?'createClient':'createSpawn') }}</LButton>
          <small v-else>{{ label('cannotLink') }}</small>
        </template>
        <template v-else>
        <div v-if="e.page==='spawn'" class="mob-line">
          <LSelect :options="conditions" :label="label('conditions')" :model-value="String(e.condition)" @update:model-value="e.condition=Number($event)"/>
          <LButton icon="plus" variant="subtle" icon-only :label="label('newCondition')" @click="e.edit(append([spawn,'conditions'],spawnCondition()));e.condition=conditions.length"/>
        </div>
        <template v-if="e.page==='components'||e.page==='properties'">
          <div class="mob-line">
            <LInput v-model="search" icon="search" :label="label('search')" :placeholder="label('search')"/>
            <LMenu v-if="e.page==='properties'" :items="kinds.map(id=>({id,label:id}))" :label="label('newProp')" @select="newProp">
              <template #trigger="{toggle}"><LButton data-mob-new icon="plus" icon-only :label="label('newProp')" :title="label('newProp')" variant="subtle" @click="toggle"/></template>
            </LMenu>
            <LButton v-else data-mob-add-component icon="plus" icon-only :disabled="e.locked" variant="subtle" :label="t('components.add')" :title="t('components.add')" @click="e.picking=true"/>
          </div>
          <div class="mob-choices">
            <LButton v-for="id in list" :key="id" variant="subtle" :data-mob-row="id" :title="id"
              :aria-pressed="id===(e.page==='components'?e.component:e.prop)" @click="e.choose(e.page==='components'?'components':'properties',id)">
              <span>{{ label(id) }}</span>
              <small>{{ e.page==='properties'?read(e.data.properties,id,'type'):read(e.components,id,'priority')??'' }}</small>
            </LButton>
            <small v-if="!list.length">{{ label('emptyList') }}</small>
          </div>
        </template>
        <div v-if="name && (e.page!=='properties'||list.includes(name))" class="mob-line">
          <LInput data-mob-name :title="name" :model-value="name" :label="label('identifier')" @change="rename($event)"/>
          <LButton data-mob-delete icon="trash" icon-only variant="subtle" :label="label('remove')" @click="rename()"/>
        </div>
        <ComponentEditor v-if="e.page==='components'&&list.includes(e.component)||e.page==='groups'" :editor="e" :key="e.group+'/'+e.component"/>
        <EventEditor v-if="e.page==='events'&&e.action" :key="e.event+e.branch" :editor="e"/>
        <template v-if="e.page==='properties'&&list.includes(e.prop)&&object(property)">
          <div class="mob-line"><strong>{{ label('type') }}</strong><code>{{ property.type }}</code></div>
          <template v-if="kinds.some(name=>name===read(property,'type'))">
            <LSwitch :label="label('clientSync')" data-mob-sync :model-value="!!property.client_sync" @update:model-value="e.set([...e.propertyPath,'client_sync'],$event)"/>
            <LInput v-if="property.type==='enum'&&Array.isArray(property.values)" data-mob-values :label="label('values')" :model-value="property.values.join(', ')" @change="e.set([...e.propertyPath,'values'],pieces(input($event)))"/>
            <template v-if="Array.isArray(property.range)">
              <LPropertyRow v-for="(n,i) in property.range" :key="i" :label="label(i?'upper':'lower')">
                <LNumber :data-mob-range="i" :label="label(i?'upper':'lower')" :model-value="n" :min="-1e9" :max="1e9" :precision="property.type==='int'?0:4" @update:model-value="e.set([...e.propertyPath,'range',i],$event)"/>
              </LPropertyRow>
            </template>
            <strong>{{ label('default') }}</strong>
            <Scalar :key="e.prop" data-mob-default :value="property.default" :choices="choices(property.values)" flexible @change="e.set([...e.propertyPath,'default'],$event)"/>
          </template>
        </template>
        <Bindings v-if="['appearance','motions','spawn'].includes(e.page)" :editor="e" @locate="(path,clip,alias)=>emit('locate',path,clip,alias)"
          @reveal="emit('reveal',$event)" @create="(kind,alias)=>emit('create',kind,alias)"/>
        </template>
      </template>
        </fieldset>
      </LPropertyGroup>
    </template>
    <LDialog :model-value="!!pendingHook" :title="pendingHook" @update:model-value="pendingHook=''">
      <LSelect v-model="localEvent" :label="label('events')" :options="Object.keys(e.data.events).map(value=>({value,label:value}))"/>
      <LButton :disabled="!localEvent||e.locked" icon="plus" @click="bindHook">{{ t('common.add') }}</LButton>
    </LDialog>
    <ComponentPicker :platform="platform" v-model="e.picking" kind="entity" :collection="entityChoices" :data="e.components" :target="target"
      :format="e.ctx.format??target.version" :locked="e.locked" @add="addComponent"
      :scope="e.groupMode?t('mob.groupTarget',{name:e.group}):label('global')"/>
  </aside>
</template>
<style>
.inspector.mob-inspector { --l-control-h:26px; }
.mob-inspector .mob-spacer { flex:1; }
.mob-inspector > header { display:grid; grid-template-columns:minmax(0,1fr); gap:3px; padding:5px 5px 8px; }
.mob-inspector header .mob-id { padding-left:4px; overflow:hidden; white-space:nowrap; text-overflow:ellipsis; }
.mob-inspector .mob-fields { margin:0; padding:3px; border:0; min-inline-size:0; display:grid; grid-template-columns:minmax(0,1fr); gap:9px; }
.mob-inspector .l-property-content:not([hidden]) { display:grid;grid-template-columns:minmax(0,1fr);gap:7px; }
.mob-inspector .mob-line { display:flex;gap:5px;align-items:center;min-width:0; }
.mob-inspector .mob-line>:first-child { flex:1;min-width:0; }
.mob-inspector .mob-line>* { min-width:0; }
.mob-inspector .mob-record { display:grid;grid-template-columns:minmax(0,1fr);gap:6px;border-top:1px solid var(--l-line);padding-block:7px;min-width:0; }
.mob-inspector strong { font:500 12px var(--l-font);color:var(--l-text-2);overflow-wrap:anywhere; }
.mob-inspector code,.mob-inspector small { font:11px/1.5 var(--l-mono);color:var(--l-text-2);user-select:text;overflow-wrap:anywhere; }
.mob-inspector .mob-id { color:var(--l-text-3); }
.mob-inspector .mob-up .l-icon { transform:rotate(180deg); }
.mob-inspector .type-button { font:600 12px var(--l-mono);padding:0 6px; }
.mob-inspector .mob-file { overflow:hidden; white-space:nowrap; text-overflow:ellipsis; }
.mob-choices { display:grid; grid-template-columns:minmax(0,1fr); max-height:clamp(104px,21vh,220px); overflow:auto; border-block:1px solid var(--l-line); padding:3px; }
.mob-choices .l-button { justify-content:space-between; padding-inline:7px; font-weight:400; }
.mob-choices span { overflow:hidden;white-space:nowrap;text-overflow:ellipsis; }
.mob-sides { display:grid; grid-template-columns:repeat(2,minmax(0,1fr)); gap:4px; }
.mob-sides .l-button { padding-inline:6px; font-size:12px; gap:5px; min-width:0; }
.mob-inspector .l-button[aria-pressed=true] { background:var(--l-accent-soft); color:var(--l-accent); }
</style>
