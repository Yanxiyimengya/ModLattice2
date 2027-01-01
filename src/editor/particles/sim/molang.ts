// Small numeric language only. Neither the JSON nor Molang can call host code.
// Each expression is parsed once; the same closures run on a fixed simulation clock.
export const TICK = 1 / 60;
export const DEG = Math.PI / 180;
export const clamp = (n: number, low = 0, high = 1) => Math.max(low, Math.min(high, n));
export const object = (value: unknown): Record<string, unknown> =>
  value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {};
export type Variables = Record<string, number>;
export type Expr = () => number;
export type Compile = (value: unknown, fallback?: number) => Expr;
export function vector(expr: Compile, source: unknown, fallback = [0, 0, 0]) {
  const a = Array.isArray(source) ? source : [];
  return fallback.map((item, index) => expr(a[index], item));
}

const precedence = new Map([
  ['||', 1], ['&&', 2], ['==', 3], ['!=', 3],
  ['<', 4], ['<=', 4], ['>', 4], ['>=', 4],
  ['+', 5], ['-', 5], ['*', 6], ['/', 6], ['%', 6],
]);
function combine(operator: string, a: Expr, b: Expr): Expr {
  switch (operator) {
    case '+': return () => a() + b();
    case '-': return () => a() - b();
    case '*': return () => a() * b();
    case '/': return () => { const x = a(), y = b(); return y ? x / y : 0 };
    case '%': return () => { const x = a(), y = b(); return y ? x % y : 0 };
    case '>': return () => +(a() > b());
    case '<': return () => +(a() < b());
    case '>=': return () => +(a() >= b());
    case '<=': return () => +(a() <= b());
    case '==': return () => +(a() === b());
    case '!=': return () => +(a() !== b());
    case '&&': return () => +(!!a() && !!b());
    case '||': return () => +(!!a() || !!b());
    default: throw Error();
  }
}
const unary: Record<string, (a: number) => number> = {
  abs: Math.abs, ceil: Math.ceil, exp: Math.exp, floor: Math.floor, ln: Math.log,
  round: Math.round, sqrt: Math.sqrt, trunc: Math.trunc,
  sin: a => Math.sin(a * DEG), cos: a => Math.cos(a * DEG),
  asin: a => Math.asin(a) / DEG, acos: a => Math.acos(a) / DEG, atan: a => Math.atan(a) / DEG,
  min_angle: a => ((a + 180) % 360 + 360) % 360 - 180,
  hermite_blend: a => a * a * (3 - 2 * a),
};
const binary: Record<string, (a: number, b: number) => number> = {
  pow: Math.pow, min: Math.min, max: Math.max, mod: (a, b) => b ? a % b : 0,
  atan2: (a, b) => Math.atan2(a, b) / DEG,
};
function call(name: string, args: Expr[], random: Expr): Expr {
  const [a, b, c] = args;
  if (args.length === 1 && Object.hasOwn(unary, name)) {
    const f = unary[name];
    return () => f(a());
  }
  if (args.length === 2) {
    if (Object.hasOwn(binary, name)) {
      const f = binary[name];
      return () => f(a(), b());
    }
    if (name === 'random') return () => { const x = a(), y = b(); return x + (y - x) * random() };
    if (name === 'random_integer') return () => {
      const x = Math.ceil(a()), y = Math.floor(b());
      return x + Math.floor((y - x + 1) * random());
    };
  }
  if (args.length === 3) {
    if (name === 'clamp') return () => clamp(a(), b(), c());
    if (name === 'lerp') return () => { const x = a(); return x + (b() - x) * c() };
    if (name === 'lerprotate') return () => { const x = a(); return unary.min_angle(x + unary.min_angle(b() - x) * c()) };
  }
  throw Error();
}
export const variableName = (key: string) => key.toLowerCase().replace(/^variable\./, 'v.').replace(/^temp\./, 't.');
const isVariable = (key: string) => /^(v|t)\.[a-z_][a-z_\d.]*$/.test(key);
export class Molang {
  readonly emitter: Variables = Object.create(null);
  vars = this.emitter;
  readonly warnings = new Set<string>();
  remaining = 0;
  private state = 1;
  private parsed = 0;
  random = () => {
    // Mulberry32; isolated from Math.random and any other viewport.
    this.state = (this.state + 0x6d2b79f5) | 0;
    let n = Math.imul(this.state ^ (this.state >>> 15), 1 | this.state);
    n ^= n + Math.imul(n ^ (n >>> 7), 61 | n);
    return ((n ^ (n >>> 14)) >>> 0) / 4294967296;
  };
  reset(seed: number) {
    this.state = seed | 0;
    this.vars = this.emitter;
    for (const key of Object.keys(this.emitter)) delete this.emitter[key];
    this.beginTick();
  }
  beginTick() {
    this.remaining = 250000;
  }
  warn(key: string) {
    if (this.warnings.size < 32 || key === 'budget') this.warnings.add(key.slice(0, 96));
  }
  compile: Compile = (source, fallback = 0) => {
    if (source === undefined) return () => fallback;
    if (typeof source === 'number' && Number.isFinite(source)) return () => source;
    if (typeof source === 'boolean') return () => +source;
    const raw = typeof source === 'string' ? source : object(source).expression;
    try {
      if (typeof raw !== 'string' || raw.length > 1024 || (this.parsed += raw.length) > 65536) throw Error();
      const tokens = raw.toLowerCase().match(/(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?f?|[a-z_][a-z_\d.]*|&&|\|\||==|!=|<=|>=|\S/g);
      if (!tokens || tokens.length > 192) throw Error();
      const run = this.parse(tokens);
      const cost = tokens.length;
      return () => {
        if ((this.remaining -= cost) < 0) {
          this.warn('budget');
          return fallback;
        }
        const result = run();
        if (Number.isFinite(result)) return result;
        this.warn(raw);
        return fallback;
      };
    } catch {
      this.warn(typeof raw === 'string' && raw ? raw : 'Molang');
      return () => fallback;
    }
  };

  private parse(tokens: string[]): Expr {
    let at = 0;
    const take = (expected: string) => {
      if (tokens[at] !== expected) return false;
      at++;
      return true;
    };
    const expect = (token: string) => { if (!take(token)) throw Error() };
    const temp: Variables = Object.create(null);
    const tempKeys = new Set<string>();
    const atom = (): Expr => {
      if (take('(')) {
        const inner = expression();
        expect(')');
        return inner;
      }
      if (take('-')) { const inner = atom(); return () => -inner() }
      if (take('+')) return atom();
      if (take('!')) { const inner = atom(); return () => +!inner() }
      const token = variableName(tokens[at++]);
      if (/^[.\d]/.test(token)) {
        const n = Number(token.replace(/f$/, ''));
        if (!Number.isFinite(n)) throw Error();
        return () => n;
      }
      if (token === 'true') return () => 1;
      if (token === 'false') return () => 0;
      if (token === 'math.pi') return () => Math.PI;
      if (token === 'query.delta_time' || token === 'q.delta_time') return () => TICK;
      if (isVariable(token)) {
        if (token.startsWith('t.')) return () => temp[token] ?? 0;
        return () => {
          const result = this.vars[token] ?? this.emitter[token];
          if (result !== undefined) return result;
          this.warn(token);
          return 0;
        };
      }
      if (token.startsWith('math.') && take('(')) {
        const args: Expr[] = [expression()];
        while (take(',')) args.push(expression());
        expect(')');
        return call(token.slice(5), args, this.random);
      }
      throw Error();
    };
    const expression = (minimum = 0): Expr => {
      let result = atom();
      while ((precedence.get(tokens[at]) ?? -1) >= minimum) {
        const op = tokens[at++];
        result = combine(op, result, expression(precedence.get(op)! + 1));
      }
      if (minimum === 0 && take('?')) {
        const condition = result, yes = expression(), no = take(':') ? expression() : () => 0;
        result = () => condition() ? yes() : no();
      }
      return result;
    };

    const assignments: Expr[] = [];
    let result: Expr = () => 0;
    while (at < tokens.length) {
      const key = variableName(tokens[at]);
      if (isVariable(key) && tokens[at + 1] === '=') {
        at += 2;
        const value = expression();
        const local = key.startsWith('t.');
        if (local) tempKeys.add(key);
        assignments.push(() => {
          const n = value();
          return (local ? temp : this.vars)[key] = Number.isFinite(n) ? n : 0;
        });
        if (!take(';') && at !== tokens.length) throw Error();
      } else {
        const returns = take('return');
        if (assignments.length && !returns) throw Error();
        result = expression();
        take(';');
        if (at !== tokens.length) throw Error();
      }
    }
    if (!assignments.length) return result;
    return () => {
      for (const key of tempKeys) temp[key] = 0;
      for (const statement of assignments) statement();
      return result();
    };
  }
}
