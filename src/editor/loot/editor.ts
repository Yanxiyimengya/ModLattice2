import { computed, inject, onScopeDispose, provide, shallowRef, watch, type InjectionKey, type Ref } from 'vue';
import type { DockLayout } from 'lattice-ui';
import { createBlockDock } from '../composition/board';
import { itemTags, object, resourceJson, type Catalog, type Entry } from '../../../electron/platforms/bedrock/bedrock';
import {blockAliases,blockName} from '../../../electron/platforms/bedrock/compatibility/blockNames';
import { msg, t, locale, type Text } from '../../../electron/i18n';
import {itemKey} from '../../../electron/platforms/bedrock/trade/references';
import {inventoryProvider} from '../resources/inventory';
import {itemChoices,validStackInput} from '../resources/itemChoices';
import type {ItemRef} from '../../../electron/platforms/bedrock/items/references';
import {context,type Target} from '../../../electron/platforms/bedrock/compatibility/target';
import {stockItem} from '../../../electron/platforms/bedrock/items/overrides';
import {stackData,type StackRole} from '../../../electron/platforms/bedrock/compatibility/stackEvidence';
import {stackDecision} from '../../../electron/platforms/bedrock/compatibility/vanilla';
import { lootCodec } from '../../../electron/platforms/bedrock/loot/codec';
import { lootPlacement,lootRegistry, makeBlock, missingParameter, valid } from '../../../electron/platforms/bedrock/loot/definitions';
import { isTablePath, reaches, references, tableKey, type Graph } from '../../../electron/platforms/bedrock/loot/references';
import type { Library } from '../../../electron/platforms/bedrock/loot/resources';
import { type Block, type Parameter, type Value } from '../../../electron/composition/tree';
import { useNativeBoard } from '../composition/useNativeBoard';
import type { useDocuments } from '../documents';

export interface Resource {
  id: string; path?: string; origin: 'vanilla' | 'project' | 'dependency'; kind: 'item' | 'loot' | 'trade';
  aliases?:string[]; searchNames?:string[]; label: string; image?: string; baked?: boolean; refs?: string[];
  itemTags?: string[];
  sourceKind?: 'item'|'block';
  pack?:string; packName?:string;
}
type Docs = ReturnType<typeof useDocuments>;
const key: InjectionKey<ReturnType<typeof setup>> = Symbol('loot');
export const useLoot = () => inject(key)!;
export function provideLoot(...args: Parameters<typeof setup>) {
  const api = setup(...args);
  provide(key, api);
  return api;
}

