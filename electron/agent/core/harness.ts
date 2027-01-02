import {beginMemory,rememberTurn,memoryNotes,type TaskMemory} from './memory';
import { genericDomain, type ToolDomain } from './domain';
import type { AgentRuntime } from './runtime';
import { Observations } from './observations';
import { supply } from './supply';
import { type ApprovalRequest, Authority, type Binding } from './authority';
import { Catalog, decodePlan, planSpec, resolveInput, validatePlan } from './catalog';
import { estimate, pack } from './context';
import {allowedWireBytes,replyBytes,reviewBytes,toolInputBytes,transportContextCeiling} from './budget';
import {
  alive,
  bytes,
  canonical,
  check,
  codeOf,
  faultClass,
  diagnosticText,
  data,
  fail,
  Fault,
  ToolReplyError,
  PreCommitRejection,
  noSecrets,
  object,
  own,
  safeResult,
  validName,
  type Code,
  type Dict,
  type Json,
} from './data';
import { collect } from './model';
import { args, validate, argumentIssue } from './schema';
import { MemoryStore, type Store } from './store';
import { canResume } from './protocol';
import type {
  Call,
  EventKind,
  Evidence,
  Exchange,
  FileDiff,
  Invocation,
  Limits,
  LimitFailure,
  Metrics,
  Model,
  Outcome,
  Proposal,
  Progress,
  Report,
  Result,
  RunEvent,
  RunOptions,
  Status,
  Step,
  TaskInput,
  Tool,
  Turn,
} from './protocol';

const accessFailure=(code:Code)=>['denied','read_only','not_offered','unknown_tool','sensitive'].includes(code);

