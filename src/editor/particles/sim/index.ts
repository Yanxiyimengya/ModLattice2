import { Molang, TICK, object, type Variables } from './molang';
import { compileSpawn, compileMotion } from './motion';
import { compileAppearance, compileCurves } from './appearance';
import { compileEvents } from './events';
import {particlePair} from '../../../../electron/platforms/bedrock/particles/combinations';

export { TICK };
export const MAX_PARTICLES = 4096;
const MAX_BIRTHS = 4096;
const EPS = 1e-9;
const known = new Set([
  'emitter_initialization', 'emitter_lifetime_events', 'emitter_lifetime_expression',
  'emitter_lifetime_once', 'emitter_lifetime_looping', 'emitter_local_space',
  'emitter_rate_instant', 'emitter_rate_steady', 'emitter_rate_manual',
  'emitter_shape_point', 'emitter_shape_custom', 'emitter_shape_disc', 'emitter_shape_box', 'emitter_shape_sphere',
  'particle_appearance_billboard', 'particle_appearance_tinting', 'particle_appearance_lighting',
  'particle_initialization', 'particle_initial_speed', 'particle_initial_spin',
  'particle_lifetime_events', 'particle_lifetime_expression', 'particle_kill_plane',
  'particle_motion_collision', 'particle_motion_dynamic', 'particle_motion_parametric',
].map(key => 'minecraft:' + key));

// Instances are intentionally mutable and pooled. Keep this object outside Vue reactivity.
// World coordinates are blocks, +Y up; size in native units, rotation in radians,
// RGBA in [0,1], UV origin top-left, normalized to texture size.
export class Particle {
  x = 0; y = 0; z = 0;
  vx = 0; vy = 0; vz = 0;
  dx = 0; dy = 1; dz = 0;
  width = 0; height = 0; rotation = 0; spin = 0;
  r = 1; g = 1; b = 1; a = 1;
  u = 0; v = 0; du = 1; dv = 1;
  age = 0; lifetime = 0; born = 0;
  vars!: Variables;
}

function compileEffect(document: unknown, vm: Molang) {
  const effect = object(object(document).particle_effect);
  const components = object(effect.components);
  const expr = vm.compile;
  const get = (key: string) => components['minecraft:' + key];
  for (const key of Object.keys(components)) if (!known.has(key)) vm.warn(key);
  for (const group of ['emitter_shape_', 'emitter_lifetime_', 'emitter_rate_']) {
    const keys = Object.keys(components).filter(key => key.startsWith('minecraft:' + group) && key !== 'minecraft:emitter_lifetime_events');
    if (keys.length !== 1 && !(keys.length===2 && particlePair(keys[0],keys[1]))) vm.warn(group + '*');
  }
  const events = compileEvents(effect.events, vm);
  const emitter = object(get('emitter_initialization'));
  const lifetime = object(get('emitter_lifetime_looping') ?? get('emitter_lifetime_once'));
  const expression = object(get('emitter_lifetime_expression'));
  const steady = object(get('emitter_rate_steady'));
  const particle = object(get('particle_initialization'));
  const life = object(get('particle_lifetime_expression'));
  if (!get('particle_lifetime_expression')) vm.warn('minecraft:particle_lifetime_expression');
  if (get('emitter_rate_manual')) vm.warn('minecraft:emitter_rate_manual');
  return {
    events,
    emitterEvents: events.lifecycle(get('emitter_lifetime_events')),
    particleEvents: events.lifecycle(get('particle_lifetime_events')),
    initialize: expr(emitter.creation_expression),
    update: expr(emitter.per_update_expression),
    looping: !!get('emitter_lifetime_looping'),
    controlled: !!get('emitter_lifetime_expression') && !get('emitter_lifetime_once'),
    active: expr(lifetime.active_time),
    sleep: expr(lifetime.sleep_time),
    activate: expr(expression.activation_expression, 1),
    expire: expr(expression.expiration_expression),
    steady: !!get('emitter_rate_steady'),
    burst: expr(object(get('emitter_rate_instant')).num_particles, get('emitter_rate_instant') ? 10 : get('emitter_rate_manual') ? 1 : 0),
    rate: expr(steady.spawn_rate, 1),
    limit: expr(steady.max_particles, 50),
    spawn: compileSpawn(components, vm),
    curves: compileCurves(effect.curves, vm),
    maxAge: expr(life.max_lifetime, life.expiration_expression === undefined ? 1 : Number.MAX_SAFE_INTEGER),
    kill: expr(life.expiration_expression),
    particleUpdate: expr(particle.per_update_expression),
    particleRender: expr(particle.per_render_expression),
    motion: compileMotion(components, vm, events),
    appearance: compileAppearance(get('particle_appearance_billboard'), get('particle_appearance_tinting'), vm),
  };
}

