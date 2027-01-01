<script setup lang="ts">
import {computed,nextTick,ref,watch} from 'vue';
import {LButton,LSelect} from 'lattice-ui';
import {display,diagnostic,t} from '../../../electron/i18n';
import {treeLabels,type TreeKey} from '../../../electron/platforms/bedrock/native/treeLabels';
import {partOptions,partPlan,type PartChange} from '../../../electron/platforms/bedrock/native/treeParts';
import {treeCanopy,treeTrunk} from '../../../electron/platforms/bedrock/native/treeProfiles';
import {aboveTrunk} from '../../../electron/platforms/bedrock/native/treeDefaults';
import {treeKey} from '../../../electron/platforms/bedrock/native/treeSettings';
import type {FeatureField} from '../../../electron/platforms/bedrock/native/featureFields';
import type {NativeEditor} from './editor';

const props=defineProps<{editor:NativeEditor;fields:FeatureField[];active:string;disabled:boolean}>();
const emit=defineEmits<{select:[string]}>();
const e=props.editor;
const body=computed(()=>e.data?.body);
const label=(key:string)=>key?t(treeLabels[key as TreeKey]):t('native.treeBase');
const selected=ref(''),open=ref(false),confirm=ref(false),error=ref('');
const sections=computed(()=>{
  const map=new Map<string,FeatureField[]>();
  for (const f of props.fields) {
    const name=f.parent?.[0]??'';
    if (!map.has(name)) map.set(name,[]);
    map.get(name)!.push(f);
  }
  const order=(name:string)=>treeCanopy(name)?0:treeTrunk(name)?1:name==='mangrove_roots'?2:3;
  return Array.from(map,([name,rows])=>({name,rows,order:order(name)})).sort((a,b)=>a.order-b.order);
});
const choices=computed(()=>partOptions(body.value,e.target).map(({node,group,...edit})=>{
  const path=[...edit.parent,edit.field];
  const text=path.map(label).join(' / ');
  const title=edit.operation==='removePart'?'native.treeDelChoice':edit.replace?'native.treeSwapChoice':'native.treeAddChoice';
  return {label:t(title,{part:text}),value:edit.operation+'.'+path.join('.'),edit};
}));
const current=computed<PartChange|undefined>(()=>(choices.value.find(c=>c.value===selected.value)??choices.value[0])?.edit);
const advice=computed(()=>{
  const d=body.value;
  if (!d) return;
  const edit=open.value?current.value:undefined;
  const present=(name:string)=>edit && !edit.parent.length && edit.field===name?edit.operation==='addPart':
    !!d[name] && edit?.replace!==name;
  if (present('trunk') && present('random_spread_canopy')) return 'native.treeBare';
  if (present('fallen_trunk')) return 'native.treeFallen';
  if (present('canopy') && d.canopy) {
    if (!d.canopy.variation_chance || d.canopy.variation_chance.length===0) return 'native.treeVariationRisk';
    if (aboveTrunk(d.canopy.canopy_offset)) return 'native.treeOffsetRisk';
  }
  if (!Object.keys(d).some(k=>treeCanopy(k)&&present(k)) && !(edit && treeCanopy(edit.field)&&edit.operation==='addPart'))
    return 'native.treeMissingCrown';
});
function pickPart(name:string) {
  const choice=choices.value.find(c=>c.edit.field===name&&!c.edit.parent.length&&c.edit.operation==='addPart');
  if (choice) {selected.value=choice.value;open.value=true;}
}
const preview=computed(()=>{
  if (!open.value || !current.value || current.value.operation==='removePart') return;
  try {return JSON.stringify(partPlan(body.value,e.target,current.value)[0].value,null,2)}
  catch {return}
});
const removal=computed(()=>current.value?.operation==='removePart');
const revision=ref<number>();
watch([()=>e.path,()=>e.state?.version,()=>e.target.version],()=>{
  selected.value='';open.value=false;revision.value=e.state?.version;
},{immediate:true});
watch([selected,open],()=>{error.value='';confirm.value=false});
async function apply() {
  const change=current.value;
  if (!change || props.disabled) return;
  if ((change.replace || removal.value) && !confirm.value) {confirm.value=true;return}
  try {
    e.changeFeatureField(change,revision.value);
    open.value=false;
    await nextTick();
    const prefix=change.operation==='removePart'?change.parent:[...change.parent,change.field];
    const first=props.fields.find(f=>prefix.every((k,i)=>f.parent?.[i]===k));
    if (first) emit('select',treeKey(first));
  } catch (err) {error.value=display(diagnostic(err))}
}
</script>
<template>
  <div class="tree" data-tree-parts>
    <header>
      <b>{{ t('native.treeParts') }}</b>
      <LButton v-if="choices.length" data-tree-configure variant="subtle" :disabled="disabled" @click="open=!open">
        {{ t(open?'native.treeClose':'native.treeConfigure') }}
      </LButton>
    </header>
    <small v-if="advice" data-tree-warning class="hint">{{ t(advice) }}</small>
    <footer v-if="!open && advice==='native.treeBare'">
      <LButton v-for="part in ['canopy','acacia_trunk']" :key="part" :data-tree-fix="part" variant="subtle"
        :disabled="disabled" @click="pickPart(part)">{{ t('native.treeSwapChoice',{part:label(part)}) }}</LButton>
    </footer>
    <LButton v-else-if="!open && advice==='native.treeVariationRisk'" data-tree-fix="variation_chance" variant="subtle"
      :disabled="disabled" @click="emit('select','canopy.variation_chance')">{{ label('variation_chance') }} / 1/2</LButton>
    <small v-else-if="!open && !advice">{{ t('native.treeCombinations') }}</small>
    <div v-if="open && current" class="configure">
      <LSelect data-tree-action :model-value="selected||choices[0].value" :options="choices" :label="t('native.treePick')"
        :disabled="disabled" @update:model-value="selected=$event"/>
      <code>{{ [...current.parent,current.field].join(' / ') }}</code>
      <pre v-if="preview" data-tree-start>{{ preview }}</pre>
      <small v-if="removal">{{ t('native.treeRemoveHint',{part:label(current.field)}) }}</small>
      <small v-else-if="current.replace">{{ t('native.treeLoss',{part:label(current.replace)}) }}</small>
      <small v-if="error">{{ error }}</small>
      <footer>
        <LButton variant="subtle" @click="open=false">{{ t('common.cancel') }}</LButton>
        <LButton data-tree-apply :disabled="disabled||!removal&&!preview" variant="primary" @click="apply">
          {{ t(removal?(confirm?'native.treeDelete':'native.del'):current.replace?
              (confirm?'native.treeReset':'native.treeReplace'):'native.treeAdd') }}
        </LButton>
      </footer>
    </div>
    <div v-else class="parts">
      <button v-for="section in sections" :key="section.name" :data-tree-part="section.name||'base'"
        :aria-pressed="active===section.name" :disabled="disabled" type="button"
        @click="emit('select',treeKey(section.rows[0]))">
        <i :class="'part'+section.order"/><b>{{ label(section.name) }}</b>
        <small>{{ t('native.treeCount',{value:section.rows.length}) }}</small>
      </button>
    </div>
  </div>
