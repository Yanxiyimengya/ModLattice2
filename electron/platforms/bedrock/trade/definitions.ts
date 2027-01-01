import { object } from '../bedrock';
import { context, targetContext, versionNumber, type TargetLike } from '../compatibility/target';
import { ruleFor } from '../compatibility/bedrock';
import { Registry, type Block, type Parameter, type Slot, type Value } from '../../../composition/tree';
import { failure, t, type SimpleKey } from '../../../i18n';
import { glyph, groups, valid } from '../loot/definitions';

const label = (key: string) => t(('trade.' + key) as SimpleKey);
const field = (key: string, control: string, initial?: Value, optional = false): Parameter =>
  ({ key, control, initial, optional, get label() { return label(key); } });
const number = (key: string, initial: number, min = 0, max = 2147483647, step = 1): Parameter =>
  ({ ...field(key,'number',initial), min, max, step });
const range = (key: string, initial: Value, min = 0, max = 2147483647): Parameter =>
  ({ ...number(key,1,min,max), control:'range', initial });
const text = (key: string, initial: string) => field(key,'text',initial);
const list = (key: string, initial: Value[]) => field(key,'list',initial);
const optional = (p: Parameter) => ({ ...p, optional:true });
const values = range('values',{ min:0, max:5 });
const functions: Record<string, Parameter[]> = {
  enchant_book_for_trading: [number('base_cost',2), number('base_random_cost',5), number('per_level_random_cost',10), number('per_level_cost',3)],
  enchant_with_levels: groups.functions.enchant_with_levels,
  enchant_randomly: groups.functions.enchant_randomly,
  enchant_random_gear: [number('chance',.25,0,1,.01)],
  specific_enchants: [list('enchants',[{ id:'unbreaking', level:2 }])],
  random_dye: [], random_aux_value: [values], random_block_state: [text('block_state','color'),values],
  set_potion: [text('id','nightvision')], exploration_map: [text('destination','monument')], trader_material_type: [],
  set_name: groups.functions.set_name, set_lore: [list('lore',['Treasure'])],
  set_damage: groups.functions.set_damage, set_data: groups.functions.set_data, set_count: groups.functions.set_count,
  set_actor_id: [field('id','text',undefined,true)], set_data_from_color_index: [],
  set_book_contents: [text('author',''),text('title','Book'),list('pages',[''])],
  set_banner_details: [field('type','scalar',0),optional(text('base_color','white')),optional(list('patterns',[]))],
  set_stew_effect: [list('effects',[{ id:0 }])],
  set_ominous_bottle_amplifier: [range('amplifier',{ min:0, max:3 },0,4)],
  set_armor_trim: [text('material','netherite'),text('pattern','wayfinder')],
  fill_container: [field('loot_table','table','loot_tables/chests/simple_dungeon.json')],
};
export const onlyLoot = new Set(['looting_enchant','furnace_smelt','explosion_decay']);
export const functionNames = (target: number) => Object.keys(functions).filter(name =>
  target >= versionNumber(ruleFor('trade.' + name)?.game));
export const filterGroups = ['all_of','any_of','none_of','AND','OR','NOT','any','all'];
export const filterOptions: Record<string, string[]> = {
  subject:['self','other','player','target','parent','block','damager'],
  operator:['=','==','equals','!=','<>','not','<','<=','>','>='],
};
const tests: Record<string, Value> = {
  in_overworld:true, is_mark_variant:0, is_variant:0, is_biome:'plain', has_tag:'merchant', is_family:'villager', is_daytime:true,
};
export const isItem = (b: Block) => b.type === 'want' || b.type === 'give';
export const isChoice = (b: Block) => b.type === 'wantChoice' || b.type === 'giveChoice';
const isScalar = (v: unknown) => typeof v === 'string' || typeof v === 'boolean' || Number.isFinite(v);
export function validField(p: Parameter, value?: Value) {
  if (value === undefined) return p.optional || p.key === 'treasure';
  if (Object.hasOwn(filterOptions,p.key)) return typeof value === 'string' && filterOptions[p.key].includes(value);
  if (p.control === 'scalar') return isScalar(value);
  if (p.control === 'list') {
    if (!Array.isArray(value)) return false;
    switch (p.key) {
      case 'enchants': return value.length > 0 && value.every(v => typeof v === 'string' ? !!v :
        object(v) && !Array.isArray(v) && typeof v.id === 'string' && !!v.id && (v.level === undefined || Number.isInteger(v.level) && Number(v.level) > 0));
      case 'lore': return value.every(v => typeof v === 'string');
      case 'pages': return value.every(v => typeof v === 'string' || object(v) && !Array.isArray(v) && Array.isArray(v.rawtext));
      case 'patterns': return value.length <= 6 && value.every(v => object(v) && !Array.isArray(v) && v.pattern && v.color !== undefined);
      case 'effects': return value.length > 0 && value.every(v => object(v) && !Array.isArray(v) && v.id !== undefined);
    }
  }
  if (p.control === 'item') return typeof value === 'string' && /^(?:[\w.-]+:)?[\w./-]+(?::\d+)?$/.test(value)
    && !value.includes('..') && !value.includes('//');
  if (p.control === 'text' && !['author','title','name'].includes(p.key)) return typeof value === 'string' && !!value.trim();
  return valid(p,value);
}

