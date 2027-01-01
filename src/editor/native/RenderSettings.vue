<script setup lang="ts">
import {InspectorIssue} from '../inspectorFeedback';
import {computed,ref,watch} from 'vue';
import {LButton,LPropertyInspector,type PropertyField,type PropertyGroup} from 'lattice-ui';
import {t,diagnostic,display,type SimpleKey} from '../../../electron/i18n';
import {versionNumber} from '../../../electron/platforms/bedrock/compatibility/target';
import {obj} from '../../../electron/platforms/bedrock/native/check';
import {frameTime,hasDirectOrbit,hasRenderFields,renderFields,renderValue,sortedFrames} from '../../../electron/platforms/bedrock/native/renderFields';
import {colorHex,renderFormat,renderPlan,sampleTrack,type RenderEdit} from '../../../electron/platforms/bedrock/native/renderTrack';
import type {NativeEditor} from './editor';
import RenderCurve from './RenderCurve.vue';

const props=defineProps<{editor:NativeEditor}>();
const e=props.editor;
const doc=computed(()=>e.data?.data);
const list=computed(()=>hasRenderFields(e.kind)?renderFields(e.kind,doc.value):[]);
const selected=ref('');
const spec=computed(()=>list.value.find(f=>f.key===selected.value)??list.value[0]);
const title=(field:string)=>t(('native.vv.'+field.replace('.orbital.','.')) as SimpleKey);
const options=computed(()=>list.value.map(f=>({value:f.key,label:title(f.key)})));
const source=computed(()=>hasRenderFields(e.kind)&&spec.value?renderValue(e.kind,doc.value,spec.value):undefined);
const frames=computed(()=>sortedFrames(source.value));
const track=computed(()=>obj(source.value));
const rgb=computed(()=>spec.value?.type==='rgb'||spec.value?.type==='rgba');
const canonical=(value:unknown)=>rgb.value?colorHex(value):value;
const visible=computed(()=>/^(?:ambient\.(color|illuminance)|sky\.intensity|directional_lights\.(?:orbital\.)?(?:(?:sun|moon)\.(?:color|illuminance)|orbital_offset_degrees)|sky_(?:horizon|zenith)_color|rayleigh_strength|sun_mie_strength|moon_mie_strength|sun_glare_shape|lighting\.(?:ambient_light_illuminance|sky_light_contribution|directional_light_contribution))$/.test(spec.value?.key??''));
const animated=ref(false),upgrade=ref(false),replace=ref(false);
const time=ref('0.5'),number=ref(0),enabled=ref(false),color=ref('#FFFFFF');
const revision=ref<number>(),problem=ref('');
const confirm=ref<'clear'|'removeFrame'>();
const touched=ref(false);
const now=computed(()=>frameTime(time.value));
const key=computed(()=>frames.value.find(f=>f.time===now.value));
const value=computed(()=>rgb.value?color.value.toUpperCase():spec.value?.type==='boolean'?enabled.value:number.value);
const changed=computed(()=>animated.value?!key.value||value.value!==canonical(key.value.value):
  track.value||source.value===undefined||value.value!==canonical(source.value));
const required=computed(()=>spec.value?renderFormat(spec.value,animated.value?'frame':'value'):undefined);
const needsUpgrade=computed(()=>required.value && versionNumber(doc.value?.format_version)<versionNumber(required.value)?required.value:undefined);
const available=computed(()=>!needsUpgrade.value||versionNumber(e.target.version)>=versionNumber(needsUpgrade.value));
const movesOrbit=computed(()=>e.kind==='lighting' && versionNumber(needsUpgrade.value)>=versionNumber('1.21.80') &&
  hasDirectOrbit(e.data?.body?.directional_lights));