</template>
<style scoped>
.tree,.configure{display:grid;grid-template-columns:minmax(0,1fr);gap:7px}
header,footer,.parts,.parts button{display:flex;align-items:center;gap:8px;flex-wrap:wrap}
.hint{color:var(--l-warning,currentColor);border-left:2px solid;padding-left:8px}
header{justify-content:space-between}
footer{justify-content:end}
.parts button{font:inherit;border-radius:5px;cursor:pointer;background:var(--strip);color:inherit;padding:7px 9px;
  border:1px solid var(--l-line);flex:1 0 auto;min-width:0}
.parts button[aria-pressed=true],.parts button:enabled:hover{border-color:var(--l-accent)}
.parts button:disabled{cursor:default}
.parts i{height:13px;width:13px;display:block;background:#a28363;border-radius:2px}
.parts .part0{background:#68b582;border-radius:50% 50% 4px 4px}
.parts .part1{width:7px;margin-inline:3px;background:#c89c69}
.parts .part2{background:#8e826e}
.parts .part3{height:5px;background:var(--l-text-2)}
small,pre,code{color:var(--l-text-2);font-size:11.5px;line-height:1.5;overflow-wrap:anywhere}
pre,code{font-family:var(--l-mono);user-select:text}
pre{background:var(--strip);padding:8px;max-height:154px;white-space:pre-wrap;overflow:auto;margin:0}
</style>
