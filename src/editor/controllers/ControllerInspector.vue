<script setup lang="ts">
import ResourceField from '../resources/ResourceField.vue';
import { computed, nextTick, ref, watch } from 'vue';
import { LButton, LIcon, LInput, LMenu, LNumber, LPropertyGroup, LPropertyRow, LSelect, LSwitch } from 'lattice-ui';
import { t } from '../../../electron/i18n';
import { entries, list, type ListField } from '../../../electron/platforms/bedrock/controllers/model';
import { switches } from '../../../electron/platforms/bedrock/controllers/preview';
import { validAlias } from '../../../electron/platforms/bedrock/animationLinks';
import PreviewReference from '../PreviewReference.vue';
import StateActions from './StateActions.vue';
import ConditionField from './ConditionField.vue';
import type { ControllerEditor } from './editor';
const {editor:e}=defineProps<{editor:ControllerEditor}>();
const emit=defineEmits<{source:[];locate:[path:string,id?:string]}>();
const names=computed(()=>e.names.map(value=>({value,label:value})));
const owners=computed(()=>[{label:t('ac.standalone'),value:''},...e.owners.map(o=>({value:o.entry.path,label:o.info.id}))]);
const alias=ref(''), animate=ref(true), bindings=ref(true), queries=ref(true);
const host=ref<HTMLElement>();
const edges=computed(()=>entries(e.state.transitions));
const animations=computed(()=>entries(e.state.animations));
const available=computed(()=>Object.entries(e.owner?.info.animations??e.linkedActor?.refs??{})
  .filter(([alias,id])=>id!==e.id && validAlias(alias) && !animations.value.some(a=>a.name===alias))
  .map(([alias,id])=>({id:alias,label:alias+' ('+id+')'})));
watch(()=>[e.ownerPath,e.id,e.suggested],()=>{ alias.value=e.suggested; },{immediate:true});
watch(()=>[e.name,e.edge],()=>{if (e.edge>=0) void nextTick(()=>host.value?.querySelector('.transition.active')?.scrollIntoView({block:'nearest'}));});
function locate(value:string) {
  const row=e.picker.exact(value);
  if (row) emit('locate',row.path,row.id);
}
function text(event:Event,current?:string) {
  const el=event.target as HTMLInputElement;
  const value=el.value;
  if (current!==undefined) el.value=current;
  return value;
}
function order(field:ListField,index:number,move:-1|1) {
  e.row(field,{index,move});
  if (field==='transitions') e.select(e.name,index+move);
}
function appendEdge() {
  const target=e.names.find(n=>n!==e.name) ?? e.name;
  e.select(e.name,edges.value.length);
  e.row('transitions',{add:{[target]:'0.0'}});
}
function appendAlias() {
  let name='clip';
  for(let i=2;Object.hasOwn(e.refs,name)||animations.value.some(r=>r.name===name);i++) name='clip_'+i;
  e.row('animations',{add:name});
}
function weight(index:number,key:string,expression:string) {
  e.row('animations',{index,value:expression.trim()?{[key]:expression}:key});
}
</script>

