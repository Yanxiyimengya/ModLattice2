import { DEG, TICK, type Molang, object, vector } from './molang';
import type { Particle } from './index';
import type { compileEvents } from './events';

const shapes = ['point', 'custom', 'box', 'sphere', 'disc', 'entity_aabb'] as const;
export function emission(components: Record<string, unknown>) {
  const selected = shapes.filter(key => components['minecraft:emitter_shape_' + key]);
  const kind = selected[0];
  const raw = components['minecraft:emitter_shape_' + kind];
  const shape = object(raw);
  return { kind, shape, valid: selected.length === 1 && raw === shape };
}

export function normalAxes(axis: unknown) {
  return axis === 'x' ? [1, 0, 0] : axis === 'z' ? [0, 0, 1] : [0, 1, 0];
}

// The sampler and viewport use the same orthonormal basis, including both poles.
export function discBasis(nx: number, ny: number, nz: number, out: number[]) {
  const norm = Math.hypot(nx, ny, nz);
  if (norm) { nx /= norm; ny /= norm; nz /= norm }
  else ny = 1;
  const horizontal = Math.hypot(nx, nz);
  const ux = horizontal ? nz / horizontal : 1, uz = horizontal ? -nx / horizontal : 0;
  out[0] = ux; out[1] = 0; out[2] = uz;
  out[3] = ny * uz; out[4] = nz * ux - nx * uz; out[5] = -ny * ux;
  return norm;
}

export function compileSpawn(components: Record<string, unknown>, vm: Molang) {
  const { kind, shape } = emission(components);
  const expr = vm.compile, random = vm.random;
  const offset = vector(expr, kind === 'entity_aabb' ? undefined : shape.offset);
  const radius = expr(shape.radius, 1);
  const half = vector(expr, shape.half_dimensions);
  const direction = Array.isArray(shape.direction) && vector(expr, shape.direction);
  const normal = vector(expr, shape.plane_normal, normalAxes(shape.plane_normal));
  const axes: number[] = [];
  const speed = components['minecraft:particle_initial_speed'];
  const initial = Array.isArray(speed) ? vector(expr, speed) : [expr(speed)];
  const spin = object(components['minecraft:particle_initial_spin']);
  const rotation = expr(spin.rotation), angular = expr(spin.rotation_rate);
  return (p: Particle) => {
    let x = 0, y = 0, z = 0;
    if (kind === 'disc') {
      const r = radius() * (shape.surface_only ? 1 : Math.sqrt(random()));
      const theta = random() * 2 * Math.PI;
      const a = Math.cos(theta) * r, b = Math.sin(theta) * r;
      discBasis(normal[0](),normal[1](),normal[2](),axes);
      x = a * axes[0] + b * axes[3];
      y = b * axes[4];
      z = a * axes[2] + b * axes[5];
    } else if (kind === 'sphere') {
      const r = radius() * (shape.surface_only ? 1 : Math.cbrt(random()));
      const vertical = random() * 2 - 1, horizontal = Math.sqrt(1 - vertical * vertical);
      const theta = random() * 2 * Math.PI;
      x = r * horizontal * Math.cos(theta); y = r * vertical; z = r * horizontal * Math.sin(theta);
    } else if (kind === 'box') {
      const w = Math.abs(half[0]()), h = Math.abs(half[1]()), d = Math.abs(half[2]());
      x = (2 * random() - 1) * w; y = (2 * random() - 1) * h; z = (2 * random() - 1) * d;
      if (shape.surface_only) {
        const face = random() * (w * h + h * d + d * w), sign = random() < 0.5 ? -1 : 1;
        if (face < w * h) z = sign * d;
        else if (face < w * h + h * d) x = sign * w;
        else y = sign * h;
      }
    }
    p.x = x + offset[0](); p.y = y + offset[1](); p.z = z + offset[2]();
    if (initial.length === 3) {
      p.vx = initial[0](); p.vy = initial[1](); p.vz = initial[2]();
    } else {
      if (direction) { x = direction[0](); y = direction[1](); z = direction[2]() }
      const k = initial[0]() * (shape.direction === 'inwards' ? -1 : 1) / (Math.hypot(x, y, z) || 1);
      p.vx = x * k; p.vy = y * k; p.vz = z * k;
    }
    p.dx = 0; p.dy = 1; p.dz = 0;
    p.rotation = rotation() * DEG;
    p.spin = angular() * DEG;
  };
}

