import { age, type Scalar } from './fields';
import { discBasis } from '../sim/motion';

export type RangeMode = 'particleRandom' | 'emitterRandom' | 'eachRandom';
export type Interval = { mode: RangeMode; min:number; max:number; channel:number };
export type Parameter = Interval | {mode:'constant';value:number} | {mode:'curve';name:string} | {mode:'normalizedAge'|'custom'};
const literal = String.raw`(-?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?)`;
const evaluation = new RegExp('^math\\.random\\(\\s*'+literal+'\\s*,\\s*'+literal+'\\s*\\)$','i');
const stable = new RegExp('^math\\.lerp\\(\\s*'+literal+'\\s*,\\s*'+literal+
  '\\s*,\\s*(?:variable|v)\\.(particle|emitter)_random_([1-4])\\s*\\)$','i');
export const numeric = new RegExp('^'+literal+'$','i');
const safe = (value: number) => Number.isFinite(value) && Math.abs(value)<=Number.MAX_SAFE_INTEGER;

// Recognise only complete, unambiguous native forms. Reading never writes a
// normalised spelling, converts a numeric string or simplifies a custom formula.
export function parameter(value: Scalar, curves: readonly string[]): Parameter {
  if (typeof value === 'number') return {mode:'constant',value};
  const text = value.trim();
  if (numeric.test(text) && safe(Number(text))) return {mode:'constant',value:Number(text)};
  if (text === age) return {mode:'normalizedAge'};
  if (curves.includes(text)) return {mode:'curve',name:text};
  const channel = /^(?:variable|v)\.(particle|emitter)_random_([1-4])$/i.exec(text);
  if (channel) return {mode:channel[1].toLowerCase()==='particle' ? 'particleRandom' : 'emitterRandom',
    min:0,max:1,channel:Number(channel[2])};
  const match = evaluation.exec(text) ?? stable.exec(text);
  if (match) {
    const min = Number(match[1]), max = Number(match[2]);
    if (safe(min) && safe(max) && min<=max) return {
      min,max,channel:Number(match[4]) || 1,
      mode: !match[3] ? 'eachRandom' : match[3].toLowerCase()==='particle' ? 'particleRandom' : 'emitterRandom',
    };
  }
  return {mode:'custom'};
}

export function expression({mode,min,max,channel}: Interval) {
  if (mode==='eachRandom') return 'math.random('+min+', '+max+')';
  const owner = mode==='particleRandom' ? 'particle' : 'emitter';
  return 'math.lerp('+min+', '+max+', variable.'+owner+'_random_'+channel+')';
}
export function limits(range: Interval, centered: boolean) {
  const {min,max} = range;
  return centered ? [(min+max)/2,(max-min)/2] : [min,max];
}
export function editLimit(range: Interval, centered: boolean, index: number, value: number, floor:number) {
  const pair = limits(range,centered);
  if (pair[index] === value) return range;
  pair[index] = value;
  const [a,b] = pair;
  const min = centered ? a-b : a, max = centered ? a+b : b;
  if (!safe(min) || !safe(max) || min<floor || max<min) return range;
  return {...range,min,max};
}

// A shared polar angle and azimuth give one direction inside a cone. The axes
// must never call math.random independently. Molang trig uses degrees.
export function cone(axis: readonly number[], degrees: number) {
  const basis: number[] = [];
  const length = discBasis(axis[0],axis[1],axis[2],basis);
  if (!length || !axis.every(safe) || axis.length!==3 || !(degrees>=0 && degrees<=180)) return;
  const theta = 'math.acos(math.lerp(1, math.cos('+degrees+'), variable.particle_random_3))';
  const phi = '360 * variable.particle_random_4';
  return axis.map((d,i) => '('+d+' / '+length+') * math.cos('+theta+') + ('+
    basis[i]+' * math.cos('+phi+') + '+basis[i+3]+' * math.sin('+phi+')) * math.sin('+theta+')');
}
const coefficient = new RegExp('^\\('+literal+' / ');
const angle = new RegExp('math\\.lerp\\(1, math\\.cos\\('+literal+'\\)');
export function readCone(values: readonly Scalar[]) {
  if (values.length!==3 || !values.every(v => typeof v==='string' && v.length<1024)) return;
  const axis = values.map(v => Number(coefficient.exec(String(v))?.[1]));
  const degrees = Number(angle.exec(String(values[0]))?.[1]);
  const check = cone(axis,degrees);
  if (check && check.every((s,i)=>s===values[i])) return {axis,degrees};
}
