import { Particle } from './index';
import { Molang, object, vector, type Variables } from './molang';
import { compileSpawn, discBasis, emission, normalAxes } from './motion';

type V = number[];
const zero = [0,0,0], x = [1,0,0], y = [0,1,0], z = [0,0,1];
const axes = [x,y,z];
// Offset the cross strokes from the viewport axes without moving the emitter.
const diagonal = Math.SQRT1_2;
const locator = [[diagonal,diagonal,0],[-diagonal,diagonal,0],z];
const usable = (n: number) => Number.isFinite(n) && Math.abs(n) < 1e12;
const triple = (v: unknown) => Array.isArray(v) && v.length === 3;
const random = /math\.random(?:_integer)?\s*\(|(?:v|variable)\.particle_random_/i;
const dynamic = /\b(?:v|variable)\.(?!particle_random_|particle_age\b)/i;
const scalar = (v: unknown) => typeof v === 'number' || typeof v === 'string' || typeof object(v).expression === 'string';
const vec = (v: unknown) => triple(v) && (v as unknown[]).every(scalar);
// Three floats per vertex, two vertices per segment (including unused capacity).
export const GUIDE_FLOATS = 256 * 6;
const samples = 48;
const steps = 64;
const circle = Array.from({length:steps + 1}, (_,i) => [Math.cos(i*Math.PI*2/steps),Math.sin(i*Math.PI*2/steps)]);

// Editor-only line list, in the very same units and axes as the simulation.
// A stopped emitter has no particles. Its guide can still be evaluated.
export function compileGuide(document: unknown, seed: number) {
  const components = object(object(object(document).particle_effect).components);
  const {kind, shape, valid} = emission(components);
  const entity = kind === 'entity_aabb', box = kind === 'box', disc = kind === 'disc';
  const round = disc || kind === 'sphere';
  const plane = shape.plane_normal;
  const speed = components['minecraft:particle_initial_speed'];
  const direction = Array.isArray(speed) ? speed : shape.direction;
  const sign = typeof speed === 'number' && speed < 0 ? -1 : 1;
  const vm = new Molang(), arrows = new Molang();
  const position = entity ? undefined : shape.offset;
  const offset = vector(vm.compile,position);
  const radius = vm.compile(round ? shape.radius : undefined,1);
  const half = vector(vm.compile,box ? shape.half_dimensions : undefined);
  const normal = vector(vm.compile,disc ? plane : undefined,normalAxes(plane));
  const dir = vector(arrows.compile,direction);
  const unavailable = !valid || (position !== undefined && !vec(position)) ||
    (box && !vec(shape.half_dimensions)) || (round && shape.radius !== undefined && !scalar(shape.radius)) ||
    (disc && plane !== undefined && !vec(plane) && (typeof plane !== 'string' || !['x','y','z'].includes(plane)));
  const geometry = JSON.stringify([position,box && shape.half_dimensions,round && shape.radius,disc && plane]);
  const aim = JSON.stringify(direction) ?? '';
  const sampled = random.test(geometry);
  const scatter = random.test(aim);
  const changing = dynamic.test(geometry) || dynamic.test(aim);
  const sample = sampled && compileSpawn({ ['minecraft:emitter_shape_'+kind]: {...shape,direction:undefined} },vm);
  // Assignments into the caller's variables would depend on particle execution order.
  const mutates = /\b(?:v|variable)\.[\w.]+\s*=(?!=)/i;
  const parseFailed = vm.warnings.size > 0 || mutates.test(geometry);
  const aimFailed = arrows.warnings.size > 0 || mutates.test(aim);
  const point = new Particle();
  const values = new Float32Array(GUIDE_FLOATS);
  const result = { values, used:0, revision:0, outline:0, note:'' as ''|'sampled'|'unknown'|'entity'|'partial', kind };
  let at = 0, dirty = false;
  function put(value: number) {
    const n = Math.fround(value);
    if (n !== values[at]) { values[at] = n; dirty = true; }
    at++;
  }
  function line(a: V,b: V) {
    for (let i=0;i<3;i++) put(a[i]);
    for (let i=0;i<3;i++) put(b[i]);
  }
  const a = zero.slice(), b = zero.slice(), basis: V = [];
  const center = zero.slice(), extent = zero.slice(), axis = zero.slice(), aimVec = zero.slice();
  function mark(c: V,size: number,strokes = axes) {
    for (const d of strokes) {
      for (let i=0;i<3;i++) { a[i] = c[i]-d[i]*size; b[i] = c[i]+d[i]*size; }
      line(a,b);
    }
  }
  function ring(c: V,r: number,u: V,v: V) {
    for (let j=0;j<=steps;j++) {
      const p = circle[j];
      for (let i=0;i<3;i++) { a[i] = b[i]; b[i] = c[i]+r*(p[0]*u[i]+p[1]*v[i]); }
      if (j) line(a,b);
    }
  }
  const tip = zero.slice(), start = zero.slice(), wings: V = [];
  function arrow(c: V,d: V,size: number) {
    const n = discBasis(d[0],d[1],d[2],wings);
    if (!n) return;
    for (let i=0;i<3;i++) {
      const v = size*d[i]/n;
      tip[i] = c[i]+v;
      a[i] = c[i]+v*.76+wings[i]*size*.12;
      b[i] = c[i]+v*.76-wings[i]*size*.12;
    }
    line(c,tip); line(tip,a); line(tip,b);
  }
  const u = zero.slice(), v = zero.slice();
  function boundary(r: number) {
    if (box) {
      for (let i=0;i<3;i++) for (let side=0;side<4;side++) {
        const j=(i+1)%3,k=(i+2)%3;
        a[i]=center[i]-extent[i]; b[i]=center[i]+extent[i];
        a[j]=b[j]=center[j]+(side&1 ? 1 : -1)*extent[j];
        a[k]=b[k]=center[k]+(side&2 ? 1 : -1)*extent[k];
        line(a,b);
      }
    } else if (disc) {
      discBasis(axis[0],axis[1],axis[2],basis);
      for (let i=0;i<3;i++) { u[i]=basis[i]; v[i]=basis[i+3]; }
      ring(center,r,u,v);
    } else if (round) {
      ring(center,r,x,y); ring(center,r,y,z); ring(center,r,z,x);
    }
    result.outline = at;
    if (disc) arrow(center,axis,Math.min(.38,Math.max(.12,r*.36)));
    if (!round && !box) mark(center,.16,locator);
    else if (!shape.surface_only || !r) mark(center,.035);
  }
  function seedParticle(machine: Molang) {
    const vars = machine.vars;
    vars['v.particle_age'] = 0;
    vars['v.particle_random_1'] = machine.random(); vars['v.particle_random_2'] = machine.random();
    vars['v.particle_random_3'] = machine.random(); vars['v.particle_random_4'] = machine.random();
  }
  const vars: Variables = Object.create(null), aimVars: Variables = Object.create(null);
  function prepare(machine: Molang, local: Variables, emitter?: Readonly<Variables>) {
    machine.reset(seed);
    machine.warnings.clear();
    if (emitter) Object.assign(machine.emitter,emitter);
    else {
      machine.emitter['v.emitter_age'] = 0;
      for (let i=1;i<=4;i++) machine.emitter['v.emitter_random_'+i] = machine.random();
    }
    machine.vars = local;
    seedParticle(machine);
  }
  function draw(emitter?: Readonly<Variables>) {
    if (unavailable || parseFailed) return 'unknown';
    prepare(vm,vars,emitter);
    const r = radius();
    for (let i=0;i<3;i++) {
      center[i]=offset[i](); extent[i]=Math.abs(half[i]()); axis[i]=normal[i]();
    }
    if (!center.every(usable) || !extent.every(usable) || !axis.every(usable) || !usable(r) ||
        (disc && !Math.hypot(...axis)) || r<0 || vm.warnings.size) return 'unknown';
    if (sample) {
      for (let j=0;j<samples;j++) {
        seedParticle(vm);
        sample(point);
        if (vm.warnings.size || !usable(point.x) || !usable(point.y) || !usable(point.z)) {
          at = 0;
          return 'unknown';
        }
        center[0]=point.x; center[1]=point.y; center[2]=point.z;
        mark(center,.012);
      }
      return 'sampled';
    }
    boundary(r);
    if (Array.isArray(direction)) {
      if (aimFailed || !vec(direction)) return 'partial';
      prepare(arrows,aimVars,emitter);
      const from = at;
      for (let j=0;j<(scatter ? 6 : 1);j++) {
        seedParticle(arrows);
        for (let i=0;i<3;i++) aimVec[i] = sign*dir[i]();
        if (arrows.warnings.size || !aimVec.every(usable)) { at = from; return 'partial'; }
        arrow(center,aimVec,scatter ? .19 : .29);
      }
    } else if (box || round) {
      for (const d of disc ? [u,v] : axes) {
        for (let i=0;i<3;i++) {
          start[i]=center[i]+d[i]*(box ? extent[i] : r);
          aimVec[i]=d[i]*sign*(direction === 'inwards' ? -1 : 1);
        }
        arrow(start,aimVec,.13);
      }
    }
    return entity ? 'entity' : scatter ? 'sampled' : '';
  }
  let lastTick: number | undefined;
  let lastEmitter: Readonly<Variables> | undefined;
  return (emitter?: Readonly<Variables>, tick = emitter?.['v.emitter_age']) => {
    if (result.revision && (!changing || (lastTick === tick && lastEmitter === emitter))) return result;
    lastTick = tick;
    lastEmitter = emitter;
    at = 0;
    dirty = false;
    result.outline = 0;
    result.note = draw(emitter);
    if (dirty || !result.revision || result.used !== at) result.revision++;
    result.used = at;
    return result;
  };
}
export type Guide = ReturnType<ReturnType<typeof compileGuide>>;
