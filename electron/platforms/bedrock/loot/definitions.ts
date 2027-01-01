import { object, targetContext } from '../bedrock';
import { BlockTree, Registry, rows, type Location, type Block, type Definition, type Parameter, type Value } from '../../../composition/tree';
import { t, failure, type SimpleKey } from '../../../i18n';
import {observed,title} from '../discovery/native';
import {operationField,valid as validProperty} from '../discovery/properties';
import {fieldName} from '../discovery/fieldInfo';
import { isTablePath } from './references';

// All palette entries use the stable subset shared by the supported project targets.
// Palette names never enter a native file. The marker is kept verbatim, including minecraft:.
export const glyph = {
  pool: 'M3 7l9-4 9 4-9 4z M3 12l9 4 9-4 M3 17l9 4 9-4',
  item: 'M3.5 7.5 12 3l8.5 4.5v9L12 21l-8.5-4.5z M4 8l8 4 8-4 M12 12v9 M8 5l8.5 4.5',
  empty: 'M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0 M5.6 18.4 18.4 5.6',
  loot_table: 'M10 6H4v14h14v-6 M12 3h9v9 M10 14 21 3 M7 17h3',
  condition: 'M12 2 22 12 12 22 2 12z M8.5 12l2.5 2.5 4.5-5',
  function: 'M3 9h10 M5 20c5 0 3-17 8-17h2 M14 13l6 7 M20 13l-6 7',
  random_chance: 'M5 3h14l2 2v14l-2 2H5l-2-2V5z M7 7h.7 M12 12h.7 M16.5 17h.7',
  killed_by_player: 'M5 20v-2a5 5 0 0 1 5-5h2 M15 6.5a4 4 0 1 1-8 0 4 4 0 1 1 8 0 M13 18l3 3 6-7',
  killed_by_player_or_pets: 'M6 16l3-4a4 4 0 0 1 6 0l3 4q3 6-3 4l-3-1-3 1q-6 2-3-4z M4 8v2 M9 4v2 M15 4v2 M20 8v2',
  killed_by_entity: 'M4 8 2 3l6 2h8l6-2-2 5v9l-5 4H9l-5-4z M8 11h1 M15 11h1 M10 16h4',
  random_chance_with_looting: 'M4 20 20 4 M9 6a3 3 0 1 1-6 0 3 3 0 0 1 6 0 M21 18a3 3 0 1 1-6 0 3 3 0 0 1 6 0',
  match_tool: 'M3 4Q16 2 21 14l-2 1Q13 7 3 6z M13 8 3 19l2 2L15 10',
  set_count: 'M9 3 6 21 M18 3l-3 18 M3 9h18 M2 15h18',
  enchant_with_levels: 'M10 4l2 6 6 2-6 2-2 6-2-6-6-2 6-2z M18 2v6 M15 5h6 M19 16v5 M16.5 18.5h5',
  enchant_randomly: 'M3 20 16 7l3 3L6 23z M12 11l3 3 M6 2v6 M3 5h6 M18 15v6 M15 18h6 M19 2v2 M18 3h2',
  looting_enchant: 'M8 15 19 3h2v5L11 18 M4 12l9 9 M7 17l-4 4 M5 3v6 M2 6h6',
  furnace_smelt: 'M12 22C1 22 2 10 8 8q-1 4 2 5 5-4 2-11c12 8 10 20 0 20z',
  set_damage: 'M3 15a9 9 0 1 1 18 0v3H3z M12 15l5-6 M7 11l1 1 M12 8v1',
  set_name: 'M3 3h9l10 10-9 9L3 12z M9 8a1 1 0 1 1-2 0 1 1 0 1 1 2 0',
  set_data: 'M3 6h6m4 0h8 M3 12h11m4 0h3 M3 18h3m4 0h11 M9 4h4v4H9z M14 10h4v4h-4z M6 16h4v4H6z',
  native: 'M8 6l-6 6 6 6 M16 6l6 6-6 6 M14 3l-4 18',
};
const label = (id: string) => t(('loot.' + id) as SimpleKey);
const number = (key: string, initial: number, min = 0, max = 2147483647, step = 1): Parameter =>
  ({ key, get label() { return label(key); }, initial, control: 'number', min, max, step });
