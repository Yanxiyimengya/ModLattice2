<script setup lang="ts">
import { read as fieldAt, finite, text as stringValue } from '../../../electron/serialization/values';
import {InspectorIssue} from '../inspectorFeedback';
import ResourceInput from '../resources/ResourceInput.vue';
import {computed,ref,watch} from 'vue';
import {LButton,LInput,LNumber,LPropertyRow,LSelect,LSwitch} from 'lattice-ui';
import {t,diagnostic,display} from '../../../electron/i18n';
import {versionNumber} from '../../../electron/platforms/bedrock/compatibility/target';
import {blockName,canUpgradeSnap,featureFormatUpgrade,featureFields,featurePath,fieldValue,featureLabels,featureFieldPlan,featureRows,
  type FeatureEdit,type FeatureField} from '../../../electron/platforms/bedrock/native/featureFields';
import FeatureTree from './FeatureTree.vue';
import {treeRoot} from '../../../electron/platforms/bedrock/native/treeProfiles';
import {treeKey} from '../../../electron/platforms/bedrock/native/treeSettings';
import {treeLabels,type TreeKey} from '../../../electron/platforms/bedrock/native/treeLabels';
import {useNativePicker} from './resources';
import type {NativeEditor} from './editor';
import GroundLayer from './GroundLayer.vue';
import SearchSweep from './SearchSweep.vue';
import {triple,type SearchVolume} from '../../../electron/platforms/bedrock/native/featureSearch';
import FeatureColumn from './FeatureColumn.vue';
import FeatureGroup from './FeatureGroup.vue';
import {featureGroup,groupId} from '../../../electron/platforms/bedrock/native/featureGroup';
import {entryLabel,weightedEntries,plantWeights} from '../../../electron/platforms/bedrock/native/featurePlants';
import FeaturePlant from './FeaturePlant.vue';
import FeatureGeology from './FeatureGeology.vue';
import {floatBounds} from '../../../electron/platforms/bedrock/native/featureGeology';
import {versionedFormula} from '../../../electron/platforms/bedrock/native/scatter';
import {plainInterval} from '../../../electron/platforms/bedrock/native/featureValues';

const nativePicker=useNativePicker();
const props=defineProps<{editor:NativeEditor}>();
const emit=defineEmits<{open:[string]}>();
const e=props.editor;
const doc=computed(()=>e.data?.data);
const body=computed(()=>e.data?.body);
const features=computed(()=>featureFields(doc.value,e.target));
const tree=computed(()=>e.data?.root===treeRoot);
const selected=ref<string>();
const fieldId=(f:FeatureField)=>tree.value?treeKey(f):f.key;
const spec=computed(()=>features.value.find(f=>fieldId(f)===selected.value)??features.value[0]);
const section=computed(()=>spec.value?.parent?.[0]??'');
const parent=computed(()=>tree.value?{parent:spec.value?.parent??[]}:{});
const idKey=computed(()=>spec.value?fieldId(spec.value):undefined);
function fieldLabel(f:FeatureField) {
  if (!tree.value) return t(featureLabels[f.key]);
  return [...f.parent?.slice(1)??[],f.key].map(k=>t(treeLabels[k as TreeKey])).join(' / ');
}
const name=computed(()=>spec.value?fieldLabel(spec.value):'');
const fields=computed(()=>features.value.filter(f=>!tree.value || (f.parent?.[0]??'')===section.value)
  .map(f=>({value:fieldId(f),label:fieldLabel(f)})));
const source=computed(()=>spec.value?fieldValue(body.value,spec.value):undefined);
const sequence=computed(()=>featureRows(spec.value?.type));
const group=computed(()=>featureGroup(e.data?.root?.slice(10)??'',body.value));
const grouped=computed(()=>group.value && spec.value?.key===group.value.field?group.value:
  spec.value?weightedEntries(spec.value,source.value):undefined);
