<script setup lang="ts">
import { array, read, record, finite } from '../../../electron/serialization/values';
import {biomeName} from '../../../electron/i18n/biomeNames';
import ResourceBrowser from '../resources/ResourceBrowser.vue';
import {makeProvider} from '../resources/selection';
import {nativePicker} from './resources';
import {InspectorIssue} from '../inspectorFeedback';
import {computed,ref,watch} from 'vue';
import {LButton,LPropertyInspector,type PropertyField,type PropertyGroup} from 'lattice-ui';
import {t,diagnostic,display} from '../../../electron/i18n';
import {capability} from '../../../electron/platforms/bedrock/compatibility/bedrock';
import {context,versionNumber} from '../../../electron/platforms/bedrock/compatibility/target';
import {canReplaceNether,replacementDimensions,replacementFloor,replacementList,replacementPlan,
  replacementTargets,type Replacement,type ReplacementEdit} from '../../../electron/platforms/bedrock/native/biomeReplacement';
import type {NativeEditor} from './editor';

const props=defineProps<{editor:NativeEditor}>();
const e=props.editor;
const doc=computed(()=>e.data?.data);
const rules=computed(()=>replacementList(doc.value).map(record));
const supported=computed(()=>capability(context(e.target,e.target.version),'biome.replace_biomes').allowed);
const selected=ref(0);
const adding=computed(()=>selected.value===rules.value.length);
const source=computed(()=>rules.value[selected.value]);
const upgrade=ref(false);
const removing=ref(false);
const problem=ref('');
const dimension=ref<Replacement['dimension']>('minecraft:overworld');
const targets=ref<string[]>([]);
const amount=ref(0.15),scale=ref(24);
const revision=ref<number>();
const keys=computed(()=>rules.value.map((r,i)=>({value:String(i),label:(i+1)+'  '+
  (Array.isArray(r?.targets)?r.targets.filter((v:unknown)=>typeof v==='string').map(biomeName).join(', ').slice(0,100):'—')}))
  .concat({value:String(rules.value.length),label:'+   '+t('native.replaceEnd')}));
const dimensions=computed(()=>replacementDimensions.filter((d,i)=>!i||canReplaceNether(e.target)||d===dimension.value)
  .map((value,i)=>({value,label:t(i?'native.voidNether':'native.voidOverworld')})));
const floor=computed(()=>replacementFloor(e.target,dimension.value));
const needsUpgrade=computed(()=>versionNumber(doc.value?.format_version)<versionNumber(floor.value));
const bare=(id:string)=>id.replace(/^minecraft:/,'');
const names=(row:unknown)=>array(read(row,'targets')).filter(s=>typeof s==='string').map(bare);
const choosing=ref(false);
const available=computed(()=>nativePicker(e.catalog,'biome',e.path,'replacement').provider.rows);
const choices=computed(()=>{
  const allowed=new Set(replacementTargets(e.target,dimension.value));
  return makeProvider(available.value,{accept:r=>allowed.has(bare(r.id))&&!targets.value.includes(bare(r.id))});
});
const change=computed<ReplacementEdit>(()=>{
  const row=source.value;
  const edit:ReplacementEdit=adding.value?{operation:'add'}:{operation:'set',index:selected.value};
  if (needsUpgrade.value && upgrade.value) edit.upgrade=true;
  if (dimension.value!==row?.dimension) edit.dimension=dimension.value;
  if (amount.value!==row?.amount) edit.amount=amount.value;
  if (scale.value!==row?.noise_frequency_scale) edit.noise_frequency_scale=scale.value;
  if (adding.value || Array.isArray(row?.targets) && row.targets.some((s:unknown)=>typeof s==='string' && !s.includes(':')) || JSON.stringify(names(row))!==JSON.stringify(targets.value)) edit.targets=targets.value;
  return edit;
});
const changed=computed(()=>!!(change.value.dimension || change.value.targets || change.value.amount!==undefined ||
  change.value.noise_frequency_scale!==undefined));
