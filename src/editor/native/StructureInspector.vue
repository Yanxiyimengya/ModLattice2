<script setup lang="ts">
import StructureRecords from './StructureRecords.vue';
import {InspectorIssue} from '../inspectorFeedback';
import {computed,ref} from 'vue';
import {LButton,LNumber,LPropertyGroup,LPropertyRow,LSwitch} from 'lattice-ui';
import {diagnostic,display,t} from '../../../electron/i18n';
import {structurePosition,type StructureView} from '../../../electron/platforms/bedrock/native/structureView';
import {resizePlan} from '../../../electron/platforms/bedrock/native/structureLayout';
import {labels} from '../world/labels';
import type {NativeEditor} from './editor';

const props=defineProps<{editor:NativeEditor;view:StructureView;actor?:number;selected?:number}>();
defineEmits<{locate:[index:number];actor:[index:number]}>();
const e=props.editor,l=computed(labels),show=ref(12);
const coords=(index:number)=>structurePosition(props.view.size,index).join(', ');
const draft=ref<{size:number[];origin:number[];version?:number}>();
const confirmed=ref(false),error=ref('');
const bounds=computed(()=>draft.value??props.view);
const plan=computed(()=>{
  const d=draft.value;
  if(!d)return;
  if(d.version!==e.state?.version)return {error:l.value.boundsChanged};
  try{return {removed:resizePlan(props.view,d.size,d.origin).removed};}
  catch(err){return {error:display(diagnostic(err))};}
});
function reset(){
  draft.value=undefined;confirmed.value=false;error.value='';
}
function change(field:'size'|'origin',axis:number,value:number){
  const d=draft.value??{size:props.view.size.slice(),origin:props.view.origin.slice(),version:e.state?.version};
  d[field][axis]=value;
  confirmed.value=false;error.value='';
  draft.value=d;
  if(d.size.every((n,i)=>n===props.view.size[i]&&d.origin[i]===props.view.origin[i]))reset();
}
function apply(){
  const d=draft.value;
  if(!d||e.locked||plan.value?.error||plan.value?.removed&&!confirmed.value)return;
  try{
    e.structureEdit({action:'resize',size:d.size,origin:d.origin,confirmCrop:confirmed.value},d.version);
    reset();
  }catch(err){error.value=display(diagnostic(err));}
}
</script>
<template>
  <LPropertyGroup :label="l.templateInfo" data-structure-properties>
    <LPropertyRow :label="l.identifier"><code :title="e.id">{{ e.id }}</code></LPropertyRow>
    <div v-if="view.layout||view.resizable" class="bounds" :class="{wide:bounds.origin.some(n=>String(n).length>7)}" data-structure-bounds>
      <div class="axes" v-for="field in (['size','origin'] as const)" :key="field">
        <strong>{{ field==='size'?l.dimensions:l.origin }}</strong>
        <div v-for="(axis,i) in ['X','Y','Z']" :key="axis">
          <span>{{ axis }}</span>
          <LNumber :data-size="field==='size'?i:undefined" :data-origin="field==='origin'?i:undefined"
            :label="(field==='size'?l.dimensions:l.origin)+' '+axis" :model-value="bounds[field][i]"
            :min="field==='size'?1:-2147483648" :max="field==='size'?64:2147483647" :precision="0" :disabled="e.locked"
            @update:model-value="change(field,i,$event)"/>
        </div>
      </div>
    </div>
    <template v-else>
      <LPropertyRow :label="l.dimensions"><code>{{ view.size.join(' × ') }}</code></LPropertyRow>
      <LPropertyRow :label="l.origin"><code>{{ view.origin.join(', ') }}</code></LPropertyRow>
    </template>
    <template v-if="draft">
      <InspectorIssue v-if="plan?.error||error" :message="plan?.error||error"/>
      <template v-if="plan?.removed">
        <p class="warning" data-crop-count>{{ l.trim }} ({{ plan.removed }})</p>
        <LSwitch v-model="confirmed" data-confirm-crop :label="l.confirmTrim"/>
      </template>
      <div class="actions">
        <LButton data-resize-cancel @click="reset">{{ l.cancel }}</LButton>
        <LButton data-resize-apply variant="primary" :disabled="e.locked||!!plan?.error||!!plan?.removed&&!confirmed" @click="apply">{{ l.apply }}</LButton>
      </div>
    </template>
  </LPropertyGroup>
  <StructureRecords :editor="e" :view="view" :selected="selected"/>
  <LPropertyGroup v-if="view.layers" :label="l.actorInfo" data-scene-records>
    <div class="row"><span>{{ l.entities }} {{ view.entities }}</span><span>{{ l.blockRecords }} {{ view.protected.length }}</span></div>
    <LButton v-for="(a,i) in view.actors?.slice(0,show)" :key="i" :data-actor="i" variant="subtle" :aria-pressed="actor===i"
      icon="vector3" @click="$emit('actor',i)"><span>{{ a.identifier??l.unknown }}</span><small>#{{ i+1 }}</small></LButton>
    <LButton v-for="b in view.blockEntities?.slice(0,show)" :key="b.index" :data-container="b.index" variant="subtle"
      icon="vector3" @click="$emit('locate',b.index)"><span>{{ b.id }}</span><small>{{ coords(b.index) }}</small></LButton>
    <LButton v-for="c in view.connectors.slice(0,show)" :key="c.index" :data-port="c.index" variant="subtle"
      icon="vector3" @click="$emit('locate',c.index)"><span>{{ c.name||'Jigsaw' }}</span><small>{{ coords(c.index) }}</small></LButton>
    <LButton v-if="Math.max(view.actors?.length??0,view.protected.length)>show" variant="subtle" @click="show+=24">{{ t('native.more') }}</LButton>
  </LPropertyGroup>
</template>
<style scoped>
.row,.actions{display:flex;align-items:center;gap:6px;flex-wrap:wrap;justify-content:space-between}
.row{padding:2px 3px;font-size:12px;color:var(--l-text-2)}
.row code{font:12px var(--l-mono);color:var(--l-text);user-select:text;overflow-wrap:anywhere}
.bounds{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1.15fr);gap:10px;padding:4px 2px}
.axes{display:grid;min-width:0;gap:5px;color:var(--l-text-2)}
.axes strong{font-size:12px;font-weight:500;color:var(--l-text)}
.axes>div{display:grid;grid-template-columns:14px minmax(0,1fr);align-items:center}
.axes>div span{font:12px var(--l-mono)}
.axes .l-number{max-width:none;min-width:0;width:100%}
.axes :deep(.l-number button){width:22px}
.axes :deep(.l-numeric-input){padding-inline:2px}
.actions{justify-content:flex-end}
p{font-size:12px;line-height:1.5;color:var(--l-text-2);margin:0}
[role=alert],.warning{color:var(--l-accent-amber)}
[data-scene-records] .l-button{justify-content:space-between;gap:6px;padding:4px;white-space:normal;overflow-wrap:anywhere;text-align:left;height:auto;min-width:0}
[data-scene-records] .l-button small{color:var(--l-text-2);font:11px var(--l-mono);flex:none;margin-left:auto}
.bounds.wide{grid-template-columns:minmax(0,1fr)}
@container l-inspector (width < 242px){.bounds{grid-template-columns:minmax(0,1fr)}}
</style>
