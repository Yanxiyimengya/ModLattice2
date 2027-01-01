import { read, record } from '../../../serialization/values';
import { object } from '../bedrock';
import type { TargetLike } from '../compatibility/target';
import { vanillaItems } from '../compatibility/vanilla';
import {legacyVariants,stackObservation,stackParts,type StackData,type StackRole} from '../compatibility/stackEvidence';
import {stockItem} from '../items/overrides';

// Older vanilla traders use names that predate the item registry. Resolve only
// for lookups. Keep the actual spelling and data value in the native document.
const aliases: Record<string,string> = {
  emptymap:'empty_map', reeds:'sugar_cane',
  emptyMap:'empty_map', map:'filled_map', fish:'cod', cooked_fish:'cooked_cod',
  stonebrick:'stone_bricks', muttonraw:'mutton', turtle_shell_piece:'turtle_scute', speckled_melon:'glistering_melon_slice',
  clownfish:'tropical_fish', horsearmorleather:'leather_horse_armor', nametag:'name_tag',
};
const wool = ['white','orange','magenta','light_blue','yellow','lime','pink','gray','light_gray','cyan','purple','blue',
  'brown','green','red','black'];
const variants:Record<string,string> = {
  'banner_pattern:7':'globe_banner_pattern', 'stonebrick:3':'chiseled_stone_bricks',
  'dye:0':'ink_sac', 'dye:4':'lapis_lazuli',
  ...Object.fromEntries(wool.map((color,i)=>['wool:'+i,color+'_wool'])),
};
export function itemKey(raw:string,target?:TargetLike,data?:StackData,role:StackRole='trade') {
  const {id,aux,key}=stackParts(raw,data);
  if (!id.startsWith('minecraft:')) return id;
  const observed=target?stackObservation(target,raw,role,data):undefined;
  const stock=target && aux===undefined ? stockItem(target,id) : undefined;
  if (stock) return stock.canonical || stock.name;
  const name=id.slice(10);
  const variant=key.replace(/^minecraft:/,'');
  const fallback=aux!==null && Object.hasOwn(variants,variant)?variants[variant]:
    (!legacyVariants.has(id) || aux===undefined) && Object.hasOwn(aliases,name)?aliases[name]:name;
  const result=observed?.flat ?? observed?.alias ?? 'minecraft:'+fallback;
  if (target && result!==id && !vanillaItems(target).has(result)) return id;
  return result;
}

export const components = ['minecraft:economy_trade_table','minecraft:trade_table'];
export function tradeReferences(data: unknown) {
  const entity = read(data,'minecraft:entity');
  if (!object(entity)) return [];
  const paths = new Set<string>();
  for (const set of [entity.components,...Object.values(record(entity.component_groups))]) {
    for (const key of components) {
      const value = read(set,key,'table');
      if (typeof value === 'string') paths.add(value);
    }
  }
  return [...paths];
}

export function isTradePath(value: unknown): value is string {
  return typeof value === 'string' && /^trading\/[\w.-]+(?:\/[\w.-]+)*\.json$/i.test(value) &&
    value.split('/').every(part => !part.startsWith('.') && !part.endsWith('.'));
}
