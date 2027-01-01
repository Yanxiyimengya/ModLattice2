<script setup lang="ts">
import ResourceField from '../resources/ResourceField.vue';
import {computed} from 'vue';
import {LInput,LButton} from 'lattice-ui';
import type {Catalog} from '../../../electron/platforms/bedrock/bedrock';
import {biomeTags} from '../../../electron/platforms/bedrock/compatibility/biomeFilters';
import {t} from '../../../electron/i18n';
import {useNativePicker} from './resources';
const nativePicker=useNativePicker();
const props=defineProps<{catalog:Catalog;value:string;type:'biomeTag'|'biomeType';locked:boolean;members?:string[]}>();
const emit=defineEmits<{change:[value:string];open:[path:string]}>();
const picker=computed(()=>nativePicker(props.catalog,props.type));
const tag=computed(()=>props.type==='biomeTag');
const label=computed(()=>t(tag.value?'native.tagLabel':'native.biomeType'));
const evidence=computed(()=>tag.value && props.catalog.target?biomeTags(props.catalog.target).get(props.value):undefined);
const local=computed(()=>props.members?[...new Set(props.members)]:
  props.catalog.objects.filter(e=>e.kind==='biome' && !e.issue && e.biomeTags?.includes(props.value)).map(e=>e.path));
function update(value:string|null) {
  if (!props.locked && value!==null && value!==props.value) emit('change',value);
}
</script>
<template>
  <div class="tag-input" data-biome-condition>
    <ResourceField :label="label" :provider="picker.provider" :disabled="locked"
      :model-value="picker.exact(value)?.id??null" @update:model-value="update">
      <template v-if="tag || !picker.count" #input>
        <LInput :label="label" :title="value" :disabled="locked" :model-value="value" @change="update(($event.target as HTMLInputElement).value)"/>
      </template>
    </ResourceField>
    <small v-if="!tag && value && !picker.exact(value)">{{ t('native.biomeTypeUnknown',{id:value}) }}</small>
    <template v-if="tag">
      <details v-if="local.length">
        <summary>{{ t('native.localTags',{count:local.length}) }}</summary>
        <div v-for="p in local" :key="p">
          <LButton v-if="members" variant="subtle" icon="link" :title="p" @click="emit('open',p)">{{ p }}</LButton>
          <code v-else>{{ p }}</code>
        </div>
      </details>
      <details v-if="evidence?.members" data-biome-members>
        <summary>{{ t('native.sampleTags',{count:evidence.members.length}) }}</summary>
        <div>{{ t('native.selectorNote') }}</div>
        <code>{{ evidence.members.join(', ') }}</code>
      </details>
      <small v-else-if="evidence || !local.length">
        {{ t(evidence?.observed?'native.observedTag':evidence?.example?'native.exampleTag':'native.unknownTag') }}
      </small>
    </template>
  </div>
</template>
<style scoped>
.tag-input{display:grid;grid-template-columns:minmax(0,1fr);min-width:0;gap:5px}
details,small{color:var(--l-text-2);font-size:11.5px;line-height:1.55;overflow-wrap:anywhere}
details[open]{padding-bottom:6px;max-height:180px;overflow:auto}
summary{cursor:pointer;user-select:none}
summary:hover{color:var(--l-accent)}
code{user-select:text;font:11.5px/1.6 var(--l-mono)}
</style>