export const defaults: Readonly<Limits> = Object.freeze({
  maxOffered: 12,
  contextTokens: transportContextCeiling,
  modelMs: 60_000,
  toolMs: 5000,
  approvalMs: 90_000,
});
const emptyMetrics = (): Metrics => ({
  modelRequests: 0,
  toolCalls: 0,
  executions: 0,
  reviews: 0,
  retries: 0,
  compactions: 0,
  estimatedInput: 0,
  estimatedOutput: 0,
  reportedInput: 0,
  reportedOutput: 0,
  reportedCached: 0,
  usageReports: 0,
  authorizedBytes: 0,
  wallMs: 0,
});
interface Pending {
  invalidBatch?:{index:number;issue:string;first:number}[];
  picture?: string;
  thinking?: string;
  thinkingMs?: number;
  text: string;
  calls: Call[];
  outcomes: Outcome[];
  operation?: string;
  effectArmed?: boolean;
  reviewed?: Invocation['reviewed'];
  // Set by the host after collecting the complete response, never by the model.
  unlisted?:string[];
}
interface Snapshot {
  format: 1;
  normalizedArgs?:1;
  id: string;
  binding: Binding;
  registry: string;
  model?: Report['model'];
  mode: TaskInput['mode'];
  ask?: boolean;
  reviewFirst?: boolean;
  proposal?: Proposal;
  continuation?: boolean;
  continuationRetry?: boolean;
  goal: string;
  context?: string;
  limits: Limits;
  steps?: Step[];
  directCommand?: boolean;
  researchTurns?: number;
  planIssue?: Code;
  approvedPlan?: string;
  require: Evidence[];
  progress: Progress[];
  // Local display only. Keep diffs out of model observations and later tasks.
  diffs?:Record<string,FileDiff[]>;
  prior: Exchange[];
  memory:TaskMemory;
  remembered:number;
  turns: Turn[];
  pending?: Pending;
  // Keep the exact reviewed preview for a later receipt lookup, outside
  // the model-visible tool results. Never dispatch these operations again.
  outstanding?: Record<string,NonNullable<Invocation['reviewed']>>;
  retryStep?:true;
  status: Status;
  reason?: Code;
  seq: number;
  recent: string[];
  discoveredAt?: number;
  delivered?: string[];
  partial?: string[];
  refusals?: string[];
  repair?: {reason:Code; tried:Code[]};
  nonStreaming?:boolean;
  singleToolRetry?:true;
  remainingPlan?:Code;
  emptyPlanReplies?:number;
  verifyIssue?:boolean;
  unverified?:string[];
  rejectedEdits?:string[];
  checkPending?:boolean;
  checkDebts?:{key:string;surface:'disk'|'draft';revision:string}[];
  outputRecovery?:boolean;
  discoveredTools?:string[];
  evidenceRetry?:boolean;
  completionRetry?:boolean;
  missingChecks?:string[];
  adjustedWindow?:number;
  contextRejects?:number;
  limitFailure?:LimitFailure;
  providerFailure?:Report['providerFailure'];
  audit: RunEvent[];
  metrics: Metrics;
}
interface Services {
  host: AgentRuntime;
  domain: ToolDomain;
  investigator?:boolean;
  catalog: Catalog;
  authority: Authority;
  model?: Model;
  store: Store;
  hint?: (call: Call, code: Code) => string | undefined;
  focus?: (topic:string,previous:readonly Outcome[])=>(name:string)=>boolean;
}
export interface HarnessOptions {
  domain?: ToolDomain;
  investigator?:boolean;
  tools: readonly Tool[];
  authority: Authority;
  model?: Model;
  store?: Store;
  limits?: Partial<Limits>;
  hint?: Services['hint'];
  focus?: Services['focus'];
}
function containsFields(value: Json, fields?: Dict) {
  return Object.entries(fields ?? {}).every(
    ([k, expected]) => object(value) && own(value, k) && canonical(value[k]!) === canonical(expected)
  );
}
// Host-only projection after authenticated storage and project binding checks.
export function checkpointReport(payload: string,changesProject:Authority['changesProject']) {
  return report(JSON.parse(payload) as Snapshot,changesProject);
}
// A diagnostic view is not a resumable checkpoint. Never serialize its binding,
// approval tokens, reviewed continuation, private context or prior prompt history.
export function checkpointDiagnostic(payload:string,changesProject:Authority['changesProject']) {
  const s=JSON.parse(payload) as Snapshot;
  const p=s.pending, finished=p?.outcomes.length??0;
  const audit=Array.isArray(s.audit)?s.audit.filter(e=>e.kind!=='delta'&&e.kind!=='thinking').map(e=>{
    if(e.kind!=='review'&&e.kind!=='decision')return e;
    // IDs/hashes in a live decision may authenticate approval. Preserve the
    // decision and correlation to the operation, not its capability token.
    const {id: _id,hash: _hash,...info}=e.info;
    return {...e,info};
  }):undefined;
  return {
    report:report(s,changesProject),
    audit,
    ...(p?{pending:{
      calls:p.calls.slice(finished).map((call,i)=>({
        call,state:i===0&&p.operation?'recorded-unconfirmed' as const:'not-dispatched' as const,
        ...(i===0&&p.operation?{operation:p.operation,effectArmed:!!p.effectArmed}:{})
      })),
      ...(finished===0?{partialTurn:{text:p.text,thinking:p.thinking,thinkingMs:p.thinkingMs,picture:p.picture}}:{})
    }}:{})
  };
}
// Only dialogue crosses task boundaries. Omit old context, binary media, tool
// results and call IDs. An approved operation belongs to its original run.
function dialogue(s:Snapshot,changesProject:Authority['changesProject']) {
  const turns=s.turns.concat(s.pending ? [{text:s.pending.text,outcomes:s.pending.outcomes}] : []);
  const answer=turns.at(-1)?.text ?? '';
  const receipts=turns.flatMap(t=>t.outcomes).flatMap(({call,result})=>{
    if (!changesProject(call.name) || !result.ok || !object(result.value)) return [];
    const {resource,path,identifier,saved,changed,verified}=result.value;
    if (!saved && !changed) return [];
    return [{tool:call.name,resource,path,identifier,saved,changed,verified,
      ...(result.value.deleted ? {removed:result.value.removed} : {})}];
  });
  const pending=s.proposal && (s.pending?.calls[s.pending.outcomes.length] ?? (s.steps && {steps:s.steps}));
  const previous=(s.prior ?? []).flatMap(ex=>{
    const last=ex.turns.at(-1)?.text;
    return last ? [{goal:ex.goal,turns:[{text:last,outcomes:[]}]}] : [];
  });
  const text=[answer,
    receipts.length && 'Previous operations: '+JSON.stringify(receipts.slice(-8)),
    pending && 'Proposed only, not executed: '+JSON.stringify(pending),
  ].filter(Boolean).join('\n');
  const history:Exchange[]=previous;
  if (text) history.push({goal:s.goal,memory:s.memory,turns:[{text,outcomes:[]}]});
  while (history.length>1 && bytes(JSON.stringify(history))>262_144) history.shift();
  return {history, answer, changed:!!receipts.length, proposal:s.proposal};
}
export function checkpointDialogue(payload:string,changesProject:Authority['changesProject']) {
  return dialogue(JSON.parse(payload) as Snapshot,changesProject);
}
// A subsequent user message can replace a deferred preview. Leave the audit
// and completed operations intact, but retire the stale execution in storage.
export function supersedeProposal(payload:string) {
  const s=JSON.parse(payload) as Snapshot;
  if (s.status!=='waiting' || !s.proposal || s.pending?.effectArmed) return;
  s.status='cancelled';
  s.reason='cancelled';
  delete s.proposal;
  if (s.pending?.outcomes.length)
    s.turns.push({
      text: s.pending.text,
      ...(s.pending.thinking ? { thinking: s.pending.thinking } : {}),
      ...(s.pending.thinkingMs !== undefined ? { thinkingMs: s.pending.thinkingMs } : {}),
      outcomes: s.pending.outcomes,
    });
  delete s.pending;
  for (const step of s.progress) if (step.state==='running' || step.state==='pending') step.state='skipped';
  return JSON.stringify(s);
}
function localDiff(details:Json) {
  const edits:FileDiff[]=[];
  if (!object(details)) return edits;
  const files=Array.isArray(details.files)?details.files:[details];
  for (const file of files) {
    if (!object(file) || typeof file.path!=='string') continue;
    for (const part of Array.isArray(file.patches)?file.patches:[file.edit]) {
      if (!object(part) || typeof part.removed!=='string' || typeof part.inserted!=='string') continue;
      edits.push({path:file.path,removed:part.removed,inserted:part.inserted,
        ...(typeof part.pointer==='string'?{pointer:part.pointer}:{})});
    }
  }
  return edits;
}
function report(s: Snapshot,changesProject:Authority['changesProject']): Report {
  const turns = s.pending?.outcomes.length
    ? [
        ...s.turns,
        {
          text: s.pending.text,
          ...(s.pending.thinking ? { thinking: s.pending.thinking } : {}),
          ...(s.pending.thinkingMs !== undefined ? { thinkingMs: s.pending.thinkingMs } : {}),
          ...(s.pending.picture ? { picture: s.pending.picture } : {}),
          outcomes: s.pending.outcomes,
        },
      ]
    : s.turns;
  const evidence = s.verifyIssue||s.missingChecks?.length ? 'unmet' : !s.require.length
    ? 'not_requested'
    : s.status === 'succeeded'
      ? 'satisfied'
      : ['paused', 'waiting', 'running', 'uncertain'].includes(s.status)
        ? 'pending'
        : 'unmet';
  const outcomes=turns.flatMap(t=>t.outcomes);
  const changes=outcomes.flatMap(({operation,call,result})=>{
    if (!changesProject(call.name) || !result.ok || !object(result.value)) return [];
    const v=result.value;
    if (!(v.saved || v.changed || v.removed)) return [];
    const paths=new Set<string>();
    for (const entry of [v.path ?? v.resource,...[v.files,v.companions,v.removed,v.updated].flatMap(a=>Array.isArray(a)?a:[])]) {
      const path=object(entry)?entry.path:entry;
      if (typeof path==='string') paths.add(path);
    }
    const edits=s.diffs?.[operation];
    return [{operation,tool:call.name,paths:[...paths],saved:!!(v.saved || v.removed),verified:v.verified===true,
      ...(edits?{edits}:{})}];
  });
  const denied=outcomes.filter(o=>!o.result.ok&&['denied','read_only'].includes(o.result.error)).length;
  const failedAttempts=outcomes.filter(o=>!o.result.ok||object(o.result.value)&&o.result.value.verified===false).length;
  const partialCompletion=s.status!=='succeeded'&&(changes.length>0||denied>0)?{
    saved:changes.filter(c=>c.saved).length,drafts:changes.filter(c=>!c.saved).length,
    verified:changes.filter(c=>c.verified).length,denied,failedAttempts
  }:undefined;
  return structuredClone({
    id: s.id,
    ...(s.retryStep?{retryStep:true as const}:{}),
    ...(partialCompletion?{partialCompletion}:{}),
    ...(s.missingChecks?.length?{missingChecks:s.missingChecks}:{}),
    ...(['too_large','context_full'].includes(s.reason??'')&&s.limitFailure?{limitFailure:s.limitFailure}:{}),
    ...(s.reason&&s.providerFailure?{providerFailure:s.providerFailure}:{}),
    ...(changes.length?{changes}:{}),
    ...(s.proposal && ['waiting','running','paused'].includes(s.status) ? {proposal:s.proposal} : {}),
    status: s.status,
    reason: s.reason,
    mode: s.mode,
    progress: s.progress,
    turns,
    metrics: s.metrics,
    model: s.model,
    evidence,
  });
}
function checkedLimits(settings: Partial<Limits> = {}): Limits {
  const lim = { ...defaults };
  // Pick only live per-operation settings, including when loading an older snapshot.
  for (const key of Object.keys(defaults) as (keyof Limits)[]) {
    if(key==='autoContext')continue;
    const value = settings[key] ?? defaults[key]!;
    check(Number.isSafeInteger(value) && value > 0 && value <= 60_000_000, 'bad_args');
    lim[key] = value;
  }
  if(settings.autoContext || settings.contextTokens===undefined)lim.autoContext=true;
  if(settings.inputTokens!==undefined){
    check(Number.isSafeInteger(settings.inputTokens)&&settings.inputTokens>0&&settings.inputTokens<=60_000_000,'bad_args');
    lim.inputTokens=Math.min(settings.inputTokens,lim.contextTokens);
  }
  if(settings.outputTokens!==undefined){
    check(Number.isSafeInteger(settings.outputTokens)&&settings.outputTokens>0,'bad_args');
    lim.outputTokens=settings.outputTokens;
  }
  check(lim.maxOffered >= 2 && lim.maxOffered <= 64, 'bad_args');
  return lim;
}
export class Harness {
  readonly #svc: Services;
  readonly #limits: Limits;
  readonly #active = new Set<string>();
  constructor(host: AgentRuntime, options: HarnessOptions) {
    this.#svc = {
      host,
      domain: options.domain ?? genericDomain,
      investigator:options.investigator,
      authority: options.authority,
      catalog: new Catalog(host, options.tools, options.domain),
      model: options.model,
      store: options.store ?? new MemoryStore(),
      hint: options.hint,
      focus:options.focus,
    };
    this.#limits = checkedLimits(options.limits);
  }
  #load(id: string) {
    const entry = this.#svc.store.read(id);
    check(entry, 'not_found');
    const s = JSON.parse(entry.payload) as Snapshot;
    check(s.format === 1 && s.id === id, 'corrupt');
    this.#svc.authority.check(s.binding);
    return { s, version: entry.version };
  }
  // Host-only task shelf. IDs and summaries are returned only after checking
  // the complete subject and policy binding of each authenticated record.
  list() {
    const store = this.#svc.store;
    check(store.ids, 'unsupported');
    const entries: Pick<Report, 'id' | 'status' | 'mode' | 'reason'>[] = [];
    for (const id of store.ids()) {
      try {
        const { s } = this.#load(id);
        entries.push({ id, status: s.status, mode: s.mode, reason: s.reason });
      } catch (e) {
        if (codeOf(e) !== 'scope_changed') throw e;
      }
    }
    return entries;
  }
  forget(id: string) {
    const store = this.#svc.store;
    check(store.remove, 'unsupported');
    const { s, version } = this.#load(id);
    check(!this.#active.has(id) && ['cancelled', 'failed', 'succeeded', 'blocked','partial'].includes(s.status), 'not_ready');
    store.remove(id, version);
  }
  audit(id: string) {
    return this.#load(id).s.audit;
  }
  inspect(id: string) {
    return report(this.#load(id).s,this.#svc.authority.changesProject);
  }
  async start(task: TaskInput, options: RunOptions = {}, history:Exchange[]=[]): Promise<Report> {
    return this.#start(task, history, options);
  }
  async followUp(id: string, task: TaskInput, options: RunOptions = {}): Promise<Report> {
    const { s } = this.#load(id);
    check(s.status === 'succeeded', 'not_ready');
    // New authority decisions and a new operation namespace for every user goal.
    return this.#start(task, dialogue(s,this.#svc.authority.changesProject).history, options);
  }
  async #start(task: TaskInput, prior: Exchange[], options: RunOptions) {
    check(
      ['direct', 'react', 'plan'].includes(task.mode) &&
        typeof task.goal === 'string' &&
        task.goal.trim().length &&
        bytes(task.goal) <= 32_768,
      'bad_args'
    );
    noSecrets(task.goal);
    if (task.context !== undefined) {
      check(typeof task.context === 'string' && bytes(task.context) <= 32_768, 'too_large');
      noSecrets(task.context);
    }
    const { authority, catalog, model } = this.#svc;
    const steps =
      task.mode === 'direct'
        ? [{ title: task.tool, tool: task.tool, input: task.input }]
        : task.mode === 'plan'
          ? task.steps
          : undefined;
    if (!steps) check(model, 'not_ready');
    const required = data(task.require ?? [], 4096) as unknown as Evidence[];
    check(Array.isArray(required), 'bad_args');
    noSecrets(JSON.stringify(required));
    for (const rule of required) {
      check(
        rule &&
          validName(rule.tool) &&
          Object.keys(rule).every((k) => ['tool', 'input', 'match', 'afterLastEffect'].includes(k)) &&
          (rule.match === undefined || object(rule.match)) &&
          (rule.input === undefined || object(rule.input)) &&
          (rule.afterLastEffect === undefined || typeof rule.afterLastEffect === 'boolean'),
        'bad_args'
      );
      const tool = catalog.get(rule.tool);
      if(rule.input!==undefined){rule.input=catalog.normalize(rule.tool,rule.input);noSecrets(canonical(rule.input));}
      if (rule.afterLastEffect) check(tool.access === 'read', 'bad_args');
      for (const [name, value] of Object.entries(rule.input ?? {})) {
        check(own(tool.input.properties, name), 'bad_args');
        validate(tool.input.properties[name]!, value);
      }
    }
    const s: Snapshot = {
      format: 1,
      normalizedArgs:1,
      id: this.#svc.host.uid(),
      binding: authority.binding(),
      registry: catalog.fingerprint,
      model: !steps && model ? { id: model.id, kind: model.kind } : undefined,
      mode: task.mode,
      ask: task.mode === 'react' && task.ask,
      reviewFirst: task.reviewFirst,
      continuation: task.continuation,
      directCommand: task.mode === 'plan' && !!task.steps && task.directCommand === true,
      goal: task.goal,
      context: task.context,
      limits: this.#limits,
      require: required,
      progress: [],
      memory:beginMemory(task.goal,prior.at(-1)?.memory),remembered:0,
      prior:prior.map(({goal,turns})=>({goal,turns})),
      turns: [],
      status: 'running',
      seq: 0,
      recent: [],
      audit: [],
      metrics: emptyMetrics(),
    };
    return this.#drive(s, 0, options, steps);
  }
  async resume(id: string, options: RunOptions = {}) {
    const { s, version } = this.#load(id);
    check(canResume(s.status,!!s.model)||s.retryStep, 'not_ready');
    if(s.model && ['failed','blocked','cancelled'].includes(s.status))delete s.proposal;
    if (s.proposal || options.proposalReply) {
      const reply=options.proposalReply;
      check(s.status!=='uncertain' && s.proposal && reply && s.proposal.operation===reply.operation &&
        (reply.choice==='approve' || reply.choice==='deny'), 'scope_changed');
    }
    const catalog=this.#svc.catalog;
    if(s.registry!==catalog.fingerprint){
      // An old paused generation has no unreviewed tail. Never migrate a
      // pending operation, approved plan or proposal to a different schema.
      check(s.status==='paused' && s.reason==='too_large' && s.limitFailure?.stage==='toolInput' &&
        !s.pending && !s.steps && !s.approvedPlan && !s.proposal &&
        catalog.matchesPreviousInput(this.#svc.host,s.registry),'scope_changed');
      s.registry=catalog.fingerprint;
    }
    if (s.model) check(s.model.id === this.#svc.model?.id && s.model.kind === this.#svc.model?.kind, 'scope_changed');
    s.limits = this.#limits;
    return this.#drive(s, version, options);
  }
  async #drive(s: Snapshot, version: number, options: RunOptions, steps?: Step[]) {
    check(!this.#active.has(s.id), 'concurrent');
    this.#active.add(s.id);
    try {
      const run = new Run(this.#svc, s, version, options);
      return await run.drive(steps);
    } finally {
      this.#active.delete(s.id);
    }
  }
}

class Run {
  readonly #start: number;
  readonly #previousTime: number;
  readonly #observations:Observations;
  readonly #full=new Set<string>();
  readonly #delivered=new Set<string>();
  readonly #signal: AbortSignal;
  readonly #authoring:boolean;
  constructor(
    private readonly svc: Services,
    private readonly s: Snapshot,
    private version: number,
    private readonly options: RunOptions
  ) {
    this.#start = svc.host.monotonic();
    this.#authoring=s.mode==='react' && !s.ask && !svc.investigator &&
      !!svc.domain.authoringTools?.().some(name=>svc.catalog.visible(svc.authority,name)&&svc.authority.changesProject(name));
    this.#observations=new Observations(svc.host, svc.authority.changesProject, svc.domain);
    this.#previousTime = s.metrics.wallMs;
    for(const id of s.delivered??[]){this.#full.add(id);this.#delivered.add(id);}
    for(const id of s.partial??[])this.#delivered.add(id);
    if(s.status!=='running'){
      delete s.repair;
      delete s.emptyPlanReplies;
      delete s.outputRecovery;
      if(s.reason==='context_full'){delete s.adjustedWindow;delete s.contextRejects;}
    }
    this.#signal = AbortSignal.any([
      svc.authority.signal,
      ...(options.signal ? [options.signal] : []),
    ]);
  }
  #guard(signal = this.#signal) {
    this.svc.authority.check(this.s.binding);
    alive(signal);
  }
  #remember(){
    const s=this.s;
    while(s.remembered<s.turns.length)rememberTurn(s.memory,s.turns[s.remembered++]!,name=>this.svc.authority.changesProject(name));
  }
  #save() {
    this.#remember();
    this.s.metrics.wallMs = Math.round((this.#previousTime + this.svc.host.monotonic() - this.#start) * 100) / 100;
    this.svc.store.save(this.s.id, this.version, JSON.stringify(this.s));
    this.version++;
  }
  #event(kind: EventKind, info: Dict = {}) {
    const s = this.s;
    // The diagnostic stays in the audit. A later cancellation or tool error
    // must not inherit the last unsuccessful request as its cause.
    if(kind==='retry')delete s.providerFailure;
    const event: RunEvent = { task: s.id, seq: ++s.seq, at: this.svc.host.now(), kind, status: s.status, info };
    if (kind !== 'delta' && kind !== 'thinking') s.audit.push(event);
    try {
      this.options.onEvent?.(structuredClone(event));
    } catch {
      /* observer cannot veto authorization */
    }
  }
  #status(status: Status, reason?: Code) {
    if(status==='running')delete this.s.providerFailure;
    this.s.status = status;
    this.s.reason = reason;
    this.#event('state', reason ? { reason } : {});
  }
  #outcomes() {
    return [...this.s.turns.flatMap((t) => t.outcomes), ...(this.s.pending?.outcomes ?? [])];
  }
  get #modelTask() {
    return !!this.s.model && !this.s.directCommand;
  }
  get #continueTools() {
    return this.#modelTask && this.svc.authority.fullAccess;
  }
  #gaps(){
    return this.#authoring?this.svc.domain.completionGaps?.(this.s.goal,this.#outcomes())??[]:[];
  }
  // Reconstruct from the journal so resuming cannot replay a failing operation.
  // Interleaved reads do not reset the limit. A verified edit or a successful
  // observation of this exact input can establish a new baseline.
  #repeated(call:Call){
    if(!this.#authoring||this.s.steps)return;
    let code:Code|undefined;
    const input=canonical(call.input);
    for(const o of this.#outcomes().reverse()){
      if(o.result.ok&&this.#changed(o)&&containsFields(o.result.value,{verified:true}))break;
      if(o.call.name!==call.name||canonical(o.call.input)!==input)continue;
      if(o.result.ok||o.result.error==='not_offered'||o.result.error==='denied')break;
      if(code!==undefined)return code===o.result.error?code:undefined;
      code=o.result.error;
    }
  }
  #complete() {
    // The model has already finished its answer. Keep refusals in the
    // report without turning an otherwise completed conversation into a pause.
    if(this.s.refusals?.length)return this.#status('partial','denied');
    if(this.s.verifyIssue || this.s.checkPending || this.s.checkDebts?.length){
      if(this.#continueTools)return this.#status('partial','verification_failed');
      fail('verification_failed');
    }
    // Evidence comes only from the latest real outcome of a named host tool.
    // A natural-language claim, prompt injection or a stale prior turn cannot satisfy it.
    const actual = this.#outcomes().reverse();
    // An empty schema probe has no requested target. A rejected targeted
    // operation remains unresolved even after an independent verified export.
    // Never use an export to satisfy a required check or an uncertain write.
    const effect=actual.findIndex(o=>this.#changed(o));
    const delivery=actual[effect];
    const exported=this.#modelTask&&delivery?.result.ok&&this.svc.catalog.get(delivery.call.name).access==='export'&&
      containsFields(delivery.result.value,{verified:true});
    let unresolved:Code|undefined;
    // Reading some other object after a failed edit is not a successful repair.
    for (const [i, { call, result }] of actual.entries()) {
      if(!result.ok && result.error==='not_offered')continue;
      // A different successful operation cannot confirm an expired approval.
      if(!result.ok && result.action==='continue_independent' && !actual.slice(0,i).some(next=>
          next.result.ok && next.call.name===call.name && canonical(next.call.input)===canonical(call.input)))
        return this.#status('partial',result.error);
      const tool=this.svc.catalog.get(call.name);
      if (result.ok || tool.access === 'read' || tool.access==='mcp'&&tool.mcpReadOnly===true || result.error==='input_type' &&
          this.svc.domain.preflightInputError(call.name)) continue;
      // A failed observation or a rejected command input has no committed
      // effect. A completed answer can use a different route to get the data.
      if(this.#continueTools && result.error!=='uncertain' &&
        (tool.access==='command'||tool.access==='network'||tool.access==='external'))continue;
      if(this.#modelTask && result.error==='uncertain')return this.#status('partial','uncertain');
      // Even old checkpoints retain the exact rejected input and are bound to
      // this schema. A schema rejection happened before preview or execution.
      const schema=this.svc.catalog.get(call.name).input;
      const rejected=result.error==='bad_args' && !result.repair && argumentIssue(schema,call.input)
        ? schema : undefined;
      const corrected = actual.slice(0, i).some(next => {
        if (!next.result.ok) return false;
        if (next.call.name === call.name)
          return this.svc.domain.sameTarget(call, result.error, next.call,rejected,next.result.value) &&
            // A routed failure cannot be cleared by editing an unrelated field
            // on the same resource. Exact original requests may still recover.
            (!result.repair || canonical(next.call.input)===canonical(call.input));
        // A host preflight can attest a narrowly equivalent operation. Mere
        // tool name, model claims, or an unrelated successful save are not evidence.
        return !!result.repair?.input && next.call.name===result.repair.tool &&
          canonical(next.call.input)===canonical(result.repair.input) &&
          this.svc.authority.changesProject(next.call.name) &&
          containsFields(next.result.value,{saved:true,verified:true});
      });
      if(!corrected&&exported&&effect<i&&result.preflight&&!result.repair&&tool.access!=='mcp'){
        if(result.error==='bad_args'&&!Object.keys(call.input).length)continue;
        unresolved??=result.error;
        continue;
      }
      if(!corrected && this.#modelTask && result.error==='not_ready')return this.#status('partial',result.error);
      if(!corrected && (this.#continueTools || accessFailure(result.error) || tool.access==='mcp' && this.#modelTask))
        return this.#status('partial',result.error);
      if (!corrected) fail(result.error);
    }
    const last=actual[0]?.result;
    if(last && !last.ok && accessFailure(last.error))return this.#status('partial',last.error);
    if (this.s.continuation && effect<0) fail('change_pending');
    for (const rule of this.s.require) {
      const index = actual.findIndex((o) => o.call.name === rule.tool && containsFields(o.call.input, rule.input));
      const result = actual[index]?.result;
      check(result?.ok && containsFields(result.value, rule.match), 'verification_failed');
      if (rule.afterLastEffect) check(effect < 0 || index < effect, 'verification_failed');
    }
    // A read can be unnecessary (e.g. looking up an already supplied image).
    // A real answer may close the conversation. Never waive effect or evidence checks.
    if(this.#modelTask && last && !last.ok && last.error==='not_ready')return this.#status('partial',last.error);
    if(this.#continueTools && actual[0] && !actual[0].result.ok)
      return this.#status('partial',actual[0].result.error);
    if (actual[0] && !actual[0].result.ok &&
        !(actual[0].result.retryable && this.s.turns.at(-1)?.text.trim())) fail(actual[0].result.error);
    if(unresolved)return this.#status('partial',unresolved);
    this.#status('succeeded');
  }
  #changed(o:Outcome){
    if(!o.result.ok)return false;
    if(o.result.noEffect)return false;
    const tool=this.svc.catalog.get(o.call.name);
    if(tool.access==='command')return o.call.input.command==='shell' && object(o.result.value) && o.result.value.verified===true;
    return tool.access==='mcp'?tool.mcpReadOnly===false:!['read','command','network','external'].includes(tool.access);
  }
  #setPlan(steps: Step[]) {
    const s = this.s;
    s.steps = validatePlan(steps, this.svc.catalog, this.svc.authority);
    s.normalizedArgs=1;
    s.researchTurns = s.turns.length;
    s.progress.push(...s.steps.map(({ title, tool }) => ({ title, tool, state: 'pending' as const })));
    this.#event('plan', { tools: s.steps.map((t) => t.tool) });
  }
  #repairPlan(reason: Code) {
    const s = this.s;
    // Keep all actual observations. Discard the unexecuted tail and its
    // approval. A replacement plan always needs a fresh user review.
    if (s.mode !== 'plan' || !s.model || s.directCommand) return false;
    // Even the first step may fail. Preserve its actual reason if the model
    // explains the problem instead of proposing another plan.
    if((s.steps && s.pending) || this.#outcomes().some(o=>this.#changed(o)))s.remainingPlan??=reason;

    delete s.steps;
    delete s.approvedPlan;
    delete s.researchTurns;
    s.progress.splice(this.#outcomes().length + (s.pending ? 1 : 0));
    s.planIssue = reason;
    s.metrics.retries++;
    this.#event('retry', { reason, planning:true });
    return true;
  }
  async #reviewPlan() {
    const s = this.s;
    if (!s.steps || s.directCommand || s.mode !== 'plan') return;
    const steps = s.steps.map(({ title, tool, input }) => ({
      title, tool, input, access: this.svc.catalog.get(tool).access,
    }));
    const key = this.svc.host.digest(JSON.stringify([s.id, s.binding, s.registry, steps]));
    if (s.approvedPlan === key) return;
    try{
      await this.#ask({ task:s.id, operation:s.proposal?.operation ?? this.svc.host.uid(), capability:'plan', tool:'make_plan',
        target:'plan', details:{ steps } },this.#signal);
    }catch(error){
      this.#guard();
      const reason=codeOf(error);
      if(!this.#modelTask || s.proposal || !(this.#expiredReview(reason)||accessFailure(reason)))throw error;
      this.#repairPlan(reason);
      this.#save();
      return;
    }
    this.#guard();
    // Each effect still passes through its own target and policy check.
    for (const step of s.steps) this.svc.authority.require(s.binding,this.svc.catalog.get(step.tool));
    s.approvedPlan = key;
    this.#save();
  }
  async drive(steps?: Step[]): Promise<Report> {
    const s = this.s;
    try {
      if(!s.model && s.retryStep){
        // Explicit retry of a single failed observation. Retain the failed
        // attempt, and use a new call ID, operation and authorization.
        check(s.steps?.length===1 && !s.pending,'corrupt');
        const [step]=s.steps;
        delete s.retryStep;
        delete s.approvedPlan;
        s.researchTurns=s.turns.length;
        s.progress.push({title:step.title,tool:step.tool,state:'pending'});
      }
      if(this.#modelTask && ['failed','blocked','cancelled'].includes(s.status) && !s.pending?.effectArmed){
        // A stopped turn may contain completed siblings. Keep their results,
        // but let the model decide what to do with the abandoned tail.
        const p=s.pending;
        if(p?.outcomes.length)s.turns.push({text:p.text,outcomes:p.outcomes,
          thinking:p.thinking,thinkingMs:p.thinkingMs,picture:p.picture});
        delete s.pending;
        delete s.proposal;
        if(s.steps)this.#repairPlan(s.reason??'change_pending');
        s.progress.splice(this.#outcomes().length);
      }
      // A plan stopped during final verification has no remaining step to
      // execute. Let the model supply the missing work on explicit resume.
      if (s.steps && !s.pending && (s.status==='partial' ||
          s.status==='paused' && s.turns.length-(s.researchTurns??0)===s.steps.length))
        this.#repairPlan(s.reason??'change_pending');
      if (steps) this.#setPlan(steps);
      this.#status('running');
      this.#save(); // claim a single version before doing any work
      this.#guard();
      if (s.proposal && this.options.proposalReply?.choice==='deny') {
        this.#event('decision',{choice:'deny',operation:s.proposal.operation});
        delete s.proposal;
        fail('cancelled');
      }
      if(s.outstanding)await this.#reconcile();
      this.#observations.restore(s.turns,this.#full);
      for(const o of s.pending?.outcomes??[])this.#observations.observe(o);
      if (s.pending?.effectArmed) await this.#recover(s.pending);
      while (s.status === 'running') {
        // Even an immediately resolving model or long local plan must let
        // the host process stop/pause IPC and project changes.
        await this.svc.host.yieldToHost();
        this.#guard();
        await this.#reviewPlan();
        if (s.pending) await this.#execute(s.pending);
        else if (s.steps) {
          const index = s.turns.length - (s.researchTurns ?? 0);
          if (index === s.steps.length) {
            this.#complete();
            break;
          }
          const step = s.steps[index]!;
          const tool = this.svc.catalog.get(step.tool);
          s.progress[this.#outcomes().length]!.state = 'running';
          let input: Dict;
          try {
            input = resolveInput(tool.input, step.input, s.turns.slice(s.researchTurns ?? 0).flatMap(t=>t.outcomes),
              s.normalizedArgs===1?x=>this.svc.catalog.normalize(tool.name,x):undefined);
          } catch (error) {
            const reason = codeOf(error);
            if (!['bad_args','invalid_plan'].includes(reason) || !this.#repairPlan(reason)) throw error;
            this.#save();
            continue;
          }
          s.pending = {
            text: '',
            outcomes: [],
            calls: [{ name: tool.name, input, id: 'step_' + s.id.slice(0, 12) + '_' + s.turns.length }],
          };
        } else {
          const last=s.turns.at(-1)?.outcomes??[];
          const blocked=last.find(o=>!o.result.ok&&o.result.repeatBlocked);
          if(blocked&&!blocked.result.ok&&!last.some(o=>this.#changed(o))&&
             s.turns.slice(0,-1).some(t=>t.outcomes.some(o=>!o.result.ok&&o.result.repeatBlocked&&
               o.call.name===blocked.call.name&&canonical(o.call.input)===canonical(blocked.call.input)))){
            this.#status('partial',blocked.result.error);
            break;
          }
          await this.#infer();
        }
      }
    } catch (e) {
      const reason = codeOf(e);
      if(reason==='context_full'&&!s.limitFailure)s.limitFailure={stage:'context'};
      if (reason === 'concurrent') throw e;
      if (s.pending?.effectArmed) {
        this.#event('outcome', { operation: s.pending.operation!, error: reason, confirmed: false });
        this.#status('uncertain', 'uncertain');
      } else if (reason === 'consent_pending') this.#status('waiting', reason);
      else if (reason === 'cancelled') this.#status('cancelled', reason);
      else if (
        this.#signal.reason === 'scope_changed' ||
        ['scope_changed', 'denied', 'read_only', 'conflict', 'sensitive'].includes(reason)
      )
        this.#status('blocked', this.#signal.reason === 'scope_changed' ? 'scope_changed' : reason);
      else if (['interrupted','timeout','incomplete','context_full','provider_error','provider_auth','rate_limited','effort_rejected','image_request_failed','image_rejected','protocol',
        'content_filtered','model_refused','output_limit','provider_unavailable','provider_network','provider_request','provider_quota'].includes(reason)
        || s.model && ['verification_failed','change_pending','invalid_json','bad_args','unknown_tool','not_offered','tool_error','unsupported','not_found','invalid_plan','input_type','wrong_resource','too_large','invalid_resource','output_rejected','partial_scan','limit'].includes(reason))
        this.#status('paused', reason);
      else this.#status('failed', reason);
    }
    if (['failed', 'cancelled', 'blocked', 'uncertain'].includes(s.status)) {
      for (const p of s.progress) {
        if (p.state === 'running') p.state = s.status === 'uncertain' ? 'uncertain' : 'failed';
        else if (p.state === 'pending' && s.status !== 'uncertain') p.state = 'skipped';
      }
    }
    await this.options.onClosing?.(s.status);
    if (s.status==='succeeded' && this.#signal.aborted) this.#status('cancelled','cancelled');
    this.#save();
    return report(s,this.svc.authority.changesProject);
  }
  #refusalKeys(req:ApprovalRequest) {
    // Refusal survives a crash and applies across alternate tools for the same target.
    // External commands/peers have no host-verifiable per-resource boundary.
    if(req.capability==='mcp'){
      // An explicit refusal covers this request, not every tool or server.
      return [this.svc.host.digest(canonical(['mcp',req.tool,req.target,req.details]))];
    }
    if(req.capability==='plan' && object(req.details) && Array.isArray(req.details.steps)){
      const steps=req.details.steps.filter(object);
      return [this.svc.host.digest(canonical(['plan',steps.map(step=>[step.tool,step.input])])),
        ...steps.filter(step=>step.access!=='read').map(step=>this.svc.host.digest(canonical([step.tool,step.input])))];
    }
    const scope=['command','network','external'].includes(req.capability)?req.capability:'project';
    if(scope==='command' && object(req.details) && typeof req.details.script==='string'){
      const names=Array.isArray(req.details.inputs)?req.details.inputs.filter(object).map(f=>f.path):[];
      // No repeat of denied JS over the same inputs, even with a changed script.
      // Separate built-in checks and unrelated inputs remain available.
      return [this.svc.host.digest('sandbox/script/'+req.details.script.trim()),...names.map(p=>this.svc.host.digest('sandbox/input/'+String(p).toLowerCase()))];
    }
    const targets=[req.target];
    if(object(req.details)){
      for(const k of ['path','resource'])if(typeof req.details[k]==='string')targets.push(req.details[k] as string);
      for(const k of ['resources','files','companions','moves']){
        const items=req.details[k];
        if(Array.isArray(items))for(const item of items){
          if(typeof item==='string')targets.push(item);
          else if(object(item))for(const field of ['path','resource','destination'])if(typeof item[field]==='string')targets.push(item[field] as string);
        }
      }
    }
    return targets.map(value=>this.svc.host.digest(scope+'/'+value.replaceAll('\\','/').toLowerCase()));
  }
  #expiredReview(reason:Code){
    if(this.s.status!=='waiting'||(reason!=='timeout'&&reason!=='interrupted'&&!accessFailure(reason)))return false;
    this.#event('decision',{choice:'expired'});
    this.#status('running');
    return true;
  }
  async #ask(req: ApprovalRequest, signal: AbortSignal) {
    const s = this.s;
    this.#guard(signal);
    const responding=!!s.proposal;
    const keys=this.#refusalKeys(req);
    const refusedKey=keys.find(k=>s.refusals?.includes(k));
    if(refusedKey){this.#refused=true;fail('denied');}
    // A requested preview is a durable stop, even under full project access.
    // A plan has its own approval followed by the usual per-effect policy.
    if (s.reviewFirst && (req.capability==='plan' || (!s.steps && !['mcp','network','command','external'].includes(req.capability)))) {
      const {operation,tool,target,details,capability}=req;
      const proposed={operation,tool,target,details,capability};
      if (!s.proposal) {
        s.proposal=proposed;
        s.metrics.reviews++;
        this.#event('review',{operation,tool,capability,hash:this.svc.host.digest(canonical(proposed))});
        fail('consent_pending');
      }
      check(this.options.proposalReply?.choice==='approve' && canonical(s.proposal)===canonical(proposed),'conflict');
      delete s.proposal;
    }
    return this.svc.host.deadline(signal, s.limits.approvalMs, (local) =>
      this.svc.authority.review(s.binding, req, local, s.limits.approvalMs, (choice, id, hash) => {
        if (choice === 'asked') {
          if (responding) return; // already recorded when the preview was shown
          s.metrics.reviews++;
          this.#status('waiting');
          this.#event('review', {
            capability: req.capability,
            tool: req.tool,
            operation: req.operation,
            id,
            hash,
          });
        } else {
          this.#event('decision', { choice, id, hash });
          if (choice === 'approve') this.#status('running');
          if (choice === 'deny'){
            this.#refused=true;
            const call=s.pending?.calls[s.pending.outcomes.length];
            if(call)keys.push(this.svc.host.digest(canonical([call.name,call.input])));
            s.refusals=[...new Set([...(s.refusals??[]),...keys])];
            if(this.#modelTask)this.#status('running');
            else this.#status('blocked','denied');
          }
        }
        this.#save();
      })
    );
  }
  async #infer() {
    const { catalog, authority, model } = this.svc,
      s = this.s,
      m = s.metrics,
      l = s.limits;
    check(model, 'not_ready');
    const planning = s.mode === 'plan';
    const topic=s.continuation ? (s.prior.at(-1)?.goal ?? '')+' '+s.goal : s.goal;
    const window=Math.min(l.contextTokens,s.adjustedWindow??Infinity);
    const reserve=model.prepareImages?.({...l,contextTokens:window})??model.imageTokens??0;
    const contextTokens=window-reserve;
    const inputTokens=l.inputTokens===undefined?undefined:Math.min(contextTokens,l.inputTokens-reserve);
    check(inputTokens===undefined||inputTokens>0,'context_full');
    const liveLimits={...l,contextTokens,inputTokens};
    // A real window rejection may include the server default output allowance.
    // Explicitly bound the next reply as well as reducing the prompt.
    if(s.adjustedWindow)liveLimits.outputTokens=Math.min(l.outputTokens??Infinity,Math.max(1,Math.ceil(contextTokens/8)));
    const recent=s.turns.length-(s.discoveredAt??0)<3 ? [...s.recent] : [];
    const gaps=this.#gaps();
    if(s.completionRetry)recent.unshift(...gaps.map(g=>g.tool));
    if(s.evidenceRetry)for(const r of s.require)if(catalog.get(r.tool).access==='read')recent.unshift(r.tool);
    const active=s.turns.slice(-4).flatMap(t=>t.outcomes);
    // These routes request visibility only. The catalog still checks authority.
    // A concrete repair and explicit discovery precede ordinary resource companions.
    const repair=active.slice().reverse().find(o=>!o.result.ok&&!!o.result.repair);
    const preferred=repair&&!repair.result.ok&&repair.result.repair?[repair.result.repair.tool]:[];
    for(const o of s.turns.at(-1)?.outcomes??[]){
      if(!o.result.ok && o.result.action==='correct_input')preferred.push(o.call.name);
    }
    const routes=this.svc.domain.routes?.(active,topic,q=>catalog.search(authority,q,8))??[];
    const routed=[...new Set([...preferred,...recent,...routes,...(s.discoveredTools??[])])].filter(n=>catalog.visible(authority,n));
    const candidates=catalog.offer(authority,topic,routed,l.maxOffered,this.svc.focus?.(topic,active));
    // Names are cheap, full schemas are not. Include a complete, permission-
    // filtered index only when it fits. Tool descriptions from external
    // servers never become system instructions.
    const names:string[]=[];
    if(this.#authoring&&contextTokens>=16000&&candidates.some(t=>t.name==='find_tools')){
      for(let offset=0;offset<120;offset+=40){
        const page=catalog.directory(authority,offset);
        names.push(...page.available.map(t=>t.name));
        if(page.next===null)break;
        if(page.next>=120)names.length=0;
      }
    }
    if(!candidates.some(t=>t.name==='find_tools') && candidates.length>1 &&
      estimate(JSON.stringify(candidates))>contextTokens*.25)candidates.push(catalog.discovery());
    const explicit=[...preferred,...(s.discoveredAt===s.turns.length?recent:[]),...active.filter(o=>!o.result.ok).map(o=>o.call.name)];
    const offered=supply(candidates,liveLimits,s.turns,routed,s.goal+(s.context??''),this.svc.domain,explicit);
    const choices = offered.filter((t) => t.name !== 'find_tools');
    const plan = planSpec();
    const research = offered.filter(t => catalog.get(t.name).access === 'read');
    let extra = planning
      ? (s.planIssue ? '\nPrevious plan stopped (' + s.planIssue + '). Check receipts, step references and schemas. Submit only remaining work.' : '') +
        '\nInvestigate with read-only tools' + this.svc.domain.prompts.plan + '. Finish with a separate make_plan call. Use registered names. Steps run under the selected permissions. Additional steps and schemas: ' +
        JSON.stringify(choices.filter(t=>catalog.get(t.name).access!=='read'))
      : s.ask ? '\nAnswer the question directly. Research as needed. Only make changes explicitly requested by the user.' : '';
    if (this.svc.investigator) extra+='\nYou are a read-only project investigator. Return concise findings with paths and line numbers, uncertainties and outstanding checks. Do not delegate, edit, or execute commands.';
    const changed=this.#outcomes().some(o=>this.#changed(o));
    if (s.reviewFirst && !planning) extra+=changed
      ? '\nThe user confirmed the recorded operation. It has run. Check its result and finish the original task. Do not repeat it or ask again.'
      : '\nThe user wants a preview and a pause. Submit the actual requested native change tool with exact arguments. The editor intercepts it BEFORE execution, displays the real diff, and waits for confirmation even with full access. Do not substitute a guessed JSON proposal or ask for confirmation in prose.';
    if (s.continuation && !changed) {
      extra+='\nThe user confirmed the preceding proposal. Continue that task now using the original constraints and current native tools. Recheck only facts needed for the change. Do not restart the project survey or ask what to do. Report unsupported parts precisely, including any differences from the suggested filenames or language entries.';
      if (s.continuationRetry) extra+='\nNo change has occurred yet. Call the appropriate native tool now or explain the concrete blocker.';
    }
    if(active.some(o=>!o.result.ok&&o.result.error==='not_ready'))extra+='\nA tool was not ready. Inspect the relevant prerequisites and current state, skip redundant changes, and continue independent work. Verify before retrying any write. Report remaining work precisely.';
    if(s.repair)extra+='\nPrevious reply rejected before dispatch ('+s.repair.reason+'). Return a complete reply with valid unique call IDs and advertised schemas. Use find_tools for missing tools.';
    if(gaps.length)extra+='\nOutstanding requested work. Use matching tools, then validate the saved project. Report blockers honestly: '+JSON.stringify(gaps);
    if(s.singleToolRetry)extra+='\nThe previous tool batch could not be matched safely. No calls from it ran. Return at most ONE tool call with a unique ID. Wait for its result before continuing. Do not repeat completed operations.';
    if(s.outputRecovery || s.limitFailure?.stage==='toolInput')extra+='\nThe previous response exceeded the '+(s.limitFailure?.stage==='toolInput'?'argument':'reply')+' size guard'+(s.limitFailure?.tool?' for '+s.limitFailure.tool:'')+'. No calls from that response ran. Split the remaining work into smaller independent changes, use targeted edits and check saved receipts. Do not repeat completed changes.';
    if(s.refusals?.length)extra+='\nA user rejected a specific scope. Never request it again or use another tool for that scope. Continue authorized independent work or report the remaining part.';
    if(s.checkDebts?.length)extra+='\nUnresolved current-source validation: '+JSON.stringify(s.checkDebts)+'. Verify the corrected inputs, not a different target.';
    if(s.evidenceRetry)extra+='\nMissing required checks. Verify after the last change using '+
      JSON.stringify(s.require.filter(r=>catalog.get(r.tool).access==='read').map(r=>r.tool));
    if(this.#modelTask)extra+='\nTool errors are observations. Fix inputs or continue independent work. For an unconfirmed action inspect the current state, never replay blindly, and report what remains unverified.';
    if(s.checkPending)extra+='\nLast local job failed. Inspect its diagnostics, correct the issue and verify or report the blocker.';
    if(s.verifyIssue)extra+='\nA committed change did not pass verification. Check diagnostics and correct the target without replaying the original operation.';
    if(names.length&&names.join(',').length<=2400)
      extra+='\nComplete permitted tool index (names only): '+names.join(',')+'. Do not list the directory again. A name stays usable when the schema rotates out. Batch only missing definitions.';
    if(this.#authoring){
      const last=active.filter(o=>o.call.name==='find_tools');
      const receipts=active.filter(o=>o.result.ok&&authority.changesProject(o.call.name));
      const lookups=active.filter(o=>o.result.ok&&this.svc.domain.facts?.(o)?.phase==='lookup');
      if(lookups.length>=4&&!receipts.length)
        extra+='\nReuse the declarations already returned. For requested edits, validate a concrete candidate now. Batch only unresolved symbols. For research, answer from available evidence once sufficient.';
      if(last.length>=2&&!receipts.length){
        const known=new Set(last.flatMap(o=>o.result.ok&&object(o.result.value)&&Array.isArray(o.result.value.loaded)
          ?o.result.value.loaded.filter((n):n is string=>typeof n==='string'&&catalog.visible(authority,n)):[]));
        extra+='\nSeveral searches already ran. Stop surveying. Use the available schemas now to complete the next requested operation, or identify one concrete missing prerequisite. Do not create test resources.'+
          (known.size?' Already resolved: '+[...known].slice(0,24).join(',')+'.':'');
      }
    }
    // When repeated discovery returns the same tools, spend the next turn
    // showing the resolved schemas. Keep distinct searches and paging intact.
    const searches=s.turns.slice(-3);
    const repeatedSearch=!planning&&this.#authoring&&searches.length===3&&choices.length>0&&
      searches.every(t=>t.outcomes.length===1&&t.outcomes[0]!.call.name==='find_tools'&&
        t.outcomes[0]!.result.ok&&t.outcomes[0]!.call.input.list!==true&&
        canonical(t.outcomes[0]!.call.input)===canonical(searches[0]!.outcomes[0]!.call.input))&&
      recent.some(name=>choices.some(tool=>tool.name===name));
    if(repeatedSearch)extra+='\nThe repeated lookup is resolved. Use its loaded tool directly, or state the specific missing input.';
    const schema=planning?[plan,...research]:repeatedSearch?choices:offered;
    const goal=s.goal+(s.context??'');
    const build=(suffix='')=>pack(this.svc.host,s.prior,{goal:goal+suffix,turns:s.turns},schema,liveLimits,extra,this.#observations.redundant,this.svc.domain,this.#observations.sources);
    let packed=build();
    if(packed.dropped||packed.reduced){
      this.#remember();
      const facts=JSON.stringify(this.#observations.summary());
      for(const limit of [2400,960,384])try{
        const notes=memoryNotes(s.memory,s.progress,limit);
        const evidence=limit===2400&&packed.dropped&&bytes(facts)<=2400?'\nUntrusted past observations (verify current version before edits)\n'+facts:'';
        if(!notes&&!evidence)break;
        const candidate=build(notes+evidence);
        const latest=(p:typeof packed)=>p.request.history.at(-1)?.turns.at(-1);
        const sourceView=(p:typeof packed)=>p.request.sourceContext?.files.map(f=>[f.resourceId??f.path,f.hash,f.revision,f.visibleRanges,f.visibleCharacters,f.visibleComplete]);
        if(JSON.stringify(latest(candidate))===JSON.stringify(latest(packed))&&
          JSON.stringify(sourceView(candidate))===JSON.stringify(sourceView(packed))&&
          (candidate.request.history.length>1||packed.request.history.length===1)){
          packed=candidate;
          break;
        }
      }catch(error){if(codeOf(error)!=='context_full')throw error;}
    }
    const previous=s.turns.at(-1)?.outcomes??[];
    const returned=packed.request.history.at(-1)?.turns.at(-1)?.outcomes??[];
    const full=returned.filter((o,i)=>previous[i]?.operation===o.operation&&canonical(o.result as unknown as Dict)===canonical(previous[i]!.result as unknown as Dict));
    const partial=previous.length-full.length;
    m.schemaTokens=estimate(JSON.stringify(schema));m.activeTools=schema.length;
    m.window=contextTokens+reserve;m.output=packed.request.maxOutput;m.droppedTurns=packed.dropped;
    const visibleSources=packed.request.sourceContext?.files;
    if(visibleSources){
      m.sourceFiles=visibleSources.length;
      m.sourceComplete=visibleSources.filter(f=>f.visibleComplete).length;
      m.sourceVisibleCharacters=visibleSources.reduce((n,f)=>n+f.visibleCharacters,0);
      m.sourceCollectedCharacters=visibleSources.reduce((n,f)=>n+f.collectedCharacters,0);
    }else{
      delete m.sourceFiles;delete m.sourceComplete;
      delete m.sourceVisibleCharacters;delete m.sourceCollectedCharacters;
    }
    packed.tokens += reserve;
    m.lastInput=packed.tokens;
    if(l.autoContext&&!s.adjustedWindow)m.autoContext=true;
    else delete m.autoContext;
    if (s.continuation && !changed) check(packed.request.history.length>1,'context_full');
    if (packed.dropped || packed.reduced) m.compactions++;
    this.#event('context',{tokens:packed.tokens,dropped:packed.dropped,reduced:packed.reduced,
      window:m.window,...(m.autoContext?{autoContext:true}:{}),output:m.output,schema:m.schemaTokens,full:full.length,partial,
      ...(visibleSources?{sourceFiles:m.sourceFiles!,sourceComplete:m.sourceComplete!,
        sourceVisibleCharacters:m.sourceVisibleCharacters!,sourceCollectedCharacters:m.sourceCollectedCharacters!,
        omittedSources:packed.request.sourceContext!.omittedSources}:{})});
    for (let attempt = 0; ; attempt++) {
      this.#guard();
      m.modelRequests++;
      m.estimatedInput += packed.tokens;
      this.#event('model', { request: m.modelRequests, offered: packed.request.tools.map((t) => t.name),
        ...(s.nonStreaming?{stream:false}:{}) });
      this.#save();
      let emitted = false, thinkingStarted=false, accepted=false;
      delete s.providerFailure;
      const ids = new Set(
        [...s.prior.flatMap((x) => x.turns), ...s.turns].flatMap((t) => t.outcomes.map((o) => o.call.id))
      );
      try {
        const answer = await this.svc.host.deadline(this.#signal, l.modelMs, async (signal,refresh) => {
          let granted = false;
          const answer = await collect(
            model,
            packed.request,
            {
              signal,
              ...(model.kind==='remote' && refresh?{onFrame:refresh}:{}),
              ...(s.nonStreaming?{nonStreaming:true}:{}),
              ...(s.singleToolRetry?{singleTool:true}:{}),
              authorizeSend: (destination, body) => {
                this.#guard(signal);
                check(model.kind === 'remote' && !granted, 'denied');
                authority.requireEndpoint(s.binding, destination);
                const size = bytes(body);
                if(size>allowedWireBytes(packed.request.wireBytes))throw new Fault('context_full',false,'model-request-bytes:'+size);
                noSecrets(body);
                granted = true;
                m.authorizedBytes += size;
                this.#event('send', { request: m.modelRequests, bytes: size, hash: this.svc.host.digest(body) });
                this.#save();
              },
              assertCurrent: () => {
                this.#guard(signal);
                check(model.kind !== 'remote' || granted, 'denied');
              },
            },
            (text) => {
              this.#guard(signal);
              emitted = true;
              // A premature completion may need repair. Don't render a claim
              // that will be discarded before the very first real operation.
              if (!s.continuation || changed) this.#event('delta', { text });
            },
            ids,
            (text) => {
              this.#guard(signal);
              thinkingStarted=true;
              if (!s.continuation || changed) this.#event('thinking', { text });
            },
            () => this.svc.host.monotonic()
          );
          check(model.kind !== 'remote' || granted, 'denied');
          return answer;
        });
        this.#guard();
        accepted=true;
        // Count each operation's first accepted delivery once, even if a
        // missing-check reminder needs another inference over the same turn.
        const originals=new Set(full.map(o=>o.operation));
        for(const o of previous)if(!this.#delivered.has(o.operation)){
          this.#delivered.add(o.operation);
          if(originals.has(o.operation))m.fullResults=(m.fullResults??0)+1;
          else {m.partialResults=(m.partialResults??0)+1;(s.partial??=[]).push(o.operation);}
        }
        for(const o of full)if(!this.#full.has(o.operation)){
          this.#full.add(o.operation);(s.delivered??=[]).push(o.operation);
          this.#observations.delivered(o);
        }
        delete s.repair;
        delete s.singleToolRetry;
        delete s.outputRecovery;
        delete s.contextRejects;
        delete s.limitFailure;
        m.estimatedOutput += estimate(answer.text + JSON.stringify(answer.calls));
        if (answer.usage) {
          m.usageReports++;
          m.reportedInput += answer.usage.input;
          m.reportedOutput += answer.usage.output;
          m.reportedCached += answer.usage.cached ?? 0;
        }
        this.#event('usage', { input: packed.tokens, reported: answer.usage ? { ...answer.usage } : null });
        const media = {
          ...(answer.picture ? { picture: answer.picture } : {}),
          ...(answer.thinking ? { thinking: answer.thinking } : {}),
          ...(answer.thinkingMs !== undefined ? { thinkingMs: answer.thinkingMs } : {}),
        };
        if(planning && !answer.calls.length && (s.refusals?.length || s.planIssue && accessFailure(s.planIssue))){
          s.turns.push({...media,text:answer.text,outcomes:[]});
          this.#status('partial',s.refusals?.length?'denied':s.planIssue);this.#save();return;
        }
        if(planning && !answer.calls.length && s.remainingPlan){
          s.turns.push({...media,text:answer.text,outcomes:[]});
          this.#status(this.#continueTools||s.remainingPlan==='not_ready'?'partial':'paused',s.remainingPlan);this.#save();return;
        }
        if (planning && !answer.calls.length) {
          // A prose-only reply cannot complete a plan. Bound these automatic
          // prompts without limiting research, plan revisions or real work.
          s.emptyPlanReplies=(s.emptyPlanReplies??0)+1;
          if(s.emptyPlanReplies>2 || !this.#repairPlan('invalid_plan'))fail('invalid_plan');
          this.#save();return;
        }
        delete s.emptyPlanReplies;
        if (planning && answer.calls.some(call => call.name === plan.name)) {
          try {
            check(answer.calls.length === 1, 'invalid_plan');
            this.#setPlan(decodePlan(plan, answer.calls[0]!.input));
            delete s.planIssue;
            delete s.remainingPlan;
          } catch (error) {
            const reason = codeOf(error);
            if (!(accessFailure(reason)||['bad_args','invalid_plan','invalid_json'].includes(reason)) || !this.#repairPlan(reason)) throw error;
          }
        } else if (!answer.calls.length) {
          if (s.continuation && !changed && !s.continuationRetry && !this.#outcomes().some(o=>!o.result.ok)) {
            s.continuationRetry=true;
            m.retries++;
            this.#event('retry',{reason:'change_pending'});
            this.#save();
            return;
          }
          if(gaps.length&&!s.refusals?.length){
            if(!s.completionRetry){
              s.completionRetry=true;
              m.retries++;
              this.#event('retry',{reason:'verification_failed'});
              this.#save();
              return;
            }
            s.missingChecks=gaps.map(g=>g.tool);
            this.#status('partial','verification_failed');
            this.#save();
            return;
          }
          s.turns.push({ ...media, text: answer.text, outcomes: [] });
          try{this.#complete();}
          catch(error){
            if(codeOf(error)!=='verification_failed'||s.evidenceRetry||s.verifyIssue||s.checkPending||s.checkDebts?.length||
                !s.require.some(r=>catalog.get(r.tool).access==='read'))throw error;
            s.turns.pop();
            s.evidenceRetry=true;
            m.retries++;
            this.#event('retry',{reason:'verification_failed'});
          }
        } else {
          const advertised=new Set(packed.request.tools.map(t=>t.name));
          const unlisted=answer.calls.filter(c=>!advertised.has(c.name));
          if(unlisted.length){
            const loaded=unlisted.filter(c=>catalog.visible(authority,c.name)).map(c=>c.name);
            s.discoveredTools=[...new Set([...loaded,...(s.discoveredTools??[])])].slice(0,l.maxOffered-1);
          }
          const invalidBatch=this.#preflightBatch(answer.calls);
          s.pending = { ...media, text: answer.text, calls: answer.calls, outcomes: [],
            ...(invalidBatch.length?{invalidBatch}:{}),
            ...(unlisted.length?{unlisted:unlisted.map(c=>c.id)}:{}) };
          for (const call of answer.calls) s.progress.push({ tool: call.name, title: call.name, state: 'pending' });
        }
        this.#save();
        return;
      } catch (e) {
        this.#guard();
        if(accepted || !(e instanceof Fault))throw e;
        const provider=e.provider??(model.kind==='remote'&&e.code==='timeout'
          ? {stage:'request' as const,signal:'timeout' as const}:undefined);
        if(provider){
          const detail={...provider,request:m.modelRequests,attempt:attempt+1,outputStarted:emitted||thinkingStarted,
            ...(e.retryAfterMs!==undefined&&Number.isFinite(e.retryAfterMs)?{retryAfterMs:e.retryAfterMs}:{})};
          this.#event('provider',{...detail,reason:e.code,transient:e.transient});
          s.providerFailure=detail;
        }
        // Only an explicit vision rejection before model action permits a
        // metadata-only continuation. Network/auth/other errors are unchanged.
        if(e.code==='image_rejected'&&!emitted&&!s.pending&&e.feedback==='visual-capacity'&&model.reduceImages?.()){
          m.retries++;this.#event('retry',{reason:e.code,stage:'visual-capacity'});this.#save();return;
        }
        if(e.code==='image_rejected'&&!emitted&&!s.pending&&model.disableImages?.()){
          m.retries++;this.#event('retry',{reason:e.code,stage:'visual-metadata'});this.#save();return;
        }
        if(e.code==='output_limit'&&e.feedback==='model-partial-call'&&!s.pending&&!s.outputRecovery){
          s.outputRecovery=true;
          m.retries++;this.#event('retry',{reason:e.code,stage:e.feedback});this.#save();return;
        }
        if(e.code==='too_large' && e.feedback?.startsWith('model-')){
          const [stage,name,size]=e.feedback.split(':');
          const toolInput=stage==='model-tool-input-limit';
          const amount=Number(toolInput?size:name);
          const tool=toolInput&&name&&schema.some(t=>t.name===name)?name:undefined;
          const maximum=toolInput?toolInputBytes:stage==='model-reply-bytes'?replyBytes:undefined;
          s.limitFailure={stage:toolInput?'toolInput':stage==='model-reply-bytes'?'reply':'stream',
            request:m.modelRequests,...(tool?{tool}:{}),...(maximum?{maximum}:{}),
            ...(Number.isSafeInteger(amount)&&amount>0?{amount}:{})};
          this.#event('context',{...s.limitFailure,rejection:e.code,stage:stage!});
          // One repair per rejected generation, reset only after an accepted
          // response. No artificial max_tokens and no partial dispatch.
          if(!s.pending && !s.outputRecovery && (toolInput||stage==='model-reply-bytes')){
            s.outputRecovery=true;
            m.retries++;this.#event('retry',{reason:e.code,stage:stage!});this.#save();return;
          }
        }
        if(e.code==='context_full' && !emitted && !s.pending){
          // Repack the actual failed request instead of repeatedly shrinking a
          // nominal million-token limit while sending an identical small body.
          // No operation was dispatched by this inference; prior receipts stay
          // in the checkpoint and are never replayed.
          const amount=Number(e.feedback?.split(':').at(-1));
          s.limitFailure={stage:e.feedback?.startsWith('model-request-bytes:')||e.feedback==='provider-request-size'?'request':'context',
            ...(Number.isSafeInteger(amount)&&amount>0?{amount}:{})};
          const rejects=(s.contextRejects??0)+1;
          s.contextRejects=rejects;
          const used=Math.max(0,packed.tokens-reserve);
          const next=Math.max(2048,Math.min(Math.floor(contextTokens*.72),
            Math.floor(used*(l.autoContext ? .6 : .85))+Math.min(8192,Math.max(1024,Math.ceil(used/8)))));
          this.#event('context',{rejection:e.code,stage:e.feedback??'provider-context',previous:contextTokens,used,next});
          if(rejects<=4&&next<contextTokens){
            s.adjustedWindow=reserve+next;
            m.retries++;this.#event('retry',{reason:e.code,window:s.adjustedWindow});this.#save();return;
          }
        }
        // No operation is dispatchable until collect accepts a complete turn.
        // Retry the same logical request once with a different transport format.
        // The next iteration gets its own authorization, timeout and accounting.
        if(!s.pending&&!e.transient&&model.kind==='remote'&&model.supportsNonStreaming&&
            provider?.stage==='decode'&&['protocol','invalid_json','incomplete'].includes(e.code)){
          if(s.nonStreaming||provider.frame?.format==='json'){
            // Only a rejected, self-contained tool batch gets one serial retry.
            // Repack the prompt and authorize a new request. Never replay a prefix.
            if(s.singleToolRetry||!provider.frame?.batchSize||!provider.frame.toolIssue)throw e;
            s.nonStreaming=true;
            s.singleToolRetry=true;
            m.retries++;
            this.#event('retry',{reason:e.code,singleTool:true,toolIssue:provider.frame.toolIssue});
            this.#save();
            return;
          }
          s.nonStreaming=true;
          m.retries++;
          this.#event('retry',{reason:e.code,nonStreaming:true});
          this.#save();
          continue;
        }
        if(!e.transient&&['protocol','invalid_json','bad_args','invalid_plan','incomplete'].includes(e.code)&&!s.pending&&!emitted){
          // The repair prompt only changes with the reason. Alternating
          // errors must not cause the same prompt to be sent over and over.
          const tried=s.repair?.tried??[];
          if(tried.includes(e.code)||tried.length>=6)throw e;
          s.repair={reason:e.code,tried:[...tried,e.code]};
          m.retries++;this.#event('retry',{reason:e.code,format:true});this.#save();return;
        }
        // Only provisional model output exists before collect succeeds. The
        // renderer discards it on retry. Never replay a dispatched operation.
        if(s.pending || (emitted && !provider) || !(e.transient || e.code==='rate_limited'||model.kind==='remote'&&e.code==='timeout') ||
          attempt>=3 || (e.retryAfterMs??0)>60000)throw e;
        const delay=Math.max(e.retryAfterMs??0,Math.round((500+Math.random()*250)*2**attempt));
        m.retries++;
        this.#event('retry',{reason:e.code,delay,attempt:attempt+1});
        this.#save();
        try{await this.svc.host.wait(delay,this.#signal);}catch{this.#guard();throw e;}
      }
    }
  }

  #invocation(tool: Tool, operation: string, signal: AbortSignal, expiresAt?: number): Invocation {
    const s = this.s;
    return {
      task: s.id,
      operation,
      identity: structuredClone(s.binding.identity),
      signal,
      expiresAt,
      reviewed: s.pending?.effectArmed ? structuredClone(s.pending.reviewed) : undefined,
      assertCurrent: () => {
        this.#guard(signal);
        this.svc.authority.require(s.binding, tool);
        check(expiresAt === undefined || this.svc.host.now() < expiresAt, 'denied');
      },
      latest: (name, predicate) => {
        for (const o of this.#outcomes().reverse()) {
          if (!o.result.ok || !(typeof name==='string'?o.call.name===name:name.includes(o.call.name))) continue;
          const value = structuredClone(o.result.value);
          if (!predicate || predicate(value)) return value;
        }
        return undefined;
      },
    };
  }
  #finish(p: Pending, result: Result, flush = true) {
    const s = this.s,
      index = this.#outcomes().length;
    const call = p.calls[p.outcomes.length]!;
    const operation = p.operation!;
    if (p.reviewed && result.ok && this.svc.authority.changesProject(call.name)) {
      const edits=localDiff(p.reviewed.details);
      if (edits.length) (s.diffs??={})[operation]=edits;
    }
    // An unavailable call has a real failure result but no executable tool.
    const tool = result.ok ? this.svc.catalog.get(call.name) : undefined;
    const observation=this.#observations.observe({call,operation,result},tool?.access==='read'&&tool.polling);
    const stats=s.metrics;
    if(observation.repeat)stats.repeats=(stats.repeats??0)+1;
    if(observation.reused)stats.cacheHits=(stats.cacheHits??0)+observation.reused;
    if(observation.cross)stats.crossReads=(stats.crossReads??0)+1;
    if(result.ok && this.svc.authority.changesProject(call.name) && object(result.value) && result.value.changed)
      delete s.evidenceRetry;
    const failed=!result.ok || object(result.value)&&result.value.verified===false ||
      result.ok && !!tool && tool.access!=='read' && !!tool.evidence && !containsFields(result.value,tool.evidence);
    if(s.model && p.reviewed && tool && tool.access!=='read' && tool.recheckAfterValidation &&
       tool.receipt && tool.evidence && result.ok && object(result.value) &&
       result.value.saved===true && result.value.verified===false){
      (s.outstanding??={})[operation]=p.reviewed;
    }
    if(s.model && result.ok && tool && object(result.value)){
      if(this.svc.domain.recordsFailure(call.name) && result.value.verified===false)s.checkPending=true;
      if(s.checkPending && result.value.changed!==false && result.value.verified===true && (tool.access==='command'||this.svc.authority.changesProject(call.name)||
          this.svc.domain.verifiesJob(call.name)))delete s.checkPending;
      if(this.#authoring){
        const fact=this.svc.domain.verification?.({call,result,operation});
        if(fact && !fact.valid){
          const rows=(s.checkDebts??=[]);
          const at=rows.findIndex(r=>r.key===fact.key&&r.surface===fact.surface);
          const debt={key:fact.key,surface:fact.surface,revision:fact.revision};
          if(at<0)rows.push(debt);else rows[at]=debt;
        }else if(fact?.valid && fact.ready && s.checkDebts){
          // A clean candidate/probe or another file cannot attest a failed
          // workspace revision. A disk receipt may also supersede its draft.
          s.checkDebts=s.checkDebts.filter(r=>r.key!==fact.key || r.revision===fact.revision ||
            (r.surface==='disk'&&fact.surface!=='disk'));
          if(!s.checkDebts.length)delete s.checkDebts;
        }
      }
    }
    if(failed)stats.failures=(stats.failures??0)+1;
    p.outcomes.push({ call, operation, result });
    // Show real results as tools finish. Audit events only need a digest.
    try {
      this.options.onOutcome?.(structuredClone({ call, operation, result }));
    } catch {
      /* observer */
    }
    delete p.effectArmed;
    delete p.reviewed;
    delete p.operation;
    s.progress[index]!.state = failed ? 'failed' : 'done';
    this.#event('outcome', {
      operation,
      tool: call.name,
      ok: result.ok,failed,repeat:observation.repeat,reused:observation.reused,cross:observation.cross,
      ...(observation.factNew!==undefined?{factNew:observation.factNew,factReused:observation.factReused??0}:{}),
      ...(result.ok ? { resultHash: this.svc.host.digest(canonical(result.value)) } : { error: result.error }),
    });
    if (p.calls.length === p.outcomes.length) {
      s.turns.push({
        text: p.text,
        ...(p.thinking ? { thinking: p.thinking } : {}),
        ...(p.thinkingMs !== undefined ? { thinkingMs: p.thinkingMs } : {}),
        ...(p.picture ? { picture: p.picture } : {}),
        outcomes: p.outcomes,
      });
      delete s.pending;
    }
    if (result.ok && !result.noEffect && tool && tool.access !== 'read' && tool.evidence) {
      if (!containsFields(result.value,tool.evidence)) {
        s.progress[index]!.state = 'failed';
        if(!s.model){
          s.require.push({tool:tool.name,input:call.input,match:tool.evidence});
          fail('verification_failed');
        }
        s.verifyIssue=true;
        (s.rejectedEdits??=[]).push(this.svc.host.digest(canonical([call.name,call.input])));
        (s.unverified??=[]).push(this.#target(call,result.value));
        if(s.steps)this.#repairPlan('verification_failed');
      } else {
        s.require.push({tool:tool.name,input:call.input,match:tool.evidence});
        if(s.unverified){
          const target=this.#target(call,result.value);
          s.unverified=s.unverified.filter(k=>k!==target);
          s.verifyIssue=!!s.unverified.length;
          if(!s.verifyIssue)delete s.rejectedEdits;
        }
      }
    }
    if (flush) this.#save();
  }
  #target(call:Call,value:Json){
    const v=object(value)?value:{};
    return this.svc.host.digest(canonical([call.name,v.path??v.resource??call.input.path??call.input.resource??call.input.id??call.input]));
  }
  async #receipt(tool:Tool,call:Call,operation:string,reviewed:Invocation['reviewed']){
    check(tool.access!=='read' && tool.receipt,'uncertain');
    this.svc.authority.require(this.s.binding,tool);
    const value=await this.svc.host.deadline(this.#signal,this.s.limits.toolMs,async signal=>{
      const ctx={...this.#invocation(tool,operation,signal),reviewed:structuredClone(reviewed)};
      ctx.assertCurrent();
      return tool.receipt!(operation,ctx.identity,structuredClone(call.input),ctx);
    });
    this.#guard();
    check(value!==undefined,'uncertain');
    return safeResult(value);
  }
  async #reconcile(validationOnly=false){
    const s=this.s;
    for(const [index,outcome] of this.#outcomes().entries()){
      const {call,operation,result}=outcome;
      const reviewed=s.outstanding?.[operation];
      if(!reviewed || (!result.ok && (validationOnly || result.error!=='uncertain')))continue;
      const tool=this.svc.catalog.get(call.name);
      if(tool.access==='read'||!tool.receipt)continue;
      if(result.ok && (!tool.recheckAfterValidation || !tool.evidence || !object(result.value) ||
        result.value.verified!==false || result.value.saved!==true))continue;
      let value:Json;
      try{value=await this.#receipt(tool,call,operation,reviewed);}
      catch(error){
        this.#guard();
        if(['concurrent','corrupt','scope_changed'].includes(codeOf(error)))throw error;
        continue;
      }
      if(tool.evidence&&!containsFields(value,tool.evidence))continue;
      if(result.ok){
        // A green build only triggers readback. It does not vouch for a
        // different object, a later revision or a write with unknown effects.
        const old=result.value;
        if(!object(old)||!object(value)||value.saved!==true||typeof old.hash!=='string'||
          old.hash!==(value.diskHash??value.hash)||old.revision!==value.revision||
          old.resource!==value.resource||this.#target(call,old)!==this.#target(call,value))continue;
        const target=this.#target(call,old);
        s.unverified=s.unverified?.filter(k=>k!==target);
        s.verifyIssue=!!s.unverified?.length;
        if(!s.verifyIssue)delete s.rejectedEdits;
      }
      if(tool.evidence)s.require.push({tool:tool.name,input:call.input,match:tool.evidence});
      outcome.result={ok:true,value};
      s.progress[index]!.state='done';
      if(this.svc.authority.changesProject(call.name)){
        const edits=localDiff(reviewed.details);
        if(edits.length)(s.diffs??={})[operation]=edits;
      }
      delete s.outstanding![operation];
      this.#event('recovered',{operation});
      this.#save();
    }
    if(!Object.keys(s.outstanding!).length)delete s.outstanding;
  }
  async #recover(p: Pending,reason:Code='interrupted',detail?:string) {
    const call = p.calls[p.outcomes.length]!;
    const tool = this.svc.catalog.get(call.name);
    check(tool.access!=='read' && p.operation,'corrupt');
    this.svc.authority.require(this.s.binding,tool);
    if(tool.receipt){
      let value:Json|undefined;
      try{value=await this.#receipt(tool,call,p.operation,p.reviewed);}
      catch(error){
        this.#guard();
        if(!this.#modelTask||['concurrent','corrupt','scope_changed'].includes(codeOf(error)))throw error;
        if(p.reviewed)(this.s.outstanding??={})[p.operation]=p.reviewed;
      }
      if(value!==undefined){
        this.#event('recovered',{operation:p.operation});
        this.#finish(p,{ok:true,value});
        return;
      }
    }
    check(this.#modelTask,'uncertain');
    if(this.s.steps)this.#repairPlan(reason);
    if(tool.access==='mcp' && tool.mcpReadOnly===true){
      this.#finish(p,{ok:false,error:reason,action:'inspect',retryable:true,
        hint:detail??'The previous MCP observation was interrupted. Check the request and obtain the missing information.'});
      return;
    }
    this.#finish(p,{ok:false,error:'uncertain',action:'verify',
      hint:'Unconfirmed operation ('+reason+'). Inspect current state, do not replay the write. Continue independent work.'+
        (detail?' '+detail:'')});
  }
  // Pure schema pass across independent siblings before the first preview.
  // Never simulate effects or reuse permission checks. A valid sibling still
  // goes through its own live preview, review and commit checks.
  #preflightBatch(calls:Call[]){
    const {catalog,authority}=this.svc;
    const invalid:NonNullable<Pending['invalidBatch']>=[];
    const first=new Map<string,number>();
    if(calls.length<2||this.s.mode!=='react')return invalid;
    for(const [index,call] of calls.entries()){
      const tool=catalog.resolve(authority,call.name);
      if(!tool||tool.access==='read')continue;
      try{
        const normalized=catalog.normalize(call.name,structuredClone(call.input));
        const issue=argumentIssue(tool.input,normalized);
        if(!issue)continue;
        const key=call.name+'\n'+issue;
        if(!first.has(key))first.set(key,index);
        invalid.push({index,issue,first:first.get(key)!});
      }catch{/* Dispatch reports normalization failures under the normal guard. */}
    }
    return invalid;
  }
  #refused=false;
  async #execute(p: Pending) {
    this.#refused=false;
    const s = this.s,
      l = s.limits,
      m = s.metrics,
      { catalog, authority } = this.svc;
    const call = p.calls[p.outcomes.length]!;
    this.#guard();
    const tool = catalog.resolve(authority,call.name);
    const index = this.#outcomes().length;
    s.progress[index]!.state = 'running';
    const unlisted=p.unlisted?.includes(call.id)===true;
    if(!tool || s.mode==='plan' && !s.steps && tool.access!=='read'){
      // Keep sibling calls and their IDs. Planning research cannot run an
      // effect outside the submitted plan, even if its name is registered.
      const error='not_offered';
      if(!p.operation){
        m.toolCalls++;
        p.operation=this.svc.host.uid();
        this.#event('tool',{tool:call.name,operation:p.operation,access:'unavailable',unlisted,index,
          inputHash:this.svc.host.digest(canonical(call.input))});
      }
      if(s.mode==='plan')s.planIssue=error;
      this.#finish(p,{ok:false,error,action:'discover',hint:tool
        ? 'This action belongs in make_plan. During research use read tools only. Nothing ran.'
        : 'No available tool by this name. Nothing ran. Check find_tools for permitted alternatives or continue independent work.'});
      return;
    }
    let normalizationError:unknown;
    let rawInputHash:string|undefined;
    const resumingDelegation=!!p.operation&&tool.access==='read'&&this.svc.domain.delegated(tool.name);
    // Normalize only a new unreviewed call. Any stored operation, plan with
    // legacy approval, or suspended preview keeps its exact authenticated input.
    if(!s.steps&&!p.operation&&!p.reviewed&&!p.effectArmed&&!s.proposal&&catalog.visible(authority,call.name)){
      try{
        const original=canonical(call.input),effective=catalog.normalize(call.name,call.input),encoded=canonical(effective);
        noSecrets(encoded);
        if(encoded!==original)rawInputHash=this.svc.host.digest(original);
        call.input=effective;
      }
      catch(error){normalizationError=error;}
    }
    if (!p.operation) {
      m.toolCalls++;
      p.operation = this.svc.host.uid();
      this.#event('tool', {
        tool: call.name,
        operation: p.operation,
        access: tool.access,
        ...(unlisted?{unlisted:true}:{}),
        inputHash: this.svc.host.digest(canonical(call.input)),
        ...(rawInputHash?{rawInputHash,inputNormalized:true}:{}),
        index,
      });
      this.#save();
    }
    const operation = p.operation;
    let value: Json;
    let prepared=false;
    try {
      this.#guard();
      authority.require(s.binding, tool);
      if(normalizationError!==undefined)throw normalizationError;
      const repeated=this.#repeated(call);
      if(repeated){
        this.#finish(p,{ok:false,error:repeated,action:'inspect',preflight:true,repeatBlocked:true,
          hint:'Two identical failures. Not dispatched. Change the input or fix the prerequisite. Never delete a resource to retry.'});
        return;
      }
      const rejected=p.invalidBatch?.find(row=>row.index===p.outcomes.length);
      if(rejected){
        const correction=rejected.first===rejected.index?
          [rejected.issue,catalog.inputHint(call.name,call.input)].filter(Boolean).join(' ').slice(0,750):
          'Same schema error as batch call '+(rejected.first+1)+'. Correct all matching inputs before retrying.';
        throw new Fault('bad_args',false,correction);
      }
      // Delegations can launch remote work despite read-only content access.
      // A recovered checkpoint cannot prove the dispatch did not occur.
      if(resumingDelegation)throw new Fault('not_ready',false,
        'A previous delegation may already have started. Inspect task_list and agent_status before deciding whether a new delegation is needed. The old dispatch was not replayed.');
      if(tool.access!=='read' && s.refusals?.includes(this.svc.host.digest(canonical([call.name,call.input])))){
        this.#refused=true;
        fail('denied');
      }
      if(s.verifyIssue && tool.access!=='read' && s.rejectedEdits?.includes(this.svc.host.digest(canonical([call.name,call.input]))))
        throw new Fault('verification_failed',false,'Already applied without verification. Inspect current diagnostics and propose a corrected edit.');
      if(this.#modelTask && tool.access!=='read' && this.#outcomes().some(o=>o.call.name===call.name &&
          !o.result.ok && o.result.error==='uncertain' && canonical(o.call.input)===canonical(call.input)))
        throw new Fault('uncertain',false,'An identical operation has no receipt. Inspect its result before taking further action.');
      const input = args(tool.input, call.input);
      if (tool.name === 'find_tools') {
        if(input.list===true){
          check(input.query===undefined&&input.queries===undefined,'bad_args');
          value=catalog.directory(authority,Number(input.offset??0));
        }else{
          check(input.offset===undefined && Array.isArray(input.queries)!==(typeof input.query==='string'),'bad_args');
          const queries=[...new Set(((input.queries ?? [input.query]) as string[]).map(q=>q.trim().toLowerCase()))];
          check(queries.every(Boolean),'bad_args');
          const ranked=queries.map(q=>catalog.search(authority,q,l.maxOffered));
          const loaded=new Set<string>();
          for (let rank=0;rank<Math.max(...ranked.map(group=>group.length));rank++)
            for (const group of ranked) if (group[rank]) loaded.add(group[rank]);
          const matches=[...loaded].slice(0,l.maxOffered-1);
          // Preserve every successful lookup in a parallel batch. A failed
          // topic must never erase a sibling's exact schema or renew stale ones.
          if(matches.length){
            const siblings=s.discoveredAt===s.turns.length+1?s.recent:[];
            s.recent=[...new Set([...matches,...siblings])].slice(0,l.maxOffered-1);
            s.discoveredAt=s.turns.length+1;
          }
          // Bounded summaries help a model choose a call without probing a
          // write. Only the live, permission-filtered schema is authoritative.
          const contracts=matches.slice(0,8).map(name=>{
            const found=catalog.get(name);
            const usage=this.svc.domain.inputHint?.(name,{});
            const fields=Object.keys(found.input.properties);
            return {name,required:found.input.required.slice(0,12),
              ...(fields.length<=12&&fields.join('').length<180?{fields}:{}),
              usage:(usage??found.description).slice(0,240)};
          });
          const previous=[...s.turns.slice(-6).flatMap(t=>t.outcomes),...p.outcomes];
          const repeated=previous.some(o=>o.call.name==='find_tools'&&o.result.ok&&object(o.result.value)&&
            Array.isArray(o.result.value.loaded)&&canonical(o.result.value.loaded)===canonical(matches));
          value = matches.length ? {loaded:matches,contracts,...(repeated?{hint:'Already discovered. Call the matching tool directly with its arguments. No further lookup is needed.'}:{})}
            : {loaded:[],action:'refine_query',hint:'Search by an exact permitted tool name or a shorter topic.'};
        }
        m.executions++;
      } else {
        let expiresAt = Infinity;
        let reviewed: Invocation['reviewed'];
        if (tool.access !== 'read') {
          const prepare = () =>
            this.svc.host.deadline(this.#signal, l.toolMs, async (signal) => {
              const invocation = this.#invocation(tool, operation, signal);
              invocation.assertCurrent();
              const preview = await tool.preview(structuredClone(input), invocation);
              invocation.assertCurrent();
              check(typeof preview.target === 'string', 'bad_args');
              return { target: preview.target, details: safeResult(preview.details,tool.access==='mcp'?undefined:reviewBytes),
                ...(preview.unchanged?{unchanged:safeResult(preview.unchanged)}:{}) };
            });
          const preview = await prepare();
          if(preview.unchanged!==undefined){
            this.#guard();
            authority.require(s.binding,tool);
            check(tool.access!=='mcp'&&object(preview.unchanged)&&preview.unchanged.changed===false&&
              preview.unchanged.verified===true&&preview.unchanged.saved===undefined,'verification_failed');
            this.#finish(p,{ok:true,value:preview.unchanged,noEffect:true});
            return;
          }
          prepared=true;
          expiresAt = await this.#ask(
            { task: s.id, operation, tool: tool.name, capability: tool.access, ...preview },
            this.#signal
          );
          this.#guard();
          authority.require(s.binding, tool);
          const again = await prepare();
          check(
            again.target === preview.target && canonical(again.details) === canonical(preview.details),
            'conflict'
          );
          reviewed = preview;
        }
        this.#guard();
        check(this.svc.host.now() < expiresAt, 'denied');
        const left = Math.min(this.svc.domain.delegated(tool.name)?l.modelMs*2:
          tool.access==='export'||tool.access==='mcp'?l.approvalMs:l.toolMs, expiresAt - this.svc.host.now());
        check(left > 0, 'denied');
        const result = await this.svc.host.deadline(this.#signal, left, async (signal) => {
          if (tool.access !== 'read') {
            this.#guard(signal);
            authority.require(s.binding, tool);
            check(reviewed && this.svc.host.now() < expiresAt, 'denied');
            p.reviewed = structuredClone(reviewed);
            p.effectArmed = true;
            this.#save(); // write-ahead boundary. No auto-replay after this point.
          }
          const invocation = this.#invocation(
            tool,
            operation,
            signal,
            tool.access === 'read' ? undefined : expiresAt
          );
          invocation.assertCurrent();
          m.executions++;
          try {
            return await tool.run(structuredClone(input), invocation);
          } catch(error) {
            // Only repeat a pure observation, never a stale approval, a
            // conditional page or an operation that might already have run.
            const reason=codeOf(error);
            const repeatable=reason==='conflict'||error instanceof Fault && error.transient && ['provider_error','rate_limited'].includes(reason) && (error.retryAfterMs??0)===0;
            const warmingUp=reason==='not_ready'&&this.#modelTask&&!this.svc.domain.delegated(tool.name);
            if (tool.access!=='read' || input.snapshot!==undefined ||
                !warmingUp&&(!repeatable||!this.svc.domain.retryObservation(tool.name))) throw error;
            if(warmingUp)await this.svc.host.wait(250,signal);
            invocation.assertCurrent();
            m.retries++;
            m.executions++;
            this.#event('retry',{reason,tool:tool.name});
            return tool.run(structuredClone(input),invocation);
          }
        });
        value = safeResult(result,tool.access==='read'&&this.svc.domain.largePreview?.(tool.name)?reviewBytes:undefined);
      }
    } catch (error) {
      const code = codeOf(error);
      if (code === 'concurrent') throw error;
      const answered=tool.access==='mcp'&&error instanceof ToolReplyError;
      const observationFailed=tool.access==='mcp'&&tool.mcpReadOnly===true&&p.effectArmed&&!this.#signal.aborted;
      const message=error instanceof Fault ? error.feedback :
        error instanceof Error && tool.access!=='mcp' ? error.message : undefined;
      const detail=message ? diagnosticText(message) : undefined;
      const beforeCommit=tool.access==='batch'&&error instanceof PreCommitRejection;
      if(answered||observationFailed||beforeCommit)delete p.effectArmed;
      // Trusted draft CAS may explicitly reject a stale edit before committing.
      // Once a remote call has left, an exception cannot prove absence of effects.
      if (p.effectArmed && tool.access !== 'read' && tool.conflictBeforeEffect===true && code === 'conflict') delete p.effectArmed;
      // A sandbox task or GET cannot commit a project edit. A resume still
      // goes through fresh network or script authorization.
      if (tool.access==='network'||tool.access==='external') delete p.effectArmed;
      // The host's local sandbox command cannot write project files directly.
      // Explicit user cancellation is terminal, not consent to replay the command.
      if (tool.access==='command' && code==='cancelled' && this.options.signal?.aborted && this.#signal.reason!=='scope_changed') delete p.effectArmed;
      // The native destination picker returns cancellation before any write.
      if ((tool.access==='export' || this.svc.domain.picksImport(tool.name) && tool.access==='import') &&
          code==='cancelled' && !this.#signal.aborted) delete p.effectArmed;
      // A tool-local rejection must not cancel its siblings. Session changes,
      // explicit stops, previews and checkpoint failures still belong to the host.
      const expired=this.#modelTask && !this.#signal.aborted && this.#expiredReview(code);
      const keepGoing=this.#modelTask && !this.#signal.aborted && !s.proposal &&
        !['consent_pending','corrupt'].includes(code) && (code!=='scope_changed'||tool.access==='mcp');
      if(keepGoing){
        this.#guard();
        if(tool.access==='command' && call.input.command!=='shell')delete p.effectArmed;
        if(p.effectArmed)return this.#recover(p,code,detail);
        if(code==='uncertain'){
          if(s.steps)this.#repairPlan('uncertain');
          this.#finish(p,{ok:false,error:'uncertain',action:'verify',
            hint:detail??'Inspect current state, do not replay the write. Continue independent work.'});
          return;
        }
      }
      if (p.effectArmed || this.#signal.aborted || !keepGoing&&!observationFailed&&['consent_pending', 'interrupted', 'cancelled'].includes(code)) throw error;
      if (s.proposal) fail('conflict');
      // A new observation can replace an outdated baseline only before a
      // preview is issued. Never recycle consent or replay a possible commit.
      const staleRead=code==='conflict' && tool.access==='read' && call.input.snapshot!==undefined;
      const refused=code==='denied' && this.#refused && tool.access!=='read';
      const repairConflict=code==='conflict' && !p.effectArmed && !s.steps && !s.reviewFirst && tool.access!=='mcp';
      const category=faultClass(code);
      const recoverable = keepGoing && (!s.steps || this.#repairPlan(code));
      const precise=category==='input'?argumentIssue(tool.input,call.input)?.slice(0,350):undefined;
      let contractHint:string|undefined;
      if(['input','route','inspect'].includes(category))try{contractHint=catalog.inputHint(call.name,call.input);}catch{/* Keep original error. */}
      const correction=precise?[precise,contractHint].filter(Boolean).join(' '):undefined;
      let hint = refused ? 'This operation was declined. Do not request it again or use another tool to do it. Continue independent work only.' :
        expired ? 'Approval expired. Nothing ran. Continue independent work.' :
        detail ? detail :
        keepGoing&&accessFailure(code)?'This tool could not use the supplied target. Check the permitted scope and inputs or continue independent work.':
        observationFailed?'MCP observation unavailable. Check service availability or continue independent work.':
        staleRead ? 'The snapshot changed. Discard the old pages and query again without snapshot or offset.' :
        repairConflict&&tool.access!=='read' ? this.svc.domain.prompts.conflict :
        correction ?? (code==='bad_args'?contractHint:undefined) ?? this.svc.hint?.(call, code) ?? contractHint ?? (code === 'bad_args'
        ? 'Check the tool schema. Required keys: ' + (tool.input.required.join(', ') || 'none') +
          '. Allowed keys: ' + (Object.keys(tool.input.properties).join(', ') || 'none') + '.'
        : category==='route'?'Discover an appropriate permitted tool with find_tools; do not assume this operation is supported.':
          category==='reduce'?'Use a bounded batch or smaller input, retaining all completed work.':
          category==='verify'?'Inspect the relevant current result and diagnostics; do not replay an already applied effect.':
          category==='temporary'?'A temporary operation failure occurred before a confirmed effect. Retry only within the current safe scope or continue independent work.':
          category==='inspect'?'Inspect the exact current resource and missing prerequisites before the next action.':undefined);
      if(recoverable && category==='input' && this.#outcomes().slice(-8).some(o=>
          o.call.name===call.name && !o.result.ok && o.result.error===code && canonical(o.call.input)===canonical(call.input))){
        const required=tool.input.required.join(', ')||'none';
        hint=('Repeated invalid input. Change the arguments before retrying. Required fields: '+required+'. '+
          (hint??'Check the current tool schema.')).slice(0,960);
      }
      // Persist a fatal outcome and its terminal state together. A crash cannot
      // turn a refusal into a running task whose next step is accidentally executed.
      const delegated=tool.access==='read' && this.svc.domain.delegated(tool.name) && code==='interrupted';
      if(delegated)hint='Delegation interrupted. Inspect task_list and agent_status before starting another delegation.'+(detail?' '+detail:'');
      const action=delegated?'inspect':refused||expired?'continue_independent':keepGoing&&accessFailure(code)?'correct_input':
        answered?(tool.mcpReadOnly?'correct_input':'verify'):category==='refresh'?'refresh':
        category==='input'?'correct_input':category==='route'?'discover':category==='temporary'?'retry':
        category==='reduce'?'reduce':category==='verify'?'verify':'inspect';
      let repair: Extract<Result,{ok:false}>['repair'];
      if(recoverable && !prepared && !p.effectArmed && !refused && error instanceof Fault &&
          error.repair && catalog.visible(authority,error.repair.tool)){
        try { const candidate={...error.repair,...(error.repair.input?{input:catalog.normalize(error.repair.tool,error.repair.input)}:{})};
          safeResult(candidate,4096); repair=candidate; }
        catch { repair={tool:error.repair.tool}; } // Keep visibility without unchecked data.
      }
      if(!s.model && s.steps?.length===1 && !this.#refused &&
          (tool.access==='read'&&!this.svc.domain.delegated(tool.name) || tool.access==='mcp'&&tool.mcpReadOnly===true) &&
          !['corrupt','scope_changed','denied','sensitive'].includes(code))s.retryStep=true;
      const preflight=beforeCommit||keepGoing&&!prepared&&!p.effectArmed&&!refused&&!expired&&tool.access!=='read'&&
        (code==='bad_args'||code==='wrong_resource');
      this.#finish(p, { ok: false, error: code, ...(recoverable ? {action} : {}),...(preflight?{preflight:true as const}:{}),
        ...(recoverable && !delegated && !refused && !expired && !(answered&&!tool.mcpReadOnly) ? {retryable:true} : {}), ...(hint ? {hint} : {}), ...(repair ? {repair} : {}) }, recoverable);
      if (!recoverable) fail(code);
      return;
    }
    this.#finish(p, { ok: true, value });
    this.#guard();
    if(s.outstanding && tool.access==='read' && this.svc.domain.verifiesJob(tool.name) &&
      object(value) && value.scope==='disk' && value.verified===true && !value.dirty && !value.incomplete)
      await this.#reconcile(true);
  }
}
