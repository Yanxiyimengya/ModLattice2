<script setup lang="ts">
import { isFiniteNumber } from '../../../electron/serialization/values';
import {computed} from 'vue';
import {LButton} from 'lattice-ui';
import {t} from '../../../electron/i18n';
import {frameTime,sortedFrames} from '../../../electron/platforms/bedrock/native/renderFields';
import {colorHex} from '../../../electron/platforms/bedrock/native/renderTrack';

const props=defineProps<{value:unknown;time:string;color:boolean}>();
const emit=defineEmits<{seek:[string]}>();
const frames=computed(()=>sortedFrames(props.value).filter(f=>Number.isFinite(f.time)));
const selected=computed(()=>frameTime(props.time));

const marks=['native.noon','native.dusk','native.midnight','native.dawn','native.noon'] as const;

const points=computed(()=>{
  const all=frames.value;
  const stride=Math.max(1,Math.ceil(all.length/256));
  return all.filter((f,i)=>i%stride===0||i===all.length-1||f.time===selected.value);
});
const chart=computed(()=>{
  const list=points.value.flatMap(f=>isFiniteNumber(f.value)?[{...f,value:f.value}]:[]);
  const values=list.map(f=>f.value);
  const lo=Math.min(...values),hi=Math.max(...values);
  if (!list.length) return;
  const position=(v:number)=>lo===hi?32:58-52*(v-lo)/(hi-lo);
  const coords=list.map(f=>({...f,x:f.time*500,y:position(f.value)}));
  return {lo:+lo.toPrecision(6),hi:+hi.toPrecision(6),coords,polyline:coords.map(c=>c.x+','+c.y).join(' ')};
});
const ramp=computed(()=>{
  if (!props.color) return;
  const colors=points.value.filter(f=>colorHex(f.value));
  if (colors.length<2) return;
  const start=colors[0].time,end=colors.at(-1)!.time;
  if (start===end) return;
  return {left:start*100+'%',width:(end-start)*100+'%',background:'linear-gradient(90deg,'+
    colors.map(f=>colorHex(f.value)+' '+100*(f.time-start)/(end-start)+'%').join(',')+')'};
});
</script>
<template>
  <div class="curve" data-native-curve>

    <div v-if="chart||color&&frames.length" class="graph" aria-hidden="true">
      <div v-if="ramp" class="ramp" :style="ramp"/>
      <svg v-if="chart" viewBox="0 0 500 64" preserveAspectRatio="none">
        <polyline :points="chart.polyline" vector-effect="non-scaling-stroke"/>
        <circle v-for="p of chart.coords" :key="p.key" :cx="p.x" :cy="p.y" :r="p.time===selected?4:2.6"/>
      </svg>
      <template v-else>
        <i v-for="p of points" :key="p.key" :style="{left:p.time*100+'%',background:colorHex(p.value)}"/>
      </template>
      <span v-if="chart" class="top">{{ chart.hi }}</span>
      <span v-if="chart && chart.hi!==chart.lo" class="bottom">{{ chart.lo }}</span>
      <em v-if="Number.isFinite(selected)" :style="{left:selected*100+'%'}"/>
    </div>
    <div class="ticks">
      <LButton v-for="(label,index) of marks" :key="index" variant="subtle" :data-vv-preset="index"
        :aria-pressed="selected===index/4" @click="$emit('seek',String(index/4))">{{ t(label) }}</LButton>
    </div>
  </div>
</template>
<style scoped>
.curve{display:grid;gap:9px;grid-template-columns:minmax(0,1fr)}

.graph{height:64px;position:relative;margin:2px 6px;background:repeating-linear-gradient(90deg,var(--l-line) 0 1px,transparent 1px 25%)}
.ramp,svg{height:100%;position:absolute;top:0}
svg{overflow:visible;width:100%;left:0;fill:var(--l-accent)}
polyline{stroke:var(--l-accent);stroke-width:1.8;fill:none}
.graph span{position:absolute;left:3px;font:10px var(--l-mono);background:var(--l-bg);color:var(--l-text-2);padding:0 3px}
.top{top:0}.bottom{bottom:0}
.graph i{position:absolute;bottom:1px;height:10px;width:10px;transform:translateX(-50%);border-radius:50%;border:1px solid #fff;box-shadow:0 0 2px #0009}
.graph em{position:absolute;top:0;bottom:0;width:1px;background:var(--l-text);box-shadow:0 0 2px #0005}
.ticks{display:grid;grid-template-columns:repeat(5,minmax(0,1fr));align-items:start}
.ticks .l-button{min-width:0;font-size:11px;padding:0 2px}
[aria-pressed=true]{color:var(--l-accent)}
</style>