const weighted=computed(()=>spec.value?.type==='weighted'||plantWeights(spec.value?.type));
const decorating=computed(()=>spec.value?.type==='decorations');
const hasCount=ref(false);
const flexible=computed(()=>spec.value?.type==='intRange'||spec.value?.type==='weightedRange'||decorating.value&&hasCount.value);
const chance=computed(()=>spec.value?.type==='chance'||spec.value?.type==='fractions');
const numerator=ref(1),denominator=ref(4);
const items=computed<unknown[]>(()=>sequence.value&&Array.isArray(source.value)?source.value:[]);
const index=ref(0);
const adding=computed(()=>sequence.value && index.value===items.value.length);
function rowText(v:unknown):string {
  if (group.value) return groupId(v);
  switch (spec.value?.type) {
    case 'radii':return String(fieldAt(v,'value')??'–');
    case 'fractions':return String(finite(fieldAt(v,'numerator'))??'–')+' / '+String(finite(fieldAt(v,'denominator'))??'–');
    case 'numbers':return String(v);
    case 'decorations':return blockName(fieldAt(v,'block'));
    default:return weighted.value?entryLabel(fieldAt(v,0)):blockName(v);
  }
}
const entries=computed(()=>items.value.map((v,i)=>({value:String(i),label:(i+1)+'. '+rowText(v).slice(0,100)}))
  .concat({value:String(items.value.length),label:'+ '+t('native.featureNewRow')}));
const active=computed(()=>sequence.value?items.value[index.value]:source.value);
const keys={floor:'native.featureFloor',ceiling:'native.featureCeiling',random_horizontal:'native.featureRandom',
  wall:'native.featureWall',none:'native.featureAll',
  first_success:'native.groupSuccess',first_failure:'native.groupFailure'} as const;
const choices=computed(()=>(spec.value?.choices??[]).map(value=>({value,label:Object.hasOwn(keys,value)?
  t(keys[value as keyof typeof keys]):value})));
const lookup=computed(()=>{
  const type=spec.value?.type;
  const kind=type==='blocks'||type==='weightedBlock'||type==='decorations'?'block':
    type==='references'||type==='weighted'?'feature':type;
  if (kind!=='feature'&&kind!=='structure'&&kind!=='block') return;
  const multi=spec.value.key==='places_block' && e.data?.root==='minecraft:multi_block_feature';
  return nativePicker(e.catalog,kind,e.path,multi?(body.value?.randomize_rotation?'rotate':'fixed'):undefined);
});
const title=computed(()=>spec.value?.key);
const format=computed(()=>spec.value?.format && versionNumber(spec.value.format)>versionNumber(doc.value?.format_version)?
  spec.value.format:undefined);
const formatField='format_version';
const upgradeFormat=computed(()=>featureFormatUpgrade(doc.value,e.target));
function applyFormat() {
  if (e.locked || !upgradeFormat.value) return;
  try {e.changeFeatureField({field:formatField,operation:'upgrade'},revision.value);}
  catch(err) {problem.value=display(diagnostic(err));}
}
const migrate=computed(()=>canUpgradeSnap(doc.value,e.target));
const id=ref(''),choice=ref(''),number=ref(0),enabled=ref(false);
const range=ref<[number,number]>([1,1]),upgrade=ref(false),confirm=ref(false),problem=ref('');
const asRange=ref(false),weight=ref(1);
const formula=ref(false),expression=ref('');
const bounds=computed(()=>spec.value?.type==='floatRange'?floatBounds(source.value):undefined);
const formulaObject=computed(()=>spec.value?.type==='formula'&&versionedFormula(source.value));
const volume=ref<SearchVolume>({min:[0,0,0],max:[0,0,0]});
const corners=['min','max'] as const;
const revision=ref<number>();
const removable=computed(()=>spec.value?.type==='marker'?false:sequence.value?!adding.value&&(!spec.value?.required||spec.value.keepEmpty||items.value.length>1):
  !spec.value?.required && source.value!==undefined && (!source.value || typeof source.value!=='object' ||
    spec.value?.type==='intRange' && plainInterval(source.value)));
const primary=computed(()=>decorating.value?fieldAt(active.value,'count'):spec.value?.type==='radii'?fieldAt(active.value,'value'):
  weighted.value?fieldAt(active.value,0):active.value);
