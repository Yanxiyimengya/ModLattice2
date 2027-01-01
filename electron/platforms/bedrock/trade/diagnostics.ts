import {isValue} from '../../../composition/tree';
import { checkVersion, context, targetContext, versionNumber, type TargetLike } from '../compatibility/target';
import {biomeTypes} from '../compatibility/biomeFilters';
import {stackData} from '../compatibility/stackEvidence';
import { stackDecision } from '../compatibility/vanilla';
import type { Block, Registry } from '../../../composition/tree';
import { diagnostic, msg, type Text } from '../../../i18n';
import { tradeCodec, TradeSyntax, childPath, location, type Path } from './codec';
import { filterGroups, isChoice, isItem, tradeRegistry } from './definitions';
import { itemKey } from './references';

export interface Issue { id?: string; path: Path; message: Text; warning: boolean }
export type Resolve = (item: string) => boolean;
const applicable: Record<string, RegExp> = {
  enchant_book_for_trading:/^minecraft:(enchanted_)?book$/, set_potion:/potion$|arrow$/,
  set_stew_effect:/suspicious_stew$/, set_book_contents:/book$/, random_dye:/leather_/,
  set_banner_details:/banner$/, set_ominous_bottle_amplifier:/ominous_bottle$/, exploration_map:/map$/,
};
export function inspectTrade(root: Block, registry: Registry, target: TargetLike, resolve?: Resolve) {
  const issues: Issue[] = [];
  function visit(b: Block, path: Path, parent?: Block, index = 0) {
    const p = b.params, s = b.slots;
    const add = (message: Text, field?: string, warning = false) =>
      issues.push({ id:b.id, path:field ? [...path,field] : path, message, warning });
    const bad = (field: string) => add(msg('trade.badField',{ path:location([...path,field]) }),field);
    for (const field of registry.get(b.type).validate?.(b) ?? []) {
      // Pinned Mojang trades use -1. Do not infer a selection strategy from it.
      if (b.type==='group' && field==='num_to_select' && p.num_to_select===-1 &&
          versionNumber(context(target).version)>=versionNumber('1.26.20')) add(msg('native.negativePick'),field,true);
      else if (field==='quantity' && isItem(b) && versionNumber(context(target).version)>=versionNumber('1.26.20') &&
          p.quantity && typeof p.quantity==='object' && !Array.isArray(p.quantity) && Object.keys(p.quantity).length===1 &&
          'max' in p.quantity && Number.isInteger(p.quantity.max) && Number(p.quantity.max)>0 &&
          Number(p.quantity.max)<=2147483647) add(msg('native.maxPick'),field,true);
      else bad(field);
    }
    if (b.type === 'table') {
      if (!s.tiers?.length) add(msg('trade.needTier'),'tiers');
      if (p.format_version !== undefined) {
        const error = checkVersion(typeof p.format_version === 'string' ? p.format_version : undefined,context(target).version);
        if (error) add(error,'format_version');
      }
      if (p.weight !== undefined && (!Number.isInteger(p.weight) || Number(p.weight) <= 0)) bad('weight');
    }
    if (b.type === 'tier') {
      if (!!s.groups?.length === !!s.trades?.length) add(msg('trade.tierMode'));
      const previous = parent?.slots.tiers[index-1]?.params.total_exp_required;
      if (Number(previous) > Number(p.total_exp_required)) add(msg('trade.tierOrder'),'total_exp_required',true);
    }
    if (b.type === 'group') {
      if (!s.trades?.length) add(msg('trade.emptyGroup'),'trades');
      else if (Number(p.num_to_select) > s.trades.length) add(msg('trade.tooMany'),'num_to_select');
    }
    if (b.type === 'trade') {
      if (!s.wants?.length || !s.gives?.length || s.wants.length > 2 || s.gives.length > 1) add(msg('trade.incomplete'));
      if (p.weight !== undefined && (!Number.isInteger(p.weight) || Number(p.weight) <= 0)) bad('weight');
    }
    if (isChoice(b) && !s.choice?.length) add(msg(b.type === 'wantChoice' ? 'trade.emptyWants' : 'trade.emptyGives'),'choice');
    if (isItem(b) && typeof p.item === 'string') {
      const id = itemKey(p.item,target,stackData(b));
      const verdict = id.startsWith('minecraft:') ? stackDecision(target,p.item,'trade',stackData(b)) : undefined;
      if (verdict && !verdict.allowed && verdict.status !== 'unknown') add(verdict.reason!,'item');
      else if (resolve && !resolve(id) && verdict?.source!=='samples') add(msg('trade.notFound',{ id:p.item }),'item',true);
    }
    if (filterGroups.includes(b.type) && !s[b.type]?.length) add(msg('trade.emptyFilters'),b.type);
    if (typeof p.test === 'string') {
      // Learn examples also spell scalar filter values as JSON strings.
      if (['is_mark_variant','is_variant'].includes(p.test) && !Number.isInteger(p.value) &&
          !(typeof p.value === 'string' && /^-?\d+$/.test(p.value))) bad('value');
      if (['in_overworld','is_daytime'].includes(p.test) && p.value !== undefined &&
          typeof p.value !== 'boolean' && p.value !== 'true' && p.value !== 'false') bad('value');
      if (p.test==='is_biome' && typeof p.value==='string' && !biomeTypes(target).includes(p.value))
        add(msg('native.biomeTypeUnknown',{id:p.value}),'value',true);
      if (['is_family','is_biome','has_tag'].includes(p.test) && p.value !== undefined && typeof p.value !== 'string') bad('value');
    }
    if (b.type === 'native.function') add(msg('trade.external'),'function',true);
    if (Object.hasOwn(applicable,b.type) && typeof parent?.params.item === 'string') {
      const name = itemKey(parent.params.item,target,stackData(parent));
      if (name.startsWith('minecraft:') && !applicable[b.type].test(name))
        add(msg('trade.incompatible',{id:b.type}),'function',true);
    }
    for (const [key,children] of Object.entries(s))
      children.forEach((child,i) => visit(child,[...path,...childPath(b,key,i)],b,i));
  }
  visit(root,[]);
  return issues;
}

export function checkTrade(value: unknown, target: TargetLike, resolve?: Resolve): Issue[] {
  if (!targetContext(target).known) return [{ path:[], message:msg('loot.noTarget'), warning:true }];
  try {
    if (!isValue(value) || !value || typeof value!=='object' || Array.isArray(value)) throw new TradeSyntax([]);
    const registry = tradeRegistry(target);
    return inspectTrade(tradeCodec(registry).read(value),registry,target,resolve);
  } catch (e) {
    return [{ path:e instanceof TradeSyntax ? e.path : [], message:diagnostic(e), warning:false }];
  }
}