const exchange = 'M3 8h17l-5-5 M21 16H4l5 5';
const choice = 'M3 5h4l10 14h4m-4-4 4 4-4 3 M3 19h4l3-4m4-6 3-4h4m-4-3 4 3-4 4';
export function tradeRegistry(target: TargetLike) {
  if (!targetContext(target).known) throw failure('loot.noTarget');
  const registry = new Registry();
  const slot = (accepts: string[], prompt?: string): Slot =>
    ({ accepts, get emptyLabel() { return prompt && label(prompt); } });
  function register(type: string, group: string, icon: string, tone: string, parameters: Parameter[],
    slots: Record<string, Slot> = {}, hidden = false) {
    registry.register({
      type, group, icon, tone, parameters, slots, hidden,
      get label() { return hidden ? t('loot.unknown') : label(type); },
      shape:group === 'filters' && !filterGroups.includes(type) ? 'predicate' : 'stack',
      validate: b => parameters.filter(p => !validField(p,b.params[p.key])).map(p => p.key),
    });
  }
  register('table','structure',exchange,'blue',[],{ tiers:slot(['tier']) },true);
  register('tier','structure',glyph.pool,'blue',[optional(number('total_exp_required',0))],{
    groups:{ accepts:['group'], exclusive:'offers' }, trades:{ accepts:['trade'], exclusive:'offers' },
  });
  register('group','structure',glyph.random_chance,'purple',[optional(number('num_to_select',1,1))],{
    trades:slot(['trade'],'emptyGroup'),
  });
  register('trade','structure',exchange,'green',[
    optional(number('max_uses',12,1)),optional(number('trader_exp',1)),field('reward_exp','toggle',true,true),
  ],{
    wants:{ ...slot(['want','wantChoice'],'emptyWants'), max:2 },
    gives:{ ...slot(['give','giveChoice'],'emptyGives'), max:1 },
  });
  const filters = slot([...filterGroups,...Object.keys(tests),'test']);
  const supported = functionNames(versionNumber(context(target).version));
  for (const type of ['want','give']) {
    const tone = type === 'want' ? 'amber' : 'blue';
    register(type,'items',glyph.item,tone,[
      field('item','item',type === 'want' ? 'minecraft:emerald' : 'minecraft:bread'),
      optional(range('quantity',1,1)), optional(number('price_multiplier',.05,0,2147483647,.01)),
    ],{ filters, functions:slot([...supported,'native.function']) });
    register(type + 'Choice','items',choice,tone,[],{ choice:slot([type],type === 'want' ? 'emptyWants' : 'emptyGives') });
  }
  for (const group of filterGroups) register(group,'filters',glyph.condition,'amber',[],
    { [group]:slot(filters.accepts,'emptyFilters') }, !group.endsWith('_of'));
  for (const [type,initial] of Object.entries({ ...tests, test:true })) {
    const params = [optional(text('subject','self')),optional(text('operator','=')),field('value','scalar',initial,true),
      field('domain','scalar',undefined,true)];
    if (type === 'test') params.unshift(text('test','in_overworld'));
    register(type,'filters',glyph.condition,'amber',params);
  }
  for (const type of supported) register(type,'functions',Object.hasOwn(glyph,type) ? glyph[type as keyof typeof glyph] : glyph.function,
    'purple',functions[type]);
  register('native.function','functions',glyph.native,'muted',[],{},true);
  return registry;
}

export function makeTradeBlock(registry: Registry, type: string, id?: string) {
  const b = registry.create(type);
  if (isItem(b) && id) b.params.item = id;
  if (type === 'trade') { b.slots.wants = []; b.slots.gives = []; }
  if (type === 'group') b.slots.trades = [];
  if (isChoice(b)) b.slots.choice = [];
  if (filterGroups.includes(type)) b.slots[type] = [];
  else if (registry.get(type).group === 'filters' && type !== 'test') b.params.test = type;
  if (registry.get(type).group === 'functions') b.params.function = type;
  return b;
}
