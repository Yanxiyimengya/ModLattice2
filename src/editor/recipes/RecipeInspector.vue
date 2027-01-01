<script setup lang="ts">
import {read as readValue,record,text as textValue} from '../../../electron/serialization/values';
import { computed, nextTick, ref, watch } from 'vue';
import { LButton, LGridContainer, LInput, LMenu, LNumber, LPropertyGroup, LPropertyRow, LSelect, LSwitch } from 'lattice-ui';
import { object } from '../../../electron/platforms/bedrock/bedrock';
import { t, display } from '../../../electron/i18n';
import { amount, asList, isTag, reference, withFields, type Data } from '../../../electron/platforms/bedrock/recipes/model';
import { stations } from '../../../electron/platforms/bedrock/recipes/presets';
import { acceptsTrimTag, smithingHint } from '../../../electron/platforms/bedrock/recipes/smithing';
import { useLoot } from '../loot/editor';
import ResourceField from '../resources/ResourceField.vue';
import { makeProvider } from '../resources/selection';
import ResourceSlot from '../loot/ResourceSlot.vue';
import ItemImage from '../loot/ItemImage.vue';
import { stationIcon, stationTitle, useRecipe, workstations } from './editor';
import { potionLabel } from './brewing';
import BottleIcon from './BottleIcon.vue';

const { locked,notify,library,acceptsStack } = useLoot();
const { board,selected:s,editable,issues,label,fields,pick,parameter,update,browse,addResult,select,switchStation,
  slotKey,variants,flatten,field,stationReason,bottleChoices:choices,allowed,rule,locateIssue,issueText } = useRecipe();
const r = computed(() => board.value!);
const d = computed(() => r.value.data);
const id = computed(() => reference(s.value?.value));
const data = computed(() => object(s.value?.value) ? s.value.value.data : undefined);
const tagMode = ref<boolean>();
const tag = computed(() => s.value?.tags && (tagMode.value ?? isTag(s.value?.value)));
const tagChoices=computed(()=>{
  const rows=new Map<string,'project'|'dependency'|'vanilla'>();
  for(const row of library.value.candidates) for(const key of row.itemTags??[]) if(!rows.has(key))rows.set(key,row.origin);
  if(rule.value && tag.value) rows.set(rule.value.tag,'vanilla');
  return makeProvider([...rows].map(([id,origin])=>({id,origin,name:id,kind:'itemTag',type:t('recipe.tag'),icon:'link' as const})));
});
const ingredientTags=computed(()=>makeProvider(tagChoices.value.rows,{
  accept:row=>!rule.value || acceptsTrimTag(rule.value,row.id),
}));
const picker = ref<InstanceType<typeof ResourceSlot>>();
const extra = ref<InstanceType<typeof ResourceSlot>>();
const refField = ref<HTMLElement>();
const tags = computed<string[]>(() => Array.isArray(d.value.tags) ? d.value.tags.filter((v:unknown) => typeof v==='string') : []);
const example = computed(() => rule.value ? tag.value ? rule.value.tag : rule.value.example :
  tag.value ? 'minecraft:planks' : choices.value?.[0] ?? 'minecraft:stone');
const modeOptions = computed(() => [{value:'item',label:t('recipe.item')},{value:'tag',label:t('recipe.tag')}]);
const slotIssue = computed(() => issues.value.find(i => i.slot===s.value?.id) ?? issues.value[0]);
const advanced = computed(() => r.value.craft || r.value.type==='furnace');
const stationOptions = computed(() => stations[r.value.type]);
const extras = computed(() => tags.value.filter(tag => !stationOptions.value.includes(tag)));
const always = computed(() => {
  const values = asList(board.value?.data.unlock);
  return values.length === 1 && readValue(values,0,'context') === 'AlwaysUnlocked';
});
const conditions = computed(() => always.value ? [] : asList(d.value.unlock).map(record));
function setAlways(on:boolean) {
  fields({unlock:on ? {context:'AlwaysUnlocked'} : undefined});
}
const conditionKey = (v:Data) => v.context!==undefined ? 'context' : v.tag!==undefined ? 'tag' : 'item';
const addOptions = computed(() => [
  {id:'item',label:t('recipe.unlockItem')},{id:'tag',label:t('recipe.tag')},
  ...(!conditions.value.length ? [{id:'context',label:t('recipe.context')}] : []),
]);
const contexts = computed(() => [
  {value:'PlayerInWater',label:t('recipe.water')},
  {value:'PlayerHasManyItems',label:t('recipe.many')},{value:'None',label:'None'},
]);
const unlockCollapsed = ref(false);
watch([() => s.value?.id,() => s.value?.value],() => { tagMode.value = undefined; });
watch(browse,async () => {
  tagMode.value = false;
  await nextTick();
  if (picker.value) picker.value.browse();
  else refField.value?.querySelector<HTMLElement>('select,input')?.focus();
});
watch(addResult,() => extra.value?.browse());

