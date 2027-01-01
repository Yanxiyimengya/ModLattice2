<script setup lang="ts">
import {computed} from 'vue';
import {vanillaNames} from '../../../../electron/platforms/bedrock/compatibility/vanilla';
import { LButton,LSelect } from 'lattice-ui';
import { t } from '../../../../electron/i18n';
import type { Scalar, FieldSpec, Data } from './fields';
import MolangField from './MolangField.vue';
import TintField from './TintField.vue';
import TextureSheet from './TextureSheet.vue';

const props=defineProps<{target:string; editor:string; value:unknown; title:string; spec?:FieldSpec; disabled?:boolean }>();
const blocks=computed(()=>[...vanillaNames(props.target,'block')].sort().map(value=>({value,label:value})));
const rows=computed(()=>props.value as string[]);
const emit = defineEmits<{ change:[value:Scalar|Scalar[]|Data]; action:[value:string] }>();
</script>
<template>
  <div v-if="editor==='blocks'" class="block-fields">
    <div v-for="(v,i) of rows" :key="i">
      <LSelect :model-value="v" :options="blocks" :label="title" :disabled="disabled" @update:model-value="emit('change',rows.map((x,n)=>n===i?$event:x))"/>
      <LButton v-if="rows.length>1" :disabled="disabled" variant="subtle" icon="close" icon-only :label="t('common.remove')" @click="emit('change',rows.filter((_,n)=>n!==i))"/>
    </div>
    <LButton :disabled="disabled" variant="subtle" icon="plus" @click="emit('change',[...rows,'minecraft:stone'])">{{ t('common.add') }}</LButton>
  </div>
  <TintField v-else-if="editor==='tint'" :value="value" :disabled="disabled" @change="emit('change',$event)" @source="emit('action','source')"/>
  <LButton v-else-if="editor==='source'" icon="code" variant="subtle" @click="emit('action','source')">{{ t('components.inSource') }}</LButton>
  <TextureSheet v-else-if="editor==='sheet'" :value="value as Data" :disabled="disabled" @change="emit('change',$event)" @source="emit('action','source')"/>
  <MolangField v-else :value="value as Scalar|Scalar[]" :title="title" :spec="spec" :disabled="disabled"
               :radial="editor==='direction'" :plane="editor==='plane'" @change="emit('change',$event)"/>
</template>
