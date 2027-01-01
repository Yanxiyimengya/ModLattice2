<script setup lang="ts">
import {LButton,LInput,LNumber,LPropertyGroup,LPropertyRow,LSwitch,LMenu} from 'lattice-ui';
import {computed} from 'vue';
import {actionType,templates,type ActionType} from '../../../electron/platforms/bedrock/controllers/timeline';
import {t} from '../../../electron/i18n';
import type {BehaviorEditor} from './behavior';
import ChoiceInput from '../entities/ChoiceInput.vue';
const {editor:e}=defineProps<{editor:BehaviorEditor}>();
const choices=computed(()=>(Object.keys(templates) as ActionType[]).map(id=>({id,label:t(`ac.${id}`)})));
const options=computed(()=>({
  eventKind:e.actor?.events.map(k=>'@s '+k)??[],
  expressionKind:e.actor?.properties.map(k=>"query.property('"+k+"')")??[],
  commandKind:[],
}));
function name(ev:Event){
  const el=ev.target as HTMLInputElement,value=el.value.trim();
  el.value=e.id;e.define(value);
}
function time(n:number){if (e.point) e.move(n-e.point.time);}
</script>
<template>
  <aside class="inspector semantic ba-inspector" @keydown.enter="($event.target as HTMLElement).tagName==='INPUT'&&($event.target as HTMLElement).blur()">
    <div class="line">
      <LInput data-ba-id :label="t('ac.definition')" :title="e.id" :model-value="e.id" :disabled="e.locked" @change="name"/>
      <LButton v-if="e.ids.length>1" icon="trash" icon-only variant="subtle" data-ba-remove-def :disabled="e.locked" :label="t('ac.removeDef')" :title="t('ac.removeDef')" @click="e.define(null)"/>
    </div>
    <LPropertyGroup v-if="e.clip" :label="t('kind.behaviorAnimation')">
      <LPropertyRow :label="t('ac.duration')">
        <LNumber data-ba-duration :model-value="e.duration" :label="t('ac.duration')" :disabled="e.locked" :min="Math.max(.001,e.points.at(-1)?.time??0)" :max="1000000" :step=".05" :precision="3" @update:model-value="e.field('animation_length',$event)"/>
      </LPropertyRow>
      <LSwitch data-ba-loop :model-value="e.loop" :label="t('ac.repeat')" :disabled="e.locked" @update:model-value="e.field('loop',$event)"/>
    </LPropertyGroup>
    <LPropertyGroup v-if="e.clip" :label="t('ac.points')+(e.selection.length>1?' ('+e.selection.length+')':'')">
      <div class="line">
        <LNumber data-ba-time :model-value="e.point?.time??e.time" :label="t('ac.pointTime')" :disabled="e.locked||e.selection.length>1" :min="0" :max="e.range" :step=".05" :precision="3" @update:model-value="e.point?time($event):e.seek($event)"/>
        <LButton data-ba-delete :disabled="e.locked||!e.selection.length" variant="subtle" icon="trash" icon-only :label="t('motion.delete')" :title="t('motion.delete')" @click="e.remove()"/>
      </div>
      <template v-if="e.point">
        <small v-if="!e.point.editable">{{ t('ac.nativeShape') }}</small>
        <div v-for="(value,i) in e.point.actions" :key="e.point.key+'-'+i" class="record" :data-ba-action="i">
          <div class="line">
            <strong>{{ i+1 }}. {{ t(`ac.${actionType(value)}`) }}</strong>
            <LButton v-if="e.point.actions.length>1" icon="chevronDown" class="up" icon-only variant="subtle" :label="t('ac.up')" :disabled="e.locked||!i" @click="e.action(i,undefined,-1)"/>
            <LButton v-if="e.point.actions.length>1" icon="chevronDown" icon-only variant="subtle" :label="t('ac.down')" :disabled="e.locked||i===e.point.actions.length-1" @click="e.action(i,undefined,1)"/>
            <LButton icon="close" icon-only variant="subtle" :label="t('ac.remove')" :disabled="e.locked" @click="e.action(i)"/>
          </div>
          <ChoiceInput :value="value" :label="t('ac.action')" :disabled="e.locked"
            :items="options[actionType(value)]" @change="e.action(i,$event)"/>
        </div>
      </template>
      <LMenu :items="choices" :label="t('ac.newAction')" @select="e.add($event as ActionType,e.point?.time??e.time)">
        <template #trigger="{toggle}"><LButton data-ba-insert icon="plus" variant="subtle" :disabled="e.locked||e.selection.length>1" @click="toggle">{{ t('ac.newAction') }}</LButton></template>
      </LMenu>
    </LPropertyGroup>
  </aside>
</template>
<style scoped>
.ba-inspector { --l-control-h:26px; }
.ba-inspector :deep(.l-property-content:not([hidden])) { grid-template-columns:minmax(0,1fr); gap:7px; }
.line { display:flex; align-items:center; gap:5px; }
.line:first-child { margin-bottom:5px; }
.line>:first-child { flex:1; min-width:0; }
.line strong { font-size:12px; font-weight:500; color:var(--l-text-2); }
.record { padding-top:4px; border-top:1px solid var(--l-line); }
.record :deep(input) { font:12px var(--l-mono); }
.up :deep(.l-icon) { transform:rotate(180deg); }
small { display:block; font-size:11px; user-select:text; overflow-wrap:anywhere; padding:5px; }
.path { color:var(--l-text-3); text-overflow:ellipsis; white-space:nowrap; overflow:hidden; }
@container l-inspector (width<200px) {
  .record .line { gap:1px; }
  .record .line strong { font-size:11px; }
  .record .line :deep(.l-button) { width:21px; padding-inline:2px; }
}
</style>
