import { toolInputBytes } from './budget';
import type { Authority } from './authority';
import type { DigestHost } from './runtime';
import {
  bytes,
  canonical,
  check,
  data,
  noSecrets,
  object,
  own,
  record,
  safeKey,
  validName,
  type Dict,
  type Json,
} from './data';
import type { Access, Outcome, ReadTool, Step, Tool, ToolSpec } from './protocol';
import { args, shape, str, int, validate, normalizeArgs, type Schema, type Shape } from './schema';
import { genericDomain, type ToolDomain } from './domain';

const accessTypes: Record<Access, true> = {
  read:true, draft:true, create:true, import:true, save:true, batch:true, delete:true,
  export:true, undoCreate:true, mcp:true, command:true, network:true, external:true,
};

const find: ReadTool = {
  name: 'find_tools',
  version: '1',
  access: 'read',
  description: 'Load tools via exact names or topics. list:true browses permitted names/access; offset pages.',
  input: shape({ query: str(192),queries:{type:'array',minItems:1,maxItems:8,items:str(192)},list:{type:'boolean'},offset:int(0,512) },[]),
  run() {
    return [];
  }, // Resolved against the current authority by Catalog.
};
const rankKey = (s: string) =>
  s
    .toLowerCase()
    .split(/[^a-z0-9\u3400-\u9fff]+/u)
    .filter(Boolean);
function score(tool: Tool, prompt: string) {
  const keys = [...new Set([...rankKey(tool.name), ...(tool.tags ?? []), ...rankKey(tool.description)])];
  return keys.reduce((s, k) => s + (k.length > 1 && prompt.includes(k.toLowerCase()) ? k.length : 0), 0);
}
const spec = ({ name, description, input }: Tool): ToolSpec => ({ name, description, input });