function add(item?: string) {
  if (!item || !r.value.craft) return;
  fields({result:[...asList(d.value.result),{item}]});
  select(r.value.outputs.at(-1)!);
}
function read(e:Event) { return (e.target as HTMLInputElement).value.trim(); }
function identifier(e:Event) {
  const desc = d.value.description;
  if (desc !== undefined && !object(desc)) return notify(t('recipe.sourceOnly'));
  fields({description:withFields(desc ?? {},{identifier:read(e)})});
}
function removeExtra(value:string) {
  const next = tags.value.filter(tag => tag!==value);
  if (!next.length) return notify(t('recipe.stations'));
  fields({tags:next});
}
function switchMode(value:string) {
  tagMode.value = value==='tag';
  nextTick(() => refField.value?.querySelector<HTMLInputElement>('[data-reference] input')?.focus());
}
function commitReference(e:Event) {
  const value = read(e);
  if (value) pick(s.value,value,tag.value);
  else if (tag.value === isTag(s.value.value)) update(s.value);
  tagMode.value = undefined;
  // A rejected edit must not leave an unsaved ID in the input.
  nextTick(() => { (e.target as HTMLInputElement).value = id.value; });
}
function changeCondition(index:number, patch?:Data) {
  const list = conditions.value.slice();
  if ((patch?.item && (typeof patch.item!=='string'||!acceptsStack(patch.item,'recipe',patch))) || (patch?.tag && !/^(?:[\w.-]+:)?[\w./-]+$/.test(String(patch.tag))))
    return notify(t('recipe.invalidRef'));
  if (!patch || Object.values(patch).includes('')) list.splice(index,1);
  else list[index] = withFields(list[index] ?? {},patch);
  fields({unlock:!list.length ? undefined : list.length===1 && (list[0].context || d.value.unlock && !Array.isArray(d.value.unlock))
    ? list[0] : list});
}
const pendingCondition=ref<string>();
watch(()=>readValue(r.value?.data,'description','identifier'),()=>{pendingCondition.value=undefined});
function commitCondition(value?:string) {
  if(!pendingCondition.value || !value || locked.value)return;
  if(!/^(?:[\w.-]+:)?[\w./-]+$/.test(value))return notify(t('loot.badValue'));
  changeCondition(conditions.value.length,{[pendingCondition.value]:value});
  pendingCondition.value=undefined;
}
function addCondition(kind:string) {
  const first = r.value.inputs.find(v => v.value && isTag(v.value)===(kind==='tag'));
  const value = kind==='context' ? 'PlayerInWater' : reference(first?.value);
  if(!value){pendingCondition.value=kind;return;}
  const data=first?.value && object(first.value)?first.value.data:undefined;
  const resolved=kind==='item' && first?.value && data!==undefined?slotKey(first.value):undefined;
  changeCondition(conditions.value.length,resolved && resolved!==value?{item:resolved}:kind==='item' && data!==undefined?
    {item:value,data}:{[kind]:value});
}
</script>

