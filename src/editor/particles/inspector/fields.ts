import { t } from '../../../../electron/i18n';
import type { zh } from '../../../../electron/i18n/particleInspector';
import { object } from '../../../../electron/platforms/bedrock/bedrock';
import { Molang } from '../sim/molang';
import type { Option, PropertyField } from 'lattice-ui';

type ShortKey = keyof typeof zh extends `particleInspector.${infer S}` ? S : never;
export const label = (id: ShortKey) => t(`particleInspector.${id}`);
export const age = 'variable.particle_age / variable.particle_lifetime';
export type Scalar = string | number;
export type NativePath = (string | number)[];
export type Change = { keys: NativePath; value: unknown };
export type Data = Record<string, unknown>;
export type Tab = 'emitter' | 'lifetime' | 'motion' | 'appearance';
export type FieldSpec = { min?: number; step?: number; unit?: string; numbersOnly?: boolean; key?: string; direction?: boolean; size?: boolean; velocity?: boolean; scope?: 'emitter'|'birth'|'update' };
export const scalar = (v: unknown): v is Scalar => typeof v === 'number' ? Number.isFinite(v) && Math.abs(v) <= Number.MAX_SAFE_INTEGER
  : typeof v === 'string';
export const vector = (v: unknown, size = 3): v is Scalar[] => Array.isArray(v) && v.length === size && v.every(scalar);

// Retail leaf particles store Molang with a version. Display just the expression,
// and patch only that member so the file retains its exact dialect and extensions.
function versioned(v:unknown):v is Data & {expression:string}{
  return object(v)&&typeof v.expression==='string'&&Number.isSafeInteger(v.version);
}
export function expressionValue(v:unknown):unknown{
  return Array.isArray(v)?v.map(expressionValue):versioned(v)?v.expression:v;
}

// Patch a scalar in place. For the number ↔ Molang union, the shared JSON writer
// requires an explicit remove/add transaction. Never remove an array element to
// change its type, as doing so would shift the following element.
export function changes(keys: NativePath, current: unknown, value: unknown): Change[] {
  if (current === value) return [];
  if (versioned(current) && scalar(value))
    return changes([...keys,'expression'],current.expression,String(value));
  if (Array.isArray(current) && Array.isArray(value) && current.length===value.length && current.some(versioned)) {
    value=value.map((next,i)=>versioned(current[i])&&scalar(next)?{...current[i],expression:String(next)}:next);
  }
  if (Array.isArray(current) && Array.isArray(value) && current.length === value.length
      && current.every((part, i) => typeof part === typeof value[i])) {
    return value.flatMap((part, i) => changes([...keys, i], current[i], part));
  }
  if (object(current) && object(value)) {
    return [...new Set([...Object.keys(current), ...Object.keys(value)])]
      .flatMap(key => changes([...keys, key], current[key], Object.hasOwn(value, key) ? value[key] : undefined));
  }
  if (current !== undefined && value !== undefined && typeof current !== typeof value) {
    return [{ keys, value: undefined }, { keys, value }];
  }
  return [{ keys, value }];
}

declare module 'lattice-ui' {
  interface PropertyExtensions {
    'particle.field': { value: Scalar | Scalar[] | Data; editor: 'molang' | 'tint' | 'source' | 'direction' | 'plane' | 'sheet' | 'blocks'; spec?: FieldSpec };
  }
}

