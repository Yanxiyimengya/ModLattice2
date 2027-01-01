import { read, record } from '../../../serialization/values';
import { formats } from '../compatibility/bedrock';
import { object, particleMaterials, targetContext, versionNumber } from '../bedrock';
import { msg, type Message } from '../../../i18n';
import {particlePair} from './combinations';

type Path = (string | number)[];
export interface ParticleIssue {
  path: Path;
  severity: 'error' | 'warning';
  message: Message;
}

// Only these two event containers nest more event nodes. A sound or expression
// with the same name as an effect does not create a particle reference.
export function particleReferences(events: unknown) {
  if (!object(events)) return [];
  const ids = new Set<string>();
  const stack = Object.values(events);
  while (stack.length) {
    const event = stack.pop();
    if (!object(event)) continue;
    const id = read(event,'particle_effect','effect');
    if (typeof id === 'string') ids.add(id);
    for (const items of [event.sequence, event.randomize]) {
      if (Array.isArray(items)) for (const child of items) stack.push(child);
    }
  }
  return [...ids];
}

const groups = [
  ['emitter_rate_instant', 'emitter_rate_steady', 'emitter_rate_manual'],
  ['emitter_lifetime_once', 'emitter_lifetime_looping', 'emitter_lifetime_expression'],
  ['emitter_shape_point', 'emitter_shape_box', 'emitter_shape_sphere', 'emitter_shape_disc',
    'emitter_shape_custom', 'emitter_shape_entity_aabb'],
  ['particle_motion_dynamic', 'particle_motion_parametric'],
];
const expression = (v: unknown) => Number.isFinite(v) || (typeof v === 'string' && !!v.trim()) ||
  (object(v) && typeof v.expression === 'string');
const vector = (v: unknown, length: number) => Array.isArray(v) && v.length === length && v.every(expression);

