<script setup lang="ts">
import { computed, nextTick, ref } from 'vue';
import { LButton, LNumber, LSelect, LTooltip, LVector, type Option, type Vector2, type Vector3 } from 'lattice-ui';
import { label, type FieldSpec, type Scalar } from './fields';
import { normalAxes } from '../sim/motion';
import { cone, readCone } from './parameters';
import { useInspector } from './context';
import ScalarField from './ScalarField.vue';
import ExpressionInput from './ExpressionInput.vue';

const props = defineProps<{ title:string; value:Scalar | readonly Scalar[]; disabled?:boolean; spec?:FieldSpec;
  native?:boolean; radial?:boolean; plane?:boolean }>();
const emit = defineEmits<{change:[value:Scalar | Scalar[]]}>();
const {advanced} = useInspector();
const root = ref<HTMLElement>();
const key = computed(()=>props.spec?.key ?? props.title);
const expanded = computed(()=>!props.spec?.numbersOnly && (props.native || advanced.has(key.value)));
const linked = ref(true);
const axes = ref(false);
const parts = computed<readonly Scalar[]>(()=>typeof props.value==='object' ? props.value : [props.value]);
const vector = computed(()=>Array.isArray(props.value));
const directional = computed(()=>props.spec?.direction || props.plane);
const numeric = computed(()=>parts.value.every(Number.isFinite));
const spread = computed(()=>props.spec?.direction && vector.value ? readCone(parts.value) : undefined);
const compact = computed(()=>numeric.value && !axes.value);
const mode = computed(()=> !vector.value ? String(props.value) : spread.value ? 'spread' :
  compact.value ? (props.spec?.direction ? 'fixed' : 'vector') : 'axes');
const choices = computed<Option[]>(()=>{
  const items:Option[] = [];
  if (props.plane) for (const value of ['x','y','z']) items.push({value,label:value.toUpperCase()});
  else if (props.radial) for (const value of ['outwards','inwards'] as const) items.push({value,label:label(value)});
  const fixed = props.spec?.direction ? 'fixed' : 'vector';
  const locked = vector.value && !numeric.value && !spread.value;
  items.push({value:fixed,label:label(fixed),disabled:locked},{value:'axes',label:label('axes')});
  if (props.spec?.direction) items.push({value:'spread',label:label('spread'),disabled:locked});
  return items;
});
function select(value:string) {
  if (props.disabled || value===mode.value) return;
  if (!['axes','vector','fixed','spread'].includes(value)) return emit('change',value);
  axes.value=value==='axes';
  const base = spread.value?.axis ?? (vector.value ? parts.value as number[] : props.plane ? normalAxes(props.value) : [0,1,0]);
  if (value==='spread') {
    const next=cone(base,25) ?? cone([0,1,0],25);
    if (next) emit('change',next);
  } else if (spread.value || !vector.value) emit('change',[...base]);
}
const badAxis = ref(false);
function setCone(axis:number[],degrees:number) {
  const next=cone(axis,degrees);
  badAxis.value=!next;
  if (next) emit('change',next);
}
function change(i:number,part:Scalar) {
  if (!vector.value) return emit('change',part);
  const next=[...parts.value];
  next[i]=part;
  emit('change',next);
}
// Remember the last non-zero ratio so a scrub through zero stays linked.
const proportion = ref<number[]>();
function resize(i:number,n:number) {
  const size=parts.value as number[];
  if (!linked.value) return change(i,n);
  const base=size[0] || size[1] ? size : proportion.value ?? [1,1];
  if (!base[i]) return change(i,n);
  const k=base[1-i]/base[i];
  const other=Number((n*k).toPrecision(15));
  if (!Number.isFinite(other) || Math.abs(other)>Number.MAX_SAFE_INTEGER) return;
  proportion.value=base;
  emit('change',i ? [other,n] : [n,other]);
}
function axis(i:number) {
  return props.spec?.size ? label(i===0?'width':'height') : 'XYZW'[i];
}
const hint = computed(()=>label(expanded.value ? 'normalMode' : 'expression'));
async function toggle() {
  if (expanded.value) advanced.delete(key.value);
  else {
    advanced.add(key.value);
    await nextTick();
    root.value?.querySelector('textarea')?.select();
  }
}
const limits = computed(()=>({min:props.spec?.min ?? -Number.MAX_SAFE_INTEGER, max:Number.MAX_SAFE_INTEGER,
  step:props.spec?.step ?? .01, modifiers:true,unit:props.spec?.unit}));
