<script setup lang="ts">
import {computed,ref,watch} from 'vue';
import {LNumber,LPropertyRow} from 'lattice-ui';
import {t} from '../../../electron/i18n';
import {columnBounds,columnSections,featureLabels,type SettingKey} from '../../../electron/platforms/bedrock/native/featureFields';
import ItemImage from '../loot/ItemImage.vue';

const props=defineProps<{body:unknown}>();
const emit=defineEmits<{select:[key:SettingKey]}>();
const height=ref(4);
const range=computed(()=>columnBounds(props.body));
watch(range,v=>{height.value=v?Math.max(v[0],Math.min(v[1],height.value)):4},{immediate:true});
const rows=computed(()=>columnSections(props.body,height.value).reverse());
</script>

<template>
  <div class="column" data-feature-column>
    <div>
      <LPropertyRow :label="t('native.featureShapeHeight')">
        <LNumber data-column-height v-model="height" :label="t('native.featureShapeHeight')" :min="range?.[0]??1" :max="range?.[1]??2147483647"
          :precision="0" :step="1" :disabled="!!range&&range[0]===range[1]"/>
      </LPropertyRow>
    </div>
    <div class="sections">
      <button v-for="row of rows" type="button" :key="row.key" :data-column-section="row.key"
        :title="row.count>1?t('native.featureMiddle',{count:row.count}):row.id" @click="emit('select',row.key)">
        <ItemImage :id="row.id"/>
        <span>{{ t(featureLabels[row.key]) }}</span><code>{{ row.id }}</code><b v-if="row.count>1">× {{ row.count }}</b>
      </button>
    </div>
  </div>
</template>
<style scoped>
.column{display:grid;grid-template-columns:minmax(0,1fr);gap:8px;padding-bottom:8px;border-bottom:1px solid var(--l-line)}
.column>div{display:grid;grid-template-columns:minmax(0,1fr);gap:6px;min-width:0}
.column .sections{gap:2px}
button{border:0;background:transparent;color:var(--l-text);font:inherit;border-radius:5px;display:flex;align-items:center;gap:7px;padding:4px;text-align:start;width:100%}
button:hover,button:focus-visible{background:var(--l-hover)}
button>span{color:var(--l-text-2);width:5em;flex:none}
button>code{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font:11.5px var(--l-mono)}
b{margin-left:auto;white-space:nowrap;color:var(--l-accent);font-weight:550}
</style>