<template>
  <aside class="inspector recipe-inspector">
    <section data-stations role="group" :aria-label="t('recipe.station')">
      <div class="station-title" :title="t('recipe.stationsHint')">
        <strong>{{ t('recipe.station') }}</strong>
      </div>
      <LGridContainer class="stations" :columns="5" :gap="4">
        <LButton v-for="id in workstations" :key="id" variant="subtle" :data-station="id"
                 :disabled="locked || !!stationReason(id)"
                 :title="stationTitle(id)+(stationReason(id) ? '\n'+stationReason(id) : '')"
                 :label="stationTitle(id)"
                 :aria-pressed="stationOptions.includes(id) && tags.includes(id)" @click="switchStation(id)">
          <ItemImage :id="stationIcon(id)"/>
          <span>{{ stationTitle(id) }}</span>
        </LButton>
      </LGridContainer>
      <div v-if="extras.length" class="extras">
        <LButton v-for="tag in extras" :key="tag" icon="close" :title="t('common.remove')"
                 variant="subtle" :disabled="locked" @click="removeExtra(tag)">{{ tag }}</LButton>
      </div>
    </section>
    <LButton v-if="slotIssue" variant="subtle" class="inspector-issue" icon-only icon="alert"
      :label="display(issueText(slotIssue))" @click="locateIssue(slotIssue)"/>
    <section v-if="s" :key="s.id" ref="refField" class="slot" :data-selected="s.id">
      <div class="title">
        <strong>{{ label(s) }}</strong>
        <code v-if="s.symbol" :title="s.symbol">{{ s.symbol }}</code>
        <LButton v-if="s.value && editable" variant="subtle" icon-only icon="unlink" :label="t('recipe.clear')" :title="t('recipe.clear')" @click="update(s)"/>
      </div>
      <div v-if="rule" class="smith-rule" :title="display(smithingHint(rule))">
        <span>{{ t(rule.label) }}</span>
        <LButton v-if="s.tags && editable && (!isTag(s.value) || id!==rule.tag || !tag)" variant="subtle"
                 icon="link" data-use-tag @click="pick(s,rule.tag,true)">{{ t('recipe.useTag') }}</LButton>
        <code>{{ rule.fixed ? rule.example : rule.tag }}</code>
      </div>
      <LPropertyRow v-if="s.tags" :label="t('recipe.ref')">
        <LSelect :options="modeOptions" :model-value="tag?'tag':'item'" :label="t('recipe.ref')" :disabled="locked" data-ref-kind @update:model-value="switchMode"/>
      </LPropertyRow>
      <div v-if="choices" class="inline potion-choice">
        <BottleIcon :id="id"/>
        <LSelect data-potion :model-value="id" :disabled="!editable" :label="label(s)"
                 :options="[...new Set([id,...choices])].map(value=>({value,label:potionLabel(value)}))" @update:model-value="pick(s,$event)"/>
      </div>
      <ResourceSlot v-else-if="!tag && editable" ref="picker" kind="item" :value="slotKey(s.value)" :label="t('recipe.choose')"
                    :accept="allowed" optional @pick="pick(s,$event ?? '')">
        <LInput data-reference :model-value="isTag(s.value)?'':id" :label="t('loot.itemId')" :placeholder="example" @change="commitReference"/>
      </ResourceSlot>
      <ResourceField v-else-if="tag && editable && ingredientTags.rows.length" data-tag-choice :provider="ingredientTags"
        :model-value="isTag(s.value)?id:null" :label="t('recipe.tag')" @update:model-value="pick(s,$event??'',true)">
        <template #input>
          <LInput data-reference :model-value="isTag(s.value)?id:''" :label="t('recipe.tag')" :placeholder="example" @change="commitReference"/>
        </template>
      </ResourceField>
      <LInput v-if="choices||!editable||tag&&!ingredientTags.rows.length" data-reference :model-value="tag===isTag(s.value)?id:''" :disabled="!editable" :label="tag?t('recipe.tag'):t('loot.itemId')"
              :placeholder="example" @change="commitReference"/>
      <LPropertyRow v-if="s.value && s.counts" :label="t('recipe.count')">
        <LNumber :label="t('recipe.count')" data-count :disabled="locked" :step="1" :min="1" :max="s.output?2147483647:9"
                 :model-value="amount(s.value)" @update:model-value="parameter(s,{count:$event})"/>
      </LPropertyRow>
      <LPropertyRow v-if="s.value && (data!==undefined || field('data').status==='supported' && r.craft && !tag)" :label="t('recipe.data')" :title="t('recipe.legacy')">
        <div class="inline">
          <LNumber  :label="t('recipe.data')" :disabled="locked || field('data').status!=='supported'" :step="1" :min="-1" :model-value="Number(data??0)"
                   @update:model-value="parameter(s,{data:$event})"/>
          <LButton v-if="data!==undefined" variant="subtle" icon="close" icon-only :disabled="locked" :label="t('common.remove')" @click="parameter(s,{data:undefined})"/>
        </div>
      </LPropertyRow>
    </section>
    <div class="extra"><ResourceSlot ref="extra" kind="item" :label="t('recipe.addResult')" @pick="add"/></div>
    <LPropertyGroup v-if="variants.length" :label="t('native.variantTitle')" class="recipe-properties" data-recipe-variants>
      <section v-for="v in variants" :key="v.raw" class="legacy-variant" :data-variant="v.raw">
        <code>{{ v.raw }}</code>
        <strong><ItemImage :id="v.flat"/>{{ v.flat }}</strong>
        <div class="inline">
          <small>{{ t('native.variantUses',{count:v.paths.length}) }}</small>
          <LButton variant="subtle" :disabled="locked" @click="flatten(v.raw)">{{ t('native.variantMove') }}</LButton>
        </div>
        <details><summary>{{ t('native.variantProof') }}</summary><code>{{ v.proof }}</code></details>
      </section>
      <LButton v-if="variants.length>1" data-flatten-all variant="subtle" :disabled="locked" @click="flatten('*')">{{ t('native.variantAll') }}</LButton>
    </LPropertyGroup>
    <LPropertyGroup :label="t('kind.recipe')" class="recipe-properties">
      <LPropertyRow :label="t('recipe.id')">
        <LInput data-identifier :label="t('recipe.id')" :disabled="locked" :model-value="String(readValue(d,'description','identifier')??'')" @change="identifier"/>
      </LPropertyRow>
      <LPropertyRow v-if="advanced" :label="t('recipe.priority')" :title="t('recipe.priorityHint')">
        <LNumber data-priority :step="1" :min="-2147483648" :max="2147483647" :disabled="locked" :label="t('recipe.priority')"
                 :model-value="Number(d.priority??0)" @update:model-value="fields({priority:$event})"/>
      </LPropertyRow>
      <LPropertyRow v-if="r.craft" :label="t('recipe.group')">
        <LInput :label="t('recipe.group')" :disabled="locked" :model-value="String(d.group??'')" :placeholder="t('common.unspecified')"
                @change="fields({group:read($event)||undefined})"/>
      </LPropertyRow>
      <LPropertyRow v-if="r.type==='shaped'" :title="display(field('assume_symmetry').reason ?? '')" :label="t('recipe.symmetry')">
        <LSwitch hide-label :label="t('recipe.symmetry')" :disabled="locked || !field('assume_symmetry').allowed" :model-value="!!d.assume_symmetry"
                 @update:model-value="fields({assume_symmetry:$event})"/>
      </LPropertyRow>
    </LPropertyGroup>
    <LPropertyGroup v-if="advanced || d.unlock!==undefined" v-model:collapsed="unlockCollapsed"
                    :label="t('recipe.unlock')+(conditions.length?' ('+conditions.length+')':'')">
      <LPropertyRow :label="t('recipe.always')" :title="field('unlock').allowed ? t('recipe.alwaysHint') : display(field('unlock').reason!)" data-always>
        <LSwitch hide-label :label="t('recipe.always')" :disabled="locked || !field('unlock').allowed" :model-value="always" @update:model-value="setAlways"/>
      </LPropertyRow>
      <template v-if="!always && field('unlock').allowed">
        <template v-for="(v,i) in conditions" :key="i">
          <div v-if="object(v)" class="inline">
            <LSelect v-if="contexts.some(c=>c.value===v.context)" :model-value="textValue(v.context)??''" :options="contexts"
                     :disabled="locked" :label="t('recipe.context')" @update:model-value="changeCondition(i,{context:$event})"/>
            <template v-else>
            <ResourceSlot v-if="conditionKey(v)==='item'" kind="item" :label="t('recipe.condition')" :value="slotKey(v)" optional
              @pick="changeCondition(i,{item:$event??''})">
              <LInput :label="t('recipe.condition')" :disabled="locked" :model-value="String(v.item??'')" @change="changeCondition(i,{item:read($event)})"/>
            </ResourceSlot>
            <ResourceField v-else-if="conditionKey(v)==='tag' && tagChoices.rows.length" :provider="tagChoices" :disabled="locked"
              :label="t('recipe.tag')" :model-value="textValue(v.tag)||null" @update:model-value="changeCondition(i,{tag:$event??''})">
              <template #input>
                <LInput :label="t('recipe.tag')" :disabled="locked" :model-value="String(v.tag??'')" @change="changeCondition(i,{tag:read($event)})"/>
              </template>
            </ResourceField>
            <LInput v-else :label="t('recipe.condition')" :title="conditionKey(v)" :disabled="locked" :icon="v.context?'command':v.tag?'link':'layers'"
                    :model-value="String(v[conditionKey(v)]??'')" @change="changeCondition(i,{[conditionKey(v)]:read($event)})"/>
            <code v-if="v.data!==undefined" :title="t('recipe.data')">{{ v.data }}</code>
            </template>
            <LButton variant="subtle" icon="close" icon-only :label="t('common.remove')" :disabled="locked" @click="changeCondition(i)"/>
          </div>
        </template>
        <template v-if="pendingCondition">
          <div class="inline">
            <ResourceSlot v-if="pendingCondition==='item'" kind="item" :label="t('recipe.condition')" @pick="commitCondition">
              <LInput :label="t('recipe.condition')" :disabled="locked" model-value="" @change="commitCondition(read($event))"/>
            </ResourceSlot>
            <ResourceField v-else :provider="tagChoices" :disabled="locked" :label="t('recipe.tag')"
              :model-value="null" @update:model-value="commitCondition($event??undefined)">
              <template #input>
                <LInput :label="t('recipe.tag')" :disabled="locked" model-value="" @change="commitCondition(read($event))"/>
              </template>
            </ResourceField>
            <LButton variant="subtle" icon="close" icon-only :label="t('common.cancel')" @click="pendingCondition=undefined"/>
          </div>
        </template>
        <LMenu v-else-if="!conditions.some(v=>v?.context)" :items="addOptions" :label="t('recipe.unlockAdd')" @select="addCondition">
          <template #trigger="{toggle}"><LButton variant="subtle" icon="plus" data-unlock-add :disabled="locked" @click="toggle">{{ t('recipe.unlockAdd') }}</LButton></template>
        </LMenu>
      </template>
    </LPropertyGroup>
  </aside>
