<script setup lang="ts">
import ItemImage from '../loot/ItemImage.vue';
import {computed} from 'vue';
import {LButton} from 'lattice-ui';
import {t} from '../../../electron/i18n';
import {geologyInfo,rockLabels} from '../../../electron/platforms/bedrock/native/featureGeology';
import type {SettingKey} from '../../../electron/platforms/bedrock/native/featureFields';

const props=defineProps<{root?:string;body:unknown;selected?:SettingKey;disabled:boolean}>();
defineEmits<{select:[SettingKey]}>();
const info=computed(()=>geologyInfo(props.root??'',props.body));
</script>
<template>
  <div v-if="info?.layers" class="geode" data-feature-geode>
    <strong :title="t('native.rockLayerNote')">{{ t('native.rockLayers') }}</strong>
    <button v-for="(layer,i) of info.layers" :key="layer.key" :data-geode-layer="layer.key" type="button"
      :style="{'--step':i<3?i:i-1}" :aria-pressed="selected===layer.key" :disabled="disabled"
      @click="$emit('select',layer.key)">
      <i/><span>{{ t(rockLabels[layer.key]) }}</span>
      <code :title="layer.id">{{ layer.id.replace(/^minecraft:/,'') }}</code>
      <ItemImage v-if="layer.id && layer.id!=='minecraft:air'" :id="layer.id"/>
    </button>
  </div>
  <div v-else-if="info?.pass" class="carver" :data-feature-carve="info.pass">
    <strong>{{ t(info.belowSeaLevel?'native.rockCarveSea':info.nether?'native.rockCarveNether':'native.rockCarve') }}</strong>
    <LButton v-if="info.skipDenominator" variant="subtle" :disabled="disabled" @click="$emit('select','skip_carve_chance')">
      {{ t('native.rockSkip',{count:info.skipDenominator}) }}
    </LButton>
    <small>{{ t('native.rockNeedPass') }}</small>
  </div>
  <small v-else-if="root==='minecraft:fossil_feature'">{{ t('native.rockFossil') }}</small>
</template>
<style scoped>
.geode{display:grid;grid-template-columns:minmax(0,1fr);gap:3px}
.geode strong{margin-bottom:5px}
.geode button{background:var(--strip);border-radius:5px;border:1px solid var(--l-line);margin-left:calc(var(--step)*12px);
  padding:7px 10px;display:flex;align-items:center;gap:7px;color:inherit;cursor:pointer;flex-wrap:wrap;font:inherit;text-align:left}
.geode i{width:5px;height:13px;border-radius:2px;background:var(--l-accent);opacity:calc(1 - var(--step)*0.18)}
.geode button[data-geode-layer=alternate_inner_layer] i{background:transparent;outline:1px dashed var(--l-accent)}
.geode button[aria-pressed=true],.geode button:enabled:hover{border-color:var(--l-accent)}
.geode button:disabled{cursor:default}
code,small{font-size:11.5px;overflow-wrap:anywhere;color:var(--l-text-2);line-height:1.5}
code{font-family:var(--l-mono);margin-left:auto;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;min-width:0}
.geode button{flex-wrap:nowrap}
.geode button>span{flex:none}
.carver{display:flex;align-items:center;flex-wrap:wrap;gap:5px 12px}
</style>
