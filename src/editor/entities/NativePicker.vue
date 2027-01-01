<script setup lang="ts">
import {computed,ref} from 'vue';
import {LButton,LTreePicker,type TreeNode} from 'lattice-ui';
import {t} from '../../../electron/i18n';
import {inventory,title,tokens,matches,words} from '../../../electron/platforms/bedrock/discovery/native';
const props=defineProps<{kind:'filter'|'spawn'|'event';available:(id:string)=>boolean;omit?:string[]}>();
const emit=defineEmits<{choose:[id:string]}>();
const open=ref(false);
const full=(id:string)=>props.kind==='spawn'?'minecraft:'+id:id;
const nodes=computed<TreeNode[]>(()=>open.value?Object.keys(inventory[props.kind])
  .filter(id=>!props.omit?.includes(id)).map(id=>({id,label:title(props.kind,id),icon:'sliders'})):[]);
const match=(node:TreeNode,q:string)=>matches(q,full(node.id),tokens(props.kind,node.id));
</script>
<template>
  <LButton :data-native-picker="kind" variant="subtle" icon="search" :label="words(kind)" @click="open=true">{{ words(kind) }}</LButton>
  <LTreePicker v-model="open" class="component-dialog" :title="words(kind)" :nodes="nodes" :match="match"
    :add-label="t('common.add')" :cancel-label="t('common.cancel')" :can-add="node=>available(node.id)" @add="node=>available(node.id)&&emit('choose',node.id)">
    <template #trailing="{node}"><small v-if="!available(node.id)">{{ words('unverified') }}</small></template>
    <template #description="{node}"><template v-if="node">
      <code>{{ full(node.id) }}</code> / {{ title(kind,node.id,'en-US') }}
      <div v-if="!available(node.id)">{{ words('sourceOnly') }}</div>
    </template></template>
  </LTreePicker>
</template>
