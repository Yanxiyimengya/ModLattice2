<script setup lang="ts">
import {referenceRegistry} from '../resources/propertyRegistry';
import {computed,ref,watch} from 'vue';
import {LButton,LDialog,LPropertyInspector,LPropertyRow,type PropertyField,type PropertyGroup} from 'lattice-ui';
import {diagnostic,display,t,type Text} from '../../../electron/i18n';
import {musicState,musicPlan,musicModes,type MusicEdit} from '../../../electron/platforms/bedrock/native/clientBiome';
import {nativePicker} from './resources';
import type {NativeEditor} from './editor';

const props=defineProps<{editor:NativeEditor}>();
const emit=defineEmits<{open:[path:string]}>();
const e=props.editor;
const target=computed(()=>e.catalog.target??{version:''});
const state=computed(()=>musicState(e.data?.data,target.value));
const choices=computed(()=>nativePicker(e.catalog,'musicDefinitions'));
const match=computed(()=>choices.value.exact(state.value.key??''));
const labels=computed(()=>({default:t('native.musicDefault'),silent:t('native.musicSilent'),definition:t('native.musicCustom')}));
const options=computed(()=>musicModes.map(value=>({value,label:labels.value[value]})));
const show=ref(false),mode=ref<typeof musicModes[number]>('default'),key=ref(''),volume=ref(''),raise=ref(false);
const revision=ref<number>(),error=ref<Text>('');
watch(()=>e.path,()=>{show.value=false;});
function open() {
  const item=state.value;
  revision.value=e.state?.version;
  mode.value=item.mode;
  key.value=item.key??'';
  volume.value=Number.isFinite(item.volume)?String(item.volume):'';
  raise.value=false;
  error.value='';
  show.value=true;
}
const draft=computed<MusicEdit>(()=>({mode:mode.value,...(mode.value==='definition'?{key:key.value.trim()}:{}),
  ...(volume.value.trim()===String(state.value.volume??'')?{}:{volume:volume.value.trim()||'inherit'}),raiseFormat:raise.value}));
const changed=computed(()=>state.value.mode!==mode.value ||
  mode.value==='definition' && key.value.trim()!==state.value.key || draft.value.volume!==undefined);
const problem=computed(()=>{
  if (!show.value || !changed.value) return;
  try {musicPlan(e.data?.data,target.value,draft.value);}
  catch (reason) {return diagnostic(reason);}
});
function apply(upgrade=false) {
  try {e.editVisual(upgrade?{mode:'upgradeFormat',raiseFormat:true}:draft.value,revision.value);show.value=false;}
  catch (reason) {error.value=diagnostic(reason);}
}
const registry=referenceRegistry('music-key',()=>choices.value.provider);
const folded=ref(false);
const groups=computed<PropertyGroup[]>(()=>{
  const fields:PropertyField[]=[{id:'music-mode',kind:'enum',label:t('native.musicMode'),value:mode.value,options:options.value}];
  if(mode.value==='definition'){
    fields.push({id:'music-key',kind:'text',label:t('native.musicName'),value:key.value});
  }
  fields.push({id:'music-inherit',kind:'boolean',label:t('native.inheritVolume'),value:!volume.value});
  if(volume.value)fields.push({id:'music-volume',kind:'range',label:t('native.volume'),value:Number(volume.value),min:0,max:1,precision:6,step:.01});
  if(state.value.upgrade)fields.push({id:'music-upgrade',kind:'boolean',label:t('native.visualUpgrade',{format:state.value.format}),value:raise.value});
  return [{id:'music',label:t('native.musicMode'),fields,collapsed:folded.value}];
});
function change(_:string,{id,value}:PropertyField){
  if(id==='music-mode')mode.value=musicModes.find(k=>k===value)??'default';
  if(id==='music-key')key.value=String(value??'');
  if(id==='music-inherit')volume.value=value?'':String(state.value.volume??1);
  if(id==='music-volume')volume.value=String(value);
  if(id==='music-upgrade')raise.value=!!value;
}
function locate(){
  const path=choices.value.exact(key.value)?.path;
  if(path)emit('open',path);
}
</script>
<template>
  <section v-if="state.check.allowed || state.legacyAudio || state.mode!=='default' || state.volume!==undefined" data-biome-music>
    <LPropertyRow :label="t('native.musicMode')" :disabled="e.locked">
      <LButton data-music-edit variant="subtle" icon="sliders" :disabled="e.locked" @click="open">{{ state.key||labels[state.mode] }}</LButton>
      <template #actions>
        <LButton v-if="match?.path" icon="arrowUpRight" icon-only :label="match.path" :title="match.path" variant="subtle" @click="emit('open',match.path)"/>
      </template>
    </LPropertyRow>
    <LDialog v-model="show" class="bedrock-edit" :title="t('native.musicMode')" :close-on-backdrop="false">
      <form @submit.prevent="apply()">
        <LPropertyInspector :model-value="groups" :registry="registry" :label="t('native.musicMode')" :disabled="e.locked"
          @change="change" @action="locate" @update:model-value="folded=!!$event[0].collapsed"/>
        <LButton v-if="state.legacyAudio" data-upgrade-audio type="button" :disabled="e.locked||!state.check.allowed||revision!==e.state?.version"
          @click="apply(true)">{{ t('native.upgradeAudio') }}</LButton>
        <small v-if="problem || error" role="alert">{{ display(problem||error) }}</small>
        <small v-if="revision!==e.state?.version" role="alert">{{ t('documents.changed') }}</small>
        <div class="l-dialog-actions">
          <LButton type="button" @click="show=false">{{ t('common.cancel') }}</LButton>
          <LButton type="submit" data-music-apply icon="check" variant="primary" :disabled="e.locked||revision!==e.state?.version||!changed||!!problem">{{ t('native.apply') }}</LButton>
        </div>
      </form>
    </LDialog>
  </section>
</template>
<style scoped>
form{display:grid;gap:12px;grid-template-columns:minmax(0,1fr)}
[role=alert]{color:var(--l-accent-amber)}
</style>