// Validate native data, never evaluate Molang during indexing/export. Locally
// unresolved resources, future extensions and custom materials are warnings.
export function particleIssues(doc: unknown, target: string): ParticleIssue[] {
  const issues: ParticleIssue[] = [];
  const report = (path: Path, message: Message, severity: ParticleIssue['severity'] = 'error') => {
    if (issues.length < 64) issues.push({ path, message, severity });
    else if (severity === 'error' && !issues.some(issue => issue.severity === 'error')) issues[63] = { path, message, severity };
  };
  const field = (...path: Path) => report(path, msg('particleNative.field', { field: String(path.at(-1)) }));
  const format = object(doc) && typeof doc.format_version === 'string' ? versionNumber(doc.format_version) : 0;
  if (format < versionNumber(formats.particle) || (versionNumber(target) && format > versionNumber(target))) {
    report(['format_version'], msg('particleNative.version', { target }));
  } else if (format !== versionNumber(formats.particle) || !targetContext(target).known) {
    report(['format_version'], msg('particleNative.format', { target }), 'warning');
  }
  const effect = object(doc) ? doc.particle_effect : null;
  const root = 'particle_effect';
  if (!object(effect)) {
    field(root);
    return issues;
  }
  const desc = record(effect.description);
  if (typeof desc?.identifier !== 'string' || !/^[\w.-]+:[\w./-]+$/.test(desc.identifier)) field(root, 'description', 'identifier');
  const params = record(desc.basic_render_parameters);
  const render = [root, 'description', 'basic_render_parameters'];
  if (typeof params?.material !== 'string' || !params.material.trim()) field(...render, 'material');
  else if (!particleMaterials.some(m => m === params.material))
    report([...render, 'material'], msg('particleNative.material', { material: params.material }), 'warning');
  if (typeof params?.texture !== 'string' || !params.texture.trim() || /^(?:[\/\\]|[a-z]:)|(?:^|[\/\\])\.\.(?:[\/\\]|$)/i.test(params.texture))
    field(...render, 'texture');
  for (const key of ['events', 'curves']) if (effect[key] !== undefined && !object(effect[key])) field(root, key);
  const components = effect.components, base = [root, 'components'];
  if (!object(components)) {
    field(...base);
    return issues;
  }
  for (const group of groups) {
    const keys = group.map(k => 'minecraft:' + k).filter(k => Object.hasOwn(components, k));
    if (keys.length===2 && particlePair(keys[0],keys[1])) {
      const parametric=components['minecraft:particle_motion_parametric'];
      if (keys[0].endsWith('_once')) report([...base,keys[1]],msg('native.particleOnce'),'warning');
      else if (read(parametric,'relative_position')!==undefined) report([...base,keys[1],'relative_position'],msg('native.particleOverride'),'warning');
    } else if (keys.length > 1) report([...base, keys[1]], msg('particleNative.duplicate', { keys: keys.join(', ') }));
  }
  const range = (path: Path) => report(path, msg('particleNative.range', { field: String(path.at(-1)) }));
  for (const [key, data] of Object.entries(components)) {
    const path = [...base, key];
    if (key === 'minecraft:particle_initial_speed') {
      if (!expression(data) && !vector(data, 3)) field(...path);
      continue;
    }
    if (!object(data)) {
      if (groups.some(keys => keys.some(k => 'minecraft:' + k === key)) ||
          /^minecraft:particle_(?:appearance_billboard|appearance_tinting|lifetime_expression|initial_spin)$/.test(key)) field(...path);
      continue;
    }
    if (key === 'minecraft:emitter_rate_manual') report(path, msg('particleNative.automatic'), 'warning');
    if (key === 'minecraft:emitter_lifetime_looping' || (key === 'minecraft:emitter_lifetime_expression' &&
        !components['minecraft:emitter_lifetime_once'] && !data.expiration_expression))
      report(path, msg('particleNative.forever'), 'warning');
    if (key==='minecraft:particle_motion_parametric') {
      for (const k of ['direction','relative_position']) if (data[k]!==undefined && !vector(data[k],3)) field(...path,k);
      if (data.rotation!==undefined && !expression(data.rotation)) field(...path,'rotation');
    }
    if (key === 'minecraft:particle_appearance_billboard') {
      if (data.size !== undefined && !vector(data.size, 2)) field(...path, 'size');
      const uv = record(data.uv);
      if (data.uv !== undefined && !object(data.uv)) field(...path, 'uv');
      for (const k of ['texture_width', 'texture_height']) {
        if (uv?.[k] !== undefined && (typeof uv[k]!=='number' || !Number.isInteger(uv[k]) || uv[k] < 1)) range([...path, 'uv', k]);
      }
      for (const k of ['uv', 'uv_size']) if (uv?.[k] !== undefined && !vector(uv[k], 2)) field(...path, 'uv', k);
      const flip = record(uv.flipbook);
      if (uv.flipbook !== undefined && !object(uv.flipbook)) field(...path, 'uv', 'flipbook');
      for (const k of ['base_UV', 'size_UV', 'step_UV']) {
        if (flip?.[k] !== undefined && !vector(flip[k], 2)) field(...path, 'uv', 'flipbook', k);
      }
      if (typeof flip?.max_frame === 'number' && flip.max_frame < 1) range([...path, 'uv', 'flipbook', 'max_frame']);
    }
    if (/^minecraft:(?:emitter_(?:lifetime_(?:once|looping)|rate_(?:steady|manual|instant)|shape_(?:disc|sphere))|particle_lifetime_expression)$/.test(key)) {
      for (const k of ['spawn_rate', 'max_particles', 'num_particles', 'radius', 'active_time', 'sleep_time', 'max_lifetime']) {
        if (data[k] !== undefined && !expression(data[k])) field(...path, k);
        else if (typeof data[k] === 'number' && data[k] < 0) range([...path, k]);
      }
    }
    if (/^minecraft:(?:emitter|particle)_lifetime_events$/.test(key)) {
      const reference = (value: unknown, tail: Path) => {
        for (const event of Array.isArray(value) ? value : [value]) {
          if (typeof event === 'string' && !Object.hasOwn(effect.events ?? {}, event))
            report([...path, ...tail], msg('particleNative.event', { event }), 'warning');
        }
      };
      for (const k of ['creation_event', 'expiration_event']) reference(data[k], [k]);
      for (const k of ['timeline', 'travel_distance_events']) if (object(data[k])) {
        for (const [time, event] of Object.entries(data[k])) reference(event, [k, time]);
      }
    }
  }
  return issues;
}
