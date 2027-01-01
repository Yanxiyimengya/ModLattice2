import { object, versionNumber } from '../bedrock';
import { formats } from '../compatibility/bedrock';

export const channels = ['position', 'rotation', 'scale'] as const;
export type Channel = typeof channels[number];
export type Loop = boolean | 'hold_on_last_frame';
export type Vec3 = [number, number, number];
export type Pose = Record<string, Record<Channel, Vec3>>;
export type Component = number | string;
export interface Address { bone: string; channel: Channel; time: number }
export interface Key extends Address {
  // Retain the original value (including extensions) and exact spelling of the
  // timestamp. An absent stamp denotes a constant rather than a time map.
  value: unknown;
  stamp?: string;
  pre?: Component[];
  post?: Component[];
  interpolation: 'linear' | 'catmullrom' | 'unknown';
}
export interface Track { bone: string; channel: Channel; keys: Key[]; editable: boolean }
export interface Clip {
  raw: Record<string, unknown>;
  tracks: Track[];
  duration: number;
  end: number;
  loop: Loop;
  catmullrom: boolean;
  warnings: string[];
}

export function vector(value: unknown): Component[] | undefined {
  const data = Array.isArray(value) ? value : [value];
  if ((data.length !== 1 && data.length !== 3) ||
      !data.every(v => Number.isFinite(v) || (typeof v === 'string' && v.trim()))) return;
  return data.length === 3 ? [...data] : [data[0], data[0], data[0]];
}

function timestamp(stamp: string) {
  return /^(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?$/i.test(stamp) ? Number(stamp) : NaN;
}

export function readTrack(bone: string, channel: Channel, raw: unknown, catmullrom: boolean): Track {
  const track: Track = { bone, channel, keys: [], editable: true };
  const times = new Set<number>();
  const frames: [string | undefined, unknown][] = object(raw) ? Object.entries(raw) : [[undefined, raw]];
  for (const [stamp, value] of frames) {
    const time = stamp === undefined ? 0 : timestamp(stamp);
    // Distinct JSON keys ("0", "0.0") may occupy the same point. Don't
    // resolve these by insertion order or discard any in a subsequent edit.
    if (!Number.isFinite(time) || times.has(time)) { track.editable = false; continue; }
    times.add(time);
    const data = object(value) ? value : { post: value };
    const mode = data.lerp_mode;
    const interpolation = mode === undefined || mode === 'linear' ? 'linear'
      : mode === 'catmullrom' && catmullrom ? mode : 'unknown';
    const pre = vector(data.pre);
    const post = data.post === undefined ? pre : vector(data.post);
    if (!post || (data.pre !== undefined && !pre) || interpolation === 'unknown') track.editable = false;
    track.keys.push({ bone, channel, time, stamp, value, pre, post, interpolation });
  }
  track.keys.sort((a, b) => a.time - b.time);
  return track;
}

// The RP actor_animation 1.8.0 schema specifies linear/catmullrom, three
// loop modes, and a length override covering both bone keys and timed events.
export function compileClip(raw: Record<string, unknown>, format = formats.animation): Clip {
  const catmullrom = typeof format === 'string' && versionNumber(format) >= versionNumber(formats.animation);
  const warnings: string[] = [];
  const tracks: Track[] = [];
  let end = 0;
  if (raw.bones !== undefined && !object(raw.bones)) warnings.push('bones');
  for (const [bone, data] of Object.entries(object(raw.bones) ? raw.bones : {})) {
    if (!object(data)) { warnings.push(bone); continue; }
    if (data.relative_to !== undefined) warnings.push(bone + '.relative_to');
    for (const channel of channels) {
      if (!Object.hasOwn(data, channel)) continue;
      const track = readTrack(bone, channel, data[channel], catmullrom);
      if (!track.editable) warnings.push(bone + '.' + channel);
      tracks.push(track);
      end = Math.max(end, track.keys.at(-1)?.time ?? 0);
    }
  }
  for (const section of ['timeline', 'sound_effects', 'particle_effects']) {
    if (!object(raw[section])) continue;
    for (const stamp of Object.keys(raw[section])) {
      const time = timestamp(stamp);
      if (Number.isFinite(time)) end = Math.max(end, time);
    }
  }
  const length = raw.animation_length;
  const explicit = typeof length === 'number' && Number.isFinite(length) && length >= 0;
  const loop = raw.loop === 'hold_on_last_frame' ? raw.loop : raw.loop === true;
  if (raw.animation_length !== undefined && !explicit) warnings.push('animation_length');
  if (raw.loop !== undefined && raw.loop !== loop) warnings.push('loop');
  if (nativeRate(raw) === undefined) warnings.push('anim_time_update');
  for (const field of ['start_delay', 'loop_delay', 'blend_weight']) {
    if (raw[field] !== undefined) warnings.push(field);
  }
  return { raw, tracks, end, duration: explicit ? length : end, loop, catmullrom, warnings };
}

// Recognize only the canonical constant-rate subset. A distance-driven or
// otherwise custom clock must never be silently replaced by a numeric control.
export function nativeRate(raw: Record<string, unknown>): number | undefined {
  if (raw.anim_time_update === undefined) return 1;
  if (typeof raw.anim_time_update !== 'string') return;
  const expression = raw.anim_time_update.trim().toLowerCase().replace(/\bquery\./g, 'q.');
  const match = /^q\.anim_time\s*\+\s*(.+)$/.exec(expression);
  if (!match) return;
  const parts = match[1].split(/\s*\*\s*/);
  if (parts.length === 1 && parts[0] === 'q.delta_time') return 1;
  if (parts.length !== 2 || !parts.includes('q.delta_time')) return;
  const multiplier = parts[0] === 'q.delta_time' ? parts[1] : parts[0];
  if (!/^(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?$/.test(multiplier)) return;
  const rate = Number(multiplier);
  if (Number.isFinite(rate)) return rate;
}

export function rateExpression(rate: number): string {
  if (!Number.isFinite(rate) || rate < 0) throw new RangeError('anim_time_update');
  return 'query.anim_time + query.delta_time * ' + rate;
}

export const roundTime = (time: number) => Math.round(time * 1e6) / 1e6;

// Seeking the explicit end frame is intentionally separate from clock wrapping.
// No rounding of individual playback increments, even at very low speeds.
export function advance(time: number, delta: number, duration: number, loop: Loop) {
  if (!(duration > 0) || !Number.isFinite(duration)) return { time: 0, finished: true };
  const next = Math.max(0, time + delta);
  if (!Number.isFinite(next)) return { time: 0, finished: true };
  const epsilon = Number.EPSILON * next * 4;
  if (next < duration - epsilon) return { time: next, finished: false };
  if (loop !== true) return { time: duration, finished: true };
  let at = next % duration;
  if (at < epsilon || duration - at < epsilon) at = 0;
  return { time: at, finished: false };
}
