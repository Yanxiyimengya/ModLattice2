import { type Expr, type Molang, clamp, object, variableName, vector } from './molang';
import type { Particle } from './index';

export function timedEntries(value: unknown, vm: Molang) {
  const entries = Object.entries(object(value));
  if (entries.length > 128) vm.warn('budget');
  return entries.slice(0, 128)
    .map(([key, item]) => ({ at: Number(key), item }))
    .filter(stop => Number.isFinite(stop.at))
    .sort((a, b) => a.at - b.at);
}
// Returns the index of the last stop at or before t, clamped to the first segment.
function segment(stops: { at: number }[], t: number) {
  let i = 0, j = stops.length;
  while (j - i > 1) {
    const middle = (i + j) >> 1;
    if (t < stops[middle].at) j = middle;
    else i = middle;
  }
  return i;
}

function curveValue(value: unknown, vm: Molang): Expr | undefined {
  const curve = object(value);
  const expr = vm.compile;
  const input = expr(curve.input);
  if (curve.type === 'bezier_chain') {
    const stops = timedEntries(curve.nodes, vm).map(({ at, item }) => {
      const node = object(item);
      return {
        at, left: expr(node.left_value ?? node.value ?? item), right: expr(node.right_value ?? node.value ?? item),
        leftSlope: expr(node.left_slope ?? node.slope), rightSlope: expr(node.right_slope ?? node.slope),
      };
    });
    if (stops.length < 2) return;
    return () => {
      const t = input(), i = segment(stops, t);
      const a = stops[i], b = stops[i + 1];
      if (t < a.at) return a.left();
      if (!b || a.at === b.at) return a.right();
      const dt = b.at - a.at, x = (t - a.at) / dt, y = 1 - x;
      // Cubic Hermite basis for equivalent Bezier handles at thirds of the segment.
      return y * y * ((1 + 2 * x) * a.right() + x * dt * a.rightSlope())
        + x * x * ((1 + 2 * y) * b.left() - y * dt * b.leftSlope());
    };
  }
  if (!Array.isArray(curve.nodes) || curve.nodes.length < 2 || curve.nodes.length > 128) return;
  const nodes = curve.nodes.map(node => expr(node));
  const horizontal = expr(curve.horizontal_range, 1);
  const parameter = () => clamp(input() / (horizontal() || 1));
  if (curve.type === 'bezier' && nodes.length === 4) return () => {
    const x = parameter(), y = 1 - x;
    return y * y * y * nodes[0]() + 3 * x * y * y * nodes[1]() + 3 * x * x * y * nodes[2]() + x * x * x * nodes[3]();
  };
  if (curve.type === 'catmull_rom' && nodes.length >= 4) return () => {
    // Bedrock treats the outermost two values as tangent controls only.
    const scaled = parameter() * (nodes.length - 3);
    const i = Math.min(nodes.length - 4, Math.floor(scaled)), x = scaled - i;
    const a = nodes[i](), b = nodes[i + 1](), c = nodes[i + 2](), d = nodes[i + 3]();
    return b + 0.5 * x * (c - a + x * (2 * a - 5 * b + 4 * c - d + x * (-a + 3 * b - 3 * c + d)));
  };
  if (curve.type === 'linear' || curve.type === undefined) return () => {
    const scaled = parameter() * (nodes.length - 1);
    const i = Math.min(nodes.length - 2, Math.floor(scaled));
    const left = nodes[i]();
    return left + (nodes[i + 1]() - left) * (scaled - i);
  };
}
export function compileCurves(source: unknown, vm: Molang) {
  const curves: { key: string; evaluate: Expr }[] = [];
  const entries = Object.entries(object(source));
  if (entries.length > 32) vm.warn('budget');
  for (const [name, value] of entries.slice(0, 32)) {
    const key = variableName(name);
    const evaluate = curveValue(value, vm);
    if (key.startsWith('v.') && key.length < 96 && evaluate) curves.push({ key, evaluate });
    else vm.warn(name);
  }
  return () => {
    for (const curve of curves) vm.vars[curve.key] = curve.evaluate();
  };
}

