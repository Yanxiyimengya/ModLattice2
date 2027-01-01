import { getLanguageService, ClientCapabilities, type JSONSchema as Schema, type LanguageService } from 'vscode-json-languageservice';
import {modernMaterial,renderMethods} from '../blocks/renderMethods';
import { itemCatalog } from '../items/catalog';
import { booleanVariant, components, fieldsFor, type Subject } from '../components';
import { filterOptions, functionNames } from '../trade/definitions';
import { menuCategories, particleMaterials, versionNumber } from '../bedrock';
import groups from './mct/minecraft/groups.json';
import { getComponentDescription } from './mct/minecraft/ComponentDescriptions';
import {componentDefaults,companionDefaults} from '../entities/schema';
import {inventory} from '../discovery/native';
import {properties,jsonDefinition} from '../discovery/properties';
import {lifecycle} from '../discovery/templates';
import {attributeKeys,editShape,internal} from '../discovery/entityForms';
import { entityKeys } from '../compatibility/entityKeys';
import {locomotion,movementInteger} from '../entities/movement';
import { capability, componentDecision, formats } from '../compatibility/bedrock';
import type { Context } from '../compatibility/target';
import { stations, recipeTypes, stationDecision, type RecipeType } from '../recipes/presets';
import { findDeprecatedComponent } from './mct/knowledge/BedrockKnowledge';

const string = (description?: string): Schema => ({ type: 'string', description });
const oneOf = (...values: string[]): Schema => ({ type: 'string', enum: values });
const map = (properties: Record<string, Schema>, required?: string[], closed = false): Schema =>
  ({ type: 'object', properties, required, additionalProperties: !closed });
const array = (items: Schema): Schema => ({ type: 'array', items });
const bool: Schema = { type: 'boolean' };
const num: Schema = { type: 'number' };
const strings = array(string());
const record = (additionalProperties: Schema): Schema => ({ type: 'object', additionalProperties });
const id = string('Namespaced identifier shared by pack definitions and references.');
const format = string('Bedrock format version used to interpret this file.');
const version: Schema = { anyOf: [string(), { ...array({ type: 'integer', minimum: 0 }), minItems: 3, maxItems: 3 }] };
const category = map({
  category: oneOf(...menuCategories), group: string(), is_hidden_in_commands: bool,
}, undefined, true);
const manifest = map({
  format_version: { type:'integer', examples:[formats.manifest] },
  header: map({ name: string(), description: string(), uuid: string(), version,
    min_engine_version: { ...version, description: 'Minimum engine version required to load this pack.' },
    pack_scope: oneOf('any', 'world', 'global'), allow_random_seed: bool, base_game_version: version,
    lock_template_options: bool }),
  modules: array(map({ type: oneOf('data','resources','script','world_template','skin_pack'), language: oneOf('javascript'),
    entry: string('Pack-relative emitted script entry point.'), uuid: string(), description: string(), version }, ['type', 'uuid', 'version'])),
  dependencies: array(map({ uuid: string(), module_name: string('Name of a Minecraft Script API module.'), version }, ['version'])),
  capabilities: strings, metadata: map({ authors: strings, license: string(), url: string(), generated_with: {} }),
  subpacks: array(map({ folder_name: string(), name: string(), memory_tier: num })), settings: array({}),
}, ['format_version', 'header', 'modules']);
const rpDescription = map({ identifier: id, materials: record(string()), textures: record(string('Texture path without extension.')),
  geometry: record(string('Geometry identifier from the resource pack.')), animations: record(string()),
  scripts: map({ animate: array({}), initialize: strings, pre_animation: strings, scale: {} }),
  render_controllers: array({}), spawn_egg: {}, particle_effects: {}, sound_effects: {} }, ['identifier']);

