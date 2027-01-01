<script setup lang="ts">
import { computed } from 'vue';
import { LButton, LMenu, type MenuItem } from 'lattice-ui';
import { t } from '../../../electron/i18n';
import type { Arrangement, GraphOptions } from './types';

const props = defineProps<{
  settings: GraphOptions; minimap: boolean; scale: number; boxMode: boolean;
  count: number; total: number; disconnect?: string;
}>();
const emit = defineEmits<{
  configure: [patch: Partial<GraphOptions>]; arrange: [action: Arrangement | 'reset'];
  zoom: [factor: number]; frame: [selection?: boolean]; box: []; disconnect: [];
}>();
const gridItems = computed<MenuItem[]>(() => [
  ...(['dots','lines','off'] as const).map(id => ({
    id, label:t(`graph.${id}`), icon:props.settings.grid === id ? 'check' as const : undefined,
  })),
  {id:'divider', label:'', separator:true},
  ...[8,16,24,32,48,64].map(step => ({
    id:String(step), label:step+' px', icon:props.settings.step === step ? 'check' as const : undefined,
  })),
]);
function grid(id: string) {
  emit('configure', id === 'dots' || id === 'lines' || id === 'off' ? {grid:id} : {step:Number(id)});
}
const actions = ['layers','row','column','left','centerX','right','top','centerY','bottom','spaceX','spaceY','reset'] as const;
const items = computed<MenuItem[]>(() => actions.flatMap(id => {
  const disabled = id === 'reset' ? false : id === 'layers' ? props.total < 2 : props.count < (id.startsWith('space') ? 3 : 2);
  const divider = ['left','spaceX','reset'].includes(id) ? [{id:'before-'+id, label:'', separator:true}] : [];
  return [...divider, {id, label:t(`graph.${id}`), disabled}];
}));
</script>

<template>
  <div class="graph-tools">
    <slot/>
    <LButton data-graph-box variant="subtle" :aria-pressed="boxMode" :label="t('graph.box')" :title="t('graph.box')" @click="emit('box')">
      <svg viewBox="0 0 20 20"><rect x="2" y="3" width="16" height="14" rx="2" stroke-dasharray="3 3"/></svg>
    </LButton>
    <LMenu :label="t('graph.grid')" :items="gridItems" @select="grid">
      <template #trigger="{opened,toggle}">
        <LButton data-graph-grid variant="subtle" :aria-expanded="opened" aria-haspopup="menu" :label="t('graph.grid')" :title="t('graph.grid')+' · '+settings.step+' px'" @click="toggle">
          <svg viewBox="0 0 20 20"><path d="M7 2v16m6-16v16M2 7h16M2 13h16"/></svg>
        </LButton>
      </template>
    </LMenu>
    <LButton data-graph-snap variant="subtle" :aria-pressed="settings.snap" :label="t('graph.snap')" :title="t('graph.snap')" @click="emit('configure',{snap:!settings.snap})">
      <svg viewBox="0 0 20 20"><path d="M3 3v8a7 7 0 0 0 14 0V3h-4v8a3 3 0 0 1-6 0V3zM3 7h4m6 0h4"/></svg>
    </LButton>
    <LMenu :label="t('graph.layout')" :items="items" @select="emit('arrange',$event as Arrangement|'reset')">
      <template #trigger="{opened,toggle}">
        <LButton data-graph-layout variant="subtle" :aria-expanded="opened" aria-haspopup="menu" :label="t('graph.layout')" :title="t('graph.layout')" @click="toggle">
          <svg viewBox="0 0 20 20"><path d="M3 2v16M6 4h11v4H6zM6 12h7v4H6z"/></svg>
        </LButton>
      </template>
    </LMenu>
    <LButton data-graph-map variant="subtle" :aria-pressed="minimap" :label="t('graph.map')" :title="t('graph.map')" @click="emit('configure',{minimap:!minimap})">
      <svg viewBox="0 0 20 20"><rect x="2" y="3" width="16" height="14" rx="2"/><path d="M9 10h6v4H9z"/></svg>
    </LButton>
    <LButton v-if="disconnect" data-graph-cut icon="unlink" icon-only variant="subtle" :label="disconnect" @click="emit('disconnect')"/>
    <span class="spacer"/>
    <LButton icon="minus" icon-only variant="subtle" :label="t('graph.out')" @click="emit('zoom',.8)"/>
    <LButton data-graph-actual variant="subtle" :label="t('graph.actual')" :title="t('graph.actual')" @click="emit('zoom',1/scale)">
      <output>{{ scale < .01 ? '<1' : Math.round(scale*100) }}%</output>
    </LButton>
    <LButton icon="plus" icon-only variant="subtle" :label="t('graph.in')" @click="emit('zoom',1.25)"/>
    <LButton data-graph-focus variant="subtle" :disabled="!count" :label="t('graph.focus')" :title="t('graph.focus')" @click="emit('frame',true)">
      <svg viewBox="0 0 20 20"><path d="M2 7V3h4m8 0h4v4m0 6v4h-4m-8 0H2v-4"/><rect x="7" y="7" width="6" height="6" rx="1"/></svg>
    </LButton>
    <LButton data-graph-fit icon="layers" icon-only variant="subtle" :label="t('graph.fit')" @click="emit('frame')"/>
  </div>
</template>

<style scoped>
.graph-tools{display:flex;align-items:center;gap:2px;padding:3px 7px;min-width:0;overflow-x:auto;scrollbar-width:thin;flex:none;background:var(--strip,var(--l-surface));border-block:1px solid var(--l-line);--l-control-h:25px}
.graph-tools :deep(.l-button){flex:none;padding-inline:5px;min-width:25px}
.graph-tools :deep(.l-button:is([aria-pressed=true],[aria-expanded=true])){background:var(--l-accent-soft);color:var(--l-accent)}
.graph-tools svg{width:15px;height:15px;stroke:currentColor;stroke-width:1.65;stroke-linejoin:round;stroke-linecap:round;fill:none}
.spacer{flex:1}
output{width:34px;text-align:center;font:11px var(--l-mono);color:var(--l-text-2)}
@container graph (width < 490px){
  .graph-tools{gap:1px;padding-inline:3px;--l-control-h:23px}
  .graph-tools :deep(.l-button){padding-inline:3px;min-width:22px}
}
</style>
