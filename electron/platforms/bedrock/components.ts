import {miningTicks} from './blocks/mining';
import {machineKey,machineProblem,newMachine,storageKey,storageDefault,storageMinimum} from '../../application/blockComponents';
import { t, display, msg, type SimpleKey, type Message } from '../../i18n';
import { dedicated, itemLabel, itemNames, itemShapes, seed } from './items/catalog';
import { itemFindings } from './items/diagnostics';
import { getComponentDescription } from './language/mct/minecraft/ComponentDescriptions';
import { object } from './bedrock';
import { context, versions, type TargetLike } from './compatibility/target';
import { capability, componentDecision, ruleFor } from './compatibility/bedrock';

export type Subject = 'item' | 'block' | 'entity';
export type Scalar = boolean | number | string;
export interface Field {
  path?: string; feature?:string; label: Label; initial: Scalar; min?: number; max?: number; step?: number; options?: string[];
  vector?: [number,number,number]; color?: boolean;
}
export interface Rule {
  kind: Subject; key: string; label: string; aliases?:string; help?:string; labelKey: Label; group: Label; since: string; fields: Field[];
}
type Label = Extract<SimpleKey, `components.${string}` | `mob.${string}`>;
const rules: Rule[] = [];
function define(kind: Subject, name: string, labelKey: Label, group: Label, fields: Field[]) {
  const since = ruleFor(kind+'.'+name)?.format ?? versions.at(-1)!;
  rules.push({ kind, key: 'minecraft:' + name, get label() { return t(labelKey); }, labelKey, group, fields, since });
}
const categories:Partial<Record<Label,string>> = {
  'components.inventory':'max_stack_size allow_off_hand stacked_by_data should_despawn',
  'components.appearance':'hand_equipped glint rarity dyeable hover_text_color',
  'components.combat':'damage durability',
  'components.equipment':'wearable enchantable repairable digger durability_sensor damage_absorption fire_resistant',
  'components.ranged':'shooter throwable projectile',
  'components.storage':'storage_item storage_weight_limit storage_weight_modifier bundle_interaction',
  'components.advanced':'custom_components tags kinetic_weapon piercing_weapon swing_duration swing_sounds',
};
for (const name of itemNames) {
  if (dedicated.has(name)) continue;
  const group=Object.entries(categories).find(([,names])=>names.split(' ').includes(name))?.[0] as Label|undefined;
  define('item',name,itemLabel(name),group ?? 'components.usage',[]);
}
rules.push({kind:'block',key:storageKey,labelKey:'components.blockStorage',group:'components.storage',since:storageMinimum,
  aliases:'inventory container 容器 箱子 数据存储 block entity',get label(){return t('components.blockStorage')},fields:[
    {path:'rows',label:'components.storageRows',initial:storageDefault.rows,min:1,max:6},
    {path:'open',label:'components.storageOpen',initial:storageDefault.open}
  ]});
const machine=newMachine();
rules.push({kind:'block',key:machineKey,labelKey:'components.machine',group:'components.storage',since:storageMinimum,
  aliases:'machine process energy recipes tick 加工 机器 能量 进度 配方',get label(){return t('components.machine')},fields:[
    {path:'interval',label:'components.interval',initial:machine.interval,min:1,max:1200},
    {path:'capacity',label:'components.capacity',initial:machine.capacity,min:1,max:100000000},
    {path:'generation',label:'components.generation',initial:machine.generation,min:0,max:100000000},
    {path:'open',label:'components.storageOpen',initial:machine.open}
  ]});
define('block','redstone_consumer','components.discovery.redstone_consumer','components.physics',[
  {path:'min_power',label:'components.discovery.min_power',initial:0,min:0,max:15},
]);
define('block','redstone_producer','components.discovery.redstone_producer','components.physics',[
  {path:'power',label:'components.discovery.power',initial:0,min:0,max:15},
  {path:'transform_relative',label:'components.discovery.transform_relative',initial:true},
]);
define('block','connection_rule','components.discovery.connection_rule','components.physics',[
  {path:'accepts_connections_from',label:'components.discovery.accepts_connections_from',initial:'all',options:['none','only_fences','all']},
]);
define('block','support','components.discovery.support','components.physics',[
  {path:'shape',label:'components.discovery.supportShape',initial:'fence',options:['fence','stair']},
]);
define('block','chest_obstruction','components.discovery.chest','components.physics',[
  {path:'obstruction_rule',label:'components.discovery.obstruction',initial:'shape',options:['shape','always','never']},
]);
define('block', 'light_emission', 'components.emission', 'components.lighting', [{ label: 'components.brightness', initial: 12, min: 0, max: 15 }]);
define('block', 'light_dampening', 'components.dampening', 'components.lighting', [{ label: 'components.reduction', initial: 0, min: 0, max: 15 }]);
define('block', 'friction', 'components.friction', 'components.physics', [{ label: 'components.coefficient', initial: .4, min: 0, max: .9, step: .01 }]);
define('block', 'destructible_by_mining', 'components.mining', 'components.physics', [{ path: 'seconds_to_destroy', label: 'components.breakTime', initial: 2, min: 0, step: .1 }]);
define('block', 'destructible_by_explosion', 'components.explosion', 'components.physics', [
  { path: 'explosion_resistance', label: 'components.resistance', initial: 3, min: 0, step: .1 }]);
