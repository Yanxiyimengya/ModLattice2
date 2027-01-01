import { object } from '../bedrock';
import type { SlotFormat } from '../composition/nativeText';
import type { Block, Codec, Params, Registry } from '../../../composition/tree';
import { msg } from '../../../i18n';
import { LocatedError } from '../../../diagnostics/issue';
import { filterGroups, functionNames, isChoice, onlyLoot } from './definitions';

export type Path = (string | number)[];
export const location = (path: Path) => path.map((key,i) => typeof key === 'number' ? '['+key+']' : (i ? '.' : '') + key).join('') || '$';
export class TradeSyntax extends LocatedError {
  constructor(readonly path: Path, readonly key: 'structureError' | 'unsupported' = 'structureError') {
    super(msg(`trade.${key}`,{ path:location(path) }), { code: `trade.${key}`, field: path });
  }
}
// filters and a filter group's members can each be an object or an array.
// Keep this distinction on the containing block, outside its native parameters.
interface Node extends Block { arrayFilters?: boolean }
export const tradeFormat: SlotFormat = (b: Node,key) => {
  const length = b.slots[key].length;
  if (b.type === 'tier' && !length && (key === 'groups' && b.slots.trades || Object.values(b.slots).some(list => list.length))) return 'omit';
  if (key === 'filters' && !length && !b.arrayFilters) return 'omit';
  if ((key === 'filters' || filterGroups.includes(key)) && length === 1 && !b.arrayFilters &&
      (key === 'filters' || b.arrayFilters === false)) return 'single';
  return 'array';
};
export function childPath(b: Block, key: string, index: number): Path {
  return tradeFormat(b,key) === 'single' ? [key] : [key,index];
}
const arrays = ['tiers','groups','trades','wants','gives','choice','functions','filters',...filterGroups];
const knownFunctions = new Set(functionNames(Infinity));
const entityFields = new Set(['minecraft:trade_table','minecraft:economy_trade_table','minecraft:trade_resupply',
  'minecraft:behavior.trade_with_player','minecraft:behavior.trade_interest','trade_resupply','restock','restock_time',
  'cured_discount','max_cured_discount','max_nearby_cured_discount','nearby_cured_discount','hero_demand_discount',
  'new_screen','persist_trades','show_trade_screen','convert_trades_economy','use_legacy_price_formula']);
const owners: Record<string,string[]> = {
  total_exp_required:['tier'],num_to_select:['group'],max_uses:['trade'],reward_exp:['trade'],trader_exp:['trade'],
  quantity:['want','give'],price_multiplier:['want','give'],item:['want','give'],format_version:['table'],
};
export function tradeCodec(registry: Registry): Codec<Params> {
  const definitions = new Map(registry.list().map(d => [d.type,d]));
  function typeFor(parent: Block,key: string,data: Params,path: Path) {
    if (key === 'tiers') return 'tier';
    if (key === 'groups') return 'group';
    if (key === 'trades') return 'trade';
    if (key === 'wants' || key === 'gives') return (key === 'wants' ? 'want' : 'give') + ('choice' in data ? 'Choice' : '');
    if (key === 'choice') return parent.type === 'wantChoice' ? 'want' : 'give';
    if (key === 'functions') {
      const marker = data.function;
      if (typeof marker !== 'string' || !marker.trim()) throw new TradeSyntax([...path,'function']);
      const name = marker.replace(/^minecraft:/,'');
      if (onlyLoot.has(name) || knownFunctions.has(name) && !definitions.has(name))
        throw new TradeSyntax([...path,'function'],'unsupported');
      if (definitions.has(name) && definitions.get(name)?.group !== 'functions') throw new TradeSyntax(path);
      return knownFunctions.has(name) ? name : 'native.function';
    }
    const group = filterGroups.filter(k => Object.hasOwn(data,k));
    if (group.length === 1 && data.test === undefined) return group[0];
    if (group.length || typeof data.test !== 'string' || !data.test.trim()) throw new TradeSyntax(path);
    const test = data.test;
    return definitions.get(test)?.group === 'filters' && !filterGroups.includes(test) ? test : 'test';
  }
  function parse(data: Params, type: string, path: Path): Node {
    if (!object(data) || path.length > 128) throw new TradeSyntax(path);
    const spec = registry.get(type);
    const params: Params = { ...data };
    const node: Node = { ...registry.create(type,{}), params };
    if (type === 'tier' && 'groups' in data && 'trades' in data) throw new TradeSyntax(path);
    for (const key of Object.keys(data)) {
      if (entityFields.has(key) || key === 'conditions' && spec.group !== 'functions' || key === 'condition' ||
          key === 'function' && spec.group !== 'functions' || key === 'test' && spec.group !== 'filters' ||
          Object.hasOwn(owners,key) && !owners[key].includes(type)) throw new TradeSyntax([...path,key]);
      if (!arrays.includes(key)) continue;
      const slot = spec.slots?.[key];
      if (!slot) throw new TradeSyntax([...path,key]);
      const value = data[key];
      const filters = key === 'filters' || filterGroups.includes(key);
      if (filters) node.arrayFilters = Array.isArray(value);
      const list = filters && object(value) ? [value] : value;
      if (!Array.isArray(list) || list.length > (slot.max ?? Infinity)) throw new TradeSyntax([...path,key]);
      node.slots[key] = list.map((child,i) => {
        const dest = Array.isArray(value) ? [...path,key,i] : [...path,key];
        if (!object(child) || Array.isArray(child)) throw new TradeSyntax(dest);
        const type = typeFor(node,key,child,dest);
        if (!slot.accepts.includes(type)) throw new TradeSyntax(dest);
        return parse(child,type,dest);
      });
      delete node.params[key];
    }
    if (isChoice(node) && !node.slots.choice) throw new TradeSyntax(path);
    return node;
  }
  function write(node: Block): Params {
    const out = structuredClone(node.params);
    for (const [key,children] of Object.entries(node.slots)) {
      const form = tradeFormat(node,key);
      if (form !== 'omit') out[key] = form === 'single' ? write(children[0]) : children.map(write);
    }
    return out;
  }
  return { read:data => parse(data,'table',[]), write };
}
