import { read } from '../../../serialization/values';
import type { SimpleKey } from '../../../i18n';
import data from './schema.json';
import { capability, componentId, ruleFor } from '../compatibility/bedrock';
import { context, release, versionNumber, type Context, type TargetLike } from '../compatibility/target';
import { getComponentDescription } from '../language/mct/minecraft/ComponentDescriptions';
import { itemReference, type Path } from './references';

// JSON Schema subset emitted by scripts/item-schema.mjs. No live schema requests or executable expressions.
export interface Shape {
  type?: 'object'|'array'|'number'|'integer'|'boolean'|'string';
  properties?: Record<string,Shape>;
  required?: string[];
  additionalProperties?: Shape;
  propertyNames?: Shape;
  deprecated?: boolean;
  items?: Shape;
  anyOf?: Shape[];
  enum?: string[];
  examples?: string[];
  pattern?: string;
  default?: unknown;
  minimum?: number;
  maximum?: number;
  minLength?: number;
  maxLength?: number;
  minItems?: number;
  maxItems?: number;
  description?: string;
  'x-reference'?: ReturnType<typeof itemReference>;
  'x-reviewed'?: string[];
}
type Raw = Shape & {enumSet?:number};
interface Profile { format:string; tag:string; file:string; fields:Record<string,number> }
const profiles = data.profiles as Profile[];
export const itemNames = Object.keys(profiles.at(-1)!.fields);
export const dedicated = new Set(['icon','display_name']);
type Label = Extract<SimpleKey, `components.${string}`>;
const aliases:Record<string,Label> = {
  max_stack_size:'components.maxStack', hand_equipped:'components.handEquipped', allow_off_hand:'components.offHand',
};
export const itemLabel = (name:string):Label => aliases[name] ?? ('components.'+name as Label);
const cache = new Map<string,Map<string,Shape>>();
const source = (ctx:Context) => release(ctx.version) && [...profiles].reverse().find(p=>
  versionNumber(p.format)<=Math.min(versionNumber(ctx.version),versionNumber(ctx.format)));

