<script setup lang="ts">
import { record } from '../../../electron/serialization/values';
import {computed} from 'vue';
import {t} from '../../../electron/i18n';
import {searchSweep} from '../../../electron/platforms/bedrock/native/featureSearch';
import type {FeatureEdit} from '../../../electron/platforms/bedrock/native/featureFields';

const props=defineProps<{body:unknown;edit?:FeatureEdit}>();
const sweep=computed(()=>{
  const {body,edit}=props;
  if (!edit) return searchSweep(body);
  const value=edit.field==='search_volume'?{min:edit.min,max:edit.max}:edit.choice??edit.number;
  return searchSweep({...record(body),[edit.field]:value});
});
const tracks=computed(()=>{
  const s=sweep.value;
  if (!s) return;
  const low=Math.min(0,...s.min),high=Math.max(0,...s.max);
  const at=(n:number)=>((n-low)/Math.max(1,high-low)*100)+'%';
  return {origin:at(0),rows:['x','y','z'].map((k,i)=>({
    name:k.toUpperCase(),active:s.axis[1]===k,start:at(s.min[i]),end:at(s.max[i]),min:s.min[i],max:s.max[i]
  }))};
});
</script>
<template>
  <div v-if="sweep&&tracks" class="sweep" :data-search-sweep="sweep.axis">
    <strong>{{ t('native.searchStart',{axis:sweep.axis,start:sweep.first,end:sweep.last}) }}</strong>
    <div v-for="row of tracks.rows" :key="row.name" :class="{active:row.active}" class="track">
      <b>{{ row.name }}</b><span>{{ row.min }}</span>
      <div class="bar" aria-hidden="true">
        <i :style="{left:row.start,right:'calc(100% - '+row.end+')'}"/>
        <em :style="{left:tracks.origin}"/>
        <b v-if="row.active" :style="{left:sweep.axis[0]==='-'?row.start:row.end}">{{ sweep.axis[0]==='-'?'◀':'▶' }}</b>
      </div>
      <span>{{ row.max }}</span>
    </div>
    <small>{{ t('native.searchSummary',{count:sweep.required}) }}</small>
  </div>
</template>
<style scoped>
.sweep{display:grid;grid-template-columns:auto max-content minmax(30px,1fr) max-content;gap:7px 13px;align-items:center}
.track{display:contents;color:var(--l-text-2);font:11.5px var(--l-mono)}
.track.active{color:var(--l-accent)}
.track span{text-align:right}
strong,small{grid-column:1/-1;line-height:1.5}
small{color:var(--l-text-2);font-size:11.5px}
.bar{background:var(--strip);border-radius:5px;height:7px;position:relative}
.bar i,.bar em,.bar b{position:absolute}
.bar i{inset-block:0;min-width:1px;background:currentColor;opacity:.58;border-radius:4px}
.bar em{inset-block:-3px;width:1px;background:var(--l-text-2);opacity:.7}
.bar b{top:50%;transform:translate(-50%,-50%);font-size:12px;line-height:1}
</style>
