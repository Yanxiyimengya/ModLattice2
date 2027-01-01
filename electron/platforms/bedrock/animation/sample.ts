import { evaluate, type QueryContext } from './molang';
import type { Channel, Clip, Component, Key, Pose, Track, Vec3 } from './model';

function neutral(channel: Channel): Vec3 {
  return channel === 'scale' ? [1, 1, 1] : [0, 0, 0];
}

function catmullRom(a: number, b: number, c: number, d: number, t: number) {
  return b + 0.5 * t * (c - a + t * (2*a - 5*b + 4*c - d + t * (3*(b - c) + d - a)));
}

const split = (key: Key) => key.pre?.some((component, axis) => component !== key.post?.[axis]);

// Seek by absolute clip time. Replaying from a previous pose would accumulate
// transforms when the inspector repeatedly edits a key at the same playhead.
export function sampleTrack(track: Track, time: number, context: QueryContext = {}, warnings?: Set<string>): Vec3 {
  return sampleInto(track,time,context,warnings,neutral(track.channel));
}

function sampleInto(track:Track, time:number, context:QueryContext, warnings:Set<string>|undefined, result:Vec3):Vec3 {
  const { keys, channel } = track;
  if (!keys.length || !track.editable) return result;
  let lo = 0, hi = keys.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (keys[mid].time <= time) lo = mid + 1;
    else hi = mid;
  }
  const left = keys[lo - 1], right = keys[lo];
  const t = left && right ? (time - left.time) / (right.time - left.time) : 0;
  let queries: QueryContext | undefined;
  function resolve(vector: Component[], output?:Vec3): Vec3 {
    // Numeric endpoints can be read in place during interpolation. Exact
    // samples still copy into the caller's pose, never aliasing source keys.
    if (!output && typeof vector[0]==='number' && typeof vector[1]==='number' && typeof vector[2]==='number')
      return vector as Vec3;
    const values = output ?? neutral(channel);
    for (let axis = 0; axis < 3; ++axis) {
      const component = vector[axis];
      if (typeof component === 'number') { values[axis] = component; continue; }
      queries ??= { ...context, 'query.anim_time': time, 'query.key_frame_lerp_time': t };
      const value = evaluate(component, queries);
      if (value === undefined) warnings?.add(component.slice(0, 120));
      else values[axis] = value;
    }
    return values;
  }
  if (!left) return resolve(right.pre ?? right.post!,result);
  if (!right || t === 0) return resolve(left.post!,result);
  const from = resolve(left.post!);
  const to = resolve(right.pre ?? right.post!);
  const curved = left.interpolation === 'catmullrom' || right.interpolation === 'catmullrom';
  // Duplicate the terminal point at a boundary or a pre/post discontinuity.
  const before = curved && keys[lo - 2] && !split(left) ? resolve(keys[lo - 2].post!) : from;
  const next = keys[lo + 1];
  const after = curved && next && !split(right) ? resolve(next.pre ?? next.post!) : to;
  for (let axis = 0; axis < 3; ++axis) {
    const value = curved ? catmullRom(before[axis], from[axis], to[axis], after[axis], t)
      : from[axis] + (to[axis] - from[axis]) * t;
    if (Number.isFinite(value)) result[axis] = value;
    else warnings?.add(track.bone + '.' + channel);
  }
  return result;
}

export function sampleClip(clip: Clip, time: number, context: QueryContext = {}) {
  const warnings = new Set(clip.warnings);
  const pose: Pose = Object.create(null);
  for (const track of clip.tracks) {
    if (!track.editable || !track.keys.length) continue;
    const bone = pose[track.bone] ??= { position: [0, 0, 0], rotation: [0, 0, 0], scale: [1, 1, 1] };
    sampleInto(track, time, context, warnings, bone[track.channel]);
  }
  return { pose, warnings: [...warnings] };
}