export class Catalog {
  readonly #tools = new Map<string, Tool>();
  // Cache only deterministic catalog metadata. Always re-evaluate authority
  // before selecting a page. Project reads and MCP observations stay live.
  readonly #searches = new Map<string,readonly string[]>();
  readonly fingerprint: string;
  constructor(host: DigestHost, tools: readonly Tool[], private domain:ToolDomain=genericDomain) {
    check(tools.length <= 512, 'too_large');
    for (const tool of [find, ...tools]) {
      check(
        validName(tool.name) &&
          typeof tool.access === 'string' && Object.hasOwn(accessTypes, tool.access) &&
          tool.name !== 'make_plan' &&
          !this.#tools.has(tool.name) &&
          typeof tool.version === 'string' &&
          tool.version.length > 0 &&
          tool.description.length <= 512,
        'bad_args'
      );
      check(tool.input.type === 'object' && tool.input.additionalProperties === false, 'bad_args');
      const fixed = { ...tool, input: structuredClone(tool.input), tags: [...(tool.tags ?? [])] };
      check(bytes(JSON.stringify(fixed.input)) <= 8192, 'too_large');
      this.#tools.set(tool.name, Object.freeze(fixed));
    }
    this.fingerprint = this.#digest(host);
  }
  #digest(host:DigestHost,previous=false) {
    const specs=Array.from(this.#tools.values(), (t) => ({ ...spec(t), access: t.access, version: t.version,
      ...(t.access !== 'read' && t.evidence ? {evidence:t.evidence} : {}) }));
    const rows=previous?structuredClone(specs):specs;
    if(previous)for(const row of rows)if(row.access!=='mcp')this.domain.previousInput?.(row);
    return host.digest(canonical(data(rows,1024*1024)));
  }
  matchesPreviousInput(host:DigestHost, fingerprint:string) {
    return !!this.domain.previousInput && this.#digest(host,true)===fingerprint;
  }
  resolve(authority:Authority,name:string) {
    const tool=this.#tools.get(name);
    return tool && authority.allows(tool.access,name) ? tool : undefined;
  }
  visible(authority:Authority,name:string) {
    return !!this.resolve(authority,name);
  }
  discovery(){return structuredClone(spec(find))}
  normalize(name:string,input:Dict):Dict {
    const tool=this.get(name);
    // MCP pins are exact, externally agreed schemas. Do not rewrite their arguments.
    if(tool.access==='mcp')return tool.normalizeInput?.(input)??input;
    let value=normalizeArgs(tool.input,input);
    if(name==='find_tools'){
      if(typeof value.queries==='string'&&value.queries!=='')value.queries=[value.queries];
      if(value.query===''&&(value.list===true||Array.isArray(value.queries)&&value.queries.length))delete value.query;
      if(value.list===true&&Array.isArray(value.queries)&&!value.queries.length)delete value.queries;
      if(value.offset!==undefined&&value.list===undefined&&value.query===undefined&&value.queries===undefined)value.list=true;
    }
    value=this.domain.normalizeInput?.(name,value)??value;
    return tool.normalizeInput?.(value)??value;
  }
  inputHint(name:string,input:Dict):string|undefined {
    if(name==='find_tools')return 'Use list:true with optional offset, OR query (one tool/topic), OR queries (several tool names/topics). Do not combine these modes.';
    const tool=this.get(name);
    return (this.domain.inputHint?.(name,input)??tool.description).slice(0,480);
  }
  get(name: string) {
    const tool = this.#tools.get(name);
    check(tool, 'unknown_tool');
    return tool;
  }
  #allowed(auth: Authority): Tool[] {
    return [...this.#tools.values()].filter(
      (t) => t !== undefined && t.name !== find.name && auth.allows(t.access, t.name)
    );
  }
  #sorted(auth: Authority, query: string) {
    const q = query.toLowerCase();
    return this.#allowed(auth)
      .map((t) => ({ t, n: score(t, q) }))
      .sort((a, b) => b.n - a.n || a.t.name.localeCompare(b.t.name));
  }
  offer(auth: Authority, query: string, recent: string[], max: number, focus?:(name:string)=>boolean): ToolSpec[] {
    const allowed = this.#allowed(auth);
    const all=focus ? allowed.filter(t=>focus(t.name)||recent.includes(t.name)) : allowed;
    if (all.length===allowed.length && all.length<=max) return structuredClone(all.map(spec));
    if (all.length<max) return structuredClone([...all,find].map(spec));
    const enabled=new Set(all);
    const sorted = this.#sorted(auth, query).map(({ t }) => t).filter(t=>enabled.has(t));
    const byName = new Map(sorted.map((t) => [t.name, t]));
    const priority = recent.filter((n) => byName.has(n)).map((n) => byName.get(n)!);
    const selected = [...new Set([...priority, ...sorted])].slice(0, max - 1);
    return structuredClone([...selected, find].map(spec));
  }
  directory(auth:Authority,offset=0) {
    const allowed=this.#allowed(auth).sort((a,b)=>a.name.localeCompare(b.name));
    const page=allowed.slice(offset,offset+40);
    return {available:page.map(t=>({name:t.name,access:t.access})),total:allowed.length,
      next:offset+page.length<allowed.length?offset+page.length:null};
  }
  search(auth: Authority, query: string, max: number): string[] {
    const key=query.trim().toLowerCase();
    const exact=this.resolve(auth,key);
    if(exact&&exact.name!==find.name)return [key];
    let ranked=this.#searches.get(key);
    if(!ranked){
      ranked=[...this.#tools.values()].filter(t=>t.name!==find.name)
        .map(t=>({name:t.name,n:score(t,key)})).filter(r=>r.n>0)
        .sort((a,b)=>b.n-a.n||a.name.localeCompare(b.name)).map(r=>r.name);
      if(this.#searches.size>=64)this.#searches.delete(this.#searches.keys().next().value!);
      this.#searches.set(key,ranked);
    }
    return ranked.filter(n=>this.visible(auth,n)).slice(0,Math.min(8,max-1));
  }
}

// A reference is a whole value, never an executable expression or string template.
function reference(x: Json): string[] | undefined {
  if (!object(x) || !own(x, '$ref')) return;
  check(
    Object.keys(x).length === 1 &&
      typeof x.$ref === 'string' &&
      /^(0|[1-9]\d*)(\.[A-Za-z0-9_]{1,64}){0,8}$/.test(x.$ref),
    'invalid_plan'
  );
  const path = x.$ref.split('.');
  check(path.every(safeKey), 'invalid_plan');
  return path;
}
function validateStepInput(schema: Schema, x: Json, i: number) {
  const ref = reference(x);
  if (ref) {
    check(Number(ref[0]) < i, 'invalid_plan');
    return;
  }
  if (schema.type === 'object' && object(x)) {
    check(
      schema.required.every((k) => own(x, k)),
      'bad_args'
    );
    for (const [k, value] of Object.entries(x)) {
      check(own(schema.properties, k), 'bad_args');
      validateStepInput(schema.properties[k]!, value, i);
    }
  } else if (schema.type === 'array' && Array.isArray(x)) {
    check(x.length >= schema.minItems && (schema.maxItems === undefined || x.length <= schema.maxItems), 'bad_args');
    for (const value of x) validateStepInput(schema.items, value, i);
  } else validate(schema, x);
}
export function validatePlan(steps: Step[], catalog: Catalog, auth: Authority) {
  check(Array.isArray(steps) && steps.length > 0, 'invalid_plan');
  const copy = data(steps, toolInputBytes) as unknown as Step[];
  noSecrets(JSON.stringify(copy));
  for (const [i, step] of copy.entries()) {
    check(
      step &&
        typeof step.title === 'string' &&
        step.title.trim() &&
        step.title.length <= 120 &&
        !/[\x00-\x1f\u202a-\u202e\u2066-\u2069]/u.test(step.title) &&
        validName(step.tool) &&
        step.tool !== find.name &&
        object(step.input) &&
        !own(step.input, '$ref'),
      'invalid_plan'
    );
    const tool = catalog.get(step.tool);
    check(auth.allows(tool.access, tool.name), 'denied');
    step.input=catalog.normalize(step.tool,step.input);
    validateStepInput(tool.input, step.input, i);
  }
  return copy;
}
export function resolveInput(schema: Shape, input: Dict, completed: Outcome[], normalize?:(input:Dict)=>Dict): Dict {
  function resolve(x: Json): Json {
    const path = reference(x);
    if (path) {
      const r = completed[Number(path.shift())]?.result;
      check(r?.ok, 'invalid_plan');
      let v: Json = r.value;
      for (const key of path) {
        check((object(v) || Array.isArray(v)) && own(v, key) && key !== 'length', 'invalid_plan');
        v = (v as Dict)[key]!;
      }
      // References cannot amplify large blobs or trigger a second evaluation.
      check(!object(v) && !Array.isArray(v), 'invalid_plan');
      return v;
    }
    if (Array.isArray(x)) return x.map(resolve);
    if (object(x)) return Object.fromEntries(Object.entries(x).map(([k, v]) => [k, resolve(v)]));
    return x;
  }
  const resolved=resolve(input);
  check(object(resolved),'bad_args');
  return args(schema,normalize?normalize(resolved):resolved);
}

export function planSpec(): ToolSpec {
  return {
    name: 'make_plan',
    description:
      'Submit one ordered plan. inputJson is a JSON object string. To use a previous scalar result use {"$ref":"0.field"} as a value. Steps are zero-based.',
    input: shape({
      steps: {
        type: 'array',
        minItems: 1,
        items: shape({
          title: str(120),
          tool: str(64), // validatePlan checks the full registry, including cold tools.
          inputJson: str(toolInputBytes),
        }),
      },
    }),
  };
}
export function decodePlan(specification: ToolSpec, input: Dict): Step[] {
  const normalized=normalizeArgs(specification.input,input);
  if(Array.isArray(normalized.steps)){
    normalized.steps=normalized.steps.map(step=>object(step)&&object(step.inputJson)
      ? {...step,inputJson:JSON.stringify(step.inputJson)}:step);
  }
  const a = args(specification.input, normalized);
  return (a.steps as Dict[]).map((s) => ({
    title: s.title as string,
    tool: s.tool as string,
    input: record(s.inputJson as string, toolInputBytes),
  }));
}
