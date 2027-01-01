<script setup lang="ts">
import {array} from '../../../electron/serialization/values';
import { computed } from 'vue';
import { LButton, LDockLayout, LGridContainer, LMenu, type MenuItem } from 'lattice-ui';
import { display, t } from '../../../electron/i18n';
import {giveForRecipe} from '../../../electron/platforms/bedrock/recipes/variants';
import { amount, isTag, reference, type Slot } from '../../../electron/platforms/bedrock/recipes/model';
import { potionLabel } from './brewing';
import { useLoot } from '../loot/editor';
import ItemImage from '../loot/ItemImage.vue';
import Materials from './Materials.vue';
import RecipeArrow from './RecipeArrow.vue';
import RecipeCell from './RecipeCell.vue';
import StationProcess from './StationProcess.vue';
import { useRecipe, stationFor, stationTitle, stationIcon } from './editor';

const { profile,board,inputs,selected,highlighted,clipboard,editable,issues,size,select,update,addResult,resize,convert,recipeDock,
  copySlot,pasteSlot,fillEmpty,label,
  lookup,modeReason,switchMode,locateIssue,issueText } = useRecipe();
const { notify,locate,open,locked,external } = useLoot();
const panels = computed(() => [
  {id:'recipe-board',label:t('kind.recipe')},
  {id:'recipe-materials',label:t('recipe.materials')},
]);
const emit = defineEmits<{ source:[] }>();
const r = computed(() => board.value!);
const station = computed(() => r.value.type === 'furnace' && Array.isArray(r.value.data.tags) && r.value.data.tags.length === 1
  ? r.value.data.tags[0] : stationFor(r.value.mode));
const variants = computed(() => r.value.type.startsWith('brewing') ? ['brewing_mix','brewing_container'] as const :
  r.value.type.startsWith('smithing') ? ['smithing_transform','smithing_trim'] as const : []);
const title = computed(() => r.value.type === 'furnace' && array(r.value.data.tags).length > 1 ? t('recipe.smelt') : stationTitle(station.value));
const isBag = computed(() => r.value.mode === 'shapeless');
const compact = computed(() => r.value.grid && size.value === 2);
const give=computed(()=>selected.value?.potion?undefined:giveForRecipe(selected.value?.value,profile.value));
const current = computed(() => reference(selected.value?.value));
const link = computed(() => !isTag(selected.value?.value) && lookup(selected.value?.value)?.path || undefined);
const menu = computed<MenuItem[]>(() => {
  const items: MenuItem[] = [];
  const s = selected.value;
  if (!s) return items;
  if (editable.value) items.push({id:'pick',label:t(current.value ? 'recipe.replace':'recipe.choose'),icon:'search'});
  if (current.value) items.push({id:'copySlot',label:t('recipe.copySlot'),icon:'copy'});
  if (editable.value && clipboard.value) items.push({id:'pasteSlot',label:t('recipe.pasteSlot'),icon:'plus'});
  if (editable.value && r.value.mode==='shaped' && !s.output && current.value && inputs.value.some(c => !c.value))
    items.push({id:'fillEmpty',label:t('recipe.fillEmpty'),icon:'layers'});
  if (link.value) items.push({id:'locate',label:t('loot.locate'),icon:'arrowUpRight'},{id:'open',label:t('common.open'),icon:'file'});
  if (give.value)
    items.push({id:'give',label:t('recipe.copyGive'),icon:'copy'});
  if (editable.value && s.output && r.value.craft && current.value)
    items.push({id:'add',label:t('recipe.addResult'),icon:'plus'});
  if (editable.value && current.value) items.push({id:'clear',label:t('recipe.clear'),icon:'unlink'});
  items.push({id:'source',label:t('workbench.source'),icon:'code'});
  return items;
});
async function action(id: string) {
  const s = selected.value;
  if (id==='source') return emit('source');
  if (id==='open' && link.value) return open(link.value);
  if (id==='locate' && link.value) return locate(link.value);
  if (id==='give' && give.value) {
    try { await navigator.clipboard.writeText(give.value); notify(t('loot.copied')); }
    catch { notify(t('workbench.copyFailed')); }
  }
  if (id==='copySlot') return copySlot(s);
  if (!editable.value) return;
  if (id==='pick') select(s,true);
  if (id==='pasteSlot') pasteSlot(s);
  if (id==='fillEmpty') fillEmpty(s);
  if (id==='clear') update(s);
  if (id==='add') addResult.value++;
}
const hud = computed(() => {
  const s = highlighted.value;
  if (!s) return;
  const id = reference(s.value);
  const tag = isTag(s.value);
  const res = id && !tag ? lookup(s.value) : undefined;
  const name = !id ? t('recipe.empty') : s.potion ? potionLabel(id) : tag ? '#' + id : res?.label || id;
  const issue = issues.value.find(i => i.slot === s.id);
  const hints: string[] = [];
  if (!locked.value) {
    if (id) {
      if (!s.output && !s.potion && !['smithing_transform','smithing_trim','brewing_container'].includes(r.value.type))
        hints.push(t('recipe.hintCopyDrag'));
      if (s.counts) hints.push(t('recipe.hintWheel'));
      hints.push(t('recipe.hintMiddleCopy'), t('recipe.hintClear'));
    } else {
      hints.push(t('recipe.hintPick'));
      if (clipboard.value) hints.push(t('recipe.hintMiddlePaste'));
    }
  }
  return {
    slot: label(s),
    name,
    id: id && !tag && name !== id && name !== id.replace(/^minecraft:/,'') ? id : '',
    count: id ? amount(s.value) : 0,
    issue: issue ? display(issue.message) : '',
    hints: hints.join(' · '),
  };
});
function popup(e: MouseEvent, slot:Slot, show:(e:MouseEvent) => void) {
  select(slot);
  show(e);
}
</script>

