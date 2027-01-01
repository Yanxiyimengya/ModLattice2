// Side-effect-free subset for preview. No dynamic code generation, object
// traversal, assignments, statements, or implicit zero for unknown game state.
export type QueryContext = Record<string, number>;
type Eval = (context: QueryContext) => number;
const radians = Math.PI / 180;
const functions: Record<string, (...args: number[]) => number> = {
  abs: Math.abs, sqrt: Math.sqrt, ceil: Math.ceil, floor: Math.floor,
  min: Math.min, max: Math.max, pow: Math.pow, exp: Math.exp, ln: Math.log,
  sin: x => Math.sin(x * radians), cos: x => Math.cos(x * radians),
  asin: x => Math.asin(x) / radians, acos: x => Math.acos(x) / radians,
  atan: x => Math.atan(x) / radians, atan2: (y, x) => Math.atan2(y, x) / radians,
  mod: (a, b) => a % b, clamp: (x, lo, hi) => Math.max(lo, Math.min(hi, x)),
  lerp: (a, b, t) => a + (b - a) * t,
};
const operators: Record<string, [number, (a: number, b: number) => number]> = {
  '||': [1, (a, b) => +(!!a || !!b)], '&&': [2, (a, b) => +(!!a && !!b)],
  '==': [3, (a, b) => +(a === b)], '!=': [3, (a, b) => +(a !== b)],
  '<': [4, (a, b) => +(a < b)], '>': [4, (a, b) => +(a > b)],
  '<=': [4, (a, b) => +(a <= b)], '>=': [4, (a, b) => +(a >= b)],
  '+': [5, (a, b) => a + b], '-': [5, (a, b) => a - b],
  '*': [6, (a, b) => a * b], '/': [6, (a, b) => a / b],
};

function bounded(value: number): number {
  if (!Number.isFinite(value)) throw new Error();
  return value;
}

export function expressionCode(source:string){
  const code:(string|number)[]=[];
  if(source.length>1024)throw new Error('expression length');
  compile(source,code);
  return code;
}

function compile(source: string,code?:(string|number)[]): Eval {
  const tokens = source.toLowerCase().match(/(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?|[a-z_][\w.]*|==|!=|<=|>=|&&|\|\||\S/g) ?? [];
  if (!tokens.length || tokens.length > 256) throw new Error();
  let cursor = 0;
  function accept(token: string) {
    if (tokens[cursor] !== token) return false;
    cursor++;
    return true;
  }
  function expect(token: string) {
    if (!accept(token)) throw new Error();
  }
  function atom(): Eval {
    if (accept('(')) {
      const inner = expression();
      expect(')');
      return inner;
    }
    if (accept('-')) { const next = atom(); code?.push('neg'); return ctx => -next(ctx); }
    if (accept('!')) { const next = atom(); code?.push('!'); return ctx => +!next(ctx); }
    const token = tokens[cursor++];
    if (!token) throw new Error();
    if (token === 'math.pi') { code?.push(Math.PI); return () => Math.PI; }
    if (Number.isFinite(Number(token))) { code?.push(Number(token)); return () => Number(token); }
    if (token.startsWith('math.')) {
      const name = token.slice(5);
      if (!Object.hasOwn(functions, name)) throw new Error();
      const fn = functions[name];
      expect('(');
      const args = [expression()];
      while (accept(',')) args.push(expression());
      expect(')');
      if (args.length !== fn.length) throw new Error();
      code?.push(name);
      return ctx => bounded(fn(...args.map(arg => arg(ctx))));
    }
    const name = token.replace(/^q\./, 'query.').replace(/^v\./, 'variable.').replace(/^c\./, 'context.');
    if (!/^(query|variable|context)\.[a-z_]\w*$/.test(name)) throw new Error();
    code?.push(name);
    return ctx => bounded(Object.hasOwn(ctx, name) ? ctx[name] : NaN);
  }
  function expression(min = 0): Eval {
    let left = atom();
    while (Object.hasOwn(operators, tokens[cursor])) {
      const op = tokens[cursor];
      const [rank, apply] = operators[op];
      if (rank < min) break;
      cursor++;
      const first = left, second = expression(rank + 1);
      code?.push(op);
      left = ctx => {
        const value = first(ctx);
        if (op === '&&' && !value) return 0;
        if (op === '||' && value) return 1;
        return bounded(apply(value, second(ctx)));
      };
    }
    if (!min && accept('?')) {
      const condition = left, yes = expression();
      expect(':');
      const no = expression();
      code?.push('?:');
      return ctx => condition(ctx) ? yes(ctx) : no(ctx);
    }
    return left;
  }
  const result = expression();
  if (cursor !== tokens.length) throw new Error();
  return result;
}

// Cache syntax, never query results. Both time and preview context can change
// when seeking back and forth or switching an item between first/third person.
const expressions = new Map<string, Eval | null>();
export function evaluate(source: string, context: QueryContext): number | undefined {
  if (source.length > 1024) return;
  let fn = expressions.get(source);
  if (fn === undefined) {
    try { fn = compile(source); } catch { fn = null; }
    if (expressions.size >= 512) expressions.clear();
    expressions.set(source, fn);
  }
  try { return fn?.(context); } catch { return; }
}