function setup(session: string, target: () => string, docs: Docs, catalog: Ref<Catalog>, entry: Ref<Entry | undefined>,
  notify: (text: Text) => void, locate: (path: string) => void, open: (path: string) => void,
  leaving:()=>boolean=()=>false) {
  const external = shallowRef<Library>();
  const lootDock = shallowRef<DockLayout>(createBlockDock());
  const active = computed(() => entry.value?.kind === 'loot' && !docs.current.value?.sourceMode);
  const locked = computed(() => !!docs.current.value?.external || !!docs.current.value?.readOnly || !docs.current.value?.model);
  const { state, error, problems } = useNativeBoard(docs, active, locked, target, notify, version => {
    const registry = lootRegistry(version);
    return { registry, codec:lootCodec(registry), initial:tree => tree.slots.pools?.[0]?.id ?? tree.id,
      rules:{ root:'table', allow:(block,to,tree) => lootPlacement(block,to,tree)&&(block.type !== 'loot_table' || !cycle(String(block.params.name)))&&
        (block.type!=='fill_container'||!cycle(String(block.params.loot_table))) } };
  });
  const currentPath = computed(() => entry.value?.kind === 'loot' ? entry.value.id : undefined);
  let ticket = 0;
  let fetching = false, disposed = false, deferred = false;
  onScopeDispose(()=>{disposed=true;ticket++;});
  function refresh() {
    if (disposed) return;
    if (leaving()) { deferred=true; return; }
    deferred=false;
    fetching = true;
    const request = ++ticket;
    window.desktop.lootResources(session).then(value => {
      if (request === ticket) external.value = value;
    }).catch(() => { if (request === ticket) external.value = { assets: [], incomplete: true }; })
      .finally(() => { if (ticket === request) fetching = false; });
  }
  watch(leaving,paused=>{
    if (paused) {
      deferred ||= fetching;
      fetching=false;
      ticket++;
    } else if (deferred) refresh();
  },{flush:'sync'});
  function ensureResources() {
    if (!external.value && !fetching) refresh();
  }
  watch([() => JSON.stringify([target(),catalog.value.target?.experiments]), () => entry.value?.kind], ([version, kind], previous) => {
    if (version !== previous?.[0]) { ticket++; fetching = false; external.value = undefined; }
    if (kind && ['item','loot','block','entity','recipe','trade','feature','biome','structure','craftingCatalog','processorList','dimension','blockCatalog','localLights'].includes(kind)) ensureResources();
  }, { immediate: true });

  const library = computed(() => {
    const candidates:Resource[]=[];
    const drafts = new Map(docs.files.filter(d => d.dirty).map(d => [d.path,d]));
    for (const row of catalog.value.objects) {
      if (!row.id || row.issue || !['item','block','loot','trade'].includes(row.kind)) continue;
      let tags = row.itemTags;
      const doc = drafts.get(row.path);
      if (row.kind === 'item' && doc?.model && doc.revision) {
        try { tags = itemTags(resourceJson(doc.model.getValue())['minecraft:item']?.components); }
        catch { /* Keep the indexed membership while the draft is incomplete. */ }
      }
      candidates.push({ id: row.id, path: row.path, origin: 'project', kind: row.kind === 'loot' || row.kind === 'trade' ? row.kind : 'item',
        label: row.label, searchNames: row.searchNames, sourceKind:row.kind==='block'?'block':row.kind==='item'?'item':undefined, refs: row.lootRefs, itemTags:tags ?? [] });
    }
    for (const asset of external.value?.assets ?? []) {
      const name=asset.origin==='vanilla'&&asset.kind==='item'?blockName(target(),asset.id):undefined;
      candidates.push({ ...asset,...(name?{aliases:blockAliases(target(),asset.id).aliases}:{}), label: name?(locale()==='zh-CN'?name.zh:name.en):asset.id.replace(/^minecraft:|^loot_tables\//,'').replace(/\.json$/,'') });
    }
    const lookup = new Map<string,Resource>(), list:Resource[]=[];
    const inventory={
      item:inventoryProvider(candidates,'item'),
      loot:inventoryProvider(candidates,'loot'),
      trade:inventoryProvider(candidates,'trade'),
    };
    // Trays, drags and the current-value preview use only addressable rows.
    // The grouped browser also exposes the shadowed definitions by source.
    for (const row of candidates) {
      if(inventory[row.kind].exact(row.id)?.entry!==row || lookup.has(row.id)) continue;
      list.push(row);
      lookup.set(row.id,row);
      if(row.path) lookup.set(row.path,row);
      if(row.origin==='project' && row.kind==='item' && row.id.startsWith('minecraft:')) {
        const alias=stockItem(target(),row.id)?.canonical;
        if(alias && !lookup.has(alias))lookup.set(alias,row);
      }
    }
    return {list,lookup,candidates,inventory};
  });
  // Several nested item controls can have the same domain. Share one index
  // per scope and replace it together with the catalog or dependency snapshot.
  const choices=computed(()=>{
    const rows=library.value.candidates,loaded=external.value,source=catalog.value;
    const cache=new Map<string,ReturnType<typeof itemChoices>>();
    return (kind:ItemRef,profile:Target)=>{
      const key=kind+JSON.stringify(context(profile));
      if(!cache.has(key))cache.set(key,itemChoices(kind,profile,source.objects,source.icons,rows,loaded));
      return cache.get(key)!;
    };
  });
  function acceptsStack(value:string,role:StackRole,owner?:unknown) {
    const profile=catalog.value.target??{version:target()};
    return validStackInput(value,role,profile,choices.value('stack',profile),catalog.value.objects,external.value,stackData(owner));
  }
  function lootKey(b:Block) {
    const name=String(b.params.name??'');
    return b.type==='item'?itemKey(name,target(),stackData(b),'loot'):name;
  }
  function resource(id: string) {
    const map = library.value.lookup;
    return map.get(id) ?? (isTablePath(id) ? map.get(id + '.json') : map.get('minecraft:' + id));
  }
  const links = computed(() => {
    const graph: Graph = new Map();
    for (const row of library.value.list) if (row.kind === 'loot') graph.set(tableKey(row.id), row.refs ?? []);
    for (const row of catalog.value.objects) {
      if (row.kind !== 'loot' || !row.id) continue;
      const doc = docs.files.find(d => d.path === row.path);
      let refs = row.lootRefs ?? [];
      if (doc?.revision && doc.model) {
        try { refs = references(resourceJson(doc.model.getValue())); } catch { /* Retain disk edges while source is incomplete. */ }
      }
      graph.set(tableKey(row.id), refs);
    }
    return graph;
  });
  function cycle(path: string) {
    return !!currentPath.value && reaches(links.value, path, currentPath.value);
  }
  function create(type: string, name?: string) {
    return makeBlock(state.value!.model.registry, type, name);
  }
  const issues = computed(() => {
    const map = new Map<string,string>(), view = state.value;
    if (view) {
      for (const issue of view.model.validate(view.tree)) {
        const field = missingParameter(view.model.registry, view.model.row(issue.id)!.block, issue.reason);
        map.set(issue.id, field ? t('loot.missingField',{field}) : issue.reason + ' / ' + t('loot.badValue'));
      }
      function check(b: Block) {
        if ((b.type === 'loot_table' && cycle(String(b.params.name)))||(b.type==='fill_container'&&cycle(String(b.params.loot_table)))) map.set(b.id, t('loot.loop'));
        if (b.type==='item' && !map.has(b.id) && b.params.name && external.value && !resource(lootKey(b)) &&
          stackDecision(target(),String(b.params.name),'loot',stackData(b)).source!=='samples') map.set(b.id,t('loot.unresolved'));
        for (const children of Object.values(b.slots)) children.forEach(check);
      }
      check(view.tree);
    }
    return map;
  });
  function change(id: string, field: Parameter, value?: Value) {
    const view = state.value, block = view?.model.row(id)?.block;
    if (locked.value || !view || !block) return;
    const clearing = value===undefined && (field.control==='item' || field.control==='table');
    if ((!clearing && !valid(field, value)) || (field.control==='item' && typeof value==='string' && !acceptsStack(value,'loot',block)))
      return notify(msg('loot.badValue'));
    if (block.type==='item' && field.key==='name' && block.slots.functions?.some(x=>x.type==='random_block_state') &&
        !['minecraft:sea_pickle','sea_pickle'].includes(String(value))) return notify(msg('loot.badValue'));
    if (!clearing && field.control === 'table' && cycle(String(value))) return notify(msg('loot.loop'));
    if (JSON.stringify(block.params[field.key]) === JSON.stringify(value)) return;
    const old = block.params[field.key];
    if (object(old) && !object(value) && Object.keys(old).some(k => !['min','max','range_min','range_max'].includes(k)))
      return notify(msg('loot.invalid'));
    const params = { ...block.params };
    if (value === undefined) delete params[field.key];
    else params[field.key] = value;
    view.model.update(id, params);
  }
  return { active, state, error, problems, locked, currentPath, catalog, choices, external, refresh, ensureResources, library, resource, acceptsStack, lootKey, create, cycle, change, issues, locate, open, notify, lootDock };
}