<template>
  <section class="recipe-workspace item-slots" :data-recipe="r.mode" :data-size="size"
           :style="{'--slot-sprite':external?.slotSprite && 'url('+external.slotSprite+')'}">
    <header class="controls">
      <div v-if="r.grid" class="segment">
        <LButton v-for="kind in (['shaped','shapeless'] as const)" :key="kind" variant="subtle" :data-kind="kind"
                 :disabled="locked || !!modeReason(kind)" :aria-pressed="r.mode===kind" :title="modeReason(kind) || t(kind==='shaped'?'recipe.shaped':'recipe.shapeless')"
                 @click="kind!==r.mode && convert()">
          <svg viewBox="0 0 16 16" aria-hidden="true">
            <path v-if="kind==='shaped'" d="M1 1h4v4H1zm5 0h4v4H6zm5 0h4v4h-4zM6 6h4v4H6zm0 5h4v4H6z"/>
            <path v-else d="M1 3h3q2 0 4 5t4 5h2m-3-3 3 3-3 3M1 13h3l2-3m3-5 2-2h3m-3-3 3 3-3 3" fill="none" stroke="currentColor" stroke-width="1.6"/>
          </svg>{{ t(kind==='shaped'?'recipe.shaped':'recipe.shapeless') }}
        </LButton>
      </div>
      <strong v-else class="mode" :class="{paired:variants.length}">
        <ItemImage :id="stationIcon(station)"/>{{ title }}
      </strong>
      <div v-if="variants.length" class="segment variants">
        <LButton v-for="kind in variants" :key="kind" variant="subtle" :data-kind="kind" :disabled="locked || !!modeReason(kind)" :title="modeReason(kind)"
                 :aria-pressed="r.mode===kind" @click="switchMode(kind)">{{ t(`recipe.${kind}`) }}</LButton>
      </div>
      <div v-if="r.grid" class="segment sizes" :aria-label="t('recipe.layout')">
        <LButton v-for="n in [2,3]" :key="n" variant="subtle" :aria-pressed="size===n" :data-layout="n"
                 :disabled="n===2 && !r.small" :title="t(n===2 ? r.small?'recipe.inventory':'recipe.doesNotFit':'recipe.table')+' / '+n+'×'+n"
                 :label="t(n===2?'recipe.inventory':'recipe.table')+' / '+n+'×'+n" @click="resize(n)">
          <svg viewBox="0 0 18 18" aria-hidden="true">
            <rect v-for="i in n*n" :key="i" :x="(i-1)%n*18/n+0.8" :y="Math.floor((i-1)/n)*18/n+0.8"
                  :width="18/n-1.6" :height="18/n-1.6" rx=".65"/>
          </svg>
        </LButton>
      </div>
      <LButton v-if="issues.length" icon="alert" variant="subtle" class="issue" :title="display(issueText(issues[0]))"
               :label="display(issueText(issues[0]))" @click="locateIssue(issues[0])">{{ issues.length }}</LButton>
    </header>
    <LDockLayout v-model="recipeDock" :tabs="panels" :label="t('recipe.layout')" v-slot="{tab}">
      <Materials v-if="tab.id==='recipe-materials'"/>
      <LMenu v-else :items="menu" class="recipe-menu" :label="t('recipe.actions')" @select="action">
        <template #trigger="{openAt}">
          <div class="stage">
            <StationProcess v-if="r.type==='furnace' || r.type.startsWith('brewing')" :key="r.mode"
                            @popup="(e,slot)=>popup(e,slot,openAt)"/>
            <div v-else :key="r.mode" class="flow" :class="[r.mode,{compact,bag:isBag,multi:r.outputs.length>1}]"
                 :style="{'--rows':r.outputs.length}">
              <LGridContainer class="grid" :columns="r.grid ? size : r.mode==='cartography_table' ? 1 : inputs.length"
                              :gap="r.mode==='cartography_table' ? undefined : 0" :animated="false" role="group"
                              :aria-label="r.grid ? t(isBag?'recipe.free':compact?'recipe.inventory':'recipe.table') : title">
                <RecipeCell v-for="s in inputs" :key="s.id" :slot="s" @popup="(e,slot)=>popup(e,slot,openAt)"/>
                <span v-for="i in isBag ? Math.max(0,size*size-inputs.length) : 0" :key="i" class="reserved item-slot" aria-hidden="true"/>
              </LGridContainer>
              <RecipeArrow :compact="compact"/>
              <div v-if="r.outputs.length" class="outputs" role="group" :aria-label="t('recipe.result')">
                <RecipeCell v-for="s in r.outputs" :key="s.id" :slot="s" @popup="(e,slot)=>popup(e,slot,openAt)"/>
              </div>
              <div v-else class="trim-preview item-slot" :title="t('recipe.trimmed')">
                <svg viewBox="0 0 18 16" aria-hidden="true">
                  <path fill="currentColor" d="M0 1h6v3h6V1h6v7h-3v7H3V8H0z"/>
                  <path fill="var(--l-accent)" d="M2 2h2v4h10V2h2v5h-4v2H6V7H2zm3 9h8v2H5z"/>
                </svg>
              </div>
            </div>
            <div v-if="hud" class="slot-hud" aria-hidden="true">
              <span class="hud-slot">{{ hud.slot }}</span>
              <strong class="hud-name">{{ hud.name }}</strong>
              <span v-if="hud.count>1" class="hud-count">×{{ hud.count }}</span>
              <code v-if="hud.id" class="hud-id">{{ hud.id }}</code>
              <span v-if="hud.issue" class="hud-issue">{{ hud.issue }}</span>
              <span v-else-if="hud.hints" class="hud-hints">{{ hud.hints }}</span>
            </div>
          </div>
        </template>
      </LMenu>
    </LDockLayout>
  </section>
