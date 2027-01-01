import {read as readValue} from '../../../electron/serialization/values';
import { computed, inject, provide, ref, shallowRef, watch, type InjectionKey, type Ref } from 'vue';
import type { DockLayout } from 'lattice-ui';
import { findNodeAtLocation, parseTree } from 'jsonc-parser';
import { object, strictJson, versionNumber, type Catalog, type Entry } from '../../../electron/platforms/bedrock/bedrock';
import { context } from '../../../electron/platforms/bedrock/compatibility/target';
import { capability } from '../../../electron/platforms/bedrock/compatibility/bedrock';
import {stackData} from '../../../electron/platforms/bedrock/compatibility/stackEvidence';
import {itemKey} from '../../../electron/platforms/bedrock/trade/references';
import {flattenRecipe,recipeVariants} from '../../../electron/platforms/bedrock/recipes/variants';
import { vanillaDecision } from '../../../electron/platforms/bedrock/compatibility/vanilla';
import { display, diagnostic, failure, msg, t, type Text } from '../../../electron/i18n';
import { checkRecipe, type Issue } from '../../../electron/platforms/bedrock/recipes/diagnostics';
import { amount, format, visibleIndices, baseId, convertCraft, editSlot, fillEmptySlots, isTag, projectRecipe, reference, replaceItem, rootOf, withFields,
  type Change, type Data, type Recipe, type Slot, type Value } from '../../../electron/platforms/bedrock/recipes/model';
import { containers, brewingPotions, stations, presets, workstations, stationFor, presetDecision, stationDecision, nativeType, potionDecision, type Preset } from '../../../electron/platforms/bedrock/recipes/presets';
import { acceptsSmithing, acceptsTrimTag, smithingHint, smithingRule } from '../../../electron/platforms/bedrock/recipes/smithing';
import { captureLayout, captureStation, changeStation, writeRecipe } from '../../../electron/platforms/bedrock/recipes/source';
import type { Document, useDocuments } from '../documents';
import type { LogEntry } from '../consoleMessages';
import type { provideLoot, Resource } from '../loot/editor';

export const stationIcon = (tag:string) => 'minecraft:' + (tag === 'stonecutter' ? 'stonecutter_block' : tag);
export const stationTitle = (tag:string) => Object.values(stations).some(list => list.includes(tag))
  ? t(('recipe.' + (tag === 'crafting_table' ? 'table' : tag)) as 'recipe.table') : tag;
export { stationFor,workstations };

const key: InjectionKey<ReturnType<typeof setup>> = Symbol('recipe');
export const useRecipe = () => inject(key)!;
export function provideRecipe(...args: Parameters<typeof setup>) {
  const api = setup(...args);
  provide(key,api);
  return api;
}

