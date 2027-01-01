<script setup lang="ts">
import {computed} from 'vue';
import {LButton} from 'lattice-ui';
import {t} from '../../../electron/i18n';
import {featureFields,featureLabels,type SettingKey} from '../../../electron/platforms/bedrock/native/featureFields';
import type {NativeEditor} from './editor';

const props=defineProps<{editor:NativeEditor;disabled:boolean}>();
const emit=defineEmits<{select:[key:SettingKey];open:[path:string]}>();
const e=props.editor;
const link=computed(()=>e.report?.dependencies.find(d=>d.use.type==='structure' && d.use.field.at(-1)==='structure_name'));
const ground=computed(()=>link.value?.ground);
const path=computed(()=>link.value?.definitions.length===1?link.value.definitions[0].path:undefined);
const settings=computed(()=>featureFields(e.data?.data,e.target).filter(f=>f.type==='marker'||f.key==='ground_level'));
const active=(key:SettingKey)=>key==='ground_level'?e.data?.body?.[key]!==undefined:e.data?.body?.constraints?.[key]!==undefined;
const map=computed(()=>{
  const rows=ground.value?.rows;
  if (!rows?.length) return;
  const paths=['','',''];
  for (const [z,row] of rows.entries()) for (let x=0;x<row.length;x++)
    paths[Number(row[x])]+='M'+x+' '+z+'h1v1h-1z';
  return {width:rows[0].length,height:rows.length,paths};
});
</script>
<template>
  <div class="layers" data-ground-layer>
    <div v-if="ground" class="preview">
      <svg v-if="map" :viewBox="'0 0 '+map.width+' '+map.height" :aria-label="t('native.groundTop')" role="img">
        <path v-for="(d,i) of map.paths" :key="i" :d="d" :class="'tile'+i"/>
      </svg>
      <div class="info">
        <div class="line">
          <b data-ground-y>{{ t('native.groundSlice',{y:ground.y}) }}</b>
          <code>{{ ground.size.join(' × ') }}</code>
          <LButton v-if="path" variant="subtle" icon="link" :title="path" @click="emit('open',path)">{{ link?.use.id }}</LButton>
        </div>
        <div v-if="ground.counts" class="line" data-ground-counts>
          <span><i class="tile2"/>{{ t('native.groundBlock',{count:ground.counts.nonAir}) }}</span>
          <span><i class="tile1"/>{{ t('native.groundAir',{count:ground.counts.air}) }}</span>
          <span><i class="tile0"/>{{ t('native.groundSkip',{count:ground.counts.unchanged}) }}</span>
        </div>
        <small>{{ t(ground.counts?'native.groundTop':'native.groundNoLayer') }}</small>
        <small v-if="ground.y!==ground.requested">{{ t('native.featureClamped',{level:ground.y}) }}</small>
        <small v-if="ground.stride && ground.stride>1">{{ t('native.groundTile',{step:ground.stride}) }}</small>
      </div>
    </div>
    <small v-else>{{ t(e.pending?'native.checking':'native.groundExternal') }}</small>
    <div class="line">
      <LButton v-for="field of settings" :key="field.key" variant="subtle" :disabled="disabled" :data-ground-select="field.key"
        :class="{enabled:active(field.key)}" @click="emit('select',field.key)">{{ t(featureLabels[field.key]) }}</LButton>
    </div>
  </div>
</template>
<style scoped>
.layers,.info{display:grid;grid-template-columns:minmax(0,1fr);gap:7px}
.preview,.line,.line span{display:flex;flex-wrap:wrap;align-items:center;gap:8px 14px;min-width:0}
.info{flex:1 1 220px}
.line span{gap:5px;font-size:12px}
.line b{font-size:12.5px}
.line code,small{color:var(--l-text-2);overflow-wrap:anywhere;font-size:11.5px;line-height:1.5}
.line .enabled{color:var(--l-accent)}
svg{max-width:100%;width:138px;height:128px;background:var(--strip);border-radius:5px;padding:6px;box-sizing:border-box}
path{stroke:var(--canvas);stroke-width:.035;fill:currentColor}
i{width:10px;height:10px;background:currentColor;border-radius:2px;border:1px solid var(--l-line)}
.tile0{color:var(--l-line)}
.tile1{color:#76ace4}
.tile2{color:var(--l-accent)}
</style>
