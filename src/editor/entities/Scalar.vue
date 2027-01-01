<script setup lang="ts">
import {LInput,LNumber,LSwitch,LButton,LSelect} from 'lattice-ui';
import {computed} from 'vue';
import {input,label,options} from './editor';
const props=defineProps<{value:unknown;title?:string;flexible?:boolean;integer?:boolean;choices?:string[]}>();
const emit=defineEmits<{change:[value:string|number|boolean]}>();
const name=computed(()=>props.title||label('value'));
const next=()=>emit('change',typeof props.value==='number'?false:typeof props.value==='boolean'?String(props.value):0);
</script>
<template>
  <div class="mob-line scalar">
    <LSelect v-if="choices?.length&&typeof value==='string'&&choices.includes(value)" :label="name" :model-value="value" :options="options(choices)" @update:model-value="emit('change',$event)"/>
    <LSwitch v-else-if="typeof value==='boolean'" :label="name" :model-value="value" @update:model-value="emit('change',$event)"/>
    <LNumber v-else-if="typeof value==='number'" :label="name" :model-value="value" :step="integer?1:.1" :precision="integer?0:4" :min="-1e9" :max="1e9" @update:model-value="emit('change',$event)"/>
    <LInput v-else-if="typeof value==='string'||value===undefined" :label="name" :title="value" :model-value="String(value??'')" @change="emit('change',input($event))"/>
    <small v-else>{{ label('readonly') }}</small>
    <LButton v-if="flexible" variant="subtle" class="type-button" :title="label('type')" @click="next">{{ typeof value==='boolean'?'◉':typeof value==='number'?'#':'T' }}</LButton>
  </div>
</template>
