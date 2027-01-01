<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { LButton, LInput, LMenu, LNumber, LSelect } from 'lattice-ui';
import { presets, presetFor } from '../../../electron/platforms/bedrock/controllers/preview';
import { t } from '../../../electron/i18n';
const props = defineProps<{ value:string|number; disabled:boolean; stateTime:boolean; properties?:string[] }>();
const emit=defineEmits<{change:[value:string]}>();
type Preset=keyof typeof presets;
const known=computed(()=>presetFor(String(props.value)));
const advanced=ref(!known.value);
const choice=ref<Preset|''>('');
const threshold=ref(0);
watch(()=>props.value,()=>{
  choice.value=known.value?.key ?? '';
  threshold.value=known.value?.threshold ?? 0;
  if (!known.value) advanced.value=true;
},{immediate:true});
const choices=computed(()=>[
  {value:'' as const,label:t('ac.custom'),disabled:true},
  ...(Object.keys(presets) as Preset[]).map(value=>({value,label:t(`ac.${value}`),disabled:value==='elapsed'&&!props.stateTime})),
]);
function set(key:Preset|'',n=threshold.value) {
  if (!key) return;
  choice.value=key;
  threshold.value=n;
  if (known.value) apply();
}
function apply() {
  const key=choice.value;
  if (key) emit('change',presets[key]+(key==='speed'||key==='elapsed'?String(threshold.value):''));
}
</script>
<template>
  <div class="condition">
    <div class="line">
      <LInput v-if="advanced" data-ac-condition :title="String(value)" :label="t('ac.condition')" :model-value="String(value)" :disabled="disabled"
        @change="emit('change',($event.target as HTMLInputElement).value)" @keydown.enter="($event.target as HTMLInputElement).blur()"/>
      <template v-else>
        <LSelect data-ac-presets :label="t('ac.simple')" :model-value="choice" :options="choices" :disabled="disabled" @update:model-value="set"/>
        <LNumber v-if="choice==='elapsed'||choice==='speed'" class="threshold" :label="t('ac.condition')" :min="0" :max="100000"
          :step=".05" :precision="4" :model-value="threshold" :disabled="disabled" @update:model-value="set(choice,$event)"/>
      </template>
      <LMenu v-if="properties?.length" :items="properties.map(id=>({id,label:id}))" :label="t('mob.properties')"
        @select="advanced=true;emit('change',`query.property('${$event}')`)">
        <template #trigger="{toggle}"><LButton data-ac-property variant="subtle" icon="sliders" icon-only :disabled="disabled" :label="t('mob.properties')" :title="t('mob.properties')" @click="toggle"/></template>
      </LMenu>
      <LButton class="fx" variant="subtle" :label="t(advanced?'ac.simple':'ac.advanced')" :aria-pressed="advanced" :title="t(advanced?'ac.simple':'ac.advanced')" @click="advanced=!advanced">{{ t('ac.fx') }}</LButton>
    </div>
    <div v-if="!advanced && !known" class="line">
      <code>{{ value }}</code>
      <LButton v-if="choice" :disabled="disabled" @click="apply">{{ t('ac.apply') }}</LButton>
    </div>
  </div>
</template>
<style scoped>
.line { display:flex; align-items:center; gap:4px; }
.line > :first-child { flex:1; min-width:0; }
.threshold { width:70px; }
.fx { padding:0; width:26px; font-family:var(--l-mono); }
.fx[aria-pressed=true] { color:var(--l-accent); background:var(--l-accent-soft); }
@container l-inspector (width<250px) {
  .line:has(.threshold) { flex-wrap:wrap; }
  .line:has(.threshold) > :first-child { flex-basis:100%; }
  .threshold { flex:1; }
}
code { font:11px var(--l-mono); color:var(--l-text-2); user-select:text; }
</style>
