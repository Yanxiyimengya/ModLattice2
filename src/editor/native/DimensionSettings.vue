<script setup lang="ts">
import {InspectorIssue} from '../inspectorFeedback';
import ResourceInput from '../resources/ResourceInput.vue';
import {computed,ref,watch} from 'vue';
import {LButton,LNumber,LPropertyRow,LSwitch} from 'lattice-ui';
import {t,diagnostic,display} from '../../../electron/i18n';
import WorldGenerator from './WorldGenerator.vue';
import type {Terrain} from '../../../electron/worldgen/terrain';
import {dimensionTerrain,dimensionInfo,dimensionPlan,supportsDimensions,supportsClouds,type DimensionEdit} from '../../../electron/platforms/bedrock/native/dimension';
import {dimensionHeight} from '../../../electron/platforms/bedrock/native/registry';
import type {NativeEditor} from './editor';
import {nativePicker} from './resources';

const props=defineProps<{editor:NativeEditor}>();
const emit=defineEmits<{open:[string]}>();
const e=props.editor;
const info=computed(()=>dimensionInfo(e.data?.data));
const scope=computed(()=>e.catalog.platforms?.find(r=>r.path===e.path)?.scope??'bedrock');
const generator=ref<Terrain>();
const choose=computed(()=>info.value.custom?nativePicker(e.catalog,'biome',e.path):undefined);
const hasClouds=computed(()=>supportsClouds(e.target));
const upgrade=ref(false),useHeight=ref(false),clouds=ref(false),height=ref(128);
const bounds=ref<[number,number]>([-64,320]);
const biome=ref('');
const problem=ref('');
const version=ref<number>();
const canUpgrade=computed(()=>supportsDimensions(e.target)&&!info.value.modern);
const vertical=computed(()=>useHeight.value?bounds.value:info.value.modern||upgrade.value?[-64,320]:undefined);
const range=computed(()=>dimensionHeight(vertical.value)?vertical.value:undefined);
const position=(value:number)=>(512-value)/10.24+'%';
const style=computed(()=>range.value?{top:position(range.value[1]),height:(range.value[1]-range.value[0])/10.24+'%'}:undefined);
const editing=computed<DimensionEdit>(()=>{
  const edit:DimensionEdit={};
  const data=info.value;
  if (canUpgrade.value && upgrade.value) edit.upgrade=true;
  if (data.adjustable) {
    if (!useHeight.value && data.explicit) edit.resetHeight=true;
    if (useHeight.value && (!data.explicit || bounds.value.some((v,i)=>v!==data.bounds?.[i]))) edit.bounds=[...bounds.value];
  }
  if (data.custom) {
    if(JSON.stringify(generator.value)!==JSON.stringify(dimensionTerrain(e.data?.data)))edit.worldgen=generator.value??null;
    const id=biome.value.trim();
    if (id!==(data.biome??'')) {
      if (id) edit.biome=id;
      else edit.resetBiome=true;
    }
    if (clouds.value && height.value!==data.clouds) edit.clouds=height.value;
    else if (!clouds.value && data.clouds!==undefined) edit.removeClouds=true;
  }
  return edit;
});
const changed=computed(()=>!!Object.keys(editing.value).length);
const issue=computed(()=>{
  if (changed.value) try {dimensionPlan(e.data?.data,e.target,editing.value,scope.value);} catch(error) {return display(diagnostic(error))}
  return problem.value;
});
function reset() {
  const data=info.value;
  version.value=e.state?.version;
  const terrain=dimensionTerrain(e.data?.data);
  generator.value=terrain&&JSON.parse(JSON.stringify(terrain));
  problem.value='';
  upgrade.value=false;
  useHeight.value=data.explicit;
  bounds.value=data.bounds?[...data.bounds]:[-64,320];
  biome.value=typeof data.biome==='string'?data.biome:'';
  clouds.value=data.clouds!==undefined;
  height.value=typeof data.clouds==='number'&&Number.isInteger(data.clouds)?data.clouds:128;
}
watch([()=>e.state?.version,()=>e.path],reset,{immediate:true,flush:'sync'});
function apply() {
  if (!changed.value||e.locked) return;
  try {e.changeDimension(editing.value,version.value);reset()}
  catch(error) {problem.value=display(diagnostic(error))}
}
function locate(id:string) {
  const file=choose.value?.exact(id)?.path;
  if (file) emit('open',file);
}
</script>

