import { object } from '../bedrock';
import { channels, readTrack, roundTime, vector, type Address, type Channel, type Clip, type Component, type Key } from './model';
import { sampleTrack } from './sample';
import type { QueryContext } from './molang';

type Row = { bone: string; channel: Channel };
type Update = { type: 'update'; key: Address; post?: Component[]; pre?: Component[] | null; interpolation?: 'linear' | 'catmullrom' };
export type Operation =
  | ({ type: 'add'; time: number; value?: unknown } & Row)
  | ({ type: 'removeTrack' } & Row)
  | { type: 'delete'; keys: Address[] }
  | { type: 'move'; keys: Address[]; delta: number }
  | { type: 'retime'; keys: Address[]; times: number[] }
  | { type: 'interpolate'; keys: Address[]; interpolation: 'linear' | 'catmullrom' }
  | { type: 'paste'; keys: Key[]; time: number }
  | Update;

export interface EditResult {
  changes: { keys: (string | number)[]; value: unknown }[];
  selection: Address[];
  error?: 'collision' | 'invalid' | 'unsupported' | 'missing';
}

function reject(error: EditResult['error']): EditResult {
  return { changes: [], selection: [], error };
}

function updateValue(key: Key, update: Update): unknown {
  const { pre, post, interpolation } = update;
  if (!object(key.value) && !pre && (!interpolation || interpolation === 'linear')) return post ?? key.value;
  const value: Record<string, unknown> = object(key.value) ? { ...key.value } : { post: key.post };
  if (post) value.post = post;
  if (pre === null) {
    delete value.pre;
    value.post ??= key.post;
  } else if (pre) value.pre = pre;
  if (interpolation) value.lerp_mode = interpolation;
  return value;
}

interface Draft extends Row {
  original: unknown;
  keys: Map<number, Key>;
  remove: boolean;
}

function serialize(row: Draft): unknown {
  if (row.remove || !row.keys.size) return undefined;
  const first = row.keys.get(0);
  // Keep a constant compact until a change actually requires time keys.
  if (row.keys.size === 1 && first && first.stamp === undefined && !object(first.value)) return first.value;
  const sorted = [...row.keys.values()].sort((a, b) => a.time - b.time);
  return Object.fromEntries(sorted.map(key => [
    key.stamp ?? String(key.time),
    key.stamp === undefined && !object(key.value) ? key.post : key.value,
  ]));
}

function patchValue(result: EditResult, keys: string[], original: unknown, value: unknown) {
  if (original === value) return;
  // patch() deliberately rejects implicit type changes. Make scalar promotion
  // explicit within this same atomic edit.
  if (original !== undefined && value !== undefined && typeof original !== typeof value) {
    result.changes.push({ keys, value: undefined });
  }
  result.changes.push({ keys, value });
}

function flush(result: EditResult, keys: string[], row: Draft, updating: boolean) {
  const value = serialize(row);
  const old = row.original;
  if (!object(value) || !object(old)) return patchValue(result, keys, old, value);
  // Localized patches also preserve exact JSON numbers in unrelated keys.
  for (const stamp of new Set([...Object.keys(old), ...Object.keys(value)])) {
    if (old[stamp] === value[stamp]) continue;
    if (updating && object(old[stamp]) && object(value[stamp])) {
      for (const field of ['pre', 'post', 'lerp_mode']) {
        patchValue(result, [...keys, stamp, field], old[stamp][field], value[stamp][field]);
      }
    } else patchValue(result, [...keys, stamp], old[stamp], value[stamp]);
  }
}

