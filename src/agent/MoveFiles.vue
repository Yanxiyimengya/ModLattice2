<script setup lang="ts">
import {computed} from 'vue';
import {t} from '../../electron/i18n';
const props=defineProps<{data:Record<string,unknown>}>();
type Pair={path:string;destination:string};
const identifiers=computed(()=>props.data.identifiers as import('../../electron/platforms/bedrock/references/move').IdentifierChange[]|undefined);
const pairs=computed(()=>props.data.moves as Pair[]|undefined);
const updates=computed(()=>((props.data.files??[]) as {path:string;hash?:string;nextHash?:string}[]).filter(f=>f.hash&&f.nextHash));
</script>
<template>
  <div class="moves">
    <small v-if="data.dynamicCount">{{ t('refs.dynamic') }} / {{ data.dynamicCount }}</small>
    <template v-if="identifiers?.length">
      <small>{{ t('native.renameReview') }}</small>
      <code v-for="id in identifiers" :key="id.path">
        {{ id.from }} → {{ id.to }} / {{ t('native.renameCount',{count:id.references}) }}
      </code>
    </template>
    <code v-for="pair of pairs" :key="pair.path">{{ pair.path }} → {{ pair.destination }}</code>
    <b v-if="updates.length">{{ t('agent.updateFile') }}</b>
    <code v-for="item of updates" :key="item.path">{{ item.path }}</code>
  </div>
</template>
<style scoped>
.moves {display:grid;gap:5px;overflow-wrap:anywhere;user-select:text}
</style>