<template>
  <section class="dimension" data-native-void>
    <LPropertyRow v-if="canUpgrade" :label="t('native.dimUpgrade')" :title="t('native.dimUpgradeHint')">
      <LSwitch v-model="upgrade" hide-label data-dimension-upgrade :disabled="e.locked" :label="t('native.dimUpgrade')"/>
    </LPropertyRow>
    <div v-if="info.adjustable" class="workspace">
      <div v-if="range" class="profile" aria-hidden="true">
        <div class="limits" :style="style"/>
        <span v-for="y of [512,256,0,-256,-512]" :key="y" :style="{top:position(y)}">{{ y }}</span>
        <div v-if="clouds" class="cloud" :style="{top:position(height)}"/>
      </div>
      <div class="options">
        <LPropertyRow :label="t('native.dimUseHeight')">
          <LSwitch v-model="useHeight" hide-label data-dimension-limits :label="t('native.dimUseHeight')" :disabled="e.locked"/>
        </LPropertyRow>
        <div v-if="useHeight" class="bounds">
          <label v-for="(name,i) of [t('native.voidMin'),t('native.dimExclusive')]" :key="name">{{ name }}
            <LNumber v-model="bounds[i]" :label="name" :disabled="e.locked" :min="i?-496:-512" :max="i?512:496"
              :precision="0" :step="16" :data-dimension-bound="i"/>
          </label>
        </div>
        <template v-if="info.custom">
          <LPropertyRow v-if="choose" :label="t('native.dimBiome')">
            <ResourceInput v-model="biome" data-dimension-biome :label="t('native.dimBiome')" :provider="choose.provider"
              :placeholder="t('native.dimDefault')" :disabled="e.locked" @locate="locate"/>
          </LPropertyRow>
          <LPropertyRow v-if="hasClouds||info.clouds!==undefined" :label="t('native.dimSky')">
            <LSwitch v-model="clouds" hide-label data-dimension-clouds :label="t('native.dimSky')" :disabled="e.locked"/>
          </LPropertyRow>
          <LPropertyRow v-if="clouds&&(hasClouds||info.clouds!==undefined)" :label="t('native.dimCloud')">
            <LNumber v-model="height" data-dimension-cloud-height :label="t('native.dimCloud')" :min="-512" :max="512"
              :precision="0" :step="1" :disabled="e.locked||!hasClouds"/>
          </LPropertyRow>
        </template>
      </div>
    </div>
    <WorldGenerator v-if="info.custom" v-model="generator" :scope="scope" :editor="e" :min="range?.[0]??-64" :max="range?.[1]??320"/>
    <footer v-if="info.adjustable||canUpgrade">
      <InspectorIssue v-if="issue" :message="issue"/>
      <span class="spacer"/>
      <LButton variant="subtle" :disabled="!changed" @click="reset">{{ t('common.reset') }}</LButton>
      <LButton variant="primary" data-dimension-apply :disabled="!!issue||e.locked||!changed" @click="apply">{{ t('native.apply') }}</LButton>
    </footer>
  </section>
</template>

<style scoped>
.dimension,.options{display:grid;gap:8px;grid-template-columns:minmax(0,1fr);align-content:start;min-width:0;font-size:12px}
.bounds{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(125px,100%),1fr));gap:8px}
.bounds label{display:grid;min-width:0;gap:4px;color:var(--l-text-2)}
.bounds :deep(.l-number){max-width:none}
.workspace{display:flex;gap:14px;align-items:stretch}
.options{flex:1}
footer{display:flex;align-items:center;flex-wrap:wrap;gap:8px}
.spacer{flex:1}
.profile{flex:none;width:95px;position:relative;margin-block:11px;min-height:130px;background:linear-gradient(to right,transparent 37px,var(--l-line) 37px)}
.profile span{position:absolute;inset-inline:0;transform:translateY(-50%);display:flex;align-items:center;justify-content:space-between;font:11px var(--l-mono);color:var(--l-text-2)}
.profile span::after{content:'';width:58px;border-top:1px solid var(--l-line)}
.limits{position:absolute;left:37px;right:0;background:color-mix(in srgb,var(--l-accent) 26%,transparent);border-block:1px solid var(--l-accent);box-sizing:border-box}
.cloud{position:absolute;left:33px;right:-4px;border-top:2px dashed var(--l-text-2)}
@container native (width<490px){.profile{display:none}}
</style>