export interface Rule {
  id: string;
  name: ShortKey;
  tab: Tab;
  initial: unknown;
  family?: 'shape' | 'rate' | 'life' | 'motion';
  rows: (data: unknown, events: string[]) => PropertyField[];
}
const rules: Rule[] = [];
const zero = [0,0,0], up = [0,1,0];
const time = { min: 0, unit: 's' };
const count = { step: 1, min: 0 };
const pos = { min: 0 };
function rule(name: ShortKey, initial: unknown, rows: (data:Data,events:string[])=>PropertyField[], family?: Rule['family']) {
  rawRule(name,initial,(data,events)=>object(data)?rows(data,events):[unsupported(name)],family);
}
function rawRule(name: ShortKey, initial: unknown, rows: Rule['rows'], family?: Rule['family']) {
  const tab = name.includes('lifetime') ? 'lifetime' : name.startsWith('emitter_') ? 'emitter'
    : name.includes('appearance') ? 'appearance' : 'motion';
  rules.push({ id: 'minecraft:' + name, name, tab, initial, rows, family });
}
function special(id: string, value: unknown, editor: PropertyField<'particle.field'>['editor'], spec?: FieldSpec): PropertyField {
  if (!object(value) && !scalar(value) && !(Array.isArray(value) && value.every(scalar))) return unsupported(id);
  return { kind: 'particle.field', id, value, editor, spec, label: label((id.split('.').at(-1) || 'speed') as ShortKey) };
}
const unsupported = (id: string) => special(id,'','source');
function input(id: string, v: unknown, fallback: number | number[], spec: FieldSpec = {}): PropertyField {
  const value = v === undefined ? fallback : spec.numbersOnly ? v : expressionValue(v);
  if (Array.isArray(fallback) ? !vector(value, fallback.length) : !scalar(value)) return unsupported(id);
  if (spec.numbersOnly && ![value].flat().every(Number.isFinite)) return unsupported(id);
  return special(id,value,'molang',spec);
}
function bool(id: string, value:unknown = false, title = id.split('.').at(-1) as ShortKey): PropertyField {
  return typeof value !== 'boolean' ? unsupported(id) : { kind: 'boolean', id, value, label: label(title) };
}
export function options(list: readonly string[], current?: unknown): Option[] {
  return (typeof current!=='string' || !current || list.includes(current) ? list : [current, ...list]).map(value => ({ value, label: value }));
}
function pick(id: ShortKey, value: unknown, list: Option[]): PropertyField {
  return typeof value !== 'string' ? unsupported(id) : { kind: 'enum', id, value, label: label(id), options: list };
}
function eventFields(d: Data, events: string[]) {
  return (['creation_event','expiration_event'] as const).map(id => {
    const value = d[id] === undefined ? '' : d[id];
    if (!events.length || typeof value !== 'string') return unsupported(id);
    return pick(id, value, [{ value: '', label: label('free') }, ...options(events, value)]);
  });
}
const blockList=(data:unknown)=>Array.isArray(data)&&data.every(x=>typeof x==='string')?
  [{...special('',data,'blocks'),label:label('particle_expire_if_in_blocks')}]:[unsupported('particle_expire_if_in_blocks')];
rawRule('particle_expire_if_in_blocks',['minecraft:water'],blockList);
rawRule('particle_expire_if_not_in_blocks',['minecraft:air'],d=>blockList(d).map(f=>({...f,label:label('particle_expire_if_not_in_blocks')})));
rawRule('particle_kill_plane',[0,1,0,0],d=>[{...input('',d,[0,1,0,0],{numbersOnly:true}),label:label('particle_kill_plane')}]);
rule('emitter_rate_manual',{max_particles:50},d=>[input('max_particles',d.max_particles,50,count)],'rate');
rule('emitter_rate_steady', { spawn_rate: 24, max_particles: 80 }, d => [
  input('spawn_rate',d.spawn_rate,1,{ step: 1, min: 0 }), input('max_particles',d.max_particles,50,count),
], 'rate');
rule('emitter_rate_instant', { num_particles: 24 }, d => [input('num_particles',d.num_particles,10,count)], 'rate');
rule('emitter_lifetime_once', { active_time: 2 }, d => [input('active_time',d.active_time,0,time)], 'life');
rule('emitter_lifetime_looping', { active_time: 1, sleep_time: 0 }, d => [
  input('active_time',d.active_time,0,time),input('sleep_time',d.sleep_time,0,time),
], 'life');
rule('emitter_lifetime_expression', { activation_expression: 1, expiration_expression: 'variable.emitter_age > 2' }, d => [
  input('activation_expression',d.activation_expression,1),input('expiration_expression',d.expiration_expression,0),
], 'life');
const directions = (d: Data) => {
  const v = d.direction === undefined ? 'outwards' : d.direction;
  return v === 'inwards' || v === 'outwards' || vector(v) ? special('direction',v,'direction') : unsupported('direction');
};
const offset = (d: Data) => input('offset',d.offset,zero);
const surface = (d: Data) => bool('surface_only',d.surface_only);
const radius = (d: Data) => input('radius',d.radius,1,pos);
const plane = (v: unknown = 'y') => vector(v) || (typeof v === 'string' && /^[xyz]$/.test(v))
  ? special('plane_normal',v,'plane') : unsupported('plane_normal');
rule('emitter_shape_point',{ direction: up }, d => [offset(d),input('direction',d.direction,zero)],'shape');
rule('emitter_shape_sphere',{ radius: 0.4, direction: 'outwards' }, d =>
  [radius(d),surface(d),offset(d),directions(d)],'shape');
rule('emitter_shape_disc',{ radius: 1, plane_normal: 'y', direction: 'outwards' }, d =>
  [radius(d),surface(d),plane(d.plane_normal),offset(d),directions(d)],'shape');
rule('emitter_shape_box',{ half_dimensions: [.5,.5,.5], direction: up }, d =>
  [input('half_dimensions',d.half_dimensions,zero,pos),surface(d),offset(d),directions(d)],'shape');