</script>
<template>
  <div ref="root" class="molang-field" :class="{wide:vector || expanded || directional || spec?.velocity}" :data-advanced="!!expanded">
    <div v-if="expanded" class="expressions">
      <div v-for="(part,i) in parts" :key="i" class="part">
        <span v-if="vector">{{ axis(i) }}</span>
        <ExpressionInput :title="title+(vector?' '+axis(i):'')" :value="part" :disabled="disabled" @change="change(i,$event)"/>
      </div>
    </div>
    <div v-else class="visual">
      <LSelect v-if="spec?.velocity" class="velocity-mode" :label="title" :disabled="disabled"
               :options="[{value:'scalar',label:label('velocityScalar')},{value:'vector',label:label('velocityVector')}]"
               :model-value="vector?'vector':'scalar'" @update:model-value="emit('change',$event==='vector'?[0,1,0]:1)"/>
      <LSelect v-if="(vector || directional) && !spec?.numbersOnly" class="vector-mode"
               :class="{short:!directional && compact}" :options="choices" :model-value="mode" :label="title+' '+label('mode')"
               :disabled="disabled" :title="label('mode')" @update:model-value="select"/>
      <template v-if="spread">
        <LVector :model-value="spread.axis as Vector3" :label="title" v-bind="limits" :disabled="disabled"
                 @update:model-value="setCone($event,spread!.degrees)"/>
        <small v-if="badAxis">{{ label('badDirection') }}</small>
        <div class="part">
          <span>{{ label('angle') }}</span>
          <LNumber :model-value="spread.degrees" :min="0" :max="180" :step="1" unit="°" :label="label('angle')" :disabled="disabled"
                   @update:model-value="setCone(spread!.axis,$event)"/>
        </div>
      </template>
      <div v-else-if="spec?.size && compact" class="dimensions">
        <label v-for="(n,i) in (parts as number[])" :key="i">
          <span>{{ axis(i) }}</span>
          <LNumber :label="axis(i)" :model-value="n" v-bind="limits" :step=".001" :disabled="disabled" @update:model-value="resize(i,$event)"/>
        </label>
        <LTooltip :text="label(linked?'releaseRatio':'ratio')">
          <LButton class="ratio" icon-only variant="subtle" :icon="linked?'link':'unlink'" :aria-pressed="linked"
                   :label="label('ratio')" :disabled="disabled" @click="linked=!linked; proportion=undefined"/>
        </LTooltip>
      </div>
      <LVector v-else-if="vector && compact" :model-value="parts as Vector2|Vector3" v-bind="limits" :label="title" :disabled="disabled"
               @update:model-value="emit('change',$event)"/>
      <template v-else-if="vector || !directional">
        <div v-for="(part,i) in parts" :key="i" class="part">
          <span v-if="vector">{{ axis(i) }}</span>
          <ScalarField :title="title+(vector?' '+axis(i):'')" :value="part" :spec="spec" :index="i" :disabled="disabled"
                       @change="change(i,$event)"/>
        </div>
      </template>
    </div>
    <LTooltip v-if="!native && !spec?.numbersOnly && (vector || !directional)" :text="hint">
      <LButton class="molang-toggle" variant="subtle" icon-only icon="code" :label="hint" :aria-pressed="!!expanded"
               :disabled="disabled" @click="toggle"/>
    </LTooltip>
  </div>
</template>
<style scoped>
.molang-field { display:flex; gap:3px; align-items:flex-start; min-width:0; }
.expressions,.visual { display:grid; grid-template-columns:minmax(0,1fr); flex:1; min-width:0; gap:5px; }
.part { display:flex; align-items:center; min-width:0; gap:5px; }
.part > span { font-size:11px; color:var(--l-text-2); }
.part > :last-child { flex:1; min-width:0; }
.visual:has(.short) { grid-template-columns:minmax(0,1fr) 23px; gap:3px; }
.velocity-mode { grid-column:1/-1; }
.short { grid-column:2; grid-row:1; }
.short ~ :is(.l-vector,.dimensions) { grid-area:1/1; }
.dimensions { display:grid; grid-template-columns:minmax(0,1fr) auto; gap:4px; align-items:center; }
.dimensions label { display:grid; min-width:0; grid-template-columns:auto minmax(0,1fr); align-items:center; gap:5px; grid-column:1; }
.dimensions > :last-child { grid-column:2; grid-row:1/3; align-self:center; }
.dimensions span { font-size:11px; color:var(--l-text-2); }
.dimensions :deep(.l-number button) { display:none; }
.ratio[aria-pressed=true] { color:var(--l-accent); background:var(--l-accent-soft); }
.velocity-mode ~ .short { grid-row:2; }
.velocity-mode ~ .short ~ .l-vector { grid-row:2; }
.short :deep(select) { color:transparent; padding:0; }
.short :deep(option) { color:var(--l-text); }
.short :deep(.l-icon) { right:4px; }
.molang-toggle { width:23px; min-width:23px; height:var(--l-control-h); color:var(--l-text-2); }
.molang-toggle[aria-pressed=true] { background:var(--l-accent-soft); color:var(--l-accent); box-shadow:inset 0 0 0 1px color-mix(in srgb,var(--l-accent) 35%,transparent); }
small { color:var(--l-accent-amber); }
</style>