const issue=computed(()=>{
  if (changed.value) try {replacementPlan(doc.value,e.target,change.value);} catch (error) {return display(diagnostic(error))}
  return problem.value;
});
function reset() {
  const row=source.value;
  dimension.value=row?.dimension==='minecraft:nether'?'minecraft:nether':'minecraft:overworld';
  targets.value=adding.value?[]:names(row);
  amount.value=finite(row?.amount)??0.15;
  scale.value=finite(row?.noise_frequency_scale)??24;
  revision.value=e.state?.version;
  upgrade.value=false;
  removing.value=false;
  problem.value='';
}
watch(()=>e.path,()=>selected.value=0);
watch([()=>e.state?.version,()=>e.path,selected],()=>{
  if (selected.value>rules.value.length) selected.value=0;
  reset();
},{immediate:true,flush:'sync'});
function switchDimension(value:string) {
  dimension.value=value==='minecraft:nether'?'minecraft:nether':'minecraft:overworld';
  upgrade.value=false;
  problem.value='';
}
function apply(remove=false) {
  if (e.locked) return;
  if (remove && !removing.value) {removing.value=true;return;}
  try {
    const next=remove?Math.max(0,selected.value-1):selected.value;
    e.changeReplacement(remove?{operation:'remove',index:selected.value}:change.value,revision.value);
    selected.value=next;
    reset();
  } catch(error) {problem.value=display(diagnostic(error))}
}
const folded=ref(false);
const groups=computed<PropertyGroup[]>(()=>{
  const fields:PropertyField[]=[
    {id:'replacement-index',kind:'enum',label:t('native.ruleIndex'),options:keys.value,value:String(selected.value),disabled:!adding.value&&changed.value},
    {id:'replacement-dimension',kind:'enum',label:t('native.replaceDim'),value:dimension.value,options:dimensions.value},
    {id:'replacement-amount',kind:'range',label:t('native.replaceAmount'),value:amount.value,precision:6,step:.05,min:0,max:1},
    {id:'replacement-scale',kind:'number',label:t('native.replaceNoise'),value:scale.value,precision:6,step:1,min:0,max:100}
  ];
  if(needsUpgrade.value)fields.push({id:'replacement-upgrade',kind:'boolean',label:t('native.replaceUpgrade',{version:floor.value}),value:upgrade.value});
  return [{id:'replacement',label:t('native.replacements'),fields,collapsed:folded.value}];
});
function update(_:string,{id,value}:PropertyField){
  if(id==='replacement-index')selected.value=Number(value);
  if(id==='replacement-dimension')switchDimension(String(value));
  if(id==='replacement-amount')amount.value=Number(value);
  if(id==='replacement-scale')scale.value=Number(value);
  if(id==='replacement-upgrade')upgrade.value=!!value;
}
</script>
<template>
  <section v-if="rules.length||supported" data-biome-replacements>
    <LPropertyInspector :model-value="groups" :label="t('native.replacements')" :disabled="e.locked"
      @change="update" @update:model-value="folded=!!$event[0].collapsed"/>
    <template v-if="!folded">
      <ResourceBrowser v-if="choosing" v-model="choosing" :provider="choices" :title="t('native.replaceTargets')"
        :disabled="e.locked" @choose="targets.push(bare($event))"/>
      <div class="targets">
        <LButton data-field="replacement-target" icon="plus" variant="subtle" :disabled="e.locked||!choices.rows.length"
          @click="choosing=true">{{ t('native.replacePick') }}</LButton>
        <LButton v-for="(name,index) in targets" :key="index" variant="subtle" icon="close" :disabled="e.locked"
          :data-replacement-drop="name" @click="targets.splice(index,1)" :title="name.includes(':')?name:'minecraft:'+name">{{ biomeName(name) }}</LButton>
      </div>
      <InspectorIssue v-if="issue&&(!adding||targets.length)" data-replacement-issue :message="issue"/>
      <footer>
        <LButton v-if="!adding" icon="trash" variant="subtle" :disabled="e.locked||changed" :icon-only="!removing" :title="t('native.replaceRemove')" :label="t('native.replaceRemove')" data-replacement-remove
          @click="apply(true)">{{ t(removing?'native.replaceClear':'native.replaceRemove') }}</LButton>
        <LButton variant="subtle" icon="reset" icon-only :label="t('common.reset')" :title="t('common.reset')" :disabled="!changed&&!removing&&!upgrade" @click="reset"/>
        <LButton data-replacement-apply icon="check" variant="primary" :disabled="e.locked||!!issue||!changed" @click="apply()">
          {{ t(adding?'native.replaceEnd':'native.apply') }}
        </LButton>
      </footer>
    </template>
  </section>
</template>
<style scoped>
.targets,footer{display:flex;flex-wrap:wrap;align-items:center;gap:5px}
.targets{margin-block:5px}
.targets :deep(button){max-width:100%}
footer{justify-content:end;margin:5px 0 9px}
</style>
