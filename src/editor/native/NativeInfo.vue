<script setup lang="ts">
import {computed,ref,watch} from 'vue';
import {LButton} from 'lattice-ui';
import {t} from '../../../electron/i18n';
import type {NativeEditor} from './editor';
import {useNativePicker} from './resources';
import Thumbnail from '../Thumbnail.vue';
const props=defineProps<{editor:NativeEditor}>();
defineEmits<{open:[path:string]}>();
const e=props.editor,make=useNativePicker();
const camera=computed(()=>e.data?.body??{});
const calls=computed(()=>{
  if(e.kind!=='tick'||!Array.isArray(e.data?.data?.values))return [];
  const provider=make(e.catalog,'function');
  return e.data.data.values.flatMap((id:unknown)=>typeof id==='string'?[{id,path:provider.exact(id)?.path}]:[]);
});
const index=ref(0),source=ref('');
watch(()=>calls.value.length,n=>{if(index.value>=n)index.value=Math.max(0,n-1)});
watch([()=>calls.value[index.value]?.path,()=>e.catalog,()=>e.referencedRevision],async([path],_,cleanup)=>{
  let stale=false;cleanup(()=>stale=true);source.value='';
  if(typeof path!=='string')return;
  try{const value=await e.readText(path);if(!stale)source.value=value.slice(0,12000)}catch{}
},{immediate:true});
const layers=computed(()=>e.layers.flatMap(row=>row.matches.map(x=>({key:row.key,path:x.path}))));
</script>
<template>
  <div v-if="e.kind==='tick'" class="calls" data-tick-preview>
    <div class="order">
      <LButton v-for="(item,i) of calls" :key="i" variant="subtle" icon="code" :aria-pressed="index===i" @click="index=i" @dblclick="item.path&&$emit('open',item.path)">
        {{ i+1 }}　{{ item.id }}
      </LButton>
    </div>
    <pre v-if="source">{{ source }}</pre>
  </div>
  <div v-else-if="e.kind==='camera'" class="orient">
    <svg v-for="(axis,i) in ['rot_y','rot_x']" :key="axis" viewBox="-85 -85 170 170" role="img" :aria-label="axis">
      <g fill="none" stroke="var(--l-line)">
        <circle r="60"/><circle r="36"/><path d="M-66 0H66M0-66V66"/>
      </g>
      <g v-if="Number.isFinite(camera[axis])" :transform="'rotate('+(camera[axis]+90*i)+')'" stroke="var(--l-accent)">
        <path d="M0 0L-23 -48Q0 -60 23 -48Z" fill="var(--l-accent)" fill-opacity=".14"/>
        <path d="M0 0V-62" stroke-width="2"/>
      </g>
      <circle r="3" fill="currentColor"/>
      <text y="78" text-anchor="middle" fill="currentColor">{{ axis }} / {{ camera[axis]===undefined?t('native.inheritedVisual'):camera[axis]+'°' }}</text>
    </svg>
  </div>
  <div v-else-if="e.kind==='textureSet'" class="layers">
    <LButton v-for="r in layers" :key="r.key+r.path" variant="subtle" :title="r.path" @click="$emit('open',r.path)">
      <Thumbnail :path="r.path"/>
      <span>{{ r.key }}</span>
    </LButton>
  </div>
  <div v-else class="order">
    <LButton v-for="r in e.report?.dependencies" :key="String(r.use.field)+r.use.type" variant="subtle" icon="link"
      :disabled="!r.definitions.length" @click="$emit('open',r.definitions[0].path)">{{ r.use.field.at(-1) }}　→　{{ r.use.value }}</LButton>
  </div>
</template>
<style scoped>
.calls{display:grid;grid-template-columns:minmax(120px,30%) minmax(0,1fr);gap:12px}
.order{display:flex;flex-direction:column;gap:4px}
.order .l-button{justify-content:start;min-width:0;overflow-wrap:anywhere}
[aria-pressed=true]{color:var(--l-accent);background:var(--strip)}
pre{margin:0;min-height:130px;padding:12px;background:var(--strip);border-radius:5px;max-height:380px;overflow:auto;user-select:text;font:12px/1.6 var(--l-mono)}
.orient,.layers{display:flex;gap:8px;justify-content:center;align-items:center;flex-wrap:wrap}
.orient svg{width:min(45%,250px);font:9px var(--l-mono)}
.layers .l-button{flex-direction:column;height:auto;max-width:170px;white-space:normal;overflow-wrap:anywhere}
.layers .thumbnail{width:124px;height:124px}
</style>