const range = (key: string, initial: Value, min = 0, max = 2147483647, step = 1): Parameter =>
  ({ key, get label() { return label(key); }, initial, control: 'range', min, max, step });
const field = (key: string, control: string, initial?: Value, title = key): Parameter =>
  ({ key, control, initial, get label() { return label(title); } });
const weight = number('weight', 1, 1);
const treasure = field('treasure', 'toggle', false);
const chance = number('chance', .5, 0, 1, .01);
const conditions: Record<string, Parameter[]> = {
  random_chance: [chance], killed_by_player: [], killed_by_player_or_pets: [],
  match_tool: [
    { ...field('item', 'item'), get label() { return label('tool'); }, optional:true },
    ...['count','durability','enchantments'].map(key => ({ key, optional:true, get label() { return label(key); },
      control:key === 'enchantments' ? 'enchantments' : 'toolRange' })),
  ],
  killed_by_entity: [field('entity_type', 'text')],
  random_chance_with_looting: [chance, number('looting_multiplier', .02, 0, 1, .01)],
};
const functions: Record<string, Parameter[]> = {
  set_count: [range('count', { min: 1, max: 3 })],
  enchant_with_levels: [range('levels', { min: 5, max: 15 }), treasure],
  enchant_randomly: [treasure], looting_enchant: [range('count', { min: 0, max: 1 })],
  furnace_smelt: [], set_damage: [range('damage', { min: .8, max: 1 }, 0, 1, .01)],
  set_name: [field('name', 'text')], set_data: [range('data', 0)],
};
const entries: Record<string, Parameter[]> = {
  item: [field('name', 'item', undefined, 'item'), weight],
  empty: [weight], loot_table: [field('name', 'table', undefined, 'table'), weight],
};
// Extra variants use the same registry and codec. The release inventory controls availability.
const parameter=(key:string,initial:Value,control='text'):Parameter=>({key,control,initial,get label(){return fieldName(key)}});
const numeric=(key:string,initial:number,min=0,max=1,step=.01):Parameter=>({
  ...parameter(key,initial,'number'),min,max,step
});
const entityType=parameter('entity_type','minecraft:chicken');
const extraConditions:Record<string,Parameter[]>={
  biome_has_tag:[parameter('tag','plains'),{...parameter('operator','==','comparison'),initial:undefined,optional:true}],
  bool_property:[parameter('domain','minecraft:has_flower'),parameter('value',true,'toggle')],
  entity_killed:[entityType],damaged_by_entity:[entityType],passenger_of_entity:[entityType],
  entity_properties:[parameter('entity','this'),parameter('properties',{on_fire:true},'record')],
  has_mark_variant:[numeric('value',0,-2147483648,2147483647,1)],has_variant:[numeric('value',0,0,2147483647,1)],is_baby:[],
  random_regional_difficulty_chance:[numeric('max_chance',.15)],
  random_difficulty_chance:[numeric('default_chance',.5),...['peaceful','easy','normal','hard'].map(k=>({...numeric(k,0),optional:true,initial:undefined}))],
};
const extraFunctions:Record<string,Parameter[]>={
  random_block_state:[parameter('block_state','cluster_count','stateName'),{...parameter('values',{min:0,max:3},'range'),min:0,max:3,step:1}],
  set_actor_id:[{...parameter('id','minecraft:chicken'),optional:true,initial:undefined}],
  set_book_contents:[parameter('author',''),parameter('title','Book'),parameter('pages',[''],'record')],
  set_lore:[parameter('lore',[''],'record')],random_dye:[],
  fill_container:[parameter('loot_table','loot_tables/chests/simple_dungeon.json','table')],
  enchant_random_gear:[chance],explosion_decay:[],set_data_from_color_index:[],
  random_aux_value:[{...parameter('values',{min:0,max:1},'range'),min:0,max:2147483647,step:1}],
  set_ominous_bottle_amplifier:[{...parameter('amplifier',{min:0,max:1},'range'),min:0,max:4,step:1}],
  set_potion:[parameter('id','healing')],exploration_map:[parameter('destination','monument')],
  set_armor_trim:[parameter('material','copper'),parameter('pattern','bolt')],
  specific_enchants:[parameter('enchants',[{id:'unbreaking',level:1}],'record')],
  set_stew_effect:[parameter('effects',[{id:0}],'record')],
  set_banner_details:[numeric('type',1,0,1,1),{...parameter('base_color','white'),initial:undefined,optional:true},
    {...parameter('patterns',[],'record'),initial:undefined,optional:true}],
};
Object.assign(conditions,extraConditions);Object.assign(functions,extraFunctions);
export function availableLoot(group:string,id:string,target:string){
  if(group==='conditions'&&Object.hasOwn(extraConditions,id))return observed('lootCondition',id,target);
  if(group==='functions'&&Object.hasOwn(extraFunctions,id)){
    // These functions have stable Creator documentation but do not occur in the
    // sampled vanilla loot files. Keep their authoring scoped to the audited release.
    return observed('lootFunction',id,target)||target==='1.26.70'&&['set_actor_id','set_book_contents','set_lore','fill_container','random_dye','random_block_state'].includes(id);
  }
  return true;
}
export const groups = { pools: { pool: [range('rolls', 1)] }, entries, conditions, functions };
export type Group = keyof typeof groups;
const tone = { pools: 'blue', entries: 'green', conditions: 'amber', functions: 'purple' };
const accepts = (group: Group) => ({ accepts: [...Object.keys(groups[group]), 'native.' + group] });
const conditional = { conditions: accepts('conditions') };
export const marker = { entries: 'type', functions: 'function', conditions: 'condition' } as const;
export const itemId = (id: unknown) => typeof id === 'string' && /^(?:[a-z0-9_.-]+:)?[a-z0-9_./-]+(?::\d+)?$/i.test(id);
// Tool predicates use range_min/range_max, unlike rolls and function parameters.
function toolRange(value: unknown) {
  const integer = (v: unknown):v is number => typeof v === 'number' && Number.isInteger(v) && v >= 0 && v <= 2147483647;
  if (!object(value)) return integer(value);
  const { range_min: min, range_max: max } = value;
  return (min !== undefined || max !== undefined) && (min === undefined || integer(min))
    && (max === undefined || integer(max)) && (min === undefined || max === undefined || min <= max);
}
export function valid(field: Parameter, value: Value | undefined) {
  if (value === undefined) return !!field.optional;
  if(field.control==='stateName')return value==='cluster_count';
  if(field.control==='comparison')return ['==','!=','equals','not'].includes(String(value));
  if(field.control==='record'){const s=operationField(field.key);return !!s&&validProperty(s,value)}
  if (field.control === 'toolRange') return toolRange(value);
  if (field.control === 'enchantments') return Array.isArray(value) && value.every(e => object(e) && !Array.isArray(e)
    && itemId(e.enchantment) && (e.levels === undefined || toolRange(e.levels)));
  if (field.control === 'item') return itemId(value);
  if (field.control === 'table') return isTablePath(value);
  if (field.control === 'text') return typeof value === 'string' && (field.key !== 'entity_type' || itemId(value));
  if (field.control === 'toggle') return typeof value === 'boolean';
  const test = (n: unknown) => typeof n === 'number' && Number.isFinite(n) && n >= field.min! && n <= field.max! &&
    (field.step !== 1 || Number.isInteger(n));
  return field.control === 'range' && object(value) && !Array.isArray(value) ? test(value.min) && test(value.max) && Number(value.min) <= Number(value.max) : test(value);
}
export function lootRegistry(target: string) {
  if (!targetContext(target).known) throw failure('loot.noTarget');
  const registry = new Registry({ type: 'table', group: '', get label() { return label('table'); }, icon: glyph.pool, tone: 'blue',
    hidden: true, slots: { pools: accepts('pools') } });
  for (const group of Object.keys(groups) as Group[]) {
    registry.register({ type: 'native.' + group, get label() { return label('unknown'); }, group, icon: glyph.native, tone: 'muted', hidden: true });
    for (const [type, base] of Object.entries(groups[group])) {
      // Observed on the current release only. Keep trade functions and older file profiles unchanged.
      const params = target!=='1.26.70'||group!=='functions'?base:
        type==='set_count'||type==='set_damage'?[...base,{key:'add',control:'toggle',optional:true,get label(){return label('addToExisting')}}]:
        type==='looting_enchant'?[...base,{key:'limit',control:'number',min:0,max:2147483647,step:1,optional:true,get label(){return label('lootLimit')}}]:base;
      const extended=Object.hasOwn(extraConditions,type)||Object.hasOwn(extraFunctions,type);
      const slots: Definition['slots'] = type === 'pool' ? { ...conditional, entries: {
        ...accepts('entries'), get emptyLabel() { return label('emptyPool'); }, get splitLabel() { return label('splitPool'); },
      } }
        : type === 'item' ? { ...conditional, functions: accepts('functions'), pools: accepts('pools') }
        : group === 'conditions' ? {} : conditional;
      const fallback = group === 'conditions' ? glyph.condition : glyph.function;
      registry.register({
        type, group, hidden:!availableLoot(group,type,target), get label() { return extended?title(group==='conditions'?'lootCondition':'lootFunction',type):label(type); }, tone: type === 'empty' ? 'muted' : tone[group],
        icon: glyph[type as keyof typeof glyph] ?? fallback, slots, parameters: params,
        shape: group === 'conditions' ? 'predicate' : 'stack',
        validate(block) {
          const issues: string[] = [];
          for (const field of params) {
            const value = block.params[field.key];
            if (value === undefined && (field.key === 'weight' || field.key === 'treasure' ||
                (type === 'pool' && !block.slots.entries?.length))) continue;
            if (!valid(field, value)) issues.push(field.key);
          }
          return issues;
        },
      });
    }
  }
  return registry;
}
export function missingParameter(registry: Registry, block: Block, key: string) {
  const param = registry.get(block.type).parameters?.find(p => p.key === key);
  if (param && !param.optional && (block.params[key] === undefined ||
      (!block.params[key] && ['table','item'].includes(param.control)))) return param.label;
}