</template>

<style src="../resources/itemSlots.css"></style>
<style scoped>
.recipe-workspace { flex:1; min-height:0; min-width:0; container:bench / size; display:grid;
  grid-template-rows:auto minmax(0,1fr); user-select:none; }
.recipe-workspace .l-dock { border-radius:0; }
.recipe-workspace :deep(.l-dock-strip) { display:none; }
.recipe-workspace :deep(.l-dock-panel) { display:flex; overflow:hidden; background:var(--canvas); }
.recipe-workspace :deep(.l-split-divider::before) { opacity:.65; scale:1; background:var(--l-text-3); box-shadow:none; }
.recipe-workspace :deep(.l-split-divider:is(:hover,:focus-visible,:active)::before) { background:var(--l-accent); opacity:1; }
.controls,.segment,.mode { display:flex; align-items:center; gap:6px; }
.controls { padding:7px 10px; gap:12px; --l-control-h:26px; flex-wrap:wrap; }
.controls .l-button { font-size:12px; padding-inline:8px; }
.controls .segment svg { width:13px; height:13px; fill:currentColor; }
.mode { font-size:13px; font-weight:550; }
.segment { gap:1px; padding:2px; border-radius:5px; background:color-mix(in srgb,var(--canvas) 94%,var(--l-text)); }
.segment .l-button { color:var(--l-text-2); }
.segment .l-button[aria-pressed=true] { background:var(--l-surface); color:var(--l-text); box-shadow:0 1px 3px #0002; }
.controls .sizes svg { width:16px; height:16px; }
.controls .sizes .l-button { width:32px; padding:0; }
.sizes .l-button[aria-pressed=true] { color:var(--l-accent); }
.issue { margin-left:auto; color:var(--l-accent-amber); }
.recipe-menu { display:flex; flex:1; min-height:0; min-width:0; }
.stage { container:stage / size; flex:1; min-width:0; min-height:0; display:flex; flex-direction:column;
  overflow:auto; position:relative; --reserve:76px;
  background:radial-gradient(color-mix(in srgb,var(--l-text) 8%,transparent) .85px,transparent 1px) center/18px 18px; }
/* Sizes in GUI pixels. Inventory uses a 20px gap and an 18px result.
   CraftingMenu uses a 36px gap and a 26px result around the same 16px icon. */
.flow {
  --span:130; --height:68; --result:26; --gap:7; --limit:4px;
  --unit:clamp(1px,min((100cqw - 20px) / var(--span),(100cqh - var(--reserve,24px)) / var(--height)),var(--limit));
  --cell:calc(18 * var(--unit));
  display:flex; align-items:center; flex:none; margin:auto; padding:calc(7 * var(--unit));
  gap:calc(var(--gap) * var(--unit));
}
.flow.compact { --span:88; --height:50; --result:18; --gap:2; --limit:5px; }
.flow:is(.smithing_transform,.smithing_trim) { --result:18; --span:122; --height:32; }
.flow.stonecutter { --span:94; --height:40; }
.flow.cartography_table { --span:94; --height:69; }
.cartography_table .grid { row-gap:calc(19 * var(--unit)); }
.cartography_table .grid:has(> :nth-child(2))::after {
  content:""; position:absolute; inset:50% auto auto 50%; translate:-50% -50%;
  width:calc(11 * var(--unit)); aspect-ratio:1; background:#8b8b8b;
  clip-path:polygon(36% 0,64% 0,64% 36%,100% 36%,100% 64%,64% 64%,64% 100%,36% 100%,36% 64%,0 64%,0 36%,36% 36%);
}
.flow.multi { --height:max(68,calc(14 + var(--rows) * var(--result))); }
.flow,.process {
  position:relative; background:#c6c6c6;
  box-shadow:inset var(--unit) var(--unit) white,inset calc(-1 * var(--unit)) calc(-1 * var(--unit)) #555;
  outline:max(1px,calc(var(--unit) * .5)) solid #242424;
  border-radius:var(--unit);
}
.reserved,.trim-preview { width:var(--cell); height:var(--cell); }
.reserved { opacity:.6; }
.trim-preview { display:grid; place-items:center; color:#eee; }
.trim-preview svg { width:80%; }
.outputs { display:grid; --slot-size:calc(var(--result) * var(--unit)); }
.slot-hud {
  position:absolute; bottom:5px; left:50%; translate:-50% 0; pointer-events:none;
  display:flex; align-items:center; gap:7px; max-width:calc(100% - 16px); box-sizing:border-box;
  padding:4px 9px; font-size:12px; line-height:18px; white-space:nowrap;
  color:var(--l-text); background:var(--l-surface); border:1px solid var(--l-line);
  box-shadow:0 2px 5px #0001; border-radius:5px;
}
.slot-hud > * { overflow:hidden; text-overflow:ellipsis; }
.hud-slot,.hud-count { color:var(--l-text-2); flex:none; }
.hud-name { font-weight:600; }
.hud-count { font:600 11px var(--l-mono); }
.hud-id,.hud-hints { color:var(--l-text-2); font-size:11px; flex-shrink:3; }
.hud-id { font-family:var(--l-mono); }
.hud-issue { color:var(--l-accent-amber); }
.hud-issue,.hud-hints { border-left:1px solid var(--l-line); padding-left:7px; }
@container stage (width < 620px) { .hud-hints { display:none; } }
@container stage (width < 370px) { .hud-id { display:none; } }
@container stage (height < 180px) {
  .slot-hud { display:none; }
  .flow,.process { --reserve:16px; }
}
@container bench (width < 580px) {
  .mode.paired { display:none; }
}
@container bench (width < 515px) {
  .controls { gap:4px; padding:5px 6px; }
  .controls .l-button { padding-inline:5px; }
  .controls .segment:not(.sizes) svg { display:none; }
  .variants .l-button { font-size:11px; }
}
@container bench (width < 380px) {
  .controls .segment:not(.sizes) svg { display:block; }
  .controls .segment:not(.sizes,.variants) .l-button { font-size:0; gap:0; }
}
@container bench (height < 440px) {
  .controls { padding-block:3px; }
}
</style>