for (const key of ['collision_box','selection_box']) define('block', key,
  key === 'collision_box' ? 'components.collision' : 'components.selectionBox', 'components.physics', [
    { path: 'origin', label: 'components.boxOrigin', initial: 0, vector: [-8,0,-8], min: -8, max: 16, step: .1 },
    { path: 'size', label: 'components.boxSize', initial: 16, vector: [16,16,16], min: 0, max: 16, step: .1 },
  ]);
define('block', 'transformation', 'components.transform', 'components.appearance', [
  { path: 'rotation', label: 'components.rotation', initial: 0, vector: [0,0,0], step: 90 },
  { path: 'translation', label: 'components.offset', initial: 0, vector: [0,0,0], step: .01 },
  { path: 'scale', label: 'components.scale', initial: 1, vector: [1,1,1], step: .01 },
]);
define('block', 'map_color', 'components.mapColor', 'components.appearance', [
  { label: 'components.mapColor', initial: '#808080', color: true }]);
define('block', 'flammable', 'components.fire', 'components.physics', [
  { path: 'catch_chance_modifier', label: 'components.ignite', initial: 5, min: 0 },
  { path: 'destroy_chance_modifier', label: 'components.burn', initial: 20, min: 0 }]);
define('block', 'movable', 'components.piston', 'components.physics', [
  { path: 'movement_type', label: 'components.movementType', initial: 'push_pull', options: ['push_pull','push','popped','immovable'] },
  { path: 'sticky', label: 'components.sticky', initial: 'none', options: ['none','same'] },
]);
define('entity', 'health', 'components.health', 'components.stats', [{ path: 'value', label: 'components.currentHealth', initial: 20, min: 1 }, { path: 'max', label: 'components.maxHealth', initial: 20, min: 1 }]);
define('entity', 'movement', 'components.movement', 'components.stats', [{ path: 'value', label: 'components.speed', initial: .25, min: 0, step: .01 }]);
define('entity', 'collision_box', 'components.collision', 'components.physics', [{ path: 'width', label: 'components.width', initial: .6, min: .01, step: .01 }, { path: 'height', label: 'components.height', initial: 1.8, min: .01, step: .01 }]);
export const components: readonly Rule[] = rules;
export const presets: { kind: Subject; label: Label; names: string[] }[] = [
  { kind: 'item', label: 'components.melee', names: ['hand_equipped','damage','durability'] },
  { kind: 'item', label: 'components.rare', names: ['rarity','glint'] },
  { kind: 'block', label: 'components.lamp', names: ['light_emission','light_dampening'] },
  { kind: 'entity', label: 'components.mob', names: ['health','movement','collision_box'] },
];
export function componentFields(rule:Rule,format:string) {
  if(rule.key==='minecraft:destructible_by_mining'&&miningTicks(format))
    return [{...rule.fields[0],path:'base_time_to_destroy',label:'components.breakTicks' as const,initial:40,min:-1,step:1}];
  return rule.fields;
}
export function fieldsFor(rule:Rule,target:TargetLike,format:string) {
  return componentFields(rule,format).filter(f=>!f.feature || capability(context(target,format),f.feature).allowed);
}
export function initial(rule: Rule,target:TargetLike=versions[0],format=context(target).version) {
  if(rule.key===machineKey)return newMachine();
  if (rule.kind==='item') {
    const shape=itemShapes(context(target,format)).get(rule.key);
    if (shape && !blocked(rule,target,format)) return seed(rule.key,shape);
    return undefined;
  }
  const fields = fieldsFor(rule,target,format);
  return fields[0].path ? Object.fromEntries(fields.map(f => [f.path!, f.vector ?? f.initial])) : fields[0].initial;
}
function blocked(rule: Rule, target: TargetLike, format: string) {
  if(rule.key===storageKey||rule.key===machineKey)return '';
  const result = componentDecision(target,format,rule.kind,rule.key);
  if (rule.kind==='item' && (result.status==='deprecated' || !itemShapes(context(target,format)).has(rule.key)))
    return result.reason ?? msg('components.unverified');
  return result.allowed ? '' : result.reason!;
}
export function unavailable(rule: Rule, target: TargetLike, format: string) {
  return display(blocked(rule, target, format));
}
export function fieldKey(field: Field, component: unknown) {
  return field.path ?? (object(component) && Object.hasOwn(component, 'value') ? 'value' : '');
}
export function fieldValue(field: Field, component: unknown) {
  const key = fieldKey(field, component);
  return key ? object(component) ? component[key] : undefined : component;
}
function fieldHint(field: Field, rule: Rule) {
  const range = field.min === undefined ? '' : field.max === undefined ? '≥ ' + field.min : field.min + '–' + field.max;
  const name = msg(field.label);
  const value = typeof field.initial === 'number' && !field.step
    ? msg('components.summary', { name: range, reason: msg('components.integer') }) : range;
  if(rule.key===storageKey||rule.key===machineKey)return value?msg('components.summary',{name,reason:value}):name;
  return msg('components.summary', {
    name: value ? msg('components.summary', { name, reason: value }) : name,
    reason: msg('components.since', { version: rule.since }),
  });
}
export function hint(field: Field, rule: Rule) { return display(fieldHint(field, rule)); }
export function validField(field: Field, value: unknown) {
  if (field.vector) return Array.isArray(value) && value.length === 3 && value.every(n => Number.isFinite(n)
    && n >= (field.min ?? -Infinity) && n <= (field.max ?? Infinity) && (field.path !== 'rotation' || n % 90 === 0));
  if (field.color) return typeof value === 'string' && /^#[0-9a-f]{6}$/i.test(value);
  if (typeof value !== typeof field.initial) return false;
  if (typeof value === 'number') return Number.isFinite(value) && (!!field.step || Number.isInteger(value))
    && value >= (field.min ?? -Infinity) && value <= (field.max ?? Infinity);
  return !field.options || field.options.includes(String(value));
}
export function componentIssues(kind: Subject, data: Record<string,unknown>, target: TargetLike, format: string) {
  if (kind==='item') return itemFindings(data,context(target,format)).filter(i=>i.level==='error').map(i=>i.message);
  const result: Message[] = [];
  for (const rule of components) {
    if (rule.kind !== kind || !Object.hasOwn(data, rule.key)) continue;
    const reason = blocked(rule, target, format);
    if (reason) result.push(msg('components.summary', { name: msg(rule.labelKey), reason }));
    const component = data[rule.key];
    if(rule.key===machineKey){
      const issue=machineProblem(component);
      if(Object.hasOwn(data,storageKey))result.push(msg('components.machineConflict'));
      if(issue)result.push(msg('components.summary',{name:issue,reason:msg('components.recipeProblem')}));
      continue;
    }
    if (kind === 'block' && typeof component === 'boolean' && booleanVariant(rule)) continue;
    if (kind === 'block' && rule.key === 'minecraft:map_color' && Array.isArray(component)) continue;
    for (const field of componentFields(rule,format)) {
      const value = fieldValue(field, component);
      if (field.feature && value!==undefined) {
        const gate = capability(context(target,format),field.feature);
        if (!gate.allowed) result.push(gate.reason!);
      }
      // Native object variants and expressions outside the editable subset remain source-owned.
      if (!object(value) && value !== undefined && !validField(field, value)) result.push(fieldHint(field, rule));
    }
    if (kind === 'entity' && rule.key === 'minecraft:health' && object(component) &&
        typeof component.value === 'number' && typeof component.max === 'number' && component.value > component.max) result.push(msg('components.healthLimit'));
  }
  return result;
}
const descriptions: Record<string, string> = {
  get chest_obstruction(){return t('components.discovery.chestHelp');},
  get redstone_producer(){return t('components.discovery.producerHelp');},
  get redstone_consumer(){return t('components.discovery.consumerHelp');},
  get connection_rule(){return t('components.discovery.connectionHelp');},
  get support(){return t('components.discovery.supportHelp');},
  get max_stack_size() { return t('components.stackHelp'); },
  get hand_equipped() { return t('components.handHelp'); },
  get glint() { return t('components.glintHelp'); },
  get allow_off_hand() { return t('components.offHandHelp'); },
  get rarity() { return t('components.rarityHelp'); },
  get damage() { return t('components.damageHelp'); },
  get durability() { return t('components.durabilityHelp'); },
  get fuel() { return t('components.fuelHelp'); },
  get light_emission() { return t('components.emissionHelp'); },
  get light_dampening() { return t('components.dampeningHelp'); },
  get friction() { return t('components.frictionHelp'); },
  get destructible_by_mining() { return t('components.miningHelp'); },
  get health() { return t('components.healthHelp'); },
  get movement() { return t('components.movementHelp'); },
  get collision_box() { return t('components.collisionHelp'); },
};
export const booleanVariant = (rule: Rule) => rule.kind === 'block' &&
  ['collision_box','selection_box','destructible_by_mining','destructible_by_explosion','flammable'].includes(rule.key.slice(10));
export const describe = (rule: Rule) => rule.help ?? (rule.kind === 'block' && rule.key === 'minecraft:collision_box'
  ? t('blocks.collisionHelp') : descriptions[rule.key.slice(10)] ?? getComponentDescription(rule.key) ?? rule.label);
export function docsURL(rule: Rule) {
  const name = rule.key.slice('minecraft:'.length);
  const relative = rule.kind === 'item' ? 'itemreference/examples/itemcomponents/minecraft_' + name
    : rule.kind === 'block' ? 'blockreference/examples/blockcomponents/minecraftblock_' + name
    : name.startsWith('behavior.') ? 'entityreference/examples/entitygoals/minecraftbehavior_' + name.slice(9)
    : 'entityreference/examples/entitycomponents/minecraftcomponent_' + name;
  return 'https://learn.microsoft.com/en-us/minecraft/creator/reference/content/' + relative + '?view=minecraft-bedrock-stable';
}