export function compileMotion(c: Record<string, unknown>, vm: Molang, events: ReturnType<typeof compileEvents>) {
  const expr = vm.compile;
  const dynamic = object(c['minecraft:particle_motion_dynamic']);
  const parametric = object(c['minecraft:particle_motion_parametric']);
  const acceleration = vector(expr, dynamic.linear_acceleration), drag = expr(dynamic.linear_drag_coefficient);
  const angular = expr(dynamic.rotation_acceleration), spinDrag = expr(dynamic.rotation_drag_coefficient);
  const relative = Array.isArray(parametric.relative_position) && vector(expr, parametric.relative_position);
  const rotation = parametric.rotation !== undefined && expr(parametric.rotation);
  const direction = Array.isArray(parametric.direction) && vector(expr, parametric.direction);
  const coefficients = c['minecraft:particle_kill_plane'];
  const plane = Array.isArray(coefficients) && vector(expr, coefficients, [0, 0, 0, 0]);

  // No world is loaded in the viewport. Only the reference grid intersects a particle.
  const collision = object(c['minecraft:particle_motion_collision']);
  const enabled = !!c['minecraft:particle_motion_collision'] && expr(collision.enabled, 1);
  const collisionRadius = expr(collision.collision_radius, 0.05);
  const restitution = expr(collision.coefficient_of_restitution), friction = expr(collision.collision_drag);
  const onImpact = (Array.isArray(collision.events) ? collision.events.slice(0, 16) : [collision.events]).map(raw => {
    const { event, min_speed } = object(raw);
    return { speed: typeof min_speed === 'number' ? min_speed : 0, run: events.trigger(event) };
  });
  if (enabled) vm.warn('minecraft:particle_motion_collision');
  return (p: Particle, born = false) => {
    const x = p.x, y = p.y, z = p.z;
    if (relative) {
      p.x = relative[0](); p.y = relative[1](); p.z = relative[2]();
      if (!born) {
        p.vx = (p.x - x) / TICK; p.vy = (p.y - y) / TICK; p.vz = (p.z - z) / TICK;
      }
    } else if (!born) {
      // Integrate a - k*v for the current frame, using trapezoidal displacement.
      const k = drag(), factor = Math.exp(-k * TICK);
      const dt = Math.abs(k) < 1e-8 ? TICK : (1 - factor) / k;
      const vx = p.vx, vy = p.vy, vz = p.vz;
      p.vx = factor * vx + acceleration[0]() * dt;
      p.vy = factor * vy + acceleration[1]() * dt;
      p.vz = factor * vz + acceleration[2]() * dt;
      p.x += (vx + p.vx) * TICK / 2; p.y += (vy + p.vy) * TICK / 2; p.z += (vz + p.vz) * TICK / 2;
    }
    if (direction) { p.vx = direction[0](); p.vy = direction[1](); p.vz = direction[2]() }
    if (rotation) p.rotation = rotation() * DEG;
    else if (!born) {
      const spin = p.spin;
      p.spin += (angular() * DEG - spin * spinDrag()) * TICK;
      p.rotation += (spin + p.spin) * TICK / 2;
    }
    if (!born && plane) {
      const a = plane[0](), b = plane[1](), c = plane[2](), d = plane[3]();
      const before = a * x + b * y + c * z + d, after = a * p.x + b * p.y + c * p.z + d;
      if (before !== 0 && before * after <= 0) return true;
    }
    if (!born && enabled && enabled()) {
      const floor = collisionRadius();
      if (p.y <= floor && p.vy < 0 && y >= floor) {
        for (const { speed, run } of onImpact) if (-p.vy >= speed) run();
        if (collision.expire_on_contact) return true;
        p.y = floor;
        p.vy *= -restitution();
        const length = Math.hypot(p.vx, p.vz);
        const f = Math.max(0, 1 - friction() * TICK / (length || 1));
        p.vx *= f; p.vz *= f;
      }
    }
    if (!Number.isFinite(p.x + p.y + p.z + p.rotation)) {
      vm.warn('particle_motion_dynamic');
      return true;
    }
    return false;
  };
}
