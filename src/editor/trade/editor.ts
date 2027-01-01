import { computed, inject, provide, shallowRef, type InjectionKey, type Ref } from 'vue';
import type { DockLayout } from 'lattice-ui';
import { createBlockDock } from '../composition/board';
import { object, type Entry } from '../../../electron/platforms/bedrock/bedrock';
import { display, msg } from '../../../electron/i18n';
import type { Target } from '../../../electron/platforms/bedrock/compatibility/target';
import type { Block, Parameter, Value } from '../../../electron/composition/tree';
import { tradeCodec, tradeFormat } from '../../../electron/platforms/bedrock/trade/codec';
import { inspectTrade } from '../../../electron/platforms/bedrock/trade/diagnostics';
import { makeTradeBlock, tradeRegistry, validField } from '../../../electron/platforms/bedrock/trade/definitions';
import {stackData} from '../../../electron/platforms/bedrock/compatibility/stackEvidence';
import { itemKey } from '../../../electron/platforms/bedrock/trade/references';
import type { useDocuments } from '../documents';
import type { provideLoot } from '../loot/editor';
import { useNativeBoard } from '../composition/useNativeBoard';

const key: InjectionKey<ReturnType<typeof setup>> = Symbol('trade');
export const useTrade = () => inject(key)!;
export function provideTrade(...args: Parameters<typeof setup>) {
  const api = setup(...args);
  provide(key,api);
  return api;
}

function setup(target: () => Target, docs: ReturnType<typeof useDocuments>,
    entry: Ref<Entry | undefined>, resources: ReturnType<typeof provideLoot>) {
  const { locked, resource, notify, external } = resources;
  const tradeDock = shallowRef<DockLayout>(createBlockDock());
  const active = computed(() => entry.value?.kind === 'trade' && !docs.current.value?.sourceMode);
  const { state, error, problems } = useNativeBoard(docs,active,locked,() => target().version,notify,() => {
    const registry = tradeRegistry(target());
    return { registry, rules:{ root:'table' }, codec:tradeCodec(registry), format:tradeFormat,
      initial:tree => tree.slots.tiers?.[0]?.id ?? tree.id };
  });
  const path = computed(() => active.value ? entry.value?.id : undefined);
  const issues = computed(() => {
    const map = new Map<string,string>();
    const view = state.value;
    if (view) for (const issue of inspectTrade(view.tree,view.model.registry,target(),
      external.value ? id => resource(id)?.kind === 'item' : undefined)) {
      if (issue.id && !map.has(issue.id)) map.set(issue.id,display(issue.message));
    }
    return map;
  });
  function create(type: string, id?: string) { return makeTradeBlock(state.value!.model.registry,type,id); }
  function change(block: Block, field: Parameter, value?: Value) {
    const model = state.value?.model;
    if (!model || locked.value || model.row(block.id)?.block !== block) return;
    if (!validField(field,value) || (field.control==='item' && typeof value==='string' && !resources.acceptsStack(value,'trade',block)))
      return notify(msg('loot.badValue'));
    const old = block.params[field.key];
    if (JSON.stringify(old) === JSON.stringify(value)) return;
    if (object(old) && !object(value) && Object.keys(old).some(k => k !== 'min' && k !== 'max'))
      return notify(msg('loot.invalid'));
    const params = { ...block.params };
    if (value === undefined) delete params[field.key];
    else params[field.key] = value;
    model.update(block.id,params);
  }
  const itemId = (b: Block) => itemKey(String(b.params.item ?? ''),target(),stackData(b));
  const item = (b: Block) => resource(itemId(b));
  return { active, state, error, problems, path, issues, create, change, item, itemId, tradeDock };
}

export function interval(value?: Value) {
  if (object(value) && !Array.isArray(value)) return String(value.min ?? '?') + '–' + String(value.max ?? '?');
  return String(value ?? 1);
}
