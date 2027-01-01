const strengths = ['none','minimal','low','medium','high','xhigh','max'] as const;
export const levels = [...strengths, 'thinking'] as const;
export type Effort = typeof levels[number];
// Only these additional API controls may be learned from a model directory.
// Never use a directory-supplied property name, URL, request body or header.
export type ThinkingControl = 'enable_thinking' | 'adaptive' | { min: number; max: number; output?: number };
export type Route = 'chat-completions'|'messages'|'responses';
export type Vendor = 'compatible'|'deepseek'|'openai'|'anthropic';
export interface Controls {efforts?:Effort[];thinking?:ThinkingControl}
export interface Capabilities extends Controls {
  vision?:boolean;tools?:boolean;defaultEffort?:Effort;
  context?:number;input?:number;output?:number;
}
export interface Match extends Capabilities {source:string}
export const routeFor=(vendor:Vendor):Route=>vendor==='openai'?'responses':vendor==='anthropic'?'messages':'chat-completions';
const common: Effort[] = ['low','medium','high'];
const deep: Effort[] = ['low','high','max'];

type RecordValue = Record<string, unknown>;
const record = (value: unknown): RecordValue =>
  value && typeof value === 'object' && !Array.isArray(value) ? value as RecordValue : {};

const supported = (v: unknown) => v === true || record(v).supported === true;
const unavailable = (v: unknown) => v === false || record(v).supported === false;
const positive = (v: unknown): v is number => typeof v === 'number' && Number.isSafeInteger(v) && v > 0;

function declaredLevels(declared: unknown): Effort[] | undefined {
  const info = record(declared);
  if (unavailable(declared)) return [];
  const list = Array.isArray(declared) ? declared : info.supported_levels ?? info.enum ?? info.levels ?? info.values;
  if (Array.isArray(list)) {
    const allowed = new Set(list.map(item => {
      if (typeof item === 'string') return item;
      const entry = record(item);
      if (entry.supported !== false) return entry.effort ?? entry.value ?? entry.id;
    }));
    return strengths.filter(level => allowed.has(level));
  }
  if (strengths.some(level => level in info)) return strengths.filter(level => supported(info[level]));
}

// Legacy Messages thinking is measured per response. Never invent a ceiling
// when the model supplies neither a range nor its output capacity.
function thinkingRange(value: unknown, output: unknown) {
  const { min, max } = record(value);
  if (min !== undefined && !positive(min) || max !== undefined && !positive(max)) return;
  const floor = Math.max(1024, min ?? 1024);
  const limit = positive(output) ? output : undefined;
  const ceiling = Math.min(max ?? Infinity, limit ? limit - 1 : Infinity);
  if (positive(ceiling) && ceiling >= floor) return { min: floor, max: ceiling, output: limit };
}

export function cleanControl(value: unknown, vendor: Vendor): ThinkingControl | undefined {
  if (vendor === 'compatible' && value === 'enable_thinking') return value;
  if (vendor !== 'anthropic') return;
  if (value === 'adaptive') return value;
  const data = record(value);
  if (positive(data.min) && positive(data.max)) return thinkingRange(data, data.output);
}

// A route-specific declaration replaces the model-wide one. A boolean
// "reasoning" capability alone says nothing about user-selectable controls.
export function directoryControls(row: RecordValue, vendor: Vendor): Controls {
  const route = routeFor(vendor);
  const api = record(record(row.api)[route]);
  const local = record(api.capabilities).reasoning;
  const caps = local == null ? record(row.capabilities) : record(api.capabilities);
  const reasoning = caps.reasoning ?? row.reasoning ?? row.enable_reason;
  if (unavailable(reasoning)) return { efforts: [] };
  const info = record(reasoning);
  const source = local == null ? row : api;
  const params = record(source.parameters);
  const declared = info.effort ?? source.effort ?? source.reasoning_effort_support_list ?? source.supported_reasoning_efforts ?? source.reasoning_efforts ??
    caps.reasoning_effort ?? caps.effort ?? params.reasoning_effort ?? source.reasoning_effort;
  const listed = (name: string) => Array.isArray(source.supported_parameters) && source.supported_parameters.includes(name);
  const named = declaredLevels(declared);
  const types = unavailable(caps.thinking) ? {} : record(record(caps.thinking).types);
  const adaptive = vendor === 'anthropic' && (supported(types.adaptive) ||
    info.toggle === true && !unavailable(types.adaptive) && (!info.budget || !!named?.length));
  const toggle = info.toggle === true || row.enable_reason===true || Array.isArray(record(source.effort).supported_levels);
  const enable = vendor === 'compatible' && !unavailable(params.enable_thinking) &&
    (toggle && info.effort!==undefined || listed('enable_thinking') || supported(params.enable_thinking) ||
    record(params.enable_thinking).type === 'boolean');
  const canDisable = vendor === 'deepseek' && toggle || enable ||
    vendor === 'anthropic' && !unavailable(types.disabled) && (toggle || supported(types.disabled));
  const choices: Effort[] = canDisable ? ['none'] : [];
  if (vendor === 'anthropic' && !adaptive && (declared === undefined || unavailable(declared)) &&
      (info.budget || supported(types.enabled))) {
    const range = thinkingRange(info.budget, row.max_tokens ?? record(row.limit).output);
    if (!range) return { efforts: [] };
    if (range.max > range.min) choices.push('high');
    choices.push('max');
    return { efforts: choices, thinking: range };
  }
  const thinking = enable ? 'enable_thinking' : adaptive ? 'adaptive' : undefined;
  const values = named ?? (supported(declared) || listed('reasoning_effort') ? presets(vendor, String(row.id)) : []);
  for (const level of values) {
    if (level === 'none' && vendor === 'anthropic' && unavailable(types.disabled)) continue;
    if (!choices.includes(level)) choices.push(level);
  }
  if (!choices.some(level => level !== 'none')) {
    if (enable || adaptive || vendor === 'deepseek' && toggle) choices.push('thinking');
    else if (vendor === 'anthropic' && !values.length && canDisable) return { efforts: [] };
  }
  if (choices.length) return { efforts: choices, ...(thinking && { thinking }) };
  if (named || reasoning !== undefined || declared !== undefined || listed('reasoning_effort')) return { efforts: [] };
  return {};
}