const molang: Schema = { anyOf: [num, string(), map({ expression: string(), version: num }, ['expression'])] };
const vec = (n: number): Schema => ({ ...array(molang), minItems: n, maxItems: n });
const shape = { offset: vec(3), direction: { anyOf: [vec(3), oneOf('inwards', 'outwards')] }, surface_only: bool };
const lifetimeEvents = map({ creation_event: {}, expiration_event: {}, timeline: {} });
const particle = map({
  description: map({ identifier: id, basic_render_parameters: map({
    material: { ...string(), examples: [...particleMaterials] }, texture: string(),
  }, ['material', 'texture']) }, ['identifier', 'basic_render_parameters']),
  curves: record(map({ type: string(), input: molang, horizontal_range: molang, nodes: {} })),
  events: record(map({ sequence: array({}), randomize: array({}), expression: molang, sound_effect: {},
    particle_effect: map({ effect: string(), type: string(), pre_effect_expression: molang }) })),
  components: map({
    'minecraft:emitter_rate_instant': map({ num_particles: molang }),
    'minecraft:emitter_rate_steady': map({ spawn_rate: molang, max_particles: molang }),
    'minecraft:emitter_rate_manual': map({ max_particles: molang }),
    'minecraft:emitter_lifetime_once': map({ active_time: molang }),
    'minecraft:emitter_lifetime_looping': map({ active_time: molang, sleep_time: molang }),
    'minecraft:emitter_lifetime_expression': map({ activation_expression: molang, expiration_expression: molang }),
    'minecraft:emitter_shape_point': map({ offset: vec(3), direction: shape.direction }),
    'minecraft:emitter_shape_box': map({ ...shape, half_dimensions: vec(3) }),
    'minecraft:emitter_shape_disc': map({ ...shape, radius: molang, plane_normal: { anyOf: [vec(3), oneOf('x', 'y', 'z')] } }),
    'minecraft:emitter_shape_sphere': map({ ...shape, radius: molang }),
    'minecraft:emitter_shape_custom': map({ offset: vec(3), direction: vec(3) }),
    'minecraft:emitter_shape_entity_aabb': map({ direction: shape.direction, surface_only: bool }),
    'minecraft:emitter_local_space': map({ position: bool, rotation: bool, velocity: bool }),
    'minecraft:emitter_initialization': map({ creation_expression: molang, per_update_expression: molang }),
    'minecraft:emitter_lifetime_events': lifetimeEvents,
    'minecraft:particle_lifetime_events': lifetimeEvents,
    'minecraft:particle_lifetime_expression': map({ max_lifetime: molang, expiration_expression: molang }),
    'minecraft:particle_initial_speed': { anyOf: [molang, vec(3)] },
    'minecraft:particle_initial_spin': map({ rotation: molang, rotation_rate: molang }),
    'minecraft:particle_initialization': map({ per_render_expression: molang, per_update_expression: molang }),
    'minecraft:particle_motion_dynamic': map({ linear_acceleration: vec(3), linear_drag_coefficient: molang,
      rotation_acceleration: molang, rotation_drag_coefficient: molang }),
    'minecraft:particle_motion_parametric': map({ relative_position: vec(3), direction: vec(3), rotation: molang }),
    'minecraft:particle_motion_collision': map({ enabled: molang, collision_radius: num, collision_drag: num,
      coefficient_of_restitution: num, expire_on_contact: bool, events: {} }),
    'minecraft:particle_appearance_lighting': map({}),
    'minecraft:particle_appearance_billboard': map({ size: vec(2), facing_camera_mode: string(), direction: {},
      uv: map({ texture_width: num, texture_height: num, uv: vec(2), uv_size: vec(2),
        flipbook: map({ base_UV: vec(2), size_UV: vec(2), step_UV: vec(2), max_frame: molang,
          frames_per_second: num, stretch_to_lifetime: bool, loop: bool }) }) }),
    'minecraft:particle_appearance_tinting': map({ color: { anyOf: [string(), vec(3), vec(4), map({ gradient: {}, interpolant: molang })] } }),
  }),
}, ['description', 'components']);
const structures: Record<string, Schema> = {
  particle_effect: particle,
  'manifest.json': manifest,
  atlas: map({ resource_pack_name: string(), texture_name: string(), texture_data: record(map({
    textures: { anyOf: [string(), array({}), map({ path: string() })] },
  }, ['textures'])) }, ['texture_data']),
  'minecraft:attachable': map({ description: rpDescription }, ['description']),
  'minecraft:client_entity': map({ description: rpDescription }, ['description']),
  'minecraft:spawn_rules': map({description:map({identifier:id,population_control:string()},['identifier']),conditions:array(map({
    'minecraft:weight':map({default:num}), 'minecraft:brightness_filter':map({min:num,max:num,adjust_for_weather:bool}),
    'minecraft:herd':{},'minecraft:biome_filter':{},'minecraft:spawns_on_surface':{}
  }))},['description']),
  'minecraft:geometry': array(map({ description: map({ identifier: id, texture_width: num, texture_height: num,
    visible_bounds_width: num, visible_bounds_height: num, visible_bounds_offset: array(num) }, ['identifier']),
    bones: array(map({ name: string(), parent: string(), pivot: array(num), rotation: array(num), cubes: array({}) })) })),
  animations: record(map({ loop: { anyOf: [bool, oneOf('hold_on_last_frame')] }, animation_length: num,
    bones: {}, timeline: {}, blend_weight: {}, sound_effects: {}, particle_effects: {} })),
  animation_controllers: record(map({ initial_state: string(), states: record(map({ animations: array({}), transitions: array({}),
    on_entry: strings, on_exit: strings, variables: {}, blend_transition: {}, blend_via_shortest_path: bool,
    particle_effects: array({}), sound_effects: array({}) })) })),
  render_controllers: record(map({ geometry: string(), materials: array({}), textures: strings, arrays: {} })),
};
function tradeSchema(target: number) {
  const integer: Schema = { type:'integer' };
  const quantity: Schema = { anyOf:[integer,map({min:integer,max:integer},['min','max'])] };
  const group:Schema = { anyOf:[map({}),array(map({}))] };
  const filter = map({ test:string(), subject:oneOf(...filterOptions.subject), operator:oneOf(...filterOptions.operator),
    domain:{}, value:{}, all_of:group, any_of:group, none_of:group });
  const item = map({ item:string('Bedrock item ID'), quantity, price_multiplier:num,
    filters:{ anyOf:[filter,array(filter)] }, functions:array(map({
      function:{ ...string(), examples:functionNames(target) }, levels:quantity, treasure:bool, base_cost:integer,
      base_random_cost:integer, per_level_cost:integer, per_level_random_cost:integer,
    },['function'])) });
  const slots = array(map({ ...item.properties, choice:array(item) }));
  const trades = array(map({ wants:slots, gives:slots, max_uses:integer,
    trader_exp:{...integer,description:'Experience gained by the trader'}, reward_exp:{...bool,description:'Reward player XP'} },['wants','gives']));
  const groups = array(map({ num_to_select:integer, trades },['trades']));
  return map({ format_version:format, tiers:array(map({ total_exp_required:integer, groups, trades })) },['tiers']);
}

