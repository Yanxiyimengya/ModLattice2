<script setup lang="ts">
import {computed,ref} from 'vue';
import {LButton,LNumber,LPropertyRow} from 'lattice-ui';
import {componentDecision} from '../../../electron/platforms/bedrock/compatibility/bedrock';
import {lifePlan,lifecycle} from '../../../electron/platforms/bedrock/discovery/templates';
import {atLeast,words} from '../../../electron/platforms/bedrock/discovery/native';
import {put,batch} from '../../../electron/platforms/bedrock/entities/edit';
import {root} from '../../../electron/platforms/bedrock/entities/schema';
import ItemReference from '../ItemReference.vue';
import type {EntityEditor} from './editor';
const {editor:e}=defineProps<{editor:EntityEditor}>();
const food=ref('minecraft:wheat'),duration=ref(1200),adult=ref(1),baby=ref(.5);
const available=computed(()=>atLeast(e.ctx,'1.26.0')&&lifecycle.every(id=>componentDecision(e.ctx,e.ctx.format!,'entity','minecraft:'+id).allowed));
const plan=computed(()=>lifePlan(e.ctx,e.body,food.value,duration.value,adult.value,baby.value));
function install(){
  const p=plan.value;if(!p||e.locked||!available.value)return;
  if(e.edit(batch(...p.entries.map(([part,k,v])=>put([root,part,k],v))))){
    e.open('groups');e.choose('groups',p.adult);e.choose('inGroup','minecraft:breedable');
  }
}
</script>
<template>
  <details v-if="available" class="stages" data-life-stages>
    <summary>{{ words('life') }}</summary>
    <div v-if="plan" class="inputs">
      <small>{{ words('tips') }}</small>
      <strong>{{ words('food') }}</strong>
      <ItemReference data-life-food kind="stack" :value="food" :target="e.ctx" :resources="e.objects" :removable="false" :disabled="e.locked"
        :label="words('food')" @change="food=$event"/>
      <LPropertyRow :label="words('interval')+' / '+words('unitSecond')">
        <LNumber v-model="duration" data-life-duration :min="1" :max="864000" :step="1" :label="words('interval')"/>
      </LPropertyRow>
      <LPropertyRow :label="words('adultSize')">
        <LNumber v-model="adult" data-life-adult :min=".01" :max="100" :step=".05" :precision="3" :label="words('adultSize')"/>
      </LPropertyRow>
      <LPropertyRow :label="words('babySize')">
        <LNumber v-model="baby" data-life-baby :min=".01" :max="100" :step=".05" :precision="3" :label="words('babySize')"/>
      </LPropertyRow>
      <LButton icon="plus" data-life-install :disabled="e.locked" @click="install">{{ words('install') }}</LButton>
    </div>
    <small v-else>{{ words('conflict') }}</small>
  </details>
</template>
<style scoped>
.stages{margin:6px 0;padding:6px 0;font-size:12px}.stages summary{cursor:pointer;font-weight:600}
.inputs{display:grid;grid-template-columns:minmax(0,1fr);gap:7px;padding-top:8px}.stages small{line-height:1.6}
</style>