export class ParticleSimulation {
  private readonly vm = new Molang();
  private readonly effect;
  private readonly staticWarnings: string[];
  private readonly pool: Particle[] = [];
  private seed: number;
  private frame = 0;
  private loopStart = 0;
  private active = 0;
  private duration = 0;
  private expired = false;
  private emitting = false;
  private limit = 0;
  private interval = 0;
  private elapsed = 0;
  private births = 0;
  readonly particles: Particle[] = [];
  readonly warnings = this.vm.warnings;
  spawned = 0;
  dropped = 0;

  constructor(document: unknown, seed = 1) {
    this.effect = compileEffect(document, this.vm);
    this.staticWarnings = Array.from(this.warnings);
    this.seed = seed;
    this.reset(seed);
  }
  get emitter(): Readonly<Variables> { return this.vm.emitter }
  get time() { return this.frame * TICK }
  get done() { return this.expired && !this.particles.length }
  get eventsFired() { return this.effect.events.fired }

  reset(seed = this.seed) {
    this.seed = seed;
    this.warnings.clear();
    for (const key of this.staticWarnings) this.warnings.add(key);
    this.pool.push(...this.particles);
    this.particles.length = this.frame = this.spawned = this.dropped = this.births = 0;
    this.expired = false;
    this.vm.reset(seed);
    this.effect.events.reset();
    this.startLoop(true);
  }

  // At most one native loop transition per tick, even when both durations are zero.
  private startLoop(first = false) {
    const { vm, effect: f } = this;
    this.loopStart = this.frame;
    vm.emitter['v.emitter_age'] = 0;
    vm.emitter['v.emitter_random_1'] = vm.random();
    vm.emitter['v.emitter_random_2'] = vm.random();
    vm.emitter['v.emitter_random_3'] = vm.random();
    vm.emitter['v.emitter_random_4'] = vm.random();
    if (first) f.initialize();
    this.active = f.controlled ? Infinity : Math.max(0, f.active());
    this.duration = this.active + (f.looping ? Math.max(0, f.sleep()) : 0);
    vm.emitter['v.emitter_lifetime'] = f.controlled ? 0 : this.active;
    if (first) f.emitterEvents.create();
    f.emitterEvents.advance(-1, 0);
    this.elapsed = this.interval = 0;
    this.limit = Math.max(0, Math.floor(f.limit()));
    this.emitting = !!f.activate();
    if (this.emitting && !f.steady) this.emit(f.burst());
    if (!f.looping && (this.duration === 0 || f.expire())) this.finishEmitter();
  }

  private finishEmitter() {
    this.expired = true;
    this.effect.emitterEvents.expire();
  }

  private emit(count: number) {
    const requested = Math.max(0, Math.floor(count));
    const accepted = Math.min(requested, MAX_BIRTHS - this.births, MAX_PARTICLES - this.particles.length);
    if (accepted < requested) {
      this.vm.warn('budget');
      this.dropped += requested - accepted;
    }
    this.births += accepted;
    for (let i = 0; i < accepted; i++) this.birth();
  }