function recipeSchema(key: string,target:Context) {
  const fields: Record<string, Schema> = { description: map({ identifier:id }), tags:strings };
  const tags = key.endsWith('_smithing_trim') || key.endsWith('_furnace') || capability(target,'recipe.tag').allowed;
  const ingredient = map({item:id, ...(tags ? {tag:string()} : {}), count:num,
    ...(capability(target,'recipe.data').status==='supported' ? {data:num} : {})});
  const ref = { anyOf:[id,ingredient] };
  if (key.endsWith('_shaped') || key.endsWith('_shapeless')) {
    Object.assign(fields, { priority:num, group:string(), unlock:{}, result:{ anyOf:[ref,array(ref)] } },
      key.endsWith('_shaped') ? { pattern:strings, key:record(ref), assume_symmetry:bool } : { ingredients:array(ref) });
  } else if (key.endsWith('_furnace')) Object.assign(fields,{ input:ref, output:id, unlock:{}, priority:num });
  else if (key.includes('_brewing_')) Object.assign(fields,{ input:id, reagent:id, output:id });
  else if (key.endsWith('_smithing_trim')) Object.assign(fields,{ template:ref, base:ref, addition:ref });
  else if (key.endsWith('_smithing_transform')) Object.assign(fields,{ template:id, base:id, addition:id, result:id });
  const type = key.slice('minecraft:recipe_'.length) as RecipeType;
  if (recipeTypes.includes(type)) fields.tags = array({...string(),examples:stations[type].filter(id=>stationDecision(target,id,type).allowed)});
  for (const name of ['unlock','assume_symmetry']) if (!capability(target,'recipe.'+name).allowed) delete fields[name];
  return map(fields);
}
const blockGeometry = { anyOf: [string(), map({ identifier: string(), bone_visibility: {} }, ['identifier'])] };
function blockMaterials(target:Context):Schema {
  const amount:Schema={type:'number',minimum:0,maximum:10};
  return {...record({anyOf:[string(),map({texture:string(),render_method:oneOf(...renderMethods(target)),
    ambient_occlusion:modernMaterial(target)?amount:{anyOf:[amount,bool]},face_dimming:bool})]}),maxProperties:64};
}
const extra: Record<'block'|'entity', Record<string, Schema>> = {
  block: {
    geometry: blockGeometry, sound:map({sound:string()}),
    custom_components: strings, collision_box: {}, selection_box: {},
    movable: map({ movement_type: oneOf('push_pull','push','popped','immovable'), sticky: oneOf('none','same') }),
    chest_obstruction: {}, connection_rule: {}, destruction_particles: {}, embedded_visual: {}, flower_pottable: {},
    instrument_sound: string(), precipitation_interactions: {}, random_offset: {}, redstone_consumer: {}, redstone_producer: {},
    replaceable: {}, support: {}, transformation: map({ rotation: array(num), scale: array(num), translation: array(num) }), loot: string(), placement_filter: {},
  },
  entity: {
    timer:map({looping:bool,time:{},time_down_event:{}}),
    'navigation.walk':map({can_walk:bool,can_swim:bool,can_pass_doors:bool,can_open_doors:bool,avoid_water:bool,avoid_damage_blocks:bool}),
    'movement.basic':{}, 'jump.static':{}, can_climb:{}, pushable_by_entity:{}, pushable_by_block:{}, pushable:map({is_pushable:bool,is_pushable_by_piston:bool}),
    'behavior.float':map({priority:num}), 'behavior.look_at_player':map({priority:num,probability:num,look_distance:num}),
    'behavior.hurt_by_target':map({priority:num,entity_types:{}}),
    'behavior.nearest_attackable_target':map({priority:num,entity_types:{},within_radius:num,must_see:bool,reselect_targets:bool,attack_interval:{}}),
    'behavior.melee_attack':map({priority:num,speed_multiplier:num,track_target:bool}),
    'behavior.delayed_attack':map({priority:num,speed_multiplier:num,attack_duration:num,hit_delay_pct:num}),
    damage_sensor:map({triggers:{}}), environment_sensor:map({triggers:{}}),
    type_family: map({ family: strings }), physics: map({ has_collision: bool, has_gravity: bool }),
    scale: map({ value: num }), attack: map({ damage: {} }), nameable: {}, 'behavior.random_stroll': map({ priority: num, speed_multiplier: num }),
  },
};
export function componentLimit(subject: Subject, key: string, target: Context) {
  const result = componentDecision(target,target.format??'',subject,key);
  if (result.status !== 'unknown' && (!result.allowed || result.status==='deprecated')) return true;
  const obsolete = findDeprecatedComponent(subject, key);
  return !!obsolete && versionNumber(obsolete.sinceFormatVersion) <= versionNumber(target.format);
}
function componentFields(subject: Subject, target: Context) {
  const fields: Record<string,Schema> = {};
  if (subject==='item') {
    for (const entry of itemCatalog(target,target.format)) if (entry.writable)
      fields[entry.key] = structuredClone(entry.schema!);
    return fields;
  }
  const obsoleteNames = subject === 'block' ? ['block_collision_box','block_transformation','block_light_filter','bone_visibility',
      'block_light_emission','block_light_absorption','destroy_time'] : [];
  for (const key of groups[subject]) if (!obsoleteNames.includes(key.slice(10))) fields[key] = {};
  for (const [key, spec] of Object.entries(extra[subject])) fields['minecraft:' + key] = spec;
  if (subject==='block') {
    const materials=blockMaterials(target);
    fields['minecraft:material_instances']=materials;
    fields['minecraft:item_visual']=map({geometry:blockGeometry,material_instances:materials},['geometry','material_instances']);
    const options:Record<string,Schema>={identifier:string(),bone_visibility:{}};
    if (capability(target,'block.geometry.culling').allowed) options.culling=string();
    if (capability(target,'block.geometry.culling_shape').allowed) options.culling_shape=string();
    if (capability(target,'block.geometry.uv_lock').allowed) options.uv_lock={anyOf:[bool,strings]};
    fields['minecraft:geometry']={anyOf:[string(),map(options,['identifier'])]};
  }
  for (const rule of components.filter(r => r.kind === subject)) {
    const props = Object.fromEntries(fieldsFor(rule,target,target.format ?? '').map(f => [f.path ?? 'value', f.vector ? {
      ...array(num), minItems: 3, maxItems: 3, default: f.vector,
    } as Schema : {
      type: typeof f.initial === 'number' ? f.step ? 'number' : 'integer' : typeof f.initial,
      minimum: f.min, maximum: f.max, enum: f.options, default: f.initial,
      description: (getComponentDescription(rule.key) ?? rule.key) + ' · ' + rule.since + '+',
    } as Schema]));
    if (rule.key==='minecraft:destructible_by_mining' && capability(target,'block.destructible_by_mining.item_specific_speeds').allowed)
      props.item_specific_speeds = array(map({item:{},destroy_speed:num}));
    if (rule.key==='minecraft:transformation') for (const name of ['rotation_pivot','scale_pivot'])
      if (capability(target,'block.transformation.'+name).allowed) props[name]=array(num);
    const shape = map(props,rule.key==='minecraft:support'?['shape']:rule.key==='minecraft:redstone_producer'?['power']:undefined);
    const color = { anyOf: [string(), array(num)] };
    fields[rule.key] = rule.fields[0].color ? { anyOf: [color, map({ color })] } :
      !rule.fields[0].path ? { anyOf: [props.value, shape] } : booleanVariant(rule) ?
        { anyOf: [bool, shape, ...(rule.key === 'minecraft:collision_box' && capability(target,'block.collision_box.extended').allowed ? [array({})] : []),
          ...(rule.key === 'minecraft:collision_box' && capability(target,'block.collision_box.voxel').allowed ? [string()] : [])] } : shape;
  }
  if(subject==='entity'){
    for(const key of new Set([...(entityKeys(target)?.keys??[]),...attributeKeys,...lifecycle.map(id=>'minecraft:'+id)])){
      fields[key]??={};
      if(componentDefaults[key]||internal(key)||Object.keys(fields[key]).length)continue;
      const rich=properties(target,'entity',key);
      if(rich&&rich.fields&&!attributeKeys.includes(key)) {fields[key]=jsonDefinition(rich);continue;}
      const shape=editShape(target,key);
      if(!shape||shape.deprecated)continue;
      const props:Record<string,Schema>={};
      for(const [name,f] of Object.entries(shape.fields))props[name]={
        type:f.type as 'number'|'integer'|'boolean'|'string',enum:f.values,
        minimum:f.min,maximum:f.max,exclusiveMinimum:f.gt,exclusiveMaximum:f.lt,
      };
      for(const name of shape.complex)props[name]={};
      fields[key]=map(props);
    }
    for(const key of Object.keys(companionDefaults)){
      const shape=editShape(target,key)!;
      const props:Record<string,Schema>={};
      for(const [k,f] of Object.entries(shape.fields))props[k]={type:f.type as 'number'|'integer'|'boolean',minimum:f.min,maximum:f.max,exclusiveMinimum:f.gt};
      for(const k of shape.complex)props[k]=k==='control_flags'?array(oneOf('move','look','jump')):{};
      fields[key]=map(props);
    }
    for(const [key,values] of Object.entries(locomotion)){
      const props:Record<string,Schema>={};
      if(key.startsWith('behavior.'))props.priority={type:'integer',minimum:0};
      for(const [name,value] of Object.entries(values))props[name]={
        type:typeof value==='boolean'?'boolean':movementInteger(key,name)?'integer':'number'
      };
      if(key==='behavior.swim_up_for_breath')props.material_type={type:'string',enum:['water','lava','any']};
      fields['minecraft:'+key]=map(props);
    }
  }
  if(subject==='block')for(const id of Object.keys(inventory.block)){
    const key='minecraft:'+id;
    const s=properties(target,'block',id);
    if(s&&componentDecision(target,target.format??'',subject,key).allowed&&!components.some(r=>r.kind===subject&&r.key===key))
      fields[key]=jsonDefinition(s);
  }
  for (const [key, schema] of Object.entries(fields)) {
    if (componentLimit(subject, key, target)) { delete fields[key]; continue; }
    const since = components.find(r => r.kind === subject && r.key === key)?.since;
    // Supplement existing specialized controls without dropping their narrower validation rules.
    const detailed=properties(target,subject,key);
    if(detailed?.fields&&schema.properties&&componentDecision(target,target.format??'',subject,key).allowed)
      schema.properties={...jsonDefinition(detailed).properties,...schema.properties};
    const unverified = componentDecision(target,target.format??'',subject,key).status==='unknown';
    fields[key] = { ...schema, description: (getComponentDescription(key) ?? key) +
      (unverified ? ' · Compatibility unverified for '+target.version : since ? ' · ' + since + '+' : '') };
  }
  return fields;
}
export function definition(subject: Subject, target: Context) {
  const fields = componentFields(subject,target);
  const group = map(fields);
  const description = subject === 'entity' ?
    map({ identifier: id, is_spawnable: bool, is_summonable: bool, is_experimental: bool, runtime_identifier: string(),
      properties: {}, spawn_category: string(), animations: {}, scripts: {} }, ['identifier'], true) :
    map({ identifier: id, menu_category: category, ...(subject === 'block' ? { states: {}, traits: {}, properties: {} } :
      { category: string(), is_experimental: bool }) }, ['identifier'], true);
  const body: Record<string, Schema> = { description, components: group, events: {} };
  if (subject === 'entity') body.component_groups = record(group);
  if (subject === 'block') body.permutations = array(map({ condition: string(), components: group }));
  return { fields, schema: map(body, ['description'], true) };
}
export function schemaKey(relative: string, rootKey?: string) {
  if (relative === 'manifest.json') return relative;
  if (/^textures\/(item|terrain)_texture\.json$/i.test(relative)) return 'atlas';
  if (/^items\//i.test(relative)) return 'minecraft:item';
  if (/^blocks\//i.test(relative)) return 'minecraft:block';
  if (/^entities\//i.test(relative)) return 'minecraft:entity';
  if (/^entity\//i.test(relative)) return 'minecraft:client_entity';
  if (/^spawn_rules\//i.test(relative)) return 'minecraft:spawn_rules';
  if (/^attachables\//i.test(relative)) return 'minecraft:attachable';
  if (/^models\//i.test(relative)) return 'minecraft:geometry';
  if (/^particles\//i.test(relative)) return 'particle_effect';
  if (/^trading\//i.test(relative)) return 'trading';
  if (/^recipes\//i.test(relative)) return rootKey?.startsWith('minecraft:recipe_') ? rootKey : 'minecraft:recipe_shapeless';
  return rootKey && Object.hasOwn(structures, rootKey) ? rootKey : '';
}
const cache = new Map<string, { service: LanguageService; fields?: Record<string, Schema>; subject?: Subject }>();
export function jsonService(key: string, target: Context, preview: boolean, behavior = false) {
  const cacheKey = [key, JSON.stringify(target), preview, behavior].join('/');
  const existing = cache.get(cacheKey);
  if (existing) return existing;
  const service = getLanguageService({ clientCapabilities: ClientCapabilities.LATEST });
  const subject = /^minecraft:(item|block|entity)$/.test(key) ? key.slice(10) as Subject : undefined;
  const info = subject && definition(subject, target);
  const body = behavior && key === 'animation_controllers'
    ? record(map({ initial_state:string(), states:record(map({ animations:array({}), transitions:array({}), on_entry:strings, on_exit:strings })) }))
    : behavior && key === 'animations' ? record(map({ loop:bool, animation_length:num, timeline:{} }))
    : info?.schema ?? (key.startsWith('minecraft:recipe_') ? recipeSchema(key,target) : structures[key]);
  const schema = key === 'trading' ? tradeSchema(versionNumber(target.version)) : key === 'manifest.json' || key === 'atlas' ? body :
    body ? map({ format_version: format, [key]: body }, ['format_version', key],
      key !== 'particle_effect' && !key.startsWith('minecraft:recipe_')) : undefined;
  service.configure({ validate: true, allowComments: false,
    schemas: schema ? [{ uri: 'modlattice://schema/' + encodeURIComponent(cacheKey), fileMatch: ['*'], schema }] : [] });
  const value = { service, fields: info?.fields, subject };
  if (cache.size >= 24) cache.delete(cache.keys().next().value!);
  cache.set(cacheKey, value);
  return value;
}
