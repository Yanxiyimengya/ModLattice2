<script setup lang="ts">
import { read, text as stringValue } from '../../../electron/serialization/values';
import {computed,ref,watch} from 'vue';
import {LButton,LDialog,LIcon,LInput,LSelect,LSwitch} from 'lattice-ui';
import {diagnostic,display,t,type Text} from '../../../electron/i18n';
import {axes,percentRule,coordinateOrders,distributions,scatterRoot,scatterValue,scatterEditable,type ScatterEdit} from '../../../electron/platforms/bedrock/native/scatter';
import type {NativeEditor} from './editor';

const props=defineProps<{editor:NativeEditor}>();
const e=props.editor;
const state=computed(()=>e.scatter!);
type Action=ScatterEdit['action'];
const show=ref(false),revision=ref<number>(),action=ref<Action>('x');
const form=ref(''),amount=ref(''),high=ref(''),step=ref(''),offset=ref(''),floor=ref(false);
const error=ref<Text>();
const data=computed(()=>e.data?.data);
const enabled=(key:Action)=>!!state.value && !e.locked && scatterEditable(data.value,state.value,key);
const axisEdit=computed(()=>axes.some(k=>k===action.value));
const grid=computed(()=>form.value==='fixed_grid'||form.value==='jittered_grid');
const interval=computed(()=>axisEdit.value && distributions.includes(form.value));
const percent=computed(()=>state.value.root!==scatterRoot && percentRule(e.target));
const chanceLabel=computed(()=>{
  const v=state.value.chance;
  return percent.value && typeof v==='number'?v+'%':v??(percent.value?'100%':t('common.unspecified'));
});
const chance=computed(()=>action.value==='scatter_chance');
const title=computed(()=>{
  switch (action.value) {
    case 'upgrade':return t('native.scatterUpgrade');
    case 'initialize':return t('native.scatterInitialize');
    case 'coordinate_eval_order':return t('native.scatterOrder');
    case 'project_input_to_floor':return t('native.scatterProject');
    case 'iterations':return t('native.scatterIterations');
    case 'scatter_chance':return t('native.scatterChance');
    default:return t('native.scatterAxis',{axis:action.value.toUpperCase()});
  }
});
const labels=computed<Record<string,string>>(()=>({fixed:t('native.scatterFixed'),number:t('native.scatterValue'),
  formula:t('native.scatterFormula'),fraction:t('native.scatterFraction'),default:t('native.scatterDefault')}));
const options=computed(()=>{
  const values=axisEdit.value?['fixed','formula',...distributions]:action.value==='coordinate_eval_order'?['default',...coordinateOrders]:
    chance.value?['default','number','fraction','formula']:['number','formula'];
  return values.map(value=>({value,label:labels.value[value]??value}));
});
const settings=computed(()=>[
  {key:'iterations',label:t('native.scatterIterations'),value:state.value.iterations??'—'},
  {key:'scatter_chance',label:t('native.scatterChance'),value:chanceLabel.value},
  {key:'coordinate_eval_order',label:t('native.scatterOrder'),value:state.value.order.toUpperCase().split('').join(' → ')},
] as const);
const axisLabel=(extent:unknown[])=>extent[0]===extent[1]?String(extent[0]??'—'):extent.join(' … ');
const plane=computed(()=>{
  const x=state.value.axes[0].extent,z=state.value.axes[2].extent;
  if (!state.value.clean || ![...x,...z].every(n=>Number.isFinite(n) && Math.abs(Number(n))<1e9)) return;
  const [x0,x1]=x as number[],[z0,z1]=z as number[];
  const lowX=Math.min(0,x0),lowZ=Math.min(0,z0);
  const w=Math.max(0,x1)-lowX,h=Math.max(0,z1)-lowZ;
  const scale=116/Math.max(w,h,1);
  const ox=80-scale*(lowX+w/2),oz=80-scale*(lowZ+h/2);
  return {ox,oz,x:ox+x0*scale,z:oz+z0*scale,w:(x1-x0)*scale,h:(z1-z0)*scale};
});
function open(key:Action) {
  if (!enabled(key)) return;
  action.value=key;
  revision.value=e.state?.version;
  error.value=undefined;
  const v=scatterValue(data.value,state.value,key);
  const extent=read(v,'extent'),numerator=read(v,'numerator');
  const range=Array.isArray(extent),fraction=numerator!==undefined;
  if (key==='coordinate_eval_order') form.value=stringValue(v)??'default';
  else if (key==='project_input_to_floor') form.value='boolean';
  else if (v===undefined && chance.value) form.value='default';
  else if (fraction) form.value='fraction';
  else if (range) form.value=stringValue(read(v,'distribution'))??'fixed';
  else if (typeof v==='string') form.value='formula';
  else form.value=axisEdit.value?'fixed':'number';
  floor.value=v===true;
  amount.value=String(range?extent[0]:fraction?numerator:v??'');
  high.value=String(range?extent[1]:fraction?read(v,'denominator'):axisEdit.value?15:2);
  step.value=String(read(v,'step_size')??'');
  offset.value=String(read(v,'grid_offset')??'');
  show.value=true;
}
function mode(value:string) {
  if (value===form.value) return;
  form.value=value;
  if (value==='fraction') { amount.value='1';high.value='2'; }
  else if (value==='number' || value==='fixed') {
    if (!Number.isFinite(Number(amount.value)) || !amount.value.trim()) amount.value=chance.value?(percent.value?'75':'1'):'0';
  } else if (interval.value && !amount.value.trim()) amount.value='0';
}
function number(text:string) {
  return /^-?(?:0|[1-9]\d*)(?:\.\d+)?(?:e[+-]?\d+)?$/i.test(text.trim())?Number(text):null;
}
function endpoint(text:string,index:number) {
  const old=read(scatterValue(data.value,state.value,action.value),'extent',index);
  return typeof old==='string' && old===text?text:number(text)??text.trim();
}
const change=computed<ScatterEdit>(()=>{
  const key=action.value;
  if (key==='initialize'||key==='upgrade') return {action:key};
  if (form.value==='default') return {action:key,clear:true};
  let value:unknown;
  if (key==='project_input_to_floor') value=floor.value;
  else if (key==='coordinate_eval_order') value=form.value;
  else if (interval.value) value={distribution:form.value,extent:[endpoint(amount.value,0),endpoint(high.value,1)],
    ...(grid.value && step.value.trim()?{step_size:number(step.value)}:{}),
    ...(grid.value && offset.value.trim()?{grid_offset:number(offset.value)}:{})};
  else if (form.value==='formula') value=amount.value.trim();
  else if (form.value==='fraction') value={numerator:number(amount.value),denominator:number(high.value)};
  else value=number(amount.value);
  return {action:key,valueJson:JSON.stringify(value)};
});
const problem=computed(()=>{
  if (!show.value) return;
  if (revision.value!==e.state?.version) return t('documents.changed');
  try { e.scatterChange(change.value,revision.value,true); }
  catch (err) {return display(diagnostic(err));}
});
function apply(){
  if (problem.value || !enabled(action.value)) return;
  try {e.scatterChange(change.value,revision.value);show.value=false;}
  catch (err) { error.value=diagnostic(err); }
}
watch(()=>e.path,()=>{show.value=false;});
</script>