export function makeBlock(registry: Registry, type: string, name?: string) {
  const block = registry.create(type);
  const group = registry.get(type).group as Group;
  if (group === 'pools') block.slots.entries = [];
  else block.params = { [marker[group]]: type, ...block.params };
  if (name !== undefined) block.params.name = name;
  return block;
}

export function weightShare(pool: Block, entry: Block) {
  const children = pool.slots.entries;
  if (!children?.length || !children.includes(entry) || pool.params.tiers || children.some(b =>
    b.type.startsWith('native.') || b.params.quality !== undefined ||
    !valid(weight, b.params.weight === undefined ? 1 : b.params.weight))) return;
  const sum = children.reduce((s, e) => s + Number(e.params.weight ?? 1), 0);
  return Number(entry.params.weight ?? 1) / sum;
}

export function lootPlacement(block:Block,to:Location,tree:Block){
  if(to.slot!=='functions')return true;
  const key=String(rows(tree).get(to.parent)?.block.params.name??'').replace(/^minecraft:/,'').replace(/:[0-9]+$/,'');
  switch(block.type){
    case 'random_block_state':return ['minecraft:sea_pickle','sea_pickle'].includes(String(rows(tree).get(to.parent)?.block.params.name));
    case 'set_actor_id':return /(^|_)spawn_egg$/.test(key);
    case 'set_book_contents':return key==='written_book';
    case 'set_banner_details':return key==='banner';
    case 'random_dye':return /^leather_(helmet|chestplate|leggings|boots|horse_armor)$/.test(key);
    case 'set_stew_effect':return key==='suspicious_stew';
    case 'set_ominous_bottle_amplifier':return key==='ominous_bottle';
    case 'exploration_map':return key==='map'||key==='empty_map'||key==='filled_map';
    case 'fill_container':return ['chest','trapped_chest','barrel','hopper','dropper','dispenser'].includes(key)||key.endsWith('shulker_box');
    case 'set_armor_trim':return /_(helmet|chestplate|leggings|boots)$/.test(key);
    default:return true;
  }
}
export const lootTree = (registry: Registry, root: Block) => new BlockTree(registry, { root: 'table',allow:lootPlacement }, root, 0);
