<script setup lang="ts">
import {InspectorIssue} from '../inspectorFeedback';
import ResourceField from '../resources/ResourceField.vue';
import {computed,ref,watch} from 'vue';
import {LButton,LInput,LSelect} from 'lattice-ui';
import {diagnostic,display,t} from '../../../electron/i18n';
import {isCarver} from '../../../electron/platforms/bedrock/native/registry';
import {ruleComparisons,ruleGroups,ruleTests,worldRule,type FilterRow,type RuleChange} from '../../../electron/platforms/bedrock/native/worldRule';
import type {Field} from '../../../electron/platforms/bedrock/references/graph';
import type {NativeEditor} from './editor';
import {nativePicker} from './resources';
import BiomeCondition from './BiomeCondition.vue';

const props=defineProps<{editor:NativeEditor}>();
const emit=defineEmits<{open:[path:string];jump:[path:Field]}>();
const e=props.editor;
const jigsaw=computed(()=>e.kind==='jigsaw');
const view=computed(()=>worldRule(jigsaw.value?'jigsaw':'featureRule',e.data?.data));
const rows=computed(()=>view.value?.rows??[]);
const lookup=computed(()=>nativePicker(e.catalog,jigsaw.value?'templatePool':'feature',e.path));
const bindingLabel=computed(()=>t(jigsaw.value?'native.ruleStart':'native.ruleBinding'));
const tree=computed(()=>!jigsaw.value && e.catalog.objects.some(o=>o.kind==='feature' &&
  o.id===view.value?.binding && o.nativeRoot==='minecraft:tree_feature'));
const carver=computed(()=>!jigsaw.value && view.value?.phase!=='pregeneration_pass' &&
  e.catalog.objects.some(o=>o.kind==='feature' && o.id===view.value?.binding && isCarver(o.nativeRoot)));
const options=(values:readonly string[],current?:string)=>[...new Set([...(current?[current]:[]),...values])].map(value=>({value,label:value}));
const index=ref(0),revision=ref<number>(),error=ref(''),confirm=ref(false);
const selected=computed(()=>rows.value[index.value]);
const start=computed(()=>Math.max(0,Math.min(index.value-3,rows.value.length-7)));
const shown=computed(()=>rows.value.slice(start.value,start.value+7));
type Test=typeof ruleTests[number];
type Group=typeof ruleGroups[number];
const groupNames={all_of:'native.ruleAll',any_of:'native.ruleAny',none_of:'native.ruleNone'} as const;
const groups=computed(()=>ruleGroups.map(value=>({value,label:t(groupNames[value])})));
const wrap=ref<Group>('all_of'),test=ref<Test>('has_biome_tag'),operator=ref('=='),value=ref('');
const leaf=computed(()=>selected.value?.kind==='test');
const existing=computed(()=>leaf.value && selected.value?.test===test.value);
const aliases:Record<string,Group>={AND:'all_of',all:'all_of',NOT:'none_of',OR:'any_of',any:'any_of'};
function label(row:FilterRow) {
  if (row.group) return row.group+' ('+row.children+')';
  if (row.kind==='list') return t('native.ruleStack')+' ('+row.children+')';
  if (row.test) return row.test+' '+(row.operator??'==')+' '+(row.value??'…');
  return t('native.ruleForeign');
}
const members=computed(()=>existing.value && test.value==='has_biome_tag'?
  e.report?.dependencies.find(d=>d.use.type==='biomeTag' && d.use.id===value.value)?.definitions.map(d=>d.path):undefined);