const originalId=computed(()=>blockName(decorating.value?fieldAt(active.value,'block'):primary.value));
const beforeWeight=computed(()=>spec.value?.type==='radii'?fieldAt(active.value,'weight'):fieldAt(active.value,1));
const change=computed<FeatureEdit|undefined>(()=>{
  const field=title.value;
  if (!field) return;
  const edit:FeatureEdit={field,operation:adding.value?'add':'set',...parent.value};
  if (sequence.value && !adding.value) edit.index=index.value;
  if (upgrade.value && format.value) edit.upgrade=true;
  if (weighted.value && weight.value!==beforeWeight.value) edit.weight=weight.value;
  switch(spec.value.type) {
    case 'marker': case 'boolean': edit.enabled=enabled.value;break;
    case 'token':case 'choice': edit.choice=choice.value;break;
    case 'decimal':case 'integer':case 'numbers':case 'radii': edit.number=number.value;break;
    case 'chance':case 'fractions':edit.numerator=numerator.value;edit.denominator=denominator.value;break;
    case 'decorations':
      edit.id=id.value.trim();
      if (hasCount.value) {
        if (asRange.value) edit.range=[...range.value];else edit.number=number.value;
      }
      break;
    case 'formula':
      if (formula.value) edit.expression=expression.value;else edit.number=number.value;
      break;
    case 'intRange': case 'weightedRange':
      if (asRange.value) edit.range=[...range.value];else edit.number=number.value;
      break;
    case 'floatRange':case 'range': edit.range=[...range.value];break;
    case 'volume': edit.min=[...volume.value.min];edit.max=[...volume.value.max];break;
    default:
      edit.id=id.value.trim();
  }
  return edit;
});
const different=computed(()=>{
  const edit=change.value;
  if (!edit) return false;
  if (adding.value) return ['weightedRange','numbers','fractions','radii'].includes(spec.value.type)||!!id.value;
  const original=active.value;
  switch(spec.value.type) {
    case 'marker':return enabled.value!==(original!==undefined);
    case 'boolean':return enabled.value!==original;
    case 'token':case 'choice':return choice.value!==original;
    case 'numbers':case 'decimal':case 'integer':return number.value!==original;
    case 'radii':return number.value!==primary.value||edit.weight!==undefined;
    case 'chance':case 'fractions':return numerator.value!==fieldAt(original,'numerator')||denominator.value!==fieldAt(original,'denominator');
    case 'formula':return formula.value?expression.value!==(formulaObject.value?fieldAt(original,'expression'):original):number.value!==original;
    case 'floatRange':return range.value[0]!==bounds.value?.min || range.value[1]!==bounds.value?.max;
    case 'intRange':case 'weightedRange':case 'decorations': {
      if (decorating.value && (edit.id!==originalId.value||!hasCount.value)) return edit.id!==originalId.value;
      const v=primary.value;
      return edit.weight!==undefined || (asRange.value?
        range.value[0]!== (fieldAt(v,'range_min')??fieldAt(v,0)) || range.value[1]!== (fieldAt(v,'range_max')??fieldAt(v,1)):
        number.value!==v);
    }
    case 'weightedBlock':case 'weighted':return edit.weight!==undefined||edit.id!==originalId.value;
    case 'range':return range.value[0]!==fieldAt(original,'range_min') || range.value[1]!==fieldAt(original,'range_max');
    case 'volume':return corners.some(key=>!triple(fieldAt(original,key)) || volume.value[key].some((n,i)=>n!==fieldAt(original,key,i)));
    default:return id.value.trim()!==originalId.value;
  }
});
const issue=computed(()=>{
  if (change.value && different.value) try {featureFieldPlan(doc.value,e.target,change.value)}
    catch(error) {return display(diagnostic(error))}
  return problem.value;
});
function reset() {
  const v=primary.value;
  id.value=originalId.value;
  enabled.value=spec.value?.type==='marker'?v!==undefined:v===true || v===undefined &&
    (spec.value?.key==='allow_air_placement'||spec.value?.initial===true);
  weight.value=weighted.value ? finite(beforeWeight.value)??1 : 1;
  numerator.value=finite(fieldAt(v,'numerator'))??1;denominator.value=finite(fieldAt(v,'denominator'))??(spec.value?.key==='variation_chance'?2:4);
  hasCount.value=decorating.value&&(v!==undefined||adding.value);
  const initial=typeof spec.value?.initial==='number'?spec.value.initial:spec.value?.min??0;
  number.value=finite(v)??finite(fieldAt(v,'range_min'))??(
    Array.isArray(v) && Number.isInteger(v[0])?v[0]:decorating.value||spec.value?.type==='radii'?1:initial);
  choice.value=typeof v==='string'?v:choices.value[0]?.value??'';
  formula.value=spec.value?.type==='formula' && (typeof v==='string'||formulaObject.value===true);
  expression.value=formulaObject.value?stringValue(fieldAt(v,'expression'))??'':typeof v==='string'?v:'';
  asRange.value=flexible.value && !!v && typeof v==='object';
  range.value=bounds.value?[bounds.value.min,bounds.value.max]:Array.isArray(v)&&flexible.value?[v[0],v[1]]:
    [finite(fieldAt(v,'range_min'))??number.value,finite(fieldAt(v,'range_max'))??number.value];
  for (const key of corners) {
    const point=fieldAt(v,key);
    volume.value[key]=triple(point)?[point[0],point[1],point[2]]:[0,0,0];
  }
  revision.value=e.state?.version;
  confirm.value=upgrade.value=false;
  problem.value='';
}
function select(k:string) {
  if (features.value.some(f=>fieldId(f)===k)) selected.value=k;
  index.value=0;
  reset();
}
watch(()=>e.path,()=>{selected.value=undefined;index.value=0});
watch([()=>e.path,()=>e.state?.version,index,idKey],()=>{
  if (index.value>items.value.length) index.value=0;
  reset();
},{immediate:true,flush:'sync'});
function apply(op:'edit'|'delete'|'upgrade'='edit') {
  if (e.locked || !change.value || !title.value) return;
  if (op==='delete'&&!confirm.value) {confirm.value=true;return;}
  const edit:FeatureEdit=op==='edit'?change.value:op==='upgrade'?{operation:'upgrade',field:'vertical_search_range'}:
    sequence.value?{operation:'remove',field:title.value,index:index.value,...parent.value}:{operation:'clear',field:title.value,...parent.value};
  const selectedIndex=index.value;
  try {
    e.changeFeatureField(edit,revision.value);
    if (op==='upgrade') select('search_range');
    else index.value=op==='delete'?Math.max(0,selectedIndex-1):selectedIndex;
    reset();
  } catch(error){problem.value=display(diagnostic(error))}
}
function locate(value:string) {
  const file=lookup.value?.exact(value)?.path;
  if (file) emit('open',file);
}
function move(indexFrom:number,to:number) {
  if (e.locked || !sequence.value || !title.value || different.value) return;
  try {
    e.changeFeatureField({field:title.value,...parent.value,operation:'move',index:indexFrom,to},revision.value);
    index.value=to;
    reset();
  } catch(error){problem.value=display(diagnostic(error))}
}
</script>
<template>
  <section v-if="upgradeFormat" class="settings" data-feature-format>
    <div class="line">
      <h3>{{ t(upgradeFormat.required?'native.featureVersionNeeded':'native.featureVersionSuggest') }}</h3>
      <code>{{ upgradeFormat.from }} → {{ upgradeFormat.to }}</code>
      <LButton data-feature-format-apply variant="subtle" :disabled="e.locked" @click="applyFormat">
        {{ t('native.featureVersionApply',{version:upgradeFormat.to}) }}
      </LButton>
    </div>
    <InspectorIssue v-if="!features.length&&problem" :message="problem"/>
  </section>
  <section v-if="features.length && spec" class="settings" data-feature-settings>
    <FeatureTree v-if="tree" :editor="e" :fields="features" :active="section"
      :disabled="!!e.locked||different&&source!==undefined&&!adding" @select="select"/>
    <FeatureColumn v-if="e.data?.root==='minecraft:multipart_block_column_feature'" :body="body" @select="select"/>
    <LPropertyRow :label="t('native.featureFields')" :title="featurePath(spec).join(' / ')">
      <LSelect data-feature-field :label="t('native.featureField')" :options="fields" :model-value="fieldId(spec)" @update:model-value="select"/>
    </LPropertyRow>
    <SearchSweep v-if="e.data?.root==='minecraft:search_feature'" :body="body" :edit="different?change:undefined"/>
    <FeatureGeology :root="e.data?.root" :body="body" :selected="title" :disabled="!!e.locked||different" @select="select"/>
    <FeaturePlant v-if="['minecraft:growing_plant_feature','minecraft:multiface_feature'].includes(e.data?.root??'')"
      :body="body" :type="e.data?.root" :disabled="!!e.locked||different" @select="select"/>
    <div v-if="migrate" class="line">
      <LButton variant="subtle" data-feature-migrate :disabled="e.locked" @click="apply('upgrade')">{{ t('native.featureSnapConvert') }}</LButton>
    </div>
    <GroundLayer v-if="e.data?.root==='minecraft:structure_template_feature'" :editor="e" :disabled="!!e.locked||different"
      @select="select" @open="emit('open',$event)"/>
    <FeatureGroup v-if="grouped" :group="grouped" :index="index" :disabled="!!e.locked || different"
      @select="index=$event" @move="move"/>
    <LPropertyRow v-if="sequence" :label="t('native.featureEntry')">
      <LSelect data-feature-row :label="t('native.featureEntry')" :model-value="String(index)"
        :options="entries" @update:model-value="index=Number($event)"/>
      <template v-if="tree&&!grouped&&items.length>1&&!adding" #actions>
        <LButton variant="subtle" icon-only icon="chevronDown" class="up" :disabled="!!e.locked||different||index===0"
          :label="t('native.groupUp',{index:index+1})" data-feature-up @click="move(index,index-1)"/>
        <LButton variant="subtle" icon-only icon="chevronDown" :disabled="!!e.locked||different||index+1===items.length"
          :label="t('native.groupDown',{index:index+1})" data-feature-down @click="move(index,index+1)"/>
      </template>
    </LPropertyRow>
    <ResourceInput v-if="lookup" data-feature-id v-model="id" :label="name" :provider="lookup.provider" :disabled="e.locked" @locate="locate"/>
    <LPropertyRow v-else-if="spec.type==='boolean'||spec.type==='marker'" :label="name">
      <LSwitch v-model="enabled" hide-label :label="name" data-feature-flag :disabled="e.locked"/>
    </LPropertyRow>
    <LPropertyRow v-else-if="['integer','numbers','radii'].includes(spec.type)||flexible&&!asRange" :label="name">
      <LNumber v-model="number" :min="spec.min??-2147483648" :max="spec.max??2147483647"
        :step="1" :precision="0" :label="name" data-feature-number :disabled="e.locked"/>
    </LPropertyRow>
    <LPropertyRow v-else-if="spec.type==='decimal'||spec.type==='formula'&&!formula" :label="name">
      <LNumber v-model="number" :min="spec.min??-3.402823466e38" :max="spec.max??3.402823466e38"
        :step="0.01" :precision="6" :label="name" data-feature-number :disabled="e.locked"/>
    </LPropertyRow>
    <LPropertyRow v-else-if="spec.type==='formula'" :label="name">
      <LInput v-model="expression" data-feature-expression :label="name" :disabled="e.locked"/>
    </LPropertyRow>
    <LPropertyRow v-else-if="spec.type==='token'" :label="name">
      <LInput v-model="choice" data-feature-token :label="name" :disabled="e.locked"/>
    </LPropertyRow>
    <LPropertyRow v-else-if="spec.type==='choice'" :label="name">
      <LSelect v-model="choice" data-feature-choice :options="choices" :label="name" :disabled="e.locked"/>
    </LPropertyRow>
    <LPropertyRow v-if="spec.type==='formula'" :label="t('native.rockExpression')">
      <LSwitch v-model="formula" hide-label :label="t('native.rockExpression')" data-feature-formula :disabled="!!e.locked||formulaObject"/>
    </LPropertyRow>
    <div v-if="chance" class="pair">
      <LPropertyRow :label="t('native.scatterNumerator')">
        <LNumber v-model="numerator" :min="0" :max="2147483647" :precision="0" :label="t('native.scatterNumerator')" :disabled="e.locked" data-feature-top/>
      </LPropertyRow>
      <LPropertyRow :label="t('native.scatterDenominator')">
        <LNumber v-model="denominator" :min="1" :max="2147483647" :precision="0" :label="t('native.scatterDenominator')" :disabled="e.locked" data-feature-bottom/>
      </LPropertyRow>
    </div>
    <LPropertyRow v-if="decorating&&primary===undefined" :label="t('native.treeRowCount')">
      <LSwitch v-model="hasCount" hide-label :label="t('native.treeRowCount')" data-decoration-count :disabled="e.locked"/>
    </LPropertyRow>
    <LPropertyRow v-if="decorating&&hasCount&&!asRange" :label="t('native.treeFieldCount')">
      <LNumber v-model="number" :min="-2147483648" :max="2147483647"
        :step="1" :precision="0" :label="t('native.treeFieldCount')" data-feature-number :disabled="e.locked"/>
    </LPropertyRow>
    <LPropertyRow v-if="flexible" :label="t('native.plantRange')">
      <LSwitch v-model="asRange" hide-label :label="t('native.plantRange')" data-feature-interval :disabled="e.locked"/>
    </LPropertyRow>
    <LPropertyRow v-if="weighted" :label="t('native.weight')">
      <LNumber v-model="weight" :min="spec.type==='radii'?1:0" :max="spec.type==='radii'?2147483647:3.402823466e38"
        :step="spec.type==='radii'?1:0.05" :precision="spec.type==='radii'?0:6"
        data-feature-weight :label="t('native.weight')" :disabled="e.locked"/>
    </LPropertyRow>
    <div class="pair" v-if="spec.type==='range'||spec.type==='floatRange'||flexible&&asRange">
      <LPropertyRow v-for="(label,i) in [t('native.featureMin'),t('native.featureMax')]" :key="i" :label="label">
        <LNumber v-model="range[i]" :min="bounds?-3.402823466e38:spec.type==='range'?1:spec.min??-2147483648"
          :max="bounds?3.402823466e38:spec.max??2147483647" :step="bounds?0.01:1" :precision="bounds?6:0" :label="label"
          :data-feature-range="i" :disabled="e.locked"/>
      </LPropertyRow>
    </div>
    <template v-if="spec.type==='volume'">
      <div class="pair" v-for="(axis,i) of ['X','Y','Z']" :key="axis">
        <LPropertyRow v-for="key in corners" :key="key" :label="t(key==='min'?'native.searchLower':'native.searchUpper',{axis})">
          <LNumber v-model="volume[key][i]" :label="t(key==='min'?'native.searchLower':'native.searchUpper',{axis})"
            :min="-2147483648" :max="2147483647" :step="1" :precision="0" :disabled="e.locked" :data-volume="key+'-'+i"/>
        </LPropertyRow>
      </div>
    </template>
    <LPropertyRow v-if="format" :label="t('native.featureUpgrade',{version:format})">
      <LSwitch v-model="upgrade" hide-label data-feature-upgrade :label="t('native.featureUpgrade',{version:format})" :disabled="e.locked"/>
    </LPropertyRow>
    <InspectorIssue v-if="issue" :message="issue"/>
    <footer>
      <LButton v-if="removable" data-feature-remove variant="subtle" :disabled="e.locked" @click="apply('delete')">
        {{ t(sequence?(confirm?'native.featureListDelete':'native.del'):(confirm?'native.featureConfirm':'native.featureClear')) }}
      </LButton>
      <LButton variant="subtle" :disabled="!different&&!confirm" @click="reset">{{ t('common.reset') }}</LButton>
      <LButton variant="primary" data-feature-apply :disabled="e.locked||!different||!!issue" @click="apply()">
        {{ t(adding?'native.featureNewRow':'native.apply') }}
      </LButton>
    </footer>
  </section>
</template>
<style scoped>
.up{transform:rotate(180deg)}
.pair{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(130px,100%),1fr));gap:8px}
.pair :deep(.l-property-row){display:flex;flex-direction:column;align-items:stretch;gap:4px}
.pair :deep(.l-property-label){translate:none;margin:0}
.settings{display:grid;grid-template-columns:minmax(0,1fr);gap:7px;min-width:0;font-size:12px}
.line,footer{display:flex;gap:8px;align-items:center;flex-wrap:wrap}
h3{margin:0 auto 0 0;font-size:12px;font-weight:600}
small,code span{color:var(--l-text-2);line-height:1.55;font-size:11.5px;overflow-wrap:anywhere}
code{font:11.5px/1.5 var(--l-mono);user-select:text}
footer{justify-content:end}
footer>[data-feature-remove]{margin-right:auto}
</style>
