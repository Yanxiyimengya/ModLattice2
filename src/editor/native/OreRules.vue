<script setup lang="ts">
import {computed,ref,watch} from 'vue';
import {LButton,LDialog,LIcon,LInput,LSwitch} from 'lattice-ui';
import {diagnostic,display,t} from '../../../electron/i18n';
import {featureData} from '../../../electron/platforms/bedrock/native/featureSource';
import {oreInfo,oreRoot,type OreEdit} from '../../../electron/platforms/bedrock/native/ore';
import ItemImage from '../loot/ItemImage.vue';
import BlockChoice from './BlockChoice.vue';
import {useNativePicker} from './resources';
import type {NativeEditor} from './editor';

const nativePicker=useNativePicker();
const props=defineProps<{editor:NativeEditor}>();
const e=props.editor;
const state=computed(()=>oreInfo(e.data?.data));
const picker=computed(()=>nativePicker(e.catalog,'block'));
const show=ref(false),revision=ref<number>();
const action=ref<Exclude<OreEdit['action'],'move'>>('add'),index=ref(0);
const places=ref(''),targets=ref<string[]>([]),any=ref(false),chance=ref(''),inherit=ref(false);
const issue=ref('');
const title=computed(()=>action.value==='add'?t('native.oreAdd'):action.value==='exposure'?t('native.exposure'):
  t(action.value==='remove'?'native.oreRemove':'native.oreEdit',{index:index.value+1}));
const change=computed<OreEdit>(()=>{
  if (action.value==='exposure') return {action:'exposure',chance:inherit.value?'default':chance.value.trim()};
  if (action.value==='remove') return {action:'remove',index:index.value};
  return {action:action.value,...(action.value==='set'?{index:index.value}:{}),places:places.value.trim(),
    ...(any.value?{any:true}:{replace:targets.value.map(v=>v.trim())})};
});
const preview=computed(()=>{
  if (!show.value) return {};
  try {
    const data=featureData(e.oreChange(change.value,revision.value,true));
    const info=oreInfo(data)!;
    const field=data[oreRoot];
    const row=action.value==='add'?info.rows.length-1:index.value;
    const json=action.value==='exposure'?JSON.stringify(field.discard_chance_on_air_exposure):
      action.value==='remove'?'':JSON.stringify(field.replace_rules[row]);
    const current=info.rows[row];
    const warn=current?.shadows!==undefined?t('native.oreMasked',{index:current.shadows+1}):
      current?.covered.length?t('native.oreCovered',{id:current.covered[0].id,index:current.covered[0].index+1}):'';
    return {json,warn:action.value==='add'||action.value==='set'?warn:''};
  } catch (err) {return {error:display(diagnostic(err))}}
});
function open(kind:typeof action.value,i=0) {
  revision.value=e.state?.version;
  const row=kind==='set' || kind==='remove'?state.value?.rows[i]:undefined;
  action.value=kind;
  index.value=i;
  places.value=row?.place??'';
  targets.value=row?.replace.length?[...row.replace]:[''];
  any.value=!!row?.unrestricted;
  chance.value=String(state.value?.exposure??'');
  inherit.value=false;
  issue.value='';
  show.value=true;
}
function apply(edit:OreEdit,version?:number) {
  issue.value='';
  try {e.oreChange(edit,version);show.value=false}
  catch (err) {issue.value=display(diagnostic(err))}
}
watch(()=>e.path,()=>{show.value=false;issue.value='';});
</script>