  private steady(seconds: number) {
    if (seconds <= EPS) return;
    const { effect: f, vm } = this;
    this.elapsed += seconds;
    // Re-evaluate the native rate for each emission, never iterate through a backlog
    // of skipped births when the emitter's own limit or the preview cap is reached.
    for (;;) {
      if (!this.interval) {
        const rate = f.rate();
        if (!(rate > 0)) { this.elapsed = 0; return }
        this.interval = 1 / rate;
      }
      if (this.elapsed + EPS < this.interval) return;
      if (this.particles.length >= this.limit || this.particles.length >= MAX_PARTICLES || this.births >= MAX_BIRTHS) {
        if (this.particles.length < this.limit) {
          vm.warn('budget');
          this.dropped += Math.max(1, Math.floor(this.elapsed / this.interval + EPS));
        }
        this.elapsed = 0;
        return;
      }
      this.elapsed = Math.max(0, this.elapsed - this.interval);
      this.interval = 0;
      this.emit(1);
    }
  }

  private birth() {
    const { vm, effect: f } = this;
    const p = this.pool.pop() ?? new Particle();
    this.spawned++;
    p.age = 0;
    p.born = this.frame;
    vm.vars = p.vars = {
      'v.particle_age': 0, 'v.particle_lifetime': 0,
      'v.particle_random_1': vm.random(), 'v.particle_random_2': vm.random(),
      'v.particle_random_3': vm.random(), 'v.particle_random_4': vm.random(),
    };
    vm.vars['v.particle_lifetime'] = p.lifetime = Math.max(0, f.maxAge());
    f.curves();
    f.spawn(p);
    f.particleEvents.create();
    f.particleEvents.advance(-1, 0);
    if (!p.lifetime || f.kill() || f.motion(p, true)) {
      f.particleEvents.expire();
      this.pool.push(p);
    } else {
      f.particleRender();
      f.appearance(p);
      this.particles.push(p);
    }
    vm.vars = vm.emitter;
  }

  private tick() {
    const { vm, effect: f, particles } = this;
    this.frame++;
    this.births = 0;
    vm.beginTick();
    f.events.beginTick();
    const age = (this.frame - this.loopStart) * TICK;
    if (!this.expired) {
      vm.emitter['v.emitter_age'] = age;
      f.update();
      f.emitterEvents.advance(age - TICK, age);
    }

    let kept = 0;
    for (const p of particles) {
      vm.vars = p.vars;
      vm.vars['v.particle_age'] = p.age = (this.frame - p.born) * TICK;
      f.curves();
      f.particleUpdate();
      f.particleEvents.advance(p.age - TICK, Math.min(p.lifetime, p.age));
      if (p.age + EPS >= p.lifetime || f.kill() || f.motion(p)) {
        f.particleEvents.expire();
        this.pool.push(p);
      } else {
        f.particleRender();
        f.appearance(p);
        particles[kept++] = p;
      }
    }
    particles.length = kept;
    vm.vars = vm.emitter;
    if (this.expired) return;
    if (f.expire()) { this.finishEmitter(); return }

    const enabled = !!f.activate();
    if (enabled) {
      if (f.steady) this.steady(Math.max(0, TICK - Math.max(0, age - this.active)));
      else if (!this.emitting) this.emit(f.burst());
    }
    this.emitting = enabled;
    if (age + EPS >= this.duration) {
      if (f.looping) this.startLoop();
      else this.finishEmitter();
    }
  }

  step(ticks = 1) {
    const count = Math.min(360, Math.floor(ticks));
    for (let i = 0; i < count; i++) {
      if (this.done) { this.frame += count - i; break }
      this.tick();
    }
  }

  // A seek can span several animation frames. No wall-clock state or skipped simulation
  // ticks affect the result. Callers can keep the previous GPU buffer until this returns true.
  seek(seconds: number, maxTicks = 360): boolean {
    const target = Number.isFinite(seconds) ? Math.max(0, Math.round(seconds / TICK)) : 0;
    if (target < this.frame) this.reset();
    this.step(Math.min(maxTicks, target - this.frame));
    return this.frame === target;
  }
}