const edit=computed<RenderEdit>(()=>({
  field:spec.value?.key,operation:animated.value?'frame':'value',
  ...animated.value?{time:time.value}:track.value?{replaceFrames:replace.value}:{},
  ...needsUpgrade.value?{upgrade:upgrade.value}:{},
  ...rgb.value?{color:color.value.toUpperCase()}:spec.value?.type==='boolean'?{enabled:enabled.value}:{number:number.value},
}));
const issue=computed(()=>{
  if (!available.value) return t('native.renderFuture',{field:spec.value.key,version:needsUpgrade.value!});
  if (changed.value && hasRenderFields(e.kind)) {
    try {renderPlan(e.kind,doc.value,e.target,edit.value);}
    catch (error) {return display(diagnostic(error))}
  }
  return problem.value;
});
watch([value,changed,issue,time,animated,touched,()=>spec.value?.key],()=>{
  e.renderDraft=(changed.value||animated.value)&&!issue.value&&spec.value&&
    (source.value!==undefined||touched.value)?{
    key:spec.value.key,value:value.value,time:animated.value?now.value:undefined
  }:undefined;
});
function values() {
  const v=track.value?sampleTrack(source.value,now.value):canonical(source.value);
  number.value=typeof v==='number'?v:spec.value?.min??0;
  enabled.value=v===true;
  color.value=typeof v==='string'?v:spec.value?.type==='rgba'?'#FFFFFFFF':'#FFFFFF';
  confirm.value=undefined;
  problem.value='';
}
function seek(v:string) {
  time.value=v;
  values();
}
function reset() {
  touched.value=false;
  revision.value=e.state?.version;
  animated.value=track.value;
  replace.value=upgrade.value=false;
  seek(key.value?.key??frames.value[0]?.key??'0.5');
}
watch(()=>e.path,()=>{selected.value=''});
watch([()=>e.path,()=>e.state?.version,()=>spec.value?.key],reset,{immediate:true,flush:'sync'});
function changeMode(v:boolean) {
  animated.value=v;
  replace.value=upgrade.value=false;
  values();
}
function apply(remove?:'clear'|'removeFrame') {
  if (e.locked) return;
  if (remove && confirm.value!==remove) {confirm.value=remove;return;}
  try {
    const change:RenderEdit=remove?{operation:remove,field:spec.value.key,...remove==='removeFrame'?{time:time.value}:{}}:edit.value;
    e.changeRendering(change,revision.value);
    reset();
  } catch(error){problem.value=display(diagnostic(error))}
}
const folded=ref(false);
const groups=computed<PropertyGroup[]>(()=>{
  const s=spec.value;
  if(!s)return [];
  const fields:PropertyField[]=[{id:'vv-field',kind:'enum',label:t('native.vvField'),value:s.key,options:options.value}];
  if(s.frames)fields.push({id:'vv-curve',kind:'boolean',label:t('native.vvCurve'),value:animated.value});
  if(animated.value){
    const keys=frames.value.filter(k=>Number.isFinite(k.time));
    if(keys.length)fields.push({id:'vv-keys',kind:'enum',label:t('native.vvKey'),value:key.value?.key??'',
      options:[...(!key.value?[{value:'',label:t('native.vvAdd')}]:[]),...keys.map(k=>({value:k.key,label:k.key}))]});
    fields.push({id:'vv-time',kind:'range',label:t('native.vvTime'),min:0,max:1,step:.001,precision:6,value:now.value});
  }
  const label=title(s.key);
  if(rgb.value)fields.push({id:'vv-color',kind:'color',label,value:color.value,alpha:s.type==='rgba'});
  else if(s.type==='boolean')fields.push({id:'vv-enabled',kind:'boolean',label,value:enabled.value});
  else fields.push({id:'vv-number',kind:s.min!==undefined&&s.max!==undefined?'range':'number',label,value:number.value,
    min:s.min??-3.402823466e38,max:s.max??3.402823466e38,step:s.integer?1:.01,precision:s.integer?0:6});
  if(!animated.value&&track.value)fields.push({id:'vv-replace',kind:'boolean',label:t('native.vvReplace'),value:replace.value});
  if(available.value&&needsUpgrade.value)fields.push({id:'vv-upgrade',kind:'boolean',
    label:t('native.visualUpgrade',{format:needsUpgrade.value}),value:upgrade.value});
  return [{id:'render',label:t(s.frames?'native.dayTrack':'native.params'),collapsed:folded.value,fields}];
});
function change(_:string,{id,value}:PropertyField){
  if(id==='vv-field'){selected.value=String(value);return;}
  touched.value=true;confirm.value=undefined;
  if(id==='vv-curve')changeMode(!!value);
  if(id==='vv-keys'||id==='vv-time')seek(String(value));
  if(id==='vv-color')color.value=String(value);
  if(id==='vv-number')number.value=Number(value);
  if(id==='vv-enabled')enabled.value=!!value;
  if(id==='vv-upgrade')upgrade.value=!!value;
  if(id==='vv-replace')replace.value=!!value;
}
</script>
<template>
  <section v-if="spec" data-vv>
    <LPropertyInspector :model-value="groups" :disabled="e.locked" :label="t('native.vvField')"
      @change="change" @update:model-value="folded=!!$event[0].collapsed"/>
    <template v-if="!folded">
      <RenderCurve v-if="animated" :time="time" :value="source" :color="rgb" @seek="seek"/>
      <small v-if="animated&&source!==undefined&&!track">{{ t('native.vvSeed') }}</small>
      <small v-if="movesOrbit">{{ t('native.vvMove') }}</small>
      <InspectorIssue v-if="issue" :message="issue"/>
      <footer>
        <small v-if="!visible" :title="t('native.unknownEffect')">{{ t('native.effectOff') }}</small>
        <small v-else-if="source===undefined">{{ t('native.featureNotSet') }}</small>
        <LButton v-if="source!==undefined" data-vv-clear icon="trash" :icon-only="confirm!=='clear'" variant="subtle"
          :label="t('native.featureClear')" :title="t('native.featureClear')" :disabled="e.locked" @click="apply('clear')">
          <template v-if="confirm==='clear'">{{ t('native.featureConfirm') }}</template>
        </LButton>
        <LButton v-if="animated&&key&&frames.length>1" data-vv-remove icon="minus" :icon-only="confirm!=='removeFrame'" variant="subtle"
          :label="t('native.vvDelete')" :title="t('native.vvDelete')" :disabled="e.locked" @click="apply('removeFrame')">
          <template v-if="confirm==='removeFrame'">{{ t('native.featureConfirm') }}</template>
        </LButton>
        <LButton icon="reset" icon-only :label="t('common.reset')" :title="t('common.reset')" variant="subtle"
          :disabled="!changed&&!confirm&&!upgrade" @click="reset"/>
        <LButton data-vv-apply variant="primary" icon="check" :disabled="e.locked||!changed||!!issue" @click="apply()">
          {{ t(animated?(key?'native.vvUpdate':'native.vvAdd'):'native.apply') }}
        </LButton>
      </footer>
    </template>
  </section>
</template>
<style scoped>
section{min-width:0}
footer{display:flex;align-items:center;justify-content:end;gap:5px;flex-wrap:wrap;margin:5px 0 9px}
small{font-size:11.5px;color:var(--l-text-2);margin-right:auto}
[role=alert]{color:var(--l-accent-amber)}
</style>
