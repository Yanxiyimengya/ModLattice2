import { advance, channels, nativeRate, sampleClip, type Clip, type Pose, type QueryContext } from '../animation';
import { evaluate } from '../animation/molang';
import { object } from '../bedrock';
import { entries, initial, type Controller, type Data } from './model';

export const switches = ['is_moving','is_delayed_attacking','has_target','is_on_ground','is_in_water'] as const;
export const presets = {
  moving:'query.is_moving', still:'!query.is_moving', attack:'query.is_delayed_attacking',
  target:'query.has_target', ground:'query.is_on_ground', water:'query.is_in_water',
  finished:'query.all_animations_finished', any:'query.any_animation_finished', always:'1.0',
  speed:'query.ground_speed > ', elapsed:'query.state_time > ',
} as const;
export function presetFor(value: string) {
  for (const key of Object.keys(presets) as (keyof typeof presets)[]) {
    const prefix = presets[key];
    if (key === 'elapsed' || key === 'speed') {
      const n = value.slice(prefix.length);
      if (value.startsWith(prefix) && /^\d+(?:\.\d+)?$/.test(n) && Number.isFinite(+n)) return { key, threshold:+n };
    } else if (value === prefix) return { key,threshold:0 };
  }
}
export interface Frame {
  name:string; time:number; age:number; pose:Pose; warnings:string[];
  from?:{ pose:Pose; duration:number; curve?:Data; shortest:boolean };
  edge?:{ name:string; index:number };
}
export function reset(controller?:Controller, name=initial(controller)):Frame {
  return { name, time:0, age:0, pose:Object.create(null), warnings:[] };
}
function remap(curve: Data, value:number) {
  const points = Object.entries(curve).map(([k,v]) => [+k,Number(v)]).filter(p => p.every(Number.isFinite)).sort((a,b) => a[0]-b[0]);
  if (!points.length) return value;
  const i = points.findIndex(([x]) => x >= value);
  if (i <= 0) return points.at(i)![1];
  const [a,u] = points[i-1], [b,v] = points[i];
  return u + (v-u)*(value-a)/(b-a);
}
const neutral = ():Pose[string] => ({ rotation:[0,0,0],position:[0,0,0],scale:[1,1,1] });
function fade(pose: Pose, from:NonNullable<Frame['from']>, time:number) {
  const t = from.curve ? remap(from.curve,time) : time / from.duration;
  for (const name of new Set([...Object.keys(from.pose),...Object.keys(pose)])) {
    const a = from.pose[name] ?? neutral(), b = pose[name] ??= neutral();
    for (const ch of channels) for (let i=0; i<3; i++) {
      const d = b[ch][i]-a[ch][i];
      b[ch][i] = a[ch][i] + t * (ch==='rotation' && from.shortest ? d-360*Math.round(d/360) : d);
    }
  }
}

// Absolute clip sampling plus one ordered transition per simulation step.
// Missing inputs are unknown, never false. Never run scripts, commands or events.
export function step(controller:Controller, frame:Frame, delta:number, input:QueryContext,
  clips:ReadonlyMap<string,Clip>, behavior=false, transition=true):Frame {
  const time = frame.time + delta, age = frame.age + delta;
  const state = Object.hasOwn(controller.states,frame.name) && controller.states[frame.name];
  if (!state) return frame;
  const warnings = new Set<string>();
  const ctx = { ...input, 'query.state_time':time, 'query.life_time':age, 'query.delta_time':delta } as QueryContext;
  function number(v:unknown) {
    const n = typeof v === 'number' ? v : typeof v === 'string' ? evaluate(v,ctx) : undefined;
    if (n === undefined) warnings.add(String(v).slice(0,120));
    return n;
  }
  if (object(state.variables)) for (const [alias,v] of Object.entries(state.variables)) {
    const n = number(object(v) ? v.input : v);
    if (n !== undefined) ctx['variable.'+alias.toLowerCase()] = object(v) && object(v.remap_curve) ? remap(v.remap_curve,n) : n;
  }
  const pose:Pose = Object.create(null);
  if (!behavior) {
    let complete=0, known=0;
    const animations = entries(state.animations);
    for (const { name,expression } of animations) {
      const clip = clips.get(name);
      if (!clip) { warnings.add(name); continue; }
      const dt = time * (nativeRate(clip.raw) ?? 1);
      if (clip.duration > 0) {
        known++;
        if (dt >= clip.duration-1e-9) complete++;
      }
      const at = advance(0,dt,clip.duration,clip.loop);
      if (clip.duration && at.finished && !clip.loop) continue;
      const weight = number(expression ?? 1);
      if (!weight) continue;
      const sample = sampleClip(clip,at.time,ctx);
      sample.warnings.forEach(w => warnings.add(w));
      for (const [bone,value] of Object.entries(sample.pose)) {
        const to = pose[bone] ??= neutral();
        for (const ch of channels) for (let i=0;i<3;i++) {
          if (ch === 'scale') to[ch][i] *= 1 + weight*(value[ch][i]-1);
          else to[ch][i] += weight*value[ch][i];
        }
      }
    }
    if (known > 0 && known === animations.length) {
      ctx['query.all_animations_finished'] = +(complete===known);
      ctx['query.any_animation_finished'] = +(complete>0);
    }
  }
  const from = frame.from && time < frame.from.duration ? frame.from : undefined;
  if (from) fade(pose,from,time);
  if (transition) for (const { name,expression,index } of entries(state.transitions)) {
    const result = number(expression ?? 1);
    if (result === undefined) break;
    if (!result) continue;
    if (!Object.hasOwn(controller.states,name)) { warnings.add(name); break; }
    const blend = state.blend_transition;
    const curve = object(blend) ? blend : undefined;
    const duration = curve ? Object.keys(curve).reduce((n,k) => Math.max(n,+k),0) : blend;
    const next = reset(controller,name);
    next.age = age;
    if (!behavior && typeof duration==='number' && duration > 0) next.from = { pose,duration,curve,shortest:!!state.blend_via_shortest_path };
    const sampled = step(controller,next,0,input,clips,behavior,false);
    return { ...sampled, warnings:[...new Set([...warnings,...sampled.warnings])], edge:{name:frame.name,index} };
  }
  return { name:frame.name, time, age, pose, warnings:[...warnings], from, edge:frame.edge };
}
