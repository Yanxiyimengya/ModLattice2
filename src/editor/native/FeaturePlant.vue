<script setup lang="ts">
import { read, array } from '../../../electron/serialization/values';
import {computed} from 'vue';
import {LButton} from 'lattice-ui';
import {t} from '../../../electron/i18n';
import {attachmentKeys} from '../../../electron/platforms/bedrock/native/featurePlants';
import type {SettingKey} from '../../../electron/platforms/bedrock/native/featureFields';

const props=defineProps<{type?:string;body:unknown;disabled:boolean}>();
defineEmits<{select:[SettingKey]}>();
const faces=['native.plantGround','native.plantWalls','native.plantCeiling'] as const;
const parts=computed(()=>{
  const body={key:'body_blocks',label:'native.plantBody'} as const;
  const tip={key:'head_blocks',label:'native.plantHead'} as const;
  return read(props.body,'growth_direction')==='DOWN'?[body,tip]:[tip,body];
});
</script>
<template>
  <div v-if="type==='minecraft:growing_plant_feature'" class="plant" data-feature-plant>
    <div class="stem">
      <div v-for="part of parts" :key="part.key" class="part">
        <i :class="{tip:part.key==='head_blocks'}"/>
        <LButton variant="subtle" :data-plant-part="part.key" :disabled="disabled" @click="$emit('select',part.key)">
          {{ t(part.label) }}
        </LButton>
        <small>{{ t('native.plantChoices',{count:array(read(body,part.key)).length}) }}</small>
      </div>
    </div>
    <LButton v-if="read(body,'growth_direction')==='UP'||read(body,'growth_direction')==='DOWN'" data-plant-direction variant="subtle"
      :disabled="disabled" @click="$emit('select','growth_direction')">
      {{ read(body,'growth_direction')==='DOWN'?'↓':'↑' }} {{ t(read(body,'growth_direction')==='DOWN'?'native.plantDown':'native.plantUp') }}
    </LButton>
  </div>
  <div v-else class="plant" data-feature-surfaces>
    <small>{{ t('native.plantSurface') }}</small>
    <LButton v-for="(key,i) in attachmentKeys" :key="key" :data-plant-face="key" variant="subtle"
      :class="{selected:read(body,key)===true}" :disabled="disabled" @click="$emit('select',key)">
      {{ read(body,key)===true?'✓':'–' }} {{ t(faces[i]) }}
    </LButton>
  </div>
</template>
<style scoped>
.plant,.part{display:flex;gap:8px;align-items:center;flex-wrap:wrap}
.plant{gap:6px 12px}
.stem{display:grid}
small{color:var(--l-text-2);font-size:11.5px}
.selected{color:var(--l-accent)}
i{display:block;width:12px;height:22px;background:color-mix(in srgb,var(--l-accent) 42%,var(--strip));margin:0 4px;border-radius:3px}
i.tip{width:20px;height:20px;margin:0;border-radius:8px;background:var(--l-accent)}
</style>
