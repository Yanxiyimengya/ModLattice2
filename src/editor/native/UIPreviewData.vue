<script setup lang="ts">
import {computed,ref,watch} from 'vue';
import {LButton,LDialog,LSelect} from 'lattice-ui';
import {t} from '../../../electron/i18n';
import {parseSample,scenePresets,sampleFor,type ScenePreset} from '../../../electron/platforms/bedrock/native/uiPreviewData';
import type {UIEditor} from './uiEditor';

const {ui:u}=defineProps<{ui:UIEditor}>();
const show=ref(false),draft=ref(''),mode=ref<ScenePreset>('auto');
const choices=computed(()=>scenePresets.map(value=>({value,label:t(`ui.${value}`)})));
const active=computed(()=>choices.value.find(m=>m.value===u.scene.mode));
const valid=computed(()=>!!parseSample(draft.value));
watch(()=>u.path,()=>{show.value=false});
function edit(){
  mode.value=u.state.preset;draft.value=u.state.sampleJson;show.value=true;
}
function example(){
  const preset=mode.value==='auto'?active.value?.value:mode.value;
  const {data}=sampleFor('','',{preset});
  const values=Object.fromEntries(Object.entries(data.values).filter(([k])=>
    /^#(preview_|exp_progress|level_number|player_position|form_text|title_text|crafting_label_text)/.test(k)));
  const collections=Object.fromEntries(Object.entries(data.collections).filter(([k])=>
    k==='hotbar_items'||(preset==='custom_form'?k==='custom_form':k==='form_buttons')));
  draft.value=JSON.stringify({values,collections,factories:data.factories},null,2);
}
function apply(){
  if(!valid.value)return;
  u.state.preset=mode.value;u.state.sampleJson=draft.value.trim();show.value=false;
}
</script>
<template>
  <LButton data-ui-samples icon="code" variant="subtle" :title="t('ui.samples')" @click="edit">
    {{ u.scene.mode==='none'?t('ui.samples'):active?.label }}{{ u.state.sampleJson?' *':'' }}
  </LButton>
  <LDialog v-model="show" class="ui-samples" :title="t('ui.samples')">
    <div class="sample-body">
      <div class="sample-tools">
        <LSelect data-ui-preset :options="choices" v-model="mode" :label="t('ui.samples')"/>
        <LButton variant="subtle" @click="example">{{ t('ui.fillSample') }}</LButton>
        <LButton data-ui-apply-sample :disabled="!valid" @click="apply">{{ t('ui.apply') }}</LButton>
      </div>
      <textarea v-model="draft" data-ui-sample-json :maxlength="16384" spellcheck="false"
        :aria-label="t('ui.samples')" :aria-invalid="!valid"
        :placeholder="JSON.stringify({values:{},collections:{},factories:{}})"/>
      <small v-if="!valid" role="alert">{{ t('ui.sampleError') }}</small>
    </div>
  </LDialog>
</template>
<style scoped>
:global(dialog.ui-samples){width:var(--l-dialog-lg)}
.sample-body{display:grid;gap:10px;grid-template-columns:minmax(0,1fr)}
.sample-tools{display:flex;gap:8px;align-items:center;flex-wrap:wrap}
[data-ui-preset]{flex:1;min-width:120px}
textarea{font:13px/1.55 Consolas,monospace;color:inherit;background:transparent;padding:9px;max-height:54vh;height:310px;resize:vertical;border:1px solid var(--l-line);border-radius:5px}
[role=alert]{color:var(--l-accent-amber)}
</style>