// Learn documents these defaults independently of the release metadata.
// Only apply to existing fields. Do not copy new fields into older formats.
const defaults:Record<string,unknown>={
  'wearable.protection':0,'wearable.hides_player_location':false,'durability.damage_chance':{min:100,max:100},
  'food.nutrition':0,'food.can_always_eat':false,'food.saturation_modifier':0.6,
  'shooter.ammunition':[],'shooter.charge_on_draw':false,'shooter.max_draw_duration':0,
  'shooter.scale_power_by_draw_duration':false,'shooter.ammunition.0.search_inventory':false,
  'shooter.ammunition.0.use_in_creative':false,'shooter.ammunition.0.use_offhand':false,
  'digger.destroy_speeds':[],'digger.use_efficiency':false,'repairable.repair_items':[],
};
// Only these reviewed deltas supplement the projection.
function compile(raw:Raw,ctx:Context,name:string,path:Path=[],reviewed=new Set<string>()):Shape {
  const {enumSet,...value} = raw;
  if (enumSet!==undefined) value.enum=data.sets[enumSet];
  const next = (v:Shape,...keys:Path) => compile(v,ctx,name,[...path,...keys],reviewed);
  if (raw.anyOf) value.anyOf=raw.anyOf.map(v=>next(v));
  if (raw.items) value.items=next(raw.items,0);
  if (raw.additionalProperties) value.additionalProperties=next(raw.additionalProperties,'*');
  if (raw.properties) {
    value.properties={};
    for (const [field,shape] of Object.entries(raw.properties)) {
      const feature='item.'+name+'.'+[...path,field].join('.');
      if (ruleFor(feature)) {
        reviewed.add(feature.slice(5));
        if (!capability(ctx,feature).allowed) continue;
      }
      value.properties[field]=next(shape,field);
    }
  }
  const field = [name,...path].join('.');
  // The bundled 1.21 profile predates these reviewed 1.26 fields. Gate both the target and file format.
  if (value.properties && field==='block_placer' && capability(ctx,'item.block_placer.aligned_placement').allowed) {
    value.properties.aligned_placement={type:'boolean',default:false};
    reviewed.add(field+'.aligned_placement');
  }
  if (value.properties && field==='use_modifiers' && capability(ctx,'item.use_modifiers.start_using').allowed) {
    value.properties.start_using={type:'string',enum:['if_first','always'],default:'if_first'};
    reviewed.add(field+'.start_using');
  }
  const reference=itemReference('minecraft:'+name,path);
  if (reference && value.type==='string') value['x-reference']=reference;
  const before={...value};
  if (Object.hasOwn(defaults,field)) value.default ??= defaults[field];
  // The item default (absent component) differs from the wrapper's generated value.
  if ((field==='max_stack_size' && raw.type!=='object') || field==='max_stack_size.value') value.default=64;
  if (field==='wearable.slot') value.enum=value.enum?.filter(v=>v!=='slot.armor.body');
  if (field==='enchantable.slot') {
    // Earlier documents specify a free string. Offer the documented subset without rejecting other names.
    if (!value.enum) value.examples=['sword','bow','pickaxe','armor_head','armor_torso','armor_legs','armor_feet'];
    else if (versionNumber(ctx.format)<versionNumber('1.21.130')) value.enum=value.enum.filter(v=>v!=='melee_spear');
  }
  if (field==='durability.damage_chance.min' || field==='durability.damage_chance.max') {
    value.minimum=0; value.maximum=100;
  }
  if (field==='cooldown.duration') value.minimum=0;
  if ((field==='rarity' && raw.type==='string') || field==='rarity.value') {
    value.enum=['common','uncommon','rare','epic'];
    value.default='common';
  }
  if (field==='dyeable.default_color.0') { value.minimum=0; value.maximum=255; }
  // User-authored sound events can come from RP sound_definitions.json.
  if (field==='use_modifiers.start_sound' || (name==='swing_sounds' && path.length===1 &&
      Math.min(versionNumber(ctx.version),versionNumber(ctx.format))>=versionNumber('1.26.50'))) { value.examples=value.enum; delete value.enum; }
  // Legacy literal names/icons remain editable via the existing dedicated fields.
  if (field==='display_name' && !raw.anyOf) {
    reviewed.add(field);
    return {anyOf:[value,{type:'string'}]};
  }
  if (field==='icon' && raw.type==='object' && !value.properties?.texture)
    value.properties={...value.properties,texture:{type:'string','x-reference':'icon'}};
  if ((Object.keys(value) as (keyof Shape)[]).some(k=>value[k]!==before[k])) reviewed.add(field);
  return value;
}
export function itemShapes(ctx:Context):ReadonlyMap<string,Shape> {
  const profile=source(ctx);
  if (!profile || ctx.platform && ctx.platform!=='bedrock') return new Map();
  const id=JSON.stringify([ctx.version,ctx.format,ctx.experiments]);
  let result=cache.get(id);
  if (!result) {
    result=new Map();
    for (const [name,index] of Object.entries(profile.fields)) {
      const key='minecraft:'+name;
      const reviewed=new Set<string>();
      const shape=compile(data.shapes[index] as Raw,ctx,name,[],reviewed);
      if (reviewed.size) shape['x-reviewed']=[...reviewed];
      shape.description=(getComponentDescription(key) ?? key)+' · '+profile.tag+' / '+profile.format;
      result.set(key,shape);
    }
    if (cache.size>=24) cache.delete(cache.keys().next().value!);
    cache.set(id,result);
  }
  return result;
}

