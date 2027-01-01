<script setup lang="ts">
import { computed, ref } from 'vue';
import { LButton, LSelect, LSwitch } from 'lattice-ui';
import { t } from '../../../electron/i18n';
import Preview from '../Preview.vue';
import TransportButton from '../animation/TransportButton.vue';
import StateGraph from './StateGraph.vue';
import type { ControllerEditor } from './editor';
const { editor:e } = defineProps<{ editor:ControllerEditor; session:string }>();
defineEmits<{source:[]}>();
const preview=ref(true);
const options=computed(()=>e.ids.map(value=>({value,label:value})));
function commit() {
  const field=document.activeElement;
  if (field instanceof HTMLInputElement && field.closest('.ac-inspector')) field.blur();
}
const quick = ['is_moving','is_delayed_attacking'] as const;
</script>

<template>
  <section class="controller-editor" @pointerdown.capture="commit" :data-side="e.side" :aria-label="t('ac.controller')">
    <template v-if="e.names.length">
      <header>
        <b :title="t(e.side==='bp'?'ac.server':'ac.limitations')">{{ e.side.toUpperCase() }}</b>
        <LSelect class="controller-select" @update:model-value="e.choice=$event" :model-value="e.id" :options="options" :label="t('ac.controller')" :title="e.id"/>
        <LButton icon="plus" variant="subtle" icon-only :label="t('ac.newController')" :title="t('ac.newController')" :disabled="e.locked" @click="e.identify()"/>
        <LButton v-if="e.side==='rp'" variant="subtle" :icon="preview?'eyeOff':'eye'" icon-only
          :label="t(preview?'ac.hide':'ac.show')" :title="t(preview?'ac.hide':'ac.show')" @click="preview=!preview"/>
      </header>
      <Preview v-if="e.side==='rp' && preview" :session="session" :resource="e.path" :draft="e.modelDraft" :standalone="false"
        :entity="e.target.actor" :player-only="!e.target.path&&!e.target.actor" :model="e.target.path" :model-id="e.target.id"
        :material="e.target.texture" :material-image="e.target.image"
        :material-method="e.target.method" :motion-pose="e.frame.pose" @bones="e.skeleton=$event"/>
      <div class="controls">
        <TransportButton name="first" :label="t('ac.reset')" @click="e.enter()"/>
        <TransportButton :name="e.playing?'pause':'play'" :label="t(e.playing?'ac.pause':'ac.play')" @click="e.toggle"/>
        <TransportButton name="next" :label="t('ac.step')" @click="e.advance"/>
        <span class="live" :title="t('ac.current')" :data-current="e.frame.name">{{ e.frame.name }}</span>
        <time>{{ t('motion.seconds',{time:e.frame.time.toFixed(2)}) }}</time>
        <span class="caption" :title="t(e.side==='bp'?'ac.server':'ac.limitations')">{{ t('ac.previewOnly') }}</span>
        <LSwitch v-for="(key,index) in quick" :key="key" :data-query="key" :label="t(index===0?'ac.moving':'ac.attack')"
          :model-value="!!e.queries['query.'+key]" @update:model-value="e.queries['query.'+key]=Number($event)"/>
      </div>
      <StateGraph :key="e.storage" :editor="e"/>
    </template>
    <div v-else class="invalid-item"><p>{{ t('ac.invalid') }}</p><LButton icon="code" @click="$emit('source')">{{ t('workbench.source') }}</LButton></div>
  </section>
</template>

<style scoped>
.controller-editor { display:flex; flex:1; min-width:0; min-height:0; flex-direction:column; font-size:12px; container:controller / size; overflow:auto; }
header,.controls { display:flex; gap:5px; padding:4px 8px; align-items:center; --l-control-h:27px; background:var(--strip); }
header { border-bottom:1px solid var(--l-line); }
.controller-select { flex:1; min-width:0; white-space:nowrap; }
header b { font:600 11px var(--l-mono); color:var(--l-accent); margin-inline:3px; }
.controller-editor :deep(.preview) { flex:.92; min-height:118px; }
.controls { border-top:1px solid var(--l-line); flex-wrap:wrap; }
.controls .l-switch { margin-left:6px; }
.live,time { font:12px var(--l-mono); }
.live { margin-left:6px; color:var(--l-accent); font-weight:600; max-width:26%; overflow:hidden; text-overflow:ellipsis; }
time { color:var(--l-text-2); min-width:52px; }
.caption { flex:1; text-align:right; margin-right:7px; color:var(--l-text-3); font-size:11px; }
@container controller (width<580px) {
  .caption { display:none; }
  time { margin-right:auto; }
  .controls { gap:3px; padding-inline:5px; }
  .controls .l-switch { margin-left:2px; }
  .live { max-width:16%; }
}
@container controller (width<460px) {
  .controls .l-switch { display:none; }
  .live { max-width:42%; }
}
@container controller (height<430px) {
  header,.controls { padding-block:2px; --l-control-h:24px; }
  .controller-editor :deep(.preview) { flex:1.08; min-height:104px; }
  .controller-editor :deep(.controller-graph) { min-height:140px; }
}
@container controller (height<325px) {
  .controller-editor :deep(.preview) { min-height:76px; }
  .controller-editor :deep(.controller-graph) { min-height:112px; }
  .controller-editor :deep(.graph-tools) { min-height:28px; padding-block:1px; }
}
</style>