// Stage only affected channels, check every destination after vacating ALL
// sources, then patch as a single Monaco operation. Overlapping group moves
// are allowed, overwriting an unselected key is never allowed.
export function editClip(id: string, clip: Clip, op: Operation, context: QueryContext = {}): EditResult {
  const { raw } = clip;
  if (!id || (raw.bones !== undefined && !object(raw.bones))) return reject('unsupported');
  const affected = 'keys' in op ? op.keys : [op.type === 'update' ? op.key : op];
  if (!affected.length) return reject('missing');
  const rowId = (row: Row) => JSON.stringify([row.bone, row.channel]);
  const drafts = new Map<string, Draft>();
  const tracks = new Map(clip.tracks.map(track => [rowId(track), track]));
  for (const { bone, channel } of affected) {
    if (!bone.trim() || !channels.includes(channel)) return reject('invalid');
    const name = rowId({ bone, channel });
    if (drafts.has(name)) continue;
    const data = raw.bones && Object.hasOwn(raw.bones, bone) ? raw.bones[bone] : undefined;
    const track = tracks.get(name);
    if ((data !== undefined && !object(data)) || (track && !track.editable)) return reject('unsupported');
    if (!track && op.type !== 'add' && op.type !== 'paste') return reject('missing');
    drafts.set(name, { bone, channel, original: data?.[channel], remove: false,
      keys: new Map(track?.keys.map(key => [key.time, key])) });
  }
  const draft = (row: Row) => drafts.get(rowId(row))!;
  const result: EditResult = { changes: [], selection: [] };
  const insert: Key[] = [];
  if (op.type === 'removeTrack') {
    draft(op).remove = true;
  } else if (op.type === 'update' || op.type === 'interpolate') {
    if (op.interpolation === 'catmullrom' && !clip.catmullrom) return reject('unsupported');
    if (op.type === 'update' && ((op.post !== undefined && !vector(op.post)) || (op.pre != null && !vector(op.pre)))) return reject('invalid');
    for (const address of op.type === 'update' ? [op.key] : op.keys) {
      const row = draft(address);
      const key = row.keys.get(address.time);
      if (!key) return reject('missing');
      const update:Update = op.type === 'update' ? op : {type:'update',key,interpolation:op.interpolation};
      if (op.type === 'update' || key.interpolation !== op.interpolation)
        row.keys.set(key.time, { ...key, value: updateValue(key, update) });
      result.selection.push({ bone: key.bone, channel: key.channel, time: key.time });
    }
  } else if (op.type === 'delete' || op.type === 'move' || op.type==='retime') {
    if (op.type==='retime' && op.times.length!==op.keys.length) return reject('invalid');
    for (const [index,address] of op.keys.entries()) {
      const row = draft(address);
      const key = row.keys.get(address.time);
      if (!key) return reject('missing');
      row.keys.delete(address.time);
      if (op.type !== 'delete') {
        const time = op.type==='retime'?roundTime(op.times[index]):op.delta === 0 ? key.time : roundTime(key.time + op.delta);
        insert.push(time === key.time ? key : { ...key, time, stamp: key.stamp === undefined ? undefined : String(time) });
      }
    }
  } else if (op.type === 'paste') {
    const start = op.keys.reduce((min, key) => Math.min(min, key.time), Infinity);
    for (const key of op.keys) {
      if (key.interpolation === 'unknown' || (key.interpolation === 'catmullrom' && !clip.catmullrom)) return reject('unsupported');
      const time = roundTime(op.time + (key.time - start));
      insert.push({ ...key, time, stamp: key.stamp === undefined ? undefined : String(time) });
    }
  } else {
    const { bone, channel } = op;
    const time = roundTime(op.time);
    const track = tracks.get(rowId(op));
    if (draft(op).keys.has(time)) return reject('collision');
    const warnings = new Set<string>();
    const value = op.value !== undefined ? op.value : track ? sampleTrack(track, time, context, warnings)
      : channel === 'scale' ? [1, 1, 1] : [0, 0, 0];
    if (warnings.size) return reject('unsupported');
    const parsed = readTrack(bone, channel, { [time]: value }, clip.catmullrom);
    if (!parsed.editable) return reject('invalid');
    insert.push(parsed.keys[0]);
  }

  let duration = clip.duration;
  for (const key of insert) {
    const { bone, channel, time } = key;
    if (!Number.isFinite(time) || time < 0 || !key.post) return reject('invalid');
    const row = draft(key);
    if (row.keys.has(time)) return reject('collision');
    row.keys.set(time, key);
    result.selection.push({ bone, channel, time });
    duration = Math.max(duration, time);
  }
  for (const row of drafts.values()) {
    flush(result, ['animations', id, 'bones', row.bone, row.channel], row, op.type === 'update' || op.type === 'interpolate');
  }
  if (duration > clip.duration && Number.isFinite(raw.animation_length)) {
    result.changes.push({ keys: ['animations', id, 'animation_length'], value: duration });
  }
  return result;
}
