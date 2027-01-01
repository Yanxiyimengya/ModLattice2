<script setup lang="ts">
import {LInput,LButton,LMenu} from 'lattice-ui';
import {input} from './editor';
const props=defineProps<{label:string;value:string;items:string[]}>();
const emit=defineEmits<{change:[value:string]}>();
</script>
<template>
  <LInput :label="label" :model-value="String(value)" :title="label+' / '+String(value)" @change="emit('change',input($event))">
    <template v-if="items.length" #suffix>
      <LMenu :label="label" :items="props.items.map(id=>({id,label:id}))" @select="emit('change',$event)">
        <template #trigger="{toggle}"><LButton variant="subtle" icon="chevronDown" icon-only :label="label" @click="toggle"/></template>
      </LMenu>
    </template>
  </LInput>
</template>