<template>
  <section v-if="state" class="placement" data-scatter data-native-axes>
    <header>
      <h3>{{ t('native.scatterHeader') }}</h3>
      <small v-if="state.layout==='legacy'">{{ t('native.scatterLegacy') }}</small>
      <LButton v-if="state.upgrade" data-scatter-edit="upgrade" variant="subtle" :disabled="e.locked" @click="open('upgrade')">
        {{ t('native.scatterUpgrade') }}
      </LButton>
    </header>
    <small v-if="state.layout==='mixed'">{{ t('native.scatterMixed') }}</small>
    <LButton v-else-if="state.layout==='absent'" data-scatter-edit="initialize" :disabled="!enabled('initialize')" @click="open('initialize')">{{ t('native.scatterInitialize') }}</LButton>
    <template v-else>
      <div class="bounds">
        <svg v-if="plane" viewBox="0 0 160 160" role="img" :aria-label="t('native.scatterAnchor')" data-plane>
          <path v-for="n in 9" :key="n" :d="'M'+n*16+' 8v144M8 '+n*16+'h144'" class="grid"/>
          <path :d="'M8 '+plane.oz+'H152 M'+plane.ox+' 8V152'" class="axis"/>
          <rect class="area" :x="plane.x" :y="plane.z" :width="Math.max(1,plane.w)" :height="Math.max(1,plane.h)"/>
          <circle :cx="plane.ox" :cy="plane.oz" r="3.2"/>
          <text x="147" :y="plane.oz-5">{{ state.axes[0].key.toUpperCase() }}</text>
          <text :x="plane.ox+5" y="155">{{ state.axes[2].key.toUpperCase() }}</text>
        </svg>
        <div class="coordinates">
          <LButton v-for="a in state.axes" :key="a.key" variant="subtle" :data-scatter-edit="a.key" :disabled="!enabled(a.key)"
            :title="enabled(a.key)?axisLabel(a.extent):t('native.scatterOpaque')" @click="open(a.key)">
            <b>{{ a.key.toUpperCase() }}</b><small>{{ a.mode==='fixed'?t('native.scatterFixed'):a.mode==='expression'?'Molang':a.mode }}</small>
            <code>{{ axisLabel(a.extent) }}</code>
          </LButton>
          <LButton v-if="state.root===scatterRoot" variant="subtle" data-scatter-edit="project_input_to_floor" :aria-pressed="state.project"
            :disabled="!enabled('project_input_to_floor')" @click="open('project_input_to_floor')">
            <LIcon :name="state.project?'check':'minus'"/>{{ t('native.scatterProject') }}
          </LButton>
        </div>
      </div>
      <div class="settings">
        <LButton v-for="item in settings" :key="item.key" variant="subtle" :data-scatter-edit="item.key"
          :disabled="!enabled(item.key)" :title="String(item.value)" @click="open(item.key)">
          <small>{{ item.label }}</small><b>{{ item.value }}</b>
        </LButton>
      </div>
    </template>
    <LDialog v-model="show" :title="title" class="bedrock-edit" :close-on-backdrop="false">
      <form @submit.prevent="apply">
        <template v-if="action==='upgrade'">
          <code>{{ state.format }} → {{ state.upgradeFormat }}</code>
          <label v-if="state.move.length">{{ t('native.scatterMove') }}<code>{{ state.move.join(', ') }}</code></label>
          <small>{{ t('native.scatterKeep') }}</small>
        </template>
        <small v-else-if="action==='initialize'">{{ t('native.scatterInitializeNote') }}</small>
        <LSwitch v-else-if="action==='project_input_to_floor'" v-model="floor" data-floor :label="title"/>
        <template v-else>
          <LSelect :model-value="form" :options="options" :label="title" data-scatter-mode @update:model-value="mode"/>
          <small v-if="chance">{{ t(state.root===scatterRoot?'native.scatterFeatureChance':percent?'native.rulePercentHint':'native.scatterRuleChance') }}</small>
          <template v-if="interval || form==='fraction'">
            <small v-if="interval">{{ t('native.scatterRange') }}</small>
            <div class="pair">
              <label>{{ t(interval?'native.scatterLower':'native.scatterNumerator') }}<LInput v-model="amount" data-scatter-value :label="t(interval?'native.scatterLower':'native.scatterNumerator')"/></label>
              <label>{{ t(interval?'native.scatterUpper':'native.scatterDenominator') }}<LInput v-model="high" data-scatter-high :label="t(interval?'native.scatterUpper':'native.scatterDenominator')"/></label>
            </div>
            <div v-if="grid" class="pair">
              <label>{{ t('native.scatterStep') }}<LInput v-model="step" data-scatter-step :label="t('native.scatterStep')"/></label>
              <label>{{ t('native.scatterOffset') }}<LInput v-model="offset" data-scatter-offset :label="t('native.scatterOffset')"/></label>
            </div>
          </template>
          <LInput v-else-if="form!=='default' && action!=='coordinate_eval_order'" v-model="amount" data-scatter-value :label="title"/>
          <details v-if="change.valueJson"><summary>JSON</summary><code data-scatter-output>{{ change.valueJson }}</code></details>
        </template>
        <small v-if="problem || error" role="alert">{{ problem || display(error!) }}</small>
        <div class="l-dialog-actions">
          <LButton type="button" @click="show=false">{{ t('common.cancel') }}</LButton>
          <LButton type="submit" variant="primary" data-scatter-apply :disabled="!enabled(action) || !!problem">{{ t('native.apply') }}</LButton>
        </div>
      </form>
    </LDialog>
  </section>