function setup(target: () => string, docs: ReturnType<typeof useDocuments>, catalog: Ref<Catalog>,
    entry: Ref<Entry | undefined>, resources: ReturnType<typeof provideLoot>, inspect: () => void) {
  const { notify, resource, external, locked } = resources;
  const offsets = new WeakMap<Document,Map<number,number>>();
  // Monaco owns the active recipe. Inactive drafts never enter the pack.
  type Layout = { size:number; selected:string; draft?:Change };
  const layouts = new WeakMap<Document,{
    views:Map<Preset,Layout>; drafts:Map<Preset,Change>; last:Map<string,Preset>;
  }>();
  function memory(doc: Document) {
    const saved = layouts.get(doc);
    if (saved) return saved;
    const cache = {views:new Map<Preset,Layout>(),drafts:new Map<Preset,Change>(),last:new Map<string,Preset>()};
    layouts.set(doc,cache);
    doc.model?.onDidChangeContent(e => {
      if (!e.isFlush) return;
      cache.views.clear(); cache.drafts.clear(); cache.last.clear(); offsets.delete(doc);
    });
    return cache;
  }
  const chosen = ref('in0'), browse = ref(0), addResult = ref(0), layout = ref(3);
  const hovered = ref(''), focused = ref('');
  const clipboard = shallowRef<Value | undefined>();
  const focusMaterials = ref(0);
  // Keep the split across document switches without writing it into recipe history.
  const recipeDock = shallowRef<DockLayout>({
    version:1, activeGroup:'craft',
    root:{kind:'split',id:'recipe-split',direction:'vertical',ratio:66,
      start:{kind:'group',id:'craft',tabs:['recipe-board'],active:'recipe-board'},
      end:{kind:'group',id:'tray',tabs:['recipe-materials'],active:'recipe-materials'}},
  });
  const profile = computed(()=>({...catalog.value.target,version:target()}));
  const engine = computed(() => versionNumber(target()));
  const tagsFor = (id:string) => resource(id)?.itemTags;
  const active = computed(() => entry.value?.kind === 'recipe' && !docs.current.value?.sourceMode);
  const parsed = computed(() => {
    const doc = docs.current.value;
    if (!doc?.model || !doc.revision || entry.value?.kind !== 'recipe') return;
    const text = doc.model.getValue(), revision = doc.model.getAlternativeVersionId();
    let recipe: Recipe | undefined, error: Text | undefined;
    let issues: Issue[] = [];
    try {
      const json = strictJson(text);
      issues = checkRecipe(json,profile.value,external.value && !external.value.incomplete ?
        id => resource(id)?.kind === 'item' : undefined,tagsFor);
      recipe = projectRecipe(json,offsets.get(doc)?.get(revision));
      const id = readValue(recipe.data,'description','identifier');
      const duplicate = catalog.value.objects.some(o => {
        if (!id || o.kind !== 'recipe' || o.path === doc.path) return false;
        const other = docs.files.find(f => f.path === o.path);
        if (other?.dirty && other.model && other.revision) {
          try { const j = strictJson(other.model.getValue()); return j[rootOf(j)].description?.identifier === id; }
          catch { /* Check the last indexed version while typing. */ }
        }
        return o.id === id;
      });
      if (duplicate) issues.unshift({ path:[recipe.key,'description','identifier'],level:'error',message:msg('errors.idTaken') });
    } catch (e) {
      error = diagnostic(e);
      if (!issues.length) issues.push({path:[],level:'error',message:error});
    }
    return { text, issues, recipe, error, doc, revision };
  });
  const board = computed(() => parsed.value?.recipe);
  const error = computed(() => parsed.value?.error);
  const issues = computed(() => parsed.value?.issues ?? []);
  const size = computed(() => board.value?.small ? layout.value : 3);
  const inputs = computed(() => {
    const r = board.value;
    if (!r) return [];
    if (r.mode === 'shaped') return visibleIndices(size.value).map(index => r.inputs[index]);
    if (r.mode === 'shapeless') {
      const capacity = size.value ** 2;
      if (r.used >= capacity) return r.inputs.filter(s => s.value !== undefined);
      // Every empty square appends to the same compact ingredients array.
      const append = r.inputs.at(-1);
      if (append && append.value === undefined) return [...r.inputs, ...Array.from(
        {length:capacity-r.inputs.length}, (_,i) => ({...append,id:'in'+(r.inputs.length+i)}))];
    }
    return r.inputs;
  });
  const slots = computed(() => [...inputs.value,...board.value?.outputs ?? []]);
  const selected = computed(() => slots.value.find(s => s.id === chosen.value) ?? inputs.value[0]);
  // Resolve by position so the hover readout follows edits and undo under a stationary pointer.
  const highlighted = computed(() => slots.value.find(s => s.id === (hovered.value || focused.value)));
  const rule = computed(() => board.value && selected.value && smithingRule(board.value.type,selected.value.role,engine.value));
  function allowed(row:Resource) {
    return !rule.value || acceptsSmithing(rule.value,row.id,row.itemTags) === true;
  }
  function locateIssue(issue:Issue) {
    const slot = board.value?.slots.find(s => s.id === issue.slot);
    if (slot) {
      select(slot);
      focusMaterials.value++;
    } else inspect();
  }
  function issueText(issue:Issue) {
    const slot = board.value?.slots.find(s => s.id === issue.slot);
    return slot ? msg('errors.file',{path:label(slot),reason:issue.message}) : issue.message;
  }
  const editable = computed(() => !locked.value);
  const problems = computed<LogEntry[]>(() => {
    const draft = parsed.value, doc = draft?.doc;
    if (!draft?.issues.length || !doc?.model) return [];
    const root = parseTree(draft.text), model = doc.model;
    return draft.issues.map((issue,i) => {
      if (active.value && draft.recipe && (issue.slot || draft.recipe.type.startsWith('smithing'))) {
        const tooltip = issue.slot ? msg('recipe.locateSlot') : msg('workbench.goTo');
        return {id:'recipe:'+doc.path+':'+i,path:doc.path,level:issue.level,message:issueText(issue),
          action:{icon:'arrowUpRight',label:tooltip,tooltip,primary:true,run:() => locateIssue(issue)}};
      }
      const path = [...issue.path];
      while (path.length && root && !findNodeAtLocation(root,path)) path.pop();
      const node = root && findNodeAtLocation(root,path);
      const a = model.getPositionAt(node?.offset ?? 0), b = model.getPositionAt((node?.offset ?? 0) + (node?.length ?? 0));
      const range = { startLineNumber:a.lineNumber,startColumn:a.column,endLineNumber:b.lineNumber,endColumn:b.column };
      const location = a.lineNumber + ':' + a.column;
      return { id:'recipe:'+doc.path+':'+i, path:doc.path, level:issue.level, location,
        message:msg('errors.file',{path:issue.path.join('.') || doc.path,reason:issue.message}),
        action:{ icon:'arrowUpRight',label:msg('workbench.goTo'),tooltip:doc.path+' / '+location,primary:true,
          run:() => { void docs.navigate(doc.path,range); } } };
    });
  });

  watch([docs.current,active,() => board.value?.mode], () => {
    const doc = docs.current.value, r = board.value;
    hovered.value = focused.value = '';
    const saved = doc && r && memory(doc).views.get(r.mode);
    chosen.value = saved?.selected ?? 'in0';
    layout.value = saved?.size ?? (r?.small ? 2 : 3);
  }, { immediate:true });
  function resize(n: number) {
    const doc = docs.current.value;
    if (!doc || (n === 2 && !board.value?.small)) return;
    layout.value = n;
    if (!selected.value || selected.value.id !== chosen.value) chosen.value = 'in0';
    if (board.value) memory(doc).views.set(board.value.mode,{size:n,selected:chosen.value});
  }
  function select(slot: Slot, picker = false) {
    chosen.value = slot.id;
    inspect();
    if (picker && editable.value) browse.value++;
  }
  const ctx = computed(()=>context(profile.value,format(board.value?.json.format_version)));
  const field = (name:string) => capability(ctx.value,'recipe.'+name);
  const bottleChoices = computed(() => selected.value?.potion ? brewingPotions.filter(id => potionDecision(ctx.value,id).allowed) :
    board.value?.type === 'brewing_container' && selected.value?.role !== 'reagent' ? containers : undefined);
  function modeReason(next:Preset) {
    const result=presetDecision(ctx.value,next);
    return result.allowed ? '' : display(result.reason!);
  }
  function destination(id:string):Preset {
    const doc = parsed.value?.doc;
    const last = doc && memory(doc).last.get(id);
    if (last) return last;
    if (id==='crafting_table' && board.value?.craft) return 'shapeless';
    return presets.find(p=>stationFor(p)===id) ?? 'furnace';
  }
  function stationReason(id:string) {
    const result = stationDecision(ctx.value,id,nativeType(destination(id)));
    return result.allowed ? '' : display(result.reason!);
  }
  function commit(make: (r: Recipe) => Change) {
    const draft = parsed.value, doc = draft?.doc;
    if (!doc?.model || !draft?.recipe || locked.value) return;
    try {
      if (doc !== docs.current.value || doc.model.getValue() !== draft.text) throw failure('studio.changed');
      const change = make(draft.recipe);
      if (change.type && modeReason(change.type)) return notify(modeReason(change.type));
      const result = writeRecipe(draft.text,draft.recipe,change);
      const map = offsets.get(doc) ?? new Map<number,number>();
      offsets.set(doc,map);
      docs.replaceJson(doc,draft.text,result);
      map.set(doc.model.getAlternativeVersionId(),change.offset ?? draft.recipe.offset);
    } catch (e) { notify(diagnostic(e)); }
  }
  function fields(patch: Data) {
    for (const name of ['unlock','assume_symmetry']) if (patch[name]!==undefined && !field(name).allowed) return notify(field(name).reason!);
    commit(() => ({fields:patch}));
  }
  function convert() {
    const d = parsed.value;
    if (!d?.recipe?.grid) return;
    const cache = memory(d.doc).views;
    commit(r => {
      const next = r.mode === 'shaped' ? 'shapeless' : 'shaped';
      const other = cache.get(next);
      const change = other?.draft ?? convertCraft(r,size.value);
      cache.set(r.mode,{size:size.value,selected:chosen.value,draft:captureLayout(d.text,r)});
      if (!other) cache.set(next,{size:size.value,selected:'in0'});
      return {...change,fields:{...change.fields}};
    });
  }
  function switchMode(next:Preset, heat?:string) {
    const d = parsed.value;
    if (!d?.recipe || d.recipe.mode === next) return;
    if (modeReason(next)) return notify(modeReason(next));
    const cache = memory(d.doc);
    commit(r => {
      const change = changeStation(r,next,cache.drafts.get(next),heat,profile.value);
      cache.views.set(r.mode,{size:size.value,selected:chosen.value});
      cache.drafts.set(r.mode,captureStation(d.text,r));
      cache.last.set(stationFor(r.mode),r.mode);
      return change;
    });
  }
  function switchStation(id:string) {
    const d = parsed.value, r = d?.recipe;
    if (!d || !r || locked.value) return;
    const tags:string[] = Array.isArray(r.data.tags) ? r.data.tags : [];
    if (stationReason(id)) return notify(stationReason(id));
    const heat = stations.furnace.includes(id);
    if (heat && r.type === 'furnace') {
      const next = tags.includes(id) ? tags.filter(tag => tag !== id) : [...tags,id];
      if (!next.some(tag => stations.furnace.includes(tag))) return notify(t('recipe.stations'));
      return fields({tags:next});
    }
    if (stationFor(r.mode) === id) {
      if (!tags.includes(id)) fields({tags:[id,...tags.filter(tag => !workstations.includes(tag))]});
      return;
    }
    if (heat) return switchMode('furnace',id);
    switchMode(destination(id));
  }
  function update(slot: Slot, value?: Value, from?: Slot) {
    if (locked.value || !board.value || !slot) return;
    commit(r => editSlot(r,slot,value,from));
    chosen.value = board.value.mode === 'shapeless' && !slot.output ? 'in'+slot.index : slot.id;
  }
  function pick(slot: Slot, id: string, tag = false, count?: number) {
    const r = board.value;
    if (!slot || !r || locked.value) return;
    if (!id) return update(slot);
    if (id.startsWith('#') || (tag && !slot.tags)) return notify(msg('recipe.tagUnsupported'));
    const gate = slot.potion ? potionDecision(ctx.value,id) : vanillaDecision(profile.value,baseId(id));
    if (!tag && !gate.allowed && gate.status!=='unknown') return notify(gate.reason!);
    if (!slot.potion && !tag && !resources.acceptsStack(id,'recipe')) return notify(msg('recipe.invalidRef'));
    if (slot.potion && !id.startsWith('minecraft:potion_type:')) return notify(msg('recipe.potion'));
    if (r.type === 'brewing_container' && slot.role !== 'reagent' && !containers.includes(id)) return notify(msg('recipe.container'));
    // Drag targets can differ from the currently selected slot.
    const constraint = smithingRule(r.type,slot.role,engine.value);
    if (constraint && (tag ? !acceptsTrimTag(constraint,id) : acceptsSmithing(constraint,id,tagsFor(id)) === false))
      return notify(smithingHint(constraint));
    try {
      let value = replaceItem(r,slot,id,tag);
      if (slot.counts && count !== undefined) {
        const n = Math.min(slot.output ? 2147483647 : 9, Math.max(1,count));
        if (n !== amount(value)) value = withFields(object(value) ? value : {item:value}, {count:n});
      }
      update(slot,value);
    } catch (e) { notify(diagnostic(e)); }
  }
  function parameter(slot: Slot, changes: Data) {
    const v = slot.value;
    if (!v) return;
    update(slot,withFields(object(v) ? v : {item:v},changes));
  }
  function label(s: Slot) {
    if (s.potion) return t(s.output ? 'recipe.brewedPotion' : 'recipe.basePotion');
    if (board.value?.type === 'brewing_container' && s.role !== 'reagent')
      return t(s.output ? 'recipe.newBottle' : 'recipe.baseBottle');
    const name = t(('recipe.'+s.role) as 'recipe.ingredient');
    return s.role === 'ingredient' && (board.value?.grid || inputs.value.length > 1) ? name+' '+(inputs.value.findIndex(e => e.id === s.id)+1) :
      s.output && (board.value?.outputs.length ?? 0)>1 ? name+' '+(s.index+1) : name;
  }
  const variants=computed(()=>board.value?recipeVariants(board.value.json,profile.value):[]);
  function flatten(variant:string) {
    const draft=parsed.value,doc=draft?.doc;
    if (!doc?.model || !draft?.recipe || locked.value) return;
    try {
      if (doc!==docs.current.value || doc.model.getValue()!==draft.text) throw failure('studio.changed');
      const result=flattenRecipe(draft.text,profile.value,variant);
      docs.replaceJson(doc,draft.text,result);
      const map=offsets.get(doc)??new Map<number,number>();
      offsets.set(doc,map);
      map.set(doc.model.getAlternativeVersionId(),draft.recipe.offset);
    } catch (e) { notify(diagnostic(e)); }
  }
  function copySlot(slot?: Slot) {
    if (!slot?.value) return;
    clipboard.value = object(slot.value) ? { ...slot.value } : slot.value;
    const id = reference(slot.value);
    notify(t('recipe.slotCopied', { item: (isTag(slot.value) ? '#' : '') + id }));
  }
  function pasteSlot(slot?: Slot) {
    const v = clipboard.value;
    if (!slot || !v || locked.value) return;
    const id = reference(v);
    if (!id) return;
    pick(slot,id,isTag(v),amount(v));
  }
  function fillEmpty(slot?: Slot) {
    const r = board.value;
    if (!slot?.value || !r || r.mode !== 'shaped' || locked.value) return;
    const indices = visibleIndices(size.value);
    if (!indices.some(i => r.inputs[i]?.value === undefined)) return;
    const entry = object(slot.value) && slot.value.count !== undefined
      ? withFields(slot.value, { count: undefined })
      : slot.value;
    commit(current => fillEmptySlots(current, entry, indices));
  }
  function stepCount(slot: Slot, delta: number) {
    if (!slot.value || !slot.counts || locked.value) return;
    const max = slot.output ? 2147483647 : 9;
    const next = Math.min(max, Math.max(1, amount(slot.value) + delta));
    if (next !== amount(slot.value)) parameter(slot, { count: next });
  }
  function moveFocus(slot: Slot, dx: number, dy: number): Slot | undefined {
    const r = board.value;
    if (!r) return;
    const ins = inputs.value, outs = r.outputs;
    if (r.grid) {
      const n = size.value;
      const inIdx = ins.findIndex(s => s.id === slot.id);
      if (inIdx >= 0) {
        const col = inIdx % n, row = Math.floor(inIdx / n);
        if (dx > 0 && (col === n - 1 || inIdx === ins.length - 1) && outs.length)
          return outs[Math.min(outs.length - 1, Math.floor(row * outs.length / n))];
        const nc = Math.max(0, Math.min(n - 1, col + dx));
        const nr = Math.max(0, Math.min(n - 1, row + dy));
        return ins[nr * n + nc];
      }
      const outIdx = outs.findIndex(s => s.id === slot.id);
      if (outIdx >= 0) {
        if (dx < 0) return ins[Math.min(ins.length - 1, Math.min(n - 1, outIdx) * n + (n - 1))];
        if (dy !== 0) return outs[Math.max(0, Math.min(outs.length - 1, outIdx + dy))];
      }
      return;
    }
    const all = [...ins, ...outs];
    const idx = all.findIndex(s => s.id === slot.id);
    if (idx < 0) return;
    const step = dx !== 0 ? dx : dy;
    return all[Math.max(0, Math.min(all.length - 1, idx + step))];
  }
  function slotKey(value?:Value) {
    const raw=reference(value);
    return !raw || isTag(value)?'':itemKey(raw,profile.value,stackData(value),'recipe');
  }
  function lookup(value?:Value) { return resource(slotKey(value)); }
  return { profile,active,board,error,issues,problems,inputs,selected,hovered,focused,highlighted,clipboard,size,editable,browse,addResult,
    rule,allowed,locateIssue,issueText,focusMaterials,recipeDock,
    resize,select,field,modeReason,stationReason,bottleChoices,fields,convert,switchMode,switchStation,update,pick,parameter,
    copySlot,pasteSlot,fillEmpty,stepCount,moveFocus,label,lookup,slotKey,variants,flatten };
}
