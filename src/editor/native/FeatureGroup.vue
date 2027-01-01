<script setup lang="ts">
import {computed} from 'vue';
import {LButton} from 'lattice-ui';
import {t} from '../../../electron/i18n';
import type {featureGroup} from '../../../electron/platforms/bedrock/native/featureGroup';
import type {weightedEntries} from '../../../electron/platforms/bedrock/native/featurePlants';

const props=defineProps<{group:NonNullable<ReturnType<typeof featureGroup|typeof weightedEntries>>;index:number;disabled:boolean}>();
defineEmits<{select:[number];move:[number,number]}>();
const notes={aggregate_feature:'native.groupSame',sequence_feature:'native.groupChain',
  weighted_random_feature:'native.groupDraw',
  weightedBlock:'native.plantBlockDraw',weightedRange:'native.plantHeightDraw'} as const;
const shown=computed(()=>{
  const rows=props.group.rows;
  const start=Math.min(Math.max(0,props.index-3),Math.max(0,rows.length-7));
  return rows.slice(start,start+7);
});
const probability=(share:number)=>share<0.00005?'<0.01%':share>0.99995&&share<1?'>99.99%':Number((share*100).toFixed(2))+'%';
</script>
<template>
  <div class="group" :data-feature-group="group.type">
    <div class="meta" :title="t(notes[group.type])">
      <small>{{ t('native.groupCount',{count:group.rows.length}) }}</small>
      <small v-if="group.total">{{ t('native.groupWeightTotal',{total:Number(group.total.toPrecision(7))}) }}</small>
    </div>
    <div v-for="r in shown" :key="r.index" class="entry" :class="{chosen:index===r.index}">
      <button type="button" class="row" :disabled="disabled" :data-feature-member="r.index"
              :aria-pressed="index===r.index" @click="$emit('select',r.index)">
        <span class="position">{{ r.index+1 }}</span>
        <span class="info">
          <code :title="r.id">{{ r.id || '–' }}</code>
          <span v-if="r.share!==undefined" class="bar"><i :style="{width:100*r.share+'%'}"/></span>
        </span>
        <span v-if="r.share!==undefined" class="share" :data-feature-share="r.index" :title="String(r.weight)">{{ probability(r.share) }}</span>
      </button>
      <div v-if="index===r.index && group.rows.length>1" class="move">
        <LButton variant="subtle" icon-only class="up" icon="chevronDown" :label="t('native.groupUp',{index:index+1})"
          data-feature-up :disabled="disabled||index===0" @click="$emit('move',index,index-1)"/>
        <LButton variant="subtle" icon-only icon="chevronDown" :label="t('native.groupDown',{index:index+1})"
          data-feature-down :disabled="disabled||index===group.rows.length-1" @click="$emit('move',index,index+1)"/>
      </div>
    </div>
  </div>
</template>
<style scoped>
.group {display:grid;grid-template-columns:minmax(0,1fr);gap:3px}
.meta{color:var(--l-text-2);font-size:12px;line-height:1.55}
.meta,.entry,.move{display:flex;align-items:center}
.meta{justify-content:space-between;margin:3px 0}
.entry{border:1px solid transparent;border-radius:6px;min-width:0;padding-right:3px}
.entry.chosen{border-color:color-mix(in srgb,var(--l-accent) 45%,transparent);background:color-mix(in srgb,var(--l-accent) 8%,transparent)}
.row{border:0;background:none;color:inherit;display:flex;gap:8px;align-items:center;padding:7px;min-width:0;flex:1;text-align:left;cursor:pointer}
.row:disabled{cursor:default}
.row:not(:disabled):hover code,.entry.chosen .position{color:var(--l-accent)}
.position,.share,.area{font:11px var(--l-mono);color:var(--l-text-2);flex:none}
.info{display:grid;gap:4px;grid-template-columns:minmax(0,1fr);min-width:0;flex:1}
code,small{font:11.5px/1.45 var(--l-mono);text-overflow:ellipsis;overflow:hidden;white-space:nowrap}
small{color:var(--l-text-2)}
.bar{width:100%;height:4px;background:var(--l-line);border-radius:3px;overflow:hidden}
i{display:block;height:100%;background:var(--l-accent);min-width:1px;min-height:1px}
.up{transform:rotate(180deg)}
</style>