<template>
  <aside ref="host" class="inspector semantic ac-inspector" @keydown.enter="($event.target as HTMLInputElement).tagName==='INPUT' && ($event.target as HTMLInputElement).blur()">
    <header class="line">
      <LInput data-ac-id :label="t('ac.controller')" :title="e.id" :model-value="e.id" :disabled="e.locked" @change="e.identify(text($event,e.id).trim())"/>
      <LButton v-if="e.ids.length>1" data-ac-remove-def icon="trash" icon-only variant="subtle" :disabled="e.locked" :label="t('ac.removeDef')" :title="t('ac.removeDef')" @click="e.removeDefinition()"/>
    </header>
    <div v-for="name in e.overlap" :key="name" class="line">
      <small role="alert">{{ t('mob.alsoPlaying',{name}) }}</small>
      <LButton v-if="e.owner?.info.key!=='minecraft:attachable'" data-stop-direct variant="subtle" icon="close"
        :disabled="e.locked||e.binding" @click="e.stopDirect(name)">{{ t('mob.stopDirect') }}</LButton>
    </div>
    <template v-if="e.name">
      <div v-if="e.chosen.length>1" class="line">
        <strong>{{ t('ac.multiple',{count:e.chosen.length}) }}</strong>
        <LButton icon="trash" icon-only variant="subtle" :label="t('ac.delete')" :disabled="e.locked||e.chosen.length===e.names.length" @click="e.removeStates()"/>
      </div>
      <template v-else>
      <LPropertyGroup :label="t('ac.state')">
        <div class="line">
          <LInput data-ac-name :model-value="e.name" :label="t('ac.state')" :disabled="e.locked" @change="e.rename(text($event,e.name).trim())"/>
          <LButton data-ac-start icon-only icon="star" variant="subtle" :label="t('ac.setStart')" :title="t('ac.setStart')" :aria-pressed="e.name===e.start"
            :disabled="e.locked" @click="e.field(['initial_state'],e.name)"/>
          <LButton data-ac-enter icon-only icon="eye" variant="subtle" :label="t('ac.enter')" :title="t('ac.enter')" @click="e.enter(e.name)"/>
          <LButton data-ac-delete icon-only icon="trash" variant="subtle" :label="t('ac.delete')" :title="t('ac.delete')"
            :disabled="e.locked||e.names.length<=1" @click="e.rename(null)"/>
        </div>

      </LPropertyGroup>
      <LPropertyGroup :label="t(e.side==='rp'?'ac.animation':'ac.call')+' ('+animations.length+')'" :disabled="e.locked">
        <template v-for="r in animations" :key="JSON.stringify([e.name,r.index,r.name])">
          <div v-if="r.simple" class="record" :data-ac-clip="r.index">
            <div class="line">
              <ResourceField :import-kind="e.side" :provider="e.picker.provider" :types="e.picker.types" :model-value="e.refs[r.name]??null"
                :label="t('ac.motion')" :disabled="e.locked" @update:model-value="e.choose($event,r.index)" @locate="locate"/>
              <LButton v-if="animations.length>1" class="up" :disabled="e.locked || r.index===0" icon-only icon="chevronDown" variant="subtle"
                :label="t('ac.up')" @click="order('animations',r.index,-1)"/>
              <LButton :disabled="e.locked" icon="close" icon-only variant="subtle" :label="t('ac.remove')" @click="e.row('animations',{index:r.index})"/>
            </div>
            <div class="line">
              <LInput :label="t('assets.alias')" :title="t('assets.alias')" :disabled="e.locked" :model-value="r.name" @change="e.changeAlias(r.index,text($event,r.name))"/>
              <LInput v-if="e.side==='rp' || r.expression!==undefined" :label="t('ac.weight')" :placeholder="t('ac.weight')" :disabled="e.locked"
                :model-value="String(r.expression??'')" @change="weight(r.index,r.name,text($event))"/>
            </div>
          </div>
          <small v-else>{{ t('ac.editSource') }}</small>
        </template>
        <div class="line">
          <ResourceField :import-kind="e.side" data-slot="ac-animation" :provider="e.picker.provider" :types="e.picker.types" :model-value="null" :disabled="e.locked"
            :label="t('ac.motion')" @update:model-value="e.choose($event)" @locate="locate">
            <template #icon><LIcon name="plus"/></template>
          </ResourceField>
          <LMenu v-if="available.length" :items="available" :label="t('ac.ownerClips')" @select="e.row('animations',{add:$event})">
            <template #trigger="{toggle}"><LButton data-ac-owner-clips variant="subtle" icon-only icon="link" :disabled="e.locked"
              :label="t('ac.ownerClips')" :title="t('ac.ownerClips')" @click="toggle"/></template>
          </LMenu>
          <LButton variant="subtle" icon-only icon="text" :disabled="e.locked" :label="t('assets.alias')" :title="t('assets.alias')" @click="appendAlias"/>
        </div>
      </LPropertyGroup>
      <LPropertyGroup :label="t('ac.edges')+' ('+edges.length+')'" :disabled="e.locked">
        <template v-for="r in edges" :key="JSON.stringify([e.name,r.index,r.name])">
          <div v-if="r.simple" :data-transition="r.index" class="record transition" :class="{active:e.edge===r.index}" @focusin="e.edge=r.index">
            <div class="line">
              <b>{{ r.index+1 }}</b>
              <LSelect :label="t('ac.to')" :title="r.name" :model-value="r.name" :options="names" :disabled="e.locked"
                @update:model-value="e.row('transitions',{index:r.index,value:r.expression===undefined?$event:{[$event]:r.expression}})"/>
              <LButton v-if="edges.length>1" class="up" :disabled="e.locked||!r.index" icon="chevronDown" icon-only variant="subtle"
                :label="t('ac.up')" @click="order('transitions',r.index,-1)"/>
              <LButton v-if="edges.length>1" :disabled="e.locked||r.index===list(e.state.transitions).length-1" icon="chevronDown" icon-only variant="subtle"
                :label="t('ac.down')" @click="order('transitions',r.index,1)"/>
              <LButton :disabled="e.locked" icon="close" icon-only variant="subtle" :label="t('ac.remove')" @click="e.disconnect(r.index)"/>
            </div>
            <ConditionField :properties="e.linkedActor?.properties" :state-time="e.stateTime" :disabled="e.locked" :value="String(r.expression??'1.0')" @change="e.row('transitions',{index:r.index,value:{[r.name]:$event}})"/>
          </div>
          <small v-else>{{ t('ac.editSource') }}</small>
        </template>
        <LButton data-ac-edge :title="t('ac.priority')" variant="subtle" icon="plus" :disabled="e.locked" @click="appendEdge">{{ t('ac.edge') }}</LButton>
      </LPropertyGroup>
      <StateActions :editor="e" :key="e.id+'/'+e.name"/>
      </template>
      <LPropertyGroup v-if="e.side==='rp'" :label="t('ac.preview')">
        <PreviewReference :importable="!e.locked" :label="t('motion.target')" :options="e.targets" :value="e.target.value"
          :external="e.target.actor?e.linkedActor?.look.localModel:undefined"
          @bind="e.persist({model:$event??'player',texture:undefined})" @locate="emit('locate',$event)"/>
        <PreviewReference v-if="e.target.path" :importable="!e.locked" texture :label="t('motion.texture')" :options="e.swatches" :value="e.target.texture"
          :external="e.target.image?e.linkedActor?.look.localTexture:undefined"
          @bind="e.persist({texture:$event??undefined})" @locate="emit('locate',$event)"/>
      </LPropertyGroup>
      <LPropertyGroup data-ac-queries v-model:collapsed="queries" :label="t('ac.simulation')">
        <LSwitch v-for="key in switches" :key="key" :model-value="!!e.queries['query.'+key]" :label="'q.'+key"
          @update:model-value="e.queries['query.'+key]=Number($event)"/>
        <div v-for="key in ['ground_speed','modified_move_speed']" :key="key" class="line">
          <code>{{ 'q.'+key }}</code>
          <LNumber v-model="e.queries['query.'+key]" :label="key" :min="0" :max="1000" :step=".1" :precision="3"/>
        </div>
      </LPropertyGroup>
      <LPropertyGroup :title="e.pendingAliases?t('ac.noLocal'):t('ac.bindingHelp')" data-ac-bindings v-model:collapsed="bindings" :label="t('ac.bindings')">
        <LSelect data-ac-owner :label="t('ac.owner')" :options="owners" :model-value="e.ownerPath" @update:model-value="e.persist({owner:$event,model:undefined,texture:undefined})"/>
        <template v-if="e.owner">
          <LPropertyRow :label="t('assets.alias')"><LInput v-model="alias" :label="t('assets.alias')" :invalid="!validAlias(alias)"/></LPropertyRow>
          <LSwitch v-model="animate" :label="t('ac.running')"/>
          <LButton data-ac-apply :disabled="e.locked||e.binding||!validAlias(alias)" @click="e.apply(alias,animate)">{{ t('ac.bind') }}</LButton>
        </template>
      </LPropertyGroup>
    </template>
  </aside>