function reset() {
  const row=selected.value;
  test.value=leaf.value?row!.test as Test:'has_biome_tag';
  value.value=leaf.value?row?.value??'':'overworld';
  operator.value=leaf.value?row?.operator??'==':'==';
  wrap.value='all_of';
  revision.value=e.state?.version;
  confirm.value=false;
  error.value='';
}
watch(()=>e.path,()=>{index.value=Math.max(0,rows.value.findIndex(r=>r.kind==='test'));},{immediate:true});
watch([()=>e.path,()=>e.state?.version,index],()=>{
  index.value=Math.min(index.value,Math.max(0,rows.value.length-1));
  reset();
},{immediate:true});
function apply(edit:RuleChange,next=index.value) {
  if (e.locked) return;
  try {
    e.changeWorldRule(edit,revision.value);
    index.value=next;
    reset();
  } catch (err) {error.value=display(diagnostic(err));}
}
function bind(id:string|null) {
  if (id && id!==view.value?.binding) apply({operation:'binding',id});
}
function locate(id:string) {
  const path=lookup.value.exact(id)?.path;
  if (path) emit('open',path);
}
function phase(value:string) {
  if (value!==view.value?.phase) apply(jigsaw.value?{operation:'step',step:value}:{operation:'pass',pass:value});
}
function setType(next:string) {
  if (next===test.value) return;
  test.value=next as Test;
  if (existing.value) reset();
  else {
    value.value=next==='is_biome'?'plain':'overworld';
    operator.value='==';
    error.value='';
  }
}
function updateValue(next:string) {
  if (existing.value) apply({operation:'test',index:index.value,value:next});
  else value.value=next;
}
function compare(next:string) {
  if (next===operator.value) return;
  if (existing.value) apply({operation:'test',index:index.value,operator:next as RuleChange['operator']});
  else operator.value=next;
}
function endAt(row:FilterRow) {
  let end=row.index+1;
  while (end<rows.value.length && rows.value[end].depth>row.depth) end++;
  return end;
}
function submit() {
  const row=selected.value;
  const change={test:test.value,operator:operator.value as RuleChange['operator'],value:value.value};
  if (leaf.value) apply({operation:'test',index:index.value,...change});
  else if (row) apply({operation:'add',index:index.value,...change},endAt(row));
  else apply({operation:'add',...change},1);
}
function move(dir:1|-1) {
  const row=selected.value;
  if (!row) return;
  const to=row.position+dir;
  const sibling=rows.value.find(r=>r.parent===row.parent && r.position===to);
  if (!sibling) return;
  const next=dir<0?sibling.index:row.index+endAt(sibling)-sibling.index;
  apply({operation:'move',index:row.index,to},next);
}
function remove() {
  if (!confirm.value) {confirm.value=true;return;}
  apply({operation:'remove',index:index.value},selected.value?.parent??0);
}
</script>
<template>
  <section v-if="view" data-world-rule data-biome-conditions class="placement">
    <div class="binding">
      <div class="field">
        <h3>{{ bindingLabel }}</h3>
        <ResourceField :label="bindingLabel" :provider="lookup.provider" :disabled="e.locked"
          :model-value="view.binding||null" @update:model-value="bind" @locate="locate">
          <template #input>
            <LInput :key="view.binding" data-rule-binding :label="bindingLabel" :model-value="view.binding" :disabled="e.locked"
              @change="bind(($event.target as HTMLInputElement).value)"/>
          </template>
        </ResourceField>
      </div>
      <div class="field">
        <h3>{{ t(jigsaw?'native.ruleWhenJigsaw':'native.ruleWhen') }}</h3>
        <LSelect data-rule-phase :options="options(view.phases,view.phase)" :model-value="view.phase" :disabled="e.locked"
          :label="jigsaw?'step':'placement_pass'" @update:model-value="phase"/>
      </div>
    </div>
    <small v-if="tree" data-rule-tree :class="{warning:view.phase.includes('underground')}">{{ t('native.ruleTree') }}</small>
    <small v-else-if="carver" class="warning">{{ t('native.ruleCarver',{id:view.binding}) }}</small>
    <div class="actions">
      <h3>{{ t('native.biomeFilter') }}</h3>
      <LSelect v-if="rows.length>7" data-rule-index :label="t('native.featureEntry')" :model-value="String(index)"
        :options="rows.map(row=>({value:String(row.index),label:(row.index+1)+'. '+label(row)}))"
        @update:model-value="index=Number($event)"/>
      <LButton v-if="selected" variant="subtle" :disabled="e.locked" @click="emit('jump',selected.field)">{{ t('native.ruleGo') }}</LButton>
    </div>
    <div v-if="rows.length" class="tree">
      <button v-for="row in shown" :key="row.index" class="branch" type="button"
        :aria-pressed="row.index===index" :data-rule-node="row.index" :title="label(row)"
        :style="{paddingInlineStart:8+Math.min(row.depth,6)*15+'px'}" @click="index=row.index">
        <span>{{ row.index+1 }}</span>
        <code>{{ label(row) }}</code>
      </button>
    </div>
    <small v-if="selected?.kind==='other'">{{ t('native.ruleForeign') }}</small>
    <template v-else>
      <div v-if="selected?.group" class="pair">
        <LSelect :label="t('native.ruleGroup')" data-rule-group :options="groups"
          :model-value="aliases[selected.group]??selected.group" :disabled="e.locked"
          @update:model-value="apply({operation:'group',index,group:$event as Group})"/>
        <LButton v-if="selected.unwrap" data-rule-unwrap variant="subtle" :disabled="e.locked"
          @click="apply({operation:'unwrap',index})">{{ t('native.ruleUnwrap') }}</LButton>
      </div>
      <div class="condition">
        <LSelect data-rule-test :label="t('native.ruleTest')" :options="options(ruleTests)" :model-value="test"
          :disabled="e.locked" @update:model-value="setType"/>
        <LSelect data-rule-operator :label="t('native.ruleOperator')" :options="options(ruleComparisons,operator)"
          :disabled="e.locked" :model-value="operator" @update:model-value="compare"/>
        <BiomeCondition :key="index+'-'+test" :catalog="e.catalog" :value="value" :locked="e.locked"
          :type="test==='has_biome_tag'?'biomeTag':'biomeType'" :members="members" @change="updateValue" @open="emit('open',$event)"/>
        <LButton v-if="!existing" data-rule-submit variant="primary" :disabled="e.locked||!value.trim()" @click="submit">
          {{ t(leaf?'native.ruleUpdate':'native.ruleAdd') }}
        </LButton>
      </div>
      <div v-if="selected" class="actions">
        <LSelect data-rule-wrap-type v-model="wrap" :label="t('native.ruleGroup')" :options="groups" :disabled="e.locked"/>
        <LButton variant="subtle" data-rule-wrap :disabled="e.locked" @click="apply({operation:'wrap',index,group:wrap})">
          {{ t('native.ruleWrap') }}
        </LButton>
        <template v-if="selected.siblings>1">
          <LButton data-rule-up variant="subtle" icon="chevronDown" icon-only class="up"
            :disabled="e.locked || selected.position===0" :label="t('native.groupUp',{index:index+1})" @click="move(-1)"/>
          <LButton data-rule-down variant="subtle" icon="chevronDown" icon-only
            :disabled="e.locked || selected.position===selected.siblings-1" :label="t('native.groupDown',{index:index+1})" @click="move(1)"/>
          <LButton variant="subtle" data-rule-remove :disabled="e.locked" @click="remove">
            {{ t(confirm?'native.ruleConfirm':'native.ruleRemove') }}
          </LButton>
        </template>
        <LButton v-if="confirm || leaf&&!existing" variant="subtle" @click="reset">{{ t('common.reset') }}</LButton>
      </div>
    </template>
    <InspectorIssue v-if="error" :message="error"/>
  </section>