</template>
<style scoped>
.placement,.coordinates,.settings,.pair,form {display:grid;gap:7px;grid-template-columns:minmax(0,1fr)}
header,.bounds {display:flex;align-items:center;gap:12px;flex-wrap:wrap}
header h3 {font-size:13px;margin:0;font-weight:600}
header .l-button {margin-left:auto;color:var(--l-accent)}
small {font-size:11.5px;color:var(--l-text-2);line-height:1.5}
svg[data-plane] {width:154px;max-width:100%;margin:auto;display:block;background:var(--canvas);border:1px solid var(--l-line);border-radius:6px}
.grid {stroke:var(--l-line);stroke-width:.5}
.axis {stroke:var(--l-text-2);stroke-width:.75;stroke-dasharray:3 3}
.area {fill:var(--l-accent-soft);stroke:var(--l-accent);stroke-width:1.4}
circle {fill:var(--l-accent);stroke:var(--canvas);stroke-width:1.2}
text {font:10px var(--l-mono);fill:var(--l-text-2)}
.coordinates {flex:1 1 260px;min-width:0;gap:4px}
.coordinates .l-button,.settings .l-button {justify-content:flex-start;text-align:start;white-space:normal;min-width:0;font-size:12px;height:auto;min-height:34px;padding:6px 9px;border:1px solid var(--l-line)}
.coordinates .l-button[aria-pressed=true] {color:var(--l-accent)}
.coordinates code {margin-left:auto;text-align:right}
.coordinates small {flex:none}
.settings {grid-template-columns:repeat(auto-fit,minmax(126px,1fr))}
.settings .l-button {display:grid;grid-template-columns:minmax(0,1fr);gap:2px}
code,.settings b {font:12px/1.5 var(--l-mono);overflow-wrap:anywhere;min-width:0;white-space:normal}
form {gap:12px;font-size:12px}
.pair {grid-template-columns:minmax(0,1fr);gap:8px}
label:not(.l-switch,.l-check) {display:grid;grid-template-columns:84px minmax(0,1fr);align-items:center;min-width:0;gap:8px;font-size:12px;color:var(--l-text-2)}
form>:is(.l-switch,.l-check) {justify-self:start}
[role=alert] {color:var(--l-accent-amber)}
</style>