</template>
<style>
.ac-inspector .l-property-content:not([hidden]) { grid-template-columns:minmax(0,1fr); gap:6px; }
.ac-inspector .line { display:flex; align-items:center; gap:4px; min-width:0; }
.ac-inspector header { padding:4px 4px 8px; }
.ac-inspector header input { font-weight:550; }
.ac-inspector .line > :is(.l-field,.l-select,.l-resource-picker,.l-number) { flex:1; min-width:0; }
.ac-inspector .line .l-button { padding-inline:4px; min-width:22px; }
.ac-inspector .l-resource-trigger { padding-inline:5px; font-size:12px; gap:5px; }
.ac-inspector .record { display:grid; grid-template-columns:minmax(0,1fr); gap:5px; border-bottom:1px solid var(--l-line); padding:2px 0 7px; }
.ac-inspector .transition.active { border-color:var(--l-accent); }
.ac-inspector .transition b { font:600 11px var(--l-mono); width:15px; color:var(--l-accent); }
.ac-inspector .up .l-icon { transform:rotate(180deg); }
.ac-inspector .l-button[aria-pressed=true] { color:var(--l-accent); }
.ac-inspector small { font-size:11px; line-height:1.5; color:var(--l-text-2); user-select:text; }
.ac-inspector .preview-reference { margin:0; }
.ac-inspector .l-select { white-space:nowrap; }
@container l-inspector (width<250px) {
  .ac-inspector .transition>.line:has(.up) { display:grid; grid-template-columns:18px 1fr repeat(3,25px); gap:2px; }
  .ac-inspector .transition>.line:has(.up) .l-select { grid-column:1/-1; grid-row:2; }
  .ac-inspector .transition>.line .up { grid-column:3; }
  .ac-inspector .line > .l-resource-picker { overflow:hidden; }
  .ac-inspector .line > .l-resource-picker .l-resource-trigger { min-width:0; }
}
</style>