<template>
  <section v-if="state" class="ore" data-native-ore>
    <header>
      <h3 :title="t('native.oreOrder')">{{ t('native.rules') }}</h3>
      <LButton data-ore-exposure variant="subtle" :disabled="e.locked || !state.editableExposure" @click="open('exposure')">
        {{ t('native.exposure') }} / {{ state.exposure??t('common.unspecified') }}
      </LButton>
      <LButton data-ore-add icon="plus" :disabled="e.locked || !state.modern" @click="open('add')">{{ t('native.oreAdd') }}</LButton>
    </header>
    <small v-if="!state.modern">{{ t('native.oreOpaque') }}</small>
    <div v-for="(row,i) of state.rows" :key="i" class="rule" :data-ore-rule="i" :class="{shadow:row.shadows!==undefined}">
      <div class="line">
        <b>{{ i+1 }}</b>
        <button class="entry" type="button" :disabled="!row.editable || !state.modern || e.locked" :data-ore-edit="i"
          :title="!row.editable?t('native.oreOpaque'):t('native.oreEdit',{index:i+1})" @click="open('set',i)">
          <span class="column">
            <small v-if="row.unrestricted">{{ t('native.replaceAny') }}</small>
            <small v-else-if="!row.replace.length">{{ t('native.oreScope') }}</small>
            <span v-for="(id,k) of row.replace" :key="k"><ItemImage v-if="id" :id="id"/><code>{{ id || '—' }}</code></span>
          </span>
          <LIcon name="chevronRight"/>
          <span class="column"><span><ItemImage v-if="row.place" :id="row.place"/><code>{{ row.place || '—' }}</code></span></span>
        </button>
        <div class="ops">
          <LButton variant="subtle" icon-only class="raise" icon="chevronDown" :label="t('native.oreMoveUp',{index:i+1})"
            :data-ore-up="i" :disabled="e.locked || !state.modern || !i" @click="apply({action:'move',index:i,to:i-1},e.state?.version)"/>
          <LButton variant="subtle" icon-only icon="chevronDown" :label="t('native.oreMoveDown',{index:i+1})"
            :data-ore-down="i" :disabled="e.locked || !state.modern || i===state.rows.length-1" @click="apply({action:'move',index:i,to:i+1},e.state?.version)"/>
          <LButton variant="subtle" icon-only icon="trash" :label="t('native.oreRemove',{index:i+1})"
            :data-ore-remove="i" :disabled="e.locked || !state.modern || !row.removable" @click="open('remove',i)"/>
        </div>
      </div>
      <small v-if="row.shadows!==undefined" data-ore-masked class="warning">{{ t('native.oreMasked',{index:row.shadows+1}) }}</small>
      <small v-else-if="row.covered.length" class="warning">{{ t(row.covered[0].index===i?'native.oreDuplicate':'native.oreCovered',{id:row.covered[0].id,index:row.covered[0].index+1}) }}</small>
    </div>
    <small v-if="issue && !show">{{ issue }}</small>
    <LDialog class="bedrock-edit" v-model="show" :title="title" :close-on-backdrop="false">
      <form class="ore-form" @submit.prevent="apply(change,revision)">
        <template v-if="action==='exposure'">
          <small>{{ t('native.oreExposureNote') }}</small>
          <LInput v-model="chance" data-ore-chance :label="title" :disabled="inherit" placeholder="0 – 1"/>
          <LSwitch v-if="state.exposure!==null" v-model="inherit" data-ore-default :label="t('native.oreInherit')"/>
        </template>
        <template v-else-if="action==='remove'">
          <small>{{ t('native.oreRemoveNote') }}</small>
          <code>{{ any?t('native.replaceAny'):targets.join(', ') }} → {{ places }}</code>
        </template>
        <template v-else>
          <b>{{ t('native.orePlace') }}</b>
          <BlockChoice v-model="places" data-ore-places :label="t('native.orePlace')" :picker="picker"/>
          <LSwitch v-model="any" data-ore-any :label="t('native.oreAny')"/>
          <small v-if="any" class="warning">{{ t('native.oreAnyNote') }}</small>
          <template v-else>
            <b>{{ t('native.oreReplace') }}</b>
            <div v-for="(_,i) of targets" :key="i" class="target">
              <BlockChoice v-model="targets[i]" :data-ore-target="i" :label="t('native.oreReplace')" :picker="picker"/>
              <LButton icon="trash" icon-only variant="subtle" :label="t('common.remove')" :disabled="targets.length===1" @click="targets.splice(i,1)"/>
            </div>
            <LButton icon="plus" data-ore-target-add :disabled="targets.length>=256" @click="targets.push('')">{{ t('native.oreTarget') }}</LButton>
          </template>
        </template>
        <details v-if="preview.json"><summary>JSON</summary><code data-ore-output>{{ preview.json }}</code></details>
        <small v-if="preview.warn" class="warning">{{ preview.warn }}</small>
        <small v-if="preview.error || issue">{{ issue || preview.error }}</small>
        <div class="l-dialog-actions">
          <LButton @click="show=false">{{ t('common.cancel') }}</LButton>
          <LButton type="submit" variant="primary" data-ore-apply :disabled="!!preview.error || e.locked">{{ t('native.apply') }}</LButton>
        </div>
      </form>
    </LDialog>
  </section>
</template>

<style scoped>
.ore,.ore-form,.column{display:grid;grid-template-columns:minmax(0,1fr);gap:7px}
header,.ops,.column>span{display:flex;align-items:center;gap:6px;min-width:0}
header{flex-wrap:wrap}
h3{margin:0 auto 0 0;font-size:12px}
small{font-size:11.5px;line-height:1.55;color:var(--l-text-2)}
.rule{border:1px solid var(--l-line);border-radius:7px;padding:5px 9px}
.line,.entry,.target{display:grid;grid-template-columns:auto minmax(0,1fr) auto;gap:6px;align-items:center}
.line b{min-width:14px;color:var(--l-text-2);font:12px var(--l-mono)}
.entry{grid-template-columns:minmax(0,1fr) auto minmax(0,1fr);text-align:left;color:inherit;background:none;border:0;min-width:0;padding:8px;border-radius:5px}
.entry:enabled{cursor:pointer}
.entry:enabled:hover{background:color-mix(in srgb,var(--l-text) 6%,transparent)}
.column :deep(img),.column :deep(.thumbnail){width:28px;height:28px}
.column>span>:first-child{flex:none}
code{font:12px/1.5 var(--l-mono);overflow-wrap:anywhere}
.raise :deep(svg){transform:rotate(180deg)}
.shadow .entry{opacity:.6}
.warning{color:var(--l-accent-amber)}
.ore-form{font-size:12px;gap:10px}
.target{grid-template-columns:minmax(0,1fr) auto}
.ore-form code{background:var(--canvas);padding:8px;border-radius:5px;white-space:pre-wrap;max-height:140px;overflow:auto}
@container native (width<530px){.ops{display:grid;gap:0}.column>span{flex-wrap:wrap}.entry{padding:3px}.rule{padding:4px}}
</style>