</template>
<style scoped>
.placement,.field,.tree{display:grid;grid-template-columns:minmax(0,1fr);gap:8px}
h3{font-size:12px;margin:0;font-weight:600}
.binding,.pair,.condition,.actions{display:flex;align-items:flex-start;gap:7px;min-width:0;flex-wrap:wrap}
.binding>.field:first-child{flex:2 1 320px}
.binding>.field:last-child{flex:1 1 205px}
.pair>*{flex:1 1 150px;min-width:0}
.actions{align-items:center}
.actions>h3{margin-right:auto}
.actions>[data-rule-index]{max-width:100%;width:auto;flex:1 1 210px;min-width:0}
.actions>[data-rule-wrap-type]{max-width:100%;width:auto;flex:0 1 190px;min-width:0}
.condition>:nth-child(1){flex:1 1 145px}
.condition>:nth-child(2){flex:0 0 82px}
.condition>:nth-child(3){flex:3 1 260px}
.tree{gap:2px}
.branch{display:flex;align-items:center;padding:6px 8px;min-width:0;gap:10px;cursor:pointer;text-align:left;color:var(--l-text);
 border:1px solid transparent;border-radius:5px;background:var(--strip);font:12px/1.45 var(--l-mono)}
.branch[aria-pressed=true]{border-color:color-mix(in srgb,var(--l-accent) 48%,transparent);background:color-mix(in srgb,var(--l-accent) 9%,transparent)}
.branch:hover,.branch[aria-pressed=true] span{color:var(--l-accent)}
.branch span,small{color:var(--l-text-2);font-size:11.5px;line-height:1.5;overflow-wrap:anywhere}
code{white-space:nowrap;text-overflow:ellipsis;overflow:hidden;font:inherit}
.up :deep(.l-icon){transform:rotate(180deg)}
.warning{color:var(--l-accent-amber)}
</style>
