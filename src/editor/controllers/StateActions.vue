<script setup lang="ts">
import {read,text,finite} from '../../../electron/serialization/values';
import { ref } from 'vue';
import { LButton, LInput, LNumber, LPropertyGroup, LPropertyRow, LSwitch } from 'lattice-ui';
import { object, strictJson } from '../../../electron/platforms/bedrock/bedrock';
import { list } from '../../../electron/platforms/bedrock/controllers/model';
import { diagnostic, failure, t } from '../../../electron/i18n';
import type { ControllerEditor } from './editor';
import ChoiceInput from '../entities/ChoiceInput.vue';
const { editor:e }=defineProps<{editor:ControllerEditor}>();
const sections = ['on_entry','on_exit'] as const;
const effects = ['sound_effects','particle_effects'] as const;
const advanced=ref(false);
function input(event:Event) { return (event.target as HTMLInputElement).value; }
function effect(field:typeof effects[number],index:number,key:string,value:string|boolean) {
  const prev=read(e.state,field,index);
  if (typeof prev==='string' && key==='effect') return e.row(field,{index,value});
  if (object(prev) && key!=='effect' && value==='') {
    e.field(['states',e.name,field,index,key],undefined); return;
  }
  if (typeof prev==='string') e.row(field,{index,value:{effect:prev,[key]:value}});
  else e.field(['states',e.name,field,index,key],value);
}
function json(key:string,event:Event) {
  const text=input(event);
  try {
    const value=text.trim() ? strictJson(text) : undefined;
    if (value!==undefined && !object(value)) throw failure('errors.fieldStructure');
    e.prop(key,value);
  } catch (error) { e.notify(diagnostic(error)); (event.target as HTMLInputElement).value=JSON.stringify(e.state[key] ?? {}); }
}
</script>
<template>
  <LPropertyGroup v-if="e.side==='rp'" :label="t('ac.exitBlend')" :disabled="e.locked">
    <LPropertyRow :label="t('ac.blend')">
      <LNumber v-if="!object(e.state.blend_transition)" data-ac-blend :model-value="finite(e.state.blend_transition) ?? 0" :label="t('ac.blend')"
        :min="0" :max="10000" :step=".05" :precision="3" :disabled="e.locked" @update:model-value="e.prop('blend_transition',$event)"/>
      <LInput v-else :model-value="JSON.stringify(e.state.blend_transition)" :label="t('ac.blend')"
        :disabled="e.locked" @change="json('blend_transition',$event)"/>
    </LPropertyRow>
    <LSwitch :model-value="!!e.state.blend_via_shortest_path" :label="t('ac.shortest')" :disabled="e.locked"
      @update:model-value="e.prop('blend_via_shortest_path',$event)"/>
    <template v-for="field in effects" :key="field">
      <div v-for="(row,i) in list(e.state[field])" :key="i" class="record" :data-ac-effect="field">
        <div class="line">
          <span>{{ t(field==='particle_effects'?'ac.particle':'ac.sound') }}</span>
          <ChoiceInput :value="typeof row==='string'?row:text(read(row,'effect'))??''" :label="t('ac.effect')" :disabled="e.locked"
            :items="Object.keys((field==='particle_effects'?e.owner?.info.particles:e.owner?.info.sounds)??{})" @change="effect(field,i,'effect',$event)"/>
          <LButton variant="subtle" icon="close" icon-only :label="t('ac.remove')" :disabled="e.locked" @click="e.row(field,{index:i})"/>
        </div>
        <LPropertyRow :label="t('ac.locator')"><LInput :model-value="text(read(row,'locator'))??''" :label="t('ac.locator')" :disabled="e.locked"
          @change="effect(field,i,'locator',input($event))"/></LPropertyRow>
        <template v-if="field==='particle_effects'">
          <LSwitch :model-value="read(row,'bind_to_actor')!==false" :label="t('ac.bindActor')" :disabled="e.locked" @update:model-value="effect(field,i,'bind_to_actor',$event)"/>
          <LInput :model-value="String(read(row,'pre_effect_script')??'')" :label="t('ac.preScript')" :placeholder="t('ac.preScript')" :disabled="e.locked"
            @change="effect(field,i,'pre_effect_script',input($event))"/>
        </template>
      </div>
    </template>
    <div class="line">
      <LButton v-for="field in effects" :key="field" :data-ac-add="field" variant="subtle" icon="plus" :disabled="e.locked"
        @click="e.row(field,{add:{effect:field==='particle_effects'?'particle':'sound'}})">{{ t(field==='particle_effects'?'ac.particle':'ac.sound') }}</LButton>
    </div>
  </LPropertyGroup>
  <LPropertyGroup :label="t(e.side==='bp'?'ac.events':'ac.scripts')" :disabled="e.locked">
    <template v-for="section in sections" :key="section">
      <div v-for="(row,i) in list(e.state[section])" :key="i" class="line">
        <span>{{ t(section==='on_entry'?'ac.entry':'ac.exit') }}</span>
        <ChoiceInput :value="String(row)" :data-ac-script="section" :label="section" :disabled="e.locked"
          :items="e.side==='bp'?e.owner?.info.events.map(k=>'@s '+k)??[]:[]" @change="e.row(section,{index:i,value:$event})"/>
        <LButton variant="subtle" icon="close" icon-only :label="t('ac.remove')" :disabled="e.locked" @click="e.row(section,{index:i})"/>
      </div>
    </template>
    <div class="line">
      <LButton v-for="section in sections" :key="section" :title="e.side==='bp' ? t('ac.event') : section" :data-ac-add="section" variant="subtle" icon="plus" :disabled="e.locked"
        @click="e.row(section,{add:e.side==='bp'?'@s '+(e.linkedActor?.events[0]??'namespace:event'):'variable.state = 0;'})">{{ t(section==='on_entry'?'ac.entry':'ac.exit') }}</LButton>
    </div>
    <LButton v-if="e.side==='rp'" variant="subtle" icon="code" @click="advanced=!advanced">{{ t('ac.variables') }}</LButton>
    <LInput v-if="advanced" :label="t('ac.variables')" :model-value="JSON.stringify(e.state.variables??{})" :disabled="e.locked" @change="json('variables',$event)"/>
  </LPropertyGroup>
</template>