// Enumerable read-only tool surface. UI, language server and write validation use the same projection.
export function itemCatalog(input:TargetLike,format=context(input).version) {
  const ctx=context(input,format), profile=source(ctx), shapes=itemShapes(ctx);
  return itemNames.map(name=>{
    const key='minecraft:'+name, feature=componentId('item',key);
    const decision=capability(ctx,feature);
    const schema=shapes.get(key);
    return {key,decision,schema,rule:ruleFor(feature),dedicated:dedicated.has(name),
      writable:!!schema && decision.allowed && decision.status!=='deprecated',
      source:profile && schema ? {tag:profile.tag,file:profile.file,format:profile.format} : undefined};
  });
}
export function branch(shape:Shape,value:unknown):Shape|undefined {
  return (shape.anyOf ?? [shape]).find(s=>s.type==='array' ? Array.isArray(value) :
    s.type==='object' ? !!value && typeof value==='object' && !Array.isArray(value) :
    s.type==='integer' ? typeof value==='number' : typeof value===s.type);
}
export function stackShape(ctx:Context) {
  const stack=itemShapes(ctx).get('minecraft:max_stack_size');
  return stack && branch(stack,1);
}
export const scalarValue = (value:unknown) => value && typeof value==='object' ? read(value,'value') : value;

// Starting examples are editor choices, never advertised to the language service as engine defaults.
const examples:Record<string,unknown>={
  custom_components:[], hover_text_color:'white',
  hand_equipped:true, glint:true, allow_off_hand:true, rarity:'uncommon', damage:4,
  'durability.max_durability':128, 'cooldown.category':'default', 'cooldown.duration':1, 'fuel.duration':10,
  'wearable.slot':'slot.armor.head', 'wearable.protection':2, 'enchantable.slot':'armor_head', 'enchantable.value':10,
  'food.nutrition':4, 'food.saturation_modifier':0.6, 'use_modifiers.use_duration':1.6,
  'repairable.repair_items.*':{items:['minecraft:iron_ingot'],repair_amount:25},
  'digger.destroy_speeds.*':{block:'minecraft:stone',speed:6},
  'shooter.ammunition.*':{item:'minecraft:arrow',search_inventory:true,use_in_creative:true,use_offhand:true},
  'damage_absorption.absorbable_causes.*':'entity_attack', 'durability_sensor.durability_thresholds.*':{durability:1},
  'projectile.projectile_entity':'minecraft:arrow','entity_placer.entity':'minecraft:pig',
  'custom_components.*':'example:script','tags.tags.*':'example:tag', 'repairable.repair_items.*.repair_amount':25,
  'dyeable.default_color':'#ffffff',interact_button:true,
};
export function seed(key:string,shape:Shape,path:Path=[]):unknown {
  const name=[key.slice(10),...path.map(k=>typeof k==='number'?'*':k)].join('.');
  if (Object.hasOwn(examples,name)) return structuredClone(examples[name]);
  if (shape.default!==undefined && !(shape.type==='array' && Object.hasOwn(examples,name+'.*')))
    return structuredClone(shape.default);
  const variant=shape.anyOf?.find(s=>s.type===(name==='fuel'?'object':'string')) ?? shape.anyOf?.[0];
  if (variant) return seed(key,variant,path);
  if (shape.type==='object') {
    const entries=Object.entries(shape.properties??{}).filter(([f,s])=>
      shape.required?.includes(f) || Object.hasOwn(examples,name+'.'+f) || name==='cooldown' && f==='type' ||
      f==='value' || s.type==='array' && (s.minItems || Object.hasOwn(examples,name+'.'+f+'.*')));
    return Object.fromEntries(entries.map(([f,s])=>[f,seed(key,s,[...path,f])]));
  }
  if (shape.type==='array') {
    const count=shape.minItems ?? (Object.hasOwn(examples,name+'.*') ? 1 : 0);
    return Array.from({length:count},(_,i)=>seed(key,shape.items!,[...path,i]));
  }
  if (shape.type==='boolean') return false;
  if (shape.type==='string') {
    const ref=itemReference(key,path);
    return shape.enum?.[0] ?? (ref==='block' ? 'minecraft:stone' : ref==='stack' ? 'minecraft:iron_ingot' : '');
  }
  return Math.max(0,shape.minimum ?? 0);
}