const extended: Effort[] = [...common, 'xhigh'];
const peak: Effort[] = [...extended, 'max'];

// Only match known product IDs (including dated snapshots), never display
// names, arbitrary future version numbers or an entire provider.
function presets(vendor: Vendor, model: string): Effort[] {
  const id = model.toLowerCase().split('/').at(-1)!.replace(/-\d{4}-?\d\d-?\d\d$/, '');
  if (/^deepseek-(?:flash|v4(?:\.1)?-flash(?:-vision)?(?:-\d{4})?|v4-pro)$/.test(id))
    return vendor === 'anthropic' ? deep : ['none', ...deep];
  if (vendor === 'anthropic' || vendor === 'compatible') {
    if (/^claude-(?:opus|sonnet)-4[.-]6$/.test(id)) return [...common,'max'];
    if (/^claude-opus-4[.-]5$/.test(id)) return common;
    if (/^claude-(?:opus|sonnet|fable)-(?:4[.-][789]|5(?:[.-][01])?)$/.test(id)) return peak;
  }
  if (vendor !== 'openai' && vendor !== 'compatible') return [];
  if (/^(?:o1|o3|o3-mini|o4-mini|gpt-5(?:\.1)?-codex(?:-mini)?)$/.test(id)) return common;
  if (/^gpt-5(?:-mini|-nano)?$/.test(id)) return ['minimal', ...common];
  if (id === 'gpt-5.1') return ['none', ...common];
  if (id === 'gpt-5-pro') return ['high'];
  if (/^gpt-5\.[245]-pro$/.test(id)) return ['medium','high','xhigh'];
  if (/^gpt-5\.(?:1-codex-max|[23]-codex)$/.test(id)) return extended;
  if (/^gpt-5\.(?:[25]|4(?:-mini|-nano)?)$/.test(id)) return ['none',...extended];
  if (/^gpt-5\.6(?:-sol|-terra|-luna)?$/.test(id)) return ['none',...peak];
  if (vendor === 'openai') {
    if (/^gpt-6(?:-sol|-luna|\.1-terra)$/.test(id)) return ['none',...peak];
    if (/^gpt-6\.(?:[12]-sol|3-astra)$/.test(id)) return peak;
  }
  return [];
}

export function effortLevels({ vendor, model, efforts, effortOverride, catalog }: Controls & { model:string; vendor:Vendor; effortOverride?:Effort[]; catalog?:Match }): readonly Effort[] {
  return effortOverride ?? efforts ?? catalog?.efforts ?? presets(vendor, model);
}

// A compatible server can advertise just an ID. In that case the user may
// explicitly select the boolean API instead of guessing it from the model ID.
export function switchOverride(vendor: Vendor, override?: readonly Effort[]) {
  return vendor === 'compatible' && Array.isArray(override) &&
    override.length === 2 && override.includes('none') && override.includes('thinking');
}

export function manualLevels(vendor: Vendor, entry: Controls = {}): readonly Effort[] {
  if (entry.efforts?.includes('thinking') || typeof entry.thinking === 'object') return entry.efforts ?? [];
  if (vendor === 'anthropic') return entry.efforts?.includes('none') ? ['none', ...peak] : peak;
  return vendor === 'deepseek' ? ['none', ...deep] : strengths;
}

export function capabilities(row:RecordValue,vendor:Vendor):Capabilities{
  const route=record(record(row.api)[routeFor(vendor)]);
  const caps=record(row.capabilities);
  const inputs=row.input_modalities??record(row.modalities).input??record(row.architecture).input_modalities;
  const features:Capabilities=directoryControls(row,vendor);
  const vision=row.enable_vision_input??record(caps.image_input).supported;
  if(typeof vision==='boolean')features.vision=vision;
  else if(Array.isArray(inputs)&&inputs.length&&inputs.every(x=>typeof x==='string'))
    features.vision=inputs.some(x=>x==='image'||x.startsWith('image/'));
  const tools=record(record(route.capabilities).tools).supported??caps.tools??row.supports_tools;
  if(supported(tools)||unavailable(tools))features.tools=supported(tools);
  const reasoning=record(record(route.capabilities).reasoning??caps.reasoning);
  const defaultLevel=record(row.effort).default_level??record(reasoning.default).value??row.default_reasoning_effort;
  if(features.efforts?.includes(defaultLevel as Effort))features.defaultEffort=defaultLevel as Effort;
  const limit=record(row.limit);
  const set=(key:'context'|'input'|'output',values:unknown[],min=2048)=>{
    const n=values.find(x=>positive(x)&&x>=min&&x<=60_000_000);
    if(typeof n==='number')features[key]=n;
  };
  set('context',[row.context_length,row.context_window,row.max_context_length,row.max_model_len,limit.context]);
  set('input',[row.max_input_tokens,row.input_token_limit,limit.input]);
  set('output',[row.max_output_tokens,row.max_completion_tokens,row.output_token_limit,
    vendor==='anthropic'?row.max_tokens:undefined,limit.output],1);
  return features;
}