function channels(value: unknown, vm: Molang) {
  if (typeof value === 'string' && /^#(?:[0-9a-f]{2})?[0-9a-f]{6}$/i.test(value)) {
    const rgb = parseInt(value.slice(1), 16);
    // The dedicated particle tint reference specifies ARGB for 8-digit strings.
    value = [(rgb >>> 16 & 255) / 255, (rgb >>> 8 & 255) / 255, (rgb & 255) / 255, value.length === 9 ? (rgb >>> 24) / 255 : 1];
  } else if (value !== undefined && !Array.isArray(value)) vm.warn('particle_appearance_tinting.color');
  return vector(vm.compile, value, [1, 1, 1, 1]);
}
function compileTint(value: unknown, vm: Molang) {
  const { gradient, interpolant } = object(value);
  if (gradient === undefined) {
    const [r, g, b, a] = channels(value, vm);
    return (p: Particle) => {
      p.r = clamp(r()); p.g = clamp(g()); p.b = clamp(b()); p.a = clamp(a());
    };
  }
  const input = vm.compile(interpolant);
  if (Array.isArray(gradient) && gradient.length > 128) vm.warn('budget');
  const entries = Array.isArray(gradient)
    ? gradient.slice(0, 128).map((item, i) => ({ at: i / Math.max(1, gradient.length - 1), item }))
    : timedEntries(gradient, vm);
  if (!entries.length) {
    vm.warn('particle_appearance_tinting.gradient');
    entries.push({ at: 0, item: undefined });
  }
  const stops = entries.map(({ at, item }) => {
    const values = channels(item, vm);
    const fixed = typeof item === 'string' || Array.isArray(item) && item.length <= 4 && item.every(Number.isFinite);
    const rgba = fixed ? values.map(get => get()) : [0, 0, 0, 0];
    return { at, sample() {
      if (!fixed) for (let i = 0; i < 4; i++) rgba[i] = values[i]();
      return rgba;
    } };
  });
  return (p: Particle) => {
    const t = input(), i = segment(stops, t);
    const left = stops[i], right = stops[i + 1] || left;
    const f = left.at === right.at ? 0 : clamp((t - left.at) / (right.at - left.at));
    const a = left.sample(), b = f === 0 ? a : right.sample();
    p.r = clamp((1 - f) * a[0] + f * b[0]);
    p.g = clamp((1 - f) * a[1] + f * b[1]);
    p.b = clamp((1 - f) * a[2] + f * b[2]);
    p.a = clamp((1 - f) * a[3] + f * b[3]);
  };
}

export function compileAppearance(billboard: unknown, tint: unknown, vm: Molang) {
  const expr = vm.compile;
  const { size, uv, direction } = object(billboard);
  if (!billboard) vm.warn('minecraft:particle_appearance_billboard');
  const [width, height] = vector(expr, Array.isArray(size) ? size : [size, size], billboard ? [0.1, 0.1] : [0, 0]);
  const color = compileTint(object(tint).color, vm);
  const data = object(uv), book = object(data.flipbook);
  const w = Math.max(1, typeof data.texture_width === 'number' ? data.texture_width : 1);
  const h = Math.max(1, typeof data.texture_height === 'number' ? data.texture_height : 1);
  const [u, v] = vector(expr, book.base_UV ?? data.uv, [0, 0]);
  const [du, dv] = vector(expr, book.size_UV ?? data.uv_size, [1, 1]);
  const [su, sv] = vector(expr, book.step_UV, [0, 0]);
  const frames = expr(book.max_frame, 1), fps = expr(book.frames_per_second);
  const { mode, custom_direction, min_speed_threshold } = object(direction);
  const custom = mode === 'custom_direction' && vector(expr, custom_direction);
  const threshold = typeof min_speed_threshold === 'number' ? min_speed_threshold : 0.01;
  return (p: Particle) => {
    p.width = width(); p.height = height();
    if (custom) {
      p.dx = custom[0](); p.dy = custom[1](); p.dz = custom[2]();
    } else if (p.vx * p.vx + p.vy * p.vy + p.vz * p.vz >= threshold * threshold) {
      p.dx = p.vx; p.dy = p.vy; p.dz = p.vz;
    }
    p.u = u() / w; p.v = v() / h;
    p.du = du() / w; p.dv = dv() / h;
    if (data.flipbook) {
      const count = Math.max(1, Math.floor(frames()));
      const n = Math.max(0, Math.floor((book.stretch_to_lifetime ? p.age / p.lifetime * count : p.age * fps()) + 1e-9));
      const frame = book.loop ? n % count : Math.min(count - 1, n);
      p.u += su() * frame / w; p.v += sv() * frame / h;
    }
    color(p);
  };
}