rule('emitter_shape_custom',{ offset: zero, direction: up }, d => [offset(d),input('direction',d.direction,zero)],'shape');
rule('emitter_shape_entity_aabb',{ surface_only: true }, d => [surface(d),directions(d)],'shape');
rule('emitter_local_space',{ position: true, rotation: true }, d =>
  [bool('position',d.position),bool('rotation',d.rotation,'localRotation'),bool('velocity',d.velocity)]);
rule('emitter_initialization',{}, d => [
  input('creation_expression',d.creation_expression,0), input('per_update_expression',d.per_update_expression,0),
]);
rule('emitter_lifetime_events',{},eventFields);
rule('particle_lifetime_expression',{ max_lifetime: 1.5 }, d => [
  input('max_lifetime',d.max_lifetime,1,time),input('expiration_expression',d.expiration_expression,0),
]);
// A scalar/vector switch would replace the entire speed component. Keep an
// opaque wrapper in source if the preview cannot interpret its expression.
rawRule('particle_initial_speed',1, (v:unknown) => {
  if (object(v)) {
    if (!versioned(v)) return [unsupported('')];
    const vm = new Molang();
    vm.compile(v.expression);
    if (vm.warnings.size) return [unsupported('')];
  }
  return [input('',v,Array.isArray(v) ? zero : 0)];
});
rule('particle_initial_spin',{ rotation: 0, rotation_rate: 90 }, d =>
  [input('rotation',d.rotation,0,{ step: 1, unit: '°' }),input('rotation_rate',d.rotation_rate,0,{ step: 1, unit: '°/s' })]);
rule('particle_motion_dynamic',{ linear_acceleration: [0,-2,0] }, d => [
  input('linear_acceleration',d.linear_acceleration,zero),input('linear_drag_coefficient',d.linear_drag_coefficient,0),
  input('rotation_acceleration',d.rotation_acceleration,0),input('rotation_drag_coefficient',d.rotation_drag_coefficient,0),
], 'motion');
rule('particle_motion_parametric',{ relative_position: [0,'variable.particle_age',0] }, d =>
  [input('relative_position',d.relative_position,zero),input('direction',d.direction,zero),input('rotation',d.rotation,0)],'motion');
rule('particle_motion_collision',{ collision_radius: .05, coefficient_of_restitution: .5 }, d => [
  input('enabled',d.enabled,1),input('collision_radius',d.collision_radius,.05,{ ...pos,numbersOnly:true }),
  input('collision_drag',d.collision_drag,0,{ ...pos,numbersOnly:true }),
  input('coefficient_of_restitution',d.coefficient_of_restitution,0,{ ...pos,numbersOnly:true }),bool('expire_on_contact',d.expire_on_contact),
]);
rule('particle_initialization',{}, d => [
  input('per_render_expression',d.per_render_expression,0),input('per_update_expression',d.per_update_expression,0),
]);
rule('particle_lifetime_events',{},eventFields);
const facings = ['lookat_xyz','lookat_y','lookat_direction','rotate_xyz','rotate_y','direction_x','direction_y','direction_z',
  'emitter_transform_xy','emitter_transform_xz','emitter_transform_yz'];
rule('particle_appearance_tinting',{ color: [1,1,1,1] }, d => [
  special('color',d.color === undefined ? [1,1,1,1] : d.color,'tint'),
  ...(object(d.color) ? [input('color.interpolant',d.color.interpolant,0)] : []),
]);
rule('particle_appearance_billboard',{ size:[.12,.12], facing_camera_mode:'lookat_xyz' }, d => {
  const rows = [input('size',d.size,[.1,.1]),pick('facing_camera_mode',d.facing_camera_mode ?? 'lookat_xyz',options(facings,d.facing_camera_mode))];
  const uv = d.uv === undefined ? {} : d.uv;
  if (!object(uv)) return [...rows,unsupported('uv')];
  return [...rows,special('uv',uv,'sheet')];
});
rule('particle_appearance_lighting',{}, () => []);
export { rules };
export function fields(rule: Rule, data: unknown, events: string[]): PropertyField[] {
  return rule.rows(data,events).map(row => {
    if (row.kind !== 'particle.field') return row;
    const scope = rule.name.startsWith('emitter_') && rule.family !== 'shape' ? 'emitter'
      : rule.family === 'shape' || rule.name.startsWith('particle_initial_') || row.id === 'max_lifetime' ? 'birth' : 'update';
    return {...row, spec:{...row.spec,key:rule.id+'/'+row.id,scope,
      size:row.id==='size',direction:rule.family==='shape' && row.id==='direction',velocity:rule.name==='particle_initial_speed'}};
  });
}

