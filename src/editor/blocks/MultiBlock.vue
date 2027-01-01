<script setup lang="ts">
import { array, read, text } from '../../../electron/serialization/values';
import {InspectorIssue} from '../inspectorFeedback';
import {computed,ref,watch} from 'vue';
import {LPropertyRow,LSelect} from 'lattice-ui';
import {display,t,type Message} from '../../../electron/i18n';
import {context,type Target} from '../../../electron/platforms/bedrock/compatibility/target';
import {cardinal,multi,multiPart,partCount,placement} from '../../../electron/platforms/bedrock/blocks/state';
import {directions,multiCapability,multiPlan,type MultiEdit} from '../../../electron/platforms/bedrock/blocks/traits';
import type {Change} from '../../../electron/platforms/bedrock/blocks/materials';
import type {Draft} from './editor';

const props=defineProps<{draft:Draft;target:Target;locked:boolean}>();
const emit=defineEmits<{edit:[changes:Change[]]}>();
const data=computed(()=>props.draft.data);
const trait=computed(()=>{
  const value=read(data.value,'description','traits',multi);
  if(value===undefined)return;
  const direction=directions.find(name=>name===read(value,'direction'));
  return {direction,parts:read(value,'parts')};
});
const ctx=computed(()=>context(props.target,props.draft.format));
const gate=computed(()=>multiCapability(ctx.value,trait.value?.direction??'up'));
const count=computed(()=>partCount(trait.value?.parts));
const movement=computed(()=>text(read(data.value,'components','minecraft:movable','movement_type')));
const names={up:'native.multiUp',down:'native.multiDown',north:'native.multiNorth',south:'native.multiSouth',
  east:'native.multiEast',west:'native.multiWest'} as const;
const options=computed(()=>[{label:t('native.multiNull'),value:'remove'},
  ...directions.filter(d=>d===trait.value?.direction || multiCapability(ctx.value,d).allowed)
    .map(d=>({label:t(names[d]),value:d}))]);
const moves=computed(()=>[{label:t('native.multiImmovable'),value:'immovable'},{label:t('native.multiPopped'),value:'popped'}]);
const counts=[2,3,4].map(n=>({label:String(n),value:String(n)}));
const rotated=computed(()=>trait.value?.direction && !['up','down'].includes(trait.value.direction) &&
  array(read(data.value,'description','traits',placement,'enabled_states')).includes(cardinal));
const error=ref<Message>();
watch([()=>props.draft.revision,ctx],()=>{error.value=undefined;});
function apply(edit:MultiEdit) {
  if (props.locked) return;
  const plan=multiPlan(data.value,ctx.value,edit);
  error.value=plan.problem;
  if (plan.changes.length) emit('edit',plan.changes);
}
</script>

<template>
  <section class="multi" v-if="trait || options.length>1 || gate.status==='experimental'" data-multi-block>
    <strong :title="t(trait?'native.multiHint':'native.multiDefault')">{{ t('native.multiTitle') }}</strong>
    <LPropertyRow :label="t('native.multiDirection')">
      <LSelect data-multi-direction :label="t('native.multiDirection')" :model-value="trait?.direction??'remove'"
        :disabled="locked || !trait && options.length===1" :options="options"
        @update:model-value="apply({direction:$event as MultiEdit['direction']})"/>
    </LPropertyRow>
    <template v-if="trait">
      <LPropertyRow :label="t('native.multiParts')">
        <LSelect data-multi-parts :label="t('native.multiParts')" :model-value="String(count)" :options="counts"
          :disabled="locked || !gate.allowed" @update:model-value="trait.direction && apply({direction:trait.direction,parts:Number($event)})"/>
      </LPropertyRow>
      <LPropertyRow :label="t('native.multiPolicy')">
        <LSelect data-multi-movement :label="t('native.multiPolicy')" :model-value="movement??''" :options="moves"
          :disabled="locked || !gate.allowed" @update:model-value="trait.direction && apply({direction:trait.direction,movement:$event as MultiEdit['movement']})"/>
      </LPropertyRow>
      <div class="parts" :aria-label="multiPart">
        <span v-for="i in count" :key="i" :data-active="draft.resolved.selection[multiPart]===i-1">{{ i-1 }}</span>
      </div>
      <p v-if="rotated">{{ t('native.multiRotated') }}</p>
    </template>
    <InspectorIssue v-if="error || gate.reason" :message="display(error ?? gate.reason!)"/>
  </section>
</template>

<style scoped>
.multi { border-top:1px solid var(--l-line); margin-block:6px; padding-top:8px; }
strong { font-size:12px; }
p { color:var(--l-text-2);font-size:12px;line-height:1.5;margin:4px 0;overflow-wrap:anywhere; }
.parts { display:flex;gap:2px;margin-block:5px; }
.parts span { flex:1;text-align:center;font:12px var(--l-mono);background:var(--l-bg);padding:3px; }
.parts [data-active=true] { background:var(--l-accent-soft);color:var(--l-text); }
.warning { color:var(--l-accent-amber); }
</style>
