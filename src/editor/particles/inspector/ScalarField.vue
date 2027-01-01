<script setup lang="ts">
import { computed, ref } from 'vue';
import { LButton, LNumber, LSelect, LTooltip, type Option } from 'lattice-ui';
import { age, label, type Scalar, type FieldSpec } from './fields';
import { parameter, limits, expression, editLimit, type RangeMode } from './parameters';
import { useInspector } from './context';

const props = defineProps<{ title:string; value:Scalar; disabled?:boolean; spec?:FieldSpec; index:number }>();
const emit = defineEmits<{ change:[value:Scalar] }>();
const { curves } = useInspector();
const centered = ref(false);
const floor = computed(() => props.spec?.min ?? -Number.MAX_SAFE_INTEGER);
const options = computed(() => ({
  min:floor.value, max:Number.MAX_SAFE_INTEGER, step:props.spec?.step ?? .01, modifiers:true, unit:props.spec?.unit,
}));
const current = computed(() => parameter(props.value,curves.value));
const range = computed(() => 'min' in current.value ? current.value : undefined);
const pair = computed(() => range.value ? limits(range.value,centered.value) : []);
const selected = computed(() => current.value.mode==='curve' ? current.value.name : current.value.mode);
const modes = computed<Option[]>(() => {
  const fixed = props.spec?.scope === 'emitter' ? 'emitterRandom' : 'particleRandom';
  const list:Option[] = (['constant',fixed,'eachRandom'] as const).map(value=>({value,label:label(value)}));
  const parsed=range.value?.mode;
  if (parsed && parsed!==fixed && parsed!=='eachRandom') list.push({value:parsed,label:label(parsed)});
  if (props.spec?.scope==='update') {
    list.push({value:'normalizedAge',label:label('normalizedAge')});
    for (const name of curves.value) list.push({value:name,label:label('curve')+' / '+name.slice(name.indexOf('.')+1)});
  }
  if (!list.some(item=>item.value===selected.value)) list.push({value:selected.value,label:label('custom'),disabled:true});
  return list;
});
const channels = [1,2,3,4].map(n=>({value:String(n),label:'#'+n}));
const titles = computed(() => centered.value ? [label('center'),label('deviation')] : [label('minimum'),label('maximum')]);
function choose(mode:string) {
  if (props.disabled || selected.value===mode || current.value.mode==='custom') return;
  if (curves.value.includes(mode)) return emit('change',mode);
  if (mode==='normalizedAge') return emit('change',age);
  const base = current.value.mode==='constant' ? current.value.value : range.value ? limits(range.value,true)[0] : Math.max(0,floor.value);
  if (mode==='constant') return emit('change',base);
  const interval = range.value ?? {min:base,max:base,channel:props.index+1};
  emit('change',expression({...interval,channel:range.value?.mode==='eachRandom' ? props.index+1 : interval.channel,mode:mode as RangeMode}));
}
function change(i:number,n:number) {
  if (!range.value) return;
  const next = editLimit(range.value,centered.value,i,n,floor.value);
  if (next !== range.value) emit('change',expression(next));
}
function bound(i:number) {
  const [a,b] = pair.value;
  return centered.value ? i ? {min:0,max:Math.min(a-floor.value,Number.MAX_SAFE_INTEGER-a)} :
    {min:floor.value+b,max:Number.MAX_SAFE_INTEGER-b} : i ? {min:a} : {max:b};
}
</script>
<template>
  <div class="scalar" :data-mode="current.mode">
    <span v-if="current.mode==='custom'" class="custom" :title="String(value)">{{ label('custom') }}</span>
    <template v-else>
      <div class="mode-row">
        <LNumber v-if="current.mode==='constant'" :model-value="current.value" v-bind="options" :label="title"
                 :disabled="disabled" @update:model-value="emit('change',$event)"/>
        <LSelect v-if="!spec?.numbersOnly" class="value-mode" :options="modes" :model-value="selected"
                 :title="label('mode')" :label="title+' / '+label('mode')" :disabled="disabled" @update:model-value="choose"/>
        <LSelect v-if="range && range.mode!=='eachRandom'" class="channel" :options="channels" :model-value="String(range.channel)"
                 :label="label('randomChannel')" :disabled="disabled" :title="label('channelHint')"
                 @update:model-value="emit('change',expression({...range!,channel:Number($event)}))"/>
      </div>
      <div v-if="range" class="bounds">
        <label v-for="(n,i) in pair" :key="i">
          <span>{{ titles[i] }}</span>
          <LNumber :model-value="n" v-bind="{...options,...bound(i)}" :label="title+' / '+titles[i]"
                   :disabled="disabled" @update:model-value="change(i,$event)"/>
        </label>
        <LTooltip :text="label('rangeMode')">
          <LButton variant="subtle" class="range-mode" :aria-pressed="centered" :label="label('rangeMode')"
                   @click="centered=!centered">{{ centered ? '↔' : '±' }}</LButton>
        </LTooltip>
      </div>
    </template>
  </div>
</template>
<style scoped>
.scalar { display:grid; gap:4px; min-width:0; grid-template-columns:minmax(0,1fr); }
.mode-row { display:flex; gap:3px; min-width:0; }
.mode-row > :first-child { flex:1; min-width:0; }
.mode-row .channel { flex:0 0 52px; }
.mode-row :deep(select) { font-size:12px; }
.l-number + .value-mode { width:23px; flex:none; }
.l-number + .value-mode :deep(select) { color:transparent; padding:0; }
.l-number + .value-mode :deep(option) { color:var(--l-text); }
.l-number + .value-mode :deep(.l-icon) { right:4px; }
.custom { display:block; padding:4px 7px; font-size:12px; color:var(--l-text-2); background:var(--l-line); border-radius:var(--l-control-radius); }
.bounds { display:grid; gap:4px; align-items:end; grid-template-columns:repeat(2,minmax(0,1fr)) auto; }
.bounds label { min-width:0; }
.bounds label span { color:var(--l-text-2); display:block; font-size:11px; margin:1px 0 3px; }
.bounds :deep(.l-number button) { display:none; }
.range-mode { padding:0; width:23px; font-size:16px; }
.range-mode[aria-pressed=true] { color:var(--l-accent); }
</style>