</template>

<style scoped>
.title,.inline { display:flex; align-items:center; gap:5px; min-width:0; }
code { font:11px var(--l-mono); color:var(--l-text-2); }
.title { min-height:25px; }
[data-stations] { padding:9px 4px 12px; border-bottom:1px solid var(--l-line); }
.station-title,.extras { display:flex; gap:6px; align-items:center; font-size:12px; }
.station-title code { margin-left:auto; order:1; }
.station-title { margin-bottom:7px; white-space:nowrap; }
.station-title span { color:var(--l-text-2); overflow:hidden; text-overflow:ellipsis; font-size:11px; }
.extras { flex-wrap:wrap; margin-top:5px; }
.extras .l-button { max-width:100%; overflow:hidden; }
.stations .l-button { height:auto; min-width:0; flex-direction:column; gap:3px; padding:5px 0;
  color:var(--l-text-2); background:var(--canvas); border:1px solid transparent; font-size:11px; line-height:1.25; }
.stations .l-button :deep(.loot-image) { width:24px; height:24px; }
.stations .l-button span { max-width:100%; white-space:normal; }
.stations .l-button[aria-pressed=true] { color:var(--l-accent); background:var(--l-accent-soft); border-color:var(--l-accent); }
.stations .l-button:hover { border-color:var(--l-text-2); }
@container l-inspector (width < 264px) {
  .stations .l-button span { display:none; }
}
@container l-inspector (width < 364px) {
  .stations .l-button:lang(en) span { display:none; }
}
.recipe-properties :deep(.loot-image),.inline > :is(.loot-image,.thumbnail):first-child { flex:none; width:20px; height:20px; }
.legacy-note { color:var(--l-text-2); line-height:1.5; }
.legacy-variant { display:grid; grid-template-columns:minmax(0,1fr); gap:4px; border-block-start:1px solid var(--l-line); padding-top:8px; }
.legacy-variant :is(code,strong,summary) { font-size:11px; color:var(--l-text-2); overflow-wrap:anywhere; }
.legacy-variant strong { display:flex; gap:6px; align-items:center; color:var(--l-text); font-family:var(--l-mono); }
.legacy-variant strong > :first-child { flex:none; width:20px; height:20px; }
.legacy-variant summary { cursor:pointer; }
.legacy-variant .l-button { font-size:12px; color:var(--l-accent); }
.title .l-button { margin-left:auto; }
.title code { padding:2px 5px; background:var(--canvas); }
.slot,.recipe-inspector :deep(.l-property-content:not([hidden])) { display:grid; gap:8px; grid-template-columns:minmax(0,1fr); padding:7px 4px 13px; }
.slot { border-bottom:1px solid var(--l-line); }
label:not(.l-switch, .l-check) { display:grid; gap:5px; min-width:0; color:var(--l-text-2); font-size:12px; }
.inline > :first-child { flex:1; min-width:0; }
.potion-choice > .bottle { flex:none; width:30px; height:30px; }
.smith-rule { display:flex; flex-wrap:wrap; align-items:center; gap:4px; font-size:12px; color:var(--l-text-2); }
.smith-rule .l-button { margin-left:auto; font-size:11px; color:var(--l-accent); --l-control-h:22px; }
.smith-rule code { flex:1 0 100%; overflow-wrap:anywhere; }
.recipe-inspector :deep(.l-field input) { font:11.5px var(--l-mono); }
.recipe-inspector :deep(.l-select), .recipe-inspector :deep(.l-number) { width:100%; min-width:0; }
.warning.l-button { white-space:normal; overflow-wrap:anywhere; text-align:left; height:auto; line-height:1.5; font-size:12px; padding:6px 4px; color:var(--l-accent-amber); }
.extra :deep(.loot-resource) { display:none; }
</style>
