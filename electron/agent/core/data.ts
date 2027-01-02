import * as jsonc from 'jsonc-parser';
import type { Node, ParseError } from 'jsonc-parser';
const { createScanner, parseTree } = jsonc;
// jsonc-parser exposes its enum at runtime but declares an ambient const
// enum. Also type-check this shared protocol under Vue isolatedModules.
const {
  SyntaxKind,
}: {
  SyntaxKind: Record<'EOF' | 'OpenBraceToken' | 'OpenBracketToken' | 'CloseBraceToken' | 'CloseBracketToken', number>;
} = jsonc;

export type Scalar = string | number | boolean | null;
export type Json = Scalar | Json[] | Dict;
export type Dict = { [key: string]: Json };
const utf8 = new TextEncoder();
export const bytes = (s: string) => utf8.encode(s).byteLength;
export const object = (x: unknown): x is Dict => typeof x === 'object' && x !== null && !Array.isArray(x);
export const own = (x: object, key: string) => Object.hasOwn(x, key);
export const safeKey = (k: string) =>
  k !== '__proto__' &&
  k !== 'prototype' &&
  k !== 'constructor' &&
  !/[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/u.test(k);
export const validName = (s: unknown): s is string =>
  typeof s === 'string' && /^[A-Za-z][A-Za-z0-9_-]{0,63}$/.test(s) && safeKey(s);

export const codes = [
  'invalid_json',
  'bad_args',
  'missing_snapshot',
  'unknown_tool',
  'not_offered',
  'too_large',
  'denied',
  'read_only',
  'wrong_resource',
  'ambiguous_texture',
  'image_rejected',
  'effort_rejected',
  'image_request_failed',
  'provider_auth',
  'scope_changed',
  'conflict',
  'not_found',
  'invalid_resource',
  'invalid_plan',
  'tool_error',
  'output_rejected',
  'verification_failed',
  'change_pending',
  'not_ready',
  'timeout',
  'interrupted',
  'cancelled',
  'uncertain',
  'concurrent',
  'corrupt',
  'limit',
  'context_full',
  'stalled',
  'input_type',
  'protocol',
  'incomplete',
  'partial_scan',
  'provider_error',
  'provider_unavailable',
  'provider_network',
  'provider_request',
  'provider_quota',
  'content_filtered',
  'model_refused',
  'output_limit',
  'rate_limited',
  'unsupported',
  'consent_pending',
  'sensitive',
] as const;
export type Code = (typeof codes)[number];
// One exhaustive policy map for recoverable model/tool failures. These classes
// describe a next safe action, never grant access or certify an effect.
export type FaultClass='input'|'route'|'inspect'|'refresh'|'verify'|'reduce'|'temporary'|
  'configuration'|'authority'|'control'|'receipt'|'integrity'|'consent'|'stalled'|'format';
const faultClasses={
  invalid_json:'input',bad_args:'input',missing_snapshot:'input',unknown_tool:'route',not_offered:'route',
  too_large:'reduce',denied:'authority',read_only:'authority',wrong_resource:'input',
  ambiguous_texture:'inspect',image_rejected:'configuration',effort_rejected:'configuration',
  image_request_failed:'configuration',provider_auth:'configuration',scope_changed:'authority',
  conflict:'refresh',not_found:'inspect',invalid_resource:'input',invalid_plan:'input',
  tool_error:'inspect',output_rejected:'configuration',verification_failed:'verify',
  change_pending:'verify',not_ready:'inspect',timeout:'temporary',interrupted:'control',
  cancelled:'control',uncertain:'receipt',concurrent:'integrity',corrupt:'integrity',
  limit:'reduce',context_full:'reduce',stalled:'stalled',input_type:'input',
  protocol:'format',incomplete:'format',partial_scan:'inspect',provider_error:'temporary',
  provider_unavailable:'temporary',provider_network:'temporary',provider_request:'configuration',
  provider_quota:'configuration',content_filtered:'configuration',model_refused:'configuration',output_limit:'reduce',
  rate_limited:'temporary',unsupported:'route',consent_pending:'consent',sensitive:'authority',
} as const satisfies Record<Code,FaultClass>;
export const faultClass=(code:Code):FaultClass=>faultClasses[code];
// Never attach a provider body, headers, exception text or arbitrary provider IDs.
export type ToolCallIssue = 'invalid_type'|'invalid_index'|'ambiguous_fragment'|'invalid_id'|
  'duplicate_id'|'index_conflict'|'id_conflict'|'single_call_required';
export type ProviderDiagnostic = {
  stage:'connect'|'http'|'stream'|'decode'|'request';
  httpStatus?:number;
  // Fixed vocabulary only. No wire values or arbitrary property names.
  frame?:{format:'sse'|'json';number:number;bytes:number;at:string;shape:string;jsonOffset?:number;
    toolIssue?:ToolCallIssue;batchSize?:number};
  // Only a short numeric API error code or a known system network constant.
  detailCode?:string;
  signal?:'content_filter'|'refusal'|'length'|'server_error'|'rate_limit'|'quota'|'invalid_request'|
    'error'|'unexpected_response'|'connection_lost'|'timeout';
};
export class Fault extends Error {
  provider?:ProviderDiagnostic;
  // UTF-16 offset into the rejected JSON document, never its contents.
  jsonOffset?:number;
  atProvider(details:ProviderDiagnostic) {
    this.provider=details;
    return this;
  }
  constructor(
    readonly code: Code,
    readonly transient = false,
    readonly feedback?: string,
    readonly retryAfterMs?: number,
    // Exact replacement input is produced only by a trusted tool preflight.
    readonly repair?: { tool: string; input?: Dict }
  ) {
    super(code);
  }
}
// An explicit error response from an adapter is distinct from losing
// the transport after dispatch. It never authorizes an automatic replay.
export class ToolReplyError extends Fault {
  constructor(message:string){super('tool_error',false,message);}
}
// Only trusted local planning/guard callbacks can prove the commit has not begun.
export class PreCommitRejection extends Fault {}
export function fail(code: Code): never {
  throw new Fault(code);
}
export function check(ok: unknown, code: Code): asserts ok {
  if (!ok) fail(code);
}
export function codeOf(error: unknown, fallback: Code = 'tool_error'): Code {
  return error instanceof Fault && codes.includes(error.code) ? error.code : fallback;
}

// The scanner bounds nesting before recursive descent. The tree also supplies exact
// offsets for edits. JSON.parse supplies standard JSON number and escape semantics.
export function strictTree(raw: string, cap = 65_536): Node {
  check(typeof raw === 'string' && bytes(raw) <= cap, 'too_large');
  function malformed(offset:number):never{
    const error=new Fault('invalid_json');
    error.jsonOffset=offset;
    throw error;
  }
  const scan = createScanner(raw, false);
  let depth = 0,
    count = 0;
  for (let t = scan.scan(); t !== SyntaxKind.EOF; t = scan.scan()) {
    if (t === SyntaxKind.OpenBraceToken || t === SyntaxKind.OpenBracketToken) depth++;
    if (t === SyntaxKind.CloseBraceToken || t === SyntaxKind.CloseBracketToken) depth--;
    if(depth<0||depth>48||++count>200_000)malformed(scan.getTokenOffset());
  }
  const errors: ParseError[] = [];
  const tree = parseTree(raw, errors, { disallowComments: true, allowTrailingComma: false });
  if(!tree||errors.length)malformed(errors[0]?.offset??0);
  function visit(node: Node) {
    if (node.type === 'object') {
      const names = new Set<string>();
      for (const property of node.children ?? []) {
        const k = property.children![0]!.value as string;
        if(names.has(k)||!safeKey(k))malformed(property.offset);
        names.add(k);
      }
    }
    if (node.type === 'number'&&!Number.isFinite(node.value))malformed(node.offset);
    for (const child of node.children ?? []) visit(child);
  }
  visit(tree);
  return tree;
}
export function parse(raw: string, cap?: number): Json {
  strictTree(raw, cap);
  try {
    return JSON.parse(raw) as Json;
  } catch {
    return fail('invalid_json');
  }
}
export function record(raw: string, cap?: number): Dict {
  const d = parse(raw, cap);
  check(object(d), 'invalid_json');
  return d;
}

// Reject getters, inherited objects, sparse arrays, undefined and non-finite numbers
// before using values across a tool boundary. A trusted adapter still runs as host code.
export function data(value: unknown, cap = 65_536): Json {
  let budget = cap,
    nodes = 0;
  function walk(x: unknown, depth: number): Json {
    check(++nodes <= 16_384 && depth <= 32 && (budget -= 1) >= 0, 'too_large');
    if (x === null || typeof x === 'boolean') return x;
    if (typeof x === 'string') {
      check((budget -= bytes(x)) >= 0, 'too_large');
      return x;
    }
    if (typeof x === 'number' && Number.isFinite(x)) return x;
    if (Array.isArray(x)) {
      check(x.length <= 4096 && Object.getPrototypeOf(x) === Array.prototype, 'output_rejected');
      const a: Json[] = [];
      for (let i = 0; i < x.length; i++) {
        const desc = Object.getOwnPropertyDescriptor(x, String(i));
        check(desc && 'value' in desc, 'output_rejected');
        a.push(walk(desc.value, depth + 1));
      }
      return a;
    }
    check(object(x) && [null, Object.prototype].includes(Object.getPrototypeOf(x)), 'output_rejected');
    const result: Dict = {};
    for (const k of Object.keys(x)) {
      const desc = Object.getOwnPropertyDescriptor(x, k);
      check(safeKey(k) && desc && 'value' in desc, 'output_rejected');
      check((budget -= bytes(k)) >= 0, 'too_large');
      result[k] = walk(desc.value, depth + 1);
    }
    return result;
  }
  const out = walk(value, 0);
  check(bytes(JSON.stringify(out)) <= cap, 'too_large');
  return out;
}

export function canonical(x: Json): string {
  if (Array.isArray(x)) return '[' + x.map(canonical).join(',') + ']';
  if (object(x))
    return (
      '{' +
      Object.keys(x)
        .sort()
        .map((k) => JSON.stringify(k) + ':' + canonical(x[k]!))
        .join(',') +
      '}'
    );
  return JSON.stringify(x);
}

// Defense in depth. Positive field selection and endpoint checks are the
// boundaries. This detector cannot classify arbitrary confidential information.
const credential =
  /(?:\b(?:sk|pk)-(?:proj-|ant-)?[A-Za-z0-9_-]{12,}|\b(?:github_pat_|gh[pousr]_)[A-Za-z0-9_]{12,}|\bAKIA[A-Z0-9]{16}|\bBearer\s+[^\s"']{5,}|-----BEGIN [^-\r\n]*PRIVATE KEY-----|\b(?:password|api[_ -]?key|access[_ -]?token|secret|authorization|cookie|private[_ -]?key|refresh[_ -]?token)\b["']?\s*[:=]\s*\S+)/i;
export function noSecrets(text: string): void {
  check(!credential.test(text), 'sensitive');
}
export function clean(text: string): string {
  return text.replace(/[\u0000-\u0008\u000b-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/gu, '');
}
export function safeResult(x: unknown, cap = 32_768): Json {
  const y = data(x, cap);
  function inspect(v: Json) {
    if (typeof v === 'string') {
      noSecrets(v);
      check(clean(v) === v, 'output_rejected');
    } else if (Array.isArray(v)) v.forEach(inspect);
    else if (object(v)) Object.values(v).forEach(inspect);
  }
  noSecrets(JSON.stringify(y));
  inspect(y);
  return y;
}

// Check the entire message before truncating. Only the message is diagnostic
// data, never a stack, request body, credential or arbitrary thrown object.
export function diagnosticText(message:string, guard?:(text:string)=>void):string|undefined {
  try {
    const text=clean(message).trim();
    if(!text || /data:[^,]*;base64,|[A-Za-z0-9+/]{256,}/i.test(text))return;
    guard?.(text);
    noSecrets(text);
    return safeResult(text.slice(0,900),4096) as string;
  } catch { return; }
}

export function abortCode(signal: AbortSignal): Code {
  return signal.reason === 'cancel' ? 'cancelled' : signal.reason === 'timeout' ? 'timeout' : 'interrupted';
}
export function alive(signal: AbortSignal) {
  if (signal.aborted) fail(abortCode(signal));
}
