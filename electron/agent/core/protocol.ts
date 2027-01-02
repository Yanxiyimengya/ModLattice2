import type { Code, Dict, Json, ProviderDiagnostic } from './data';
import type { Shape } from './schema';

export type Access = 'read' | 'draft' | 'create' | 'import' | 'save' | 'batch' | 'delete' | 'export' | 'undoCreate' | 'mcp' | 'command' | 'network' | 'external';
// Existing onDemand checkpoints require a review for every edit.
export type Permission = 'readOnly' | 'onDemand' | 'autoReview' | 'full';
export interface Identity {
  project: string;
  session: string;
  actor: string;
}
export interface ToolSpec {
  name: string;
  description: string;
  input: Shape;
}
export interface Call {
  id: string;
  name: string;
  input: Dict;
}
export type Result = { ok: true; value: Json; noEffect?:true } | {
  ok: false; error: Code; retryable?: boolean; hint?: string;
  // Rejected by schema or preview before review and dispatch.
  preflight?:true;
  repeatBlocked?:true;
  repair?: {tool:string; input?:Dict};
  action?: 'correct_input'|'refresh'|'inspect'|'continue_independent'|'discover'|'retry'|'reduce'|'verify';
};
export interface Outcome {
  call: Call;
  result: Result;
  operation: string;
}
export interface Turn {
  picture?: string;
  thinking?: string;
  thinkingMs?: number;
  text: string;
  outcomes: Outcome[];
}
export interface Exchange {
  /** Checkpoint only. pack() projects goal and turns onto the wire. */
  memory?:import('./memory').TaskMemory;
  goal: string;
  turns: Turn[];
}
// The current request's projection of exact, versioned tool evidence. This
// is attached to an actual tool response on the wire, never a new tool call,
// user instruction, or authority. It is rebuilt, not persisted as another copy.
export type SourceRange=[number,number];
export interface RetainedSource {
  path:string;resourceId?:string;hash:string;revision:number;dirty:boolean;length:number;
  collectedRanges:SourceRange[];collectedRangeCount:number;collectedCharacters:number;
  visibleRanges:SourceRange[];visibleRangeCount:number;visibleCharacters:number;visibleComplete:boolean;
  firstNotVisible:number|null;
  excerpts:{offset:number;text:string}[];
}
export interface SourceContext {
  operation:string;
  unit:'normalized UTF-16';
  versionScope:'last-observed';
  omittedSources:number;
  files:RetainedSource[];
}
export interface ModelRequest {
  instructions: string;
  history: Exchange[];
  tools: ToolSpec[];
  maxOutput: number;
  autoContext?:boolean;
  outputLimit?: number;
  sourceContext?:SourceContext;
  // Host-computed serialized transport ceiling, independent of token/response limits.
  wireBytes?: number;
}
export interface Usage {
  input: number;
  output: number;
  cached?: number;
}
export type ModelEvent =
  | { type: 'picture'; image: string }
  | { type: 'thinking'; text: string }
  | { type: 'text'; text: string }
  | { type: 'call'; call: Call }
  | { type: 'end'; usage?: Usage };

export interface ModelContext {
  signal: AbortSignal;
  nonStreaming?:boolean;
  singleTool?:boolean;
  onFrame?(): void;
  // The trusted transport must use exactly the authorized body and destination.
  authorizeSend(destination: string, body: string): void | Promise<void>;
  assertCurrent(): void;
}
export interface Model {
  readonly id: string;
  readonly supportsNonStreaming?:boolean;
  readonly imageTokens?: number;
  prepareImages?(limits:Limits):number;
  disableImages?():boolean;
  reduceImages?():boolean;
  readonly kind: 'mock' | 'local' | 'remote';
  stream(request: ModelRequest, context: ModelContext): AsyncIterable<ModelEvent>;
}

export interface Review {
  id: string;
  task: string;
  identity: Identity;
  operation: string;
  capability: 'plan' | Exclude<Access,'read'>;
  tool: string;
  target: string;
  details: Json;
  fingerprint: string;
  expiresAt: number;
}
export interface Decision {
  remember?: boolean;
  id: string;
  fingerprint: string;
  choice: 'approve' | 'deny' | 'later';
}
// A proposal is a suspended operation, never a transferable grant.
export type Proposal = Pick<Review, 'tool' | 'capability' | 'target' | 'details' | 'operation'>;
export interface ProposalReply {
  operation: string;
  choice: 'approve' | 'deny';
}
export type Reviewer = (review: Review, signal: AbortSignal) => Promise<Decision>;
export interface Invocation {
  task: string;
  operation: string;
  identity: Identity;
  signal: AbortSignal;
  // The host passes this absolute expiry to a separate document owner.
  // Present only while executing an approved operation.
  readonly expiresAt?: number;
  // An inert copy of the exact reviewed preview. Also available to a receipt
  // lookup after a crash. It confers no authority to apply or repeat an effect.
  readonly reviewed?: { target: string; details: Json };
  // Call at the point of commit, after every await and before sending bytes.
  assertCurrent(): void;
  // Only actual successful tool results from this task, never model assertions.
  latest(name: string | readonly string[], predicate?: (value: Json) => boolean): Json | undefined;
}
interface BaseTool extends ToolSpec {
  // Trusted in-process adapter: normalize only provably equivalent inputs.
  // This function neither expands authority nor substitutes preflight/approval.
  normalizeInput?(input:Dict):Dict;
  tags?: string[];
  version: string;
}
export interface ReadTool extends BaseTool {
  /** A trusted host tool whose purpose is waiting on a live resource. */
  polling?: boolean;
  access: 'read';
  run(input: Dict, ctx: Invocation): Promise<Json> | Json;
}
export interface EffectTool extends BaseTool {
  // A read-only receipt can revalidate the exact approved write against live state.
  recheckAfterValidation?:boolean;
  access: Exclude<Access,'read'>;
  // MCP observation hint. Never used to grant access.
  mcpReadOnly?:boolean|null;
  // Checked against the committed result even if the model stops or claims success.
  evidence?: Dict;
  // Optional trusted adapter contract: a thrown conflict is exclusively a
  // pre-commit CAS rejection. Default false: an armed error may have written.
  conflictBeforeEffect?: boolean;
  // Preparation is side-effect free and must describe the exact operation.
  preview(
    input: Dict,
    ctx: Invocation
  ): Promise<EffectPreview> | EffectPreview;
  run(input: Dict, ctx: Invocation): Promise<Json> | Json;
  // Lookup only. Absence of evidence never authorizes a retry.
  receipt?(
    operation: string,
    identity: Identity,
    input: Dict,
    context: Invocation
  ): Promise<Json | undefined> | Json | undefined;
}
export interface EffectPreview {
  target:string;
  details:Json;
  /** Trusted preflight observation only. No dispatch, save or approval receipt. */
  unchanged?:Dict;
}
export type Tool = ReadTool | EffectTool;

export interface Step {
  title: string;
  tool: string;
  input: Dict;
}
export interface Evidence {
  tool: string;
  // Select the latest call whose arguments contain these exact fields.
  input?: Dict;
  // Check fields of its real result, never fields of the model answer.
  match?: Dict;
  // Require an observation after every committed side effect in this task.
  afterLastEffect?: boolean;
}
export type TaskInput = { require?: Evidence[]; context?: string; reviewFirst?: boolean; continuation?: boolean } & (
  | { mode: 'direct'; goal: string; tool: string; input: Dict }
  | { mode: 'plan'; goal: string; steps?: Step[]; directCommand?: boolean }
  | { mode: 'react'; goal: string; ask?: boolean }
);
export interface Limits {
  // Only per-request context/registry settings and individual operation timeouts.
  maxOffered: number;
  contextTokens: number;
  // An unknown window uses a local packing budget, not an asserted model capacity.
  autoContext?: boolean;
  inputTokens?: number;
  outputTokens?: number;
  modelMs: number;
  toolMs: number;
  approvalMs: number;
}
export interface Metrics {
  modelRequests: number;
  toolCalls: number;
  executions: number;
  reviews: number;
  retries: number;
  compactions: number;
  estimatedInput: number;
  estimatedOutput: number;
  reportedInput: number;
  reportedOutput: number;
  reportedCached: number;
  usageReports: number;
  authorizedBytes: number;
  wallMs: number;
  failures?: number;
  repeats?: number;
  cacheHits?: number;
  crossReads?: number;
  fullResults?: number;
  partialResults?: number;
  stalled?: number;
  window?: number;
  autoContext?:boolean;
  lastInput?:number;
  output?: number;
  schemaTokens?: number;
  activeTools?: number;
  droppedTurns?: number;
  // Last model request, not lifetime coverage. Previously read code may be
  // absent from this request and must not count as currently visible.
  sourceFiles?:number;
  sourceComplete?:number;
  sourceVisibleCharacters?:number;
  sourceCollectedCharacters?:number;
}
export type Status =
  | 'running'
  | 'waiting'
  | 'paused'
  | 'partial'
  | 'blocked'
  | 'uncertain'
  | 'failed'
  | 'cancelled'
  | 'succeeded';
// Model tasks can ask for a new decision after any incomplete run. A standalone
// command needs a resumable queue or an explicitly retryable step.
export function canResume(status:Status,hasModel:boolean) {
  return hasModel ? status!=='succeeded' : ['waiting','running','paused','uncertain','partial'].includes(status);
}
export type StepState = 'pending' | 'running' | 'done' | 'failed' | 'uncertain' | 'skipped';
export interface Progress {
  title: string;
  tool: string;
  state: StepState;
}
export type FileDiff={path:string;pointer?:string;removed:string;inserted:string};
export type LimitStage='context'|'request'|'toolInput'|'reply'|'stream';
export interface LimitFailure { stage:LimitStage; amount?:number; maximum?:number; tool?:string; request?:number }
export interface Report {
  id: string;
  missingChecks?:string[];
  retryStep?:true;
  limitFailure?:LimitFailure;
  providerFailure?: ProviderDiagnostic & {
    request:number; attempt:number; outputStarted:boolean; retryAfterMs?:number;
  };
  // Incomplete runs retain verified effects and drafts; a rejected or failed
  // remainder is not a reason to replay already-completed writes.
  partialCompletion?:{saved:number;drafts:number;verified:number;denied:number;failedAttempts:number};
  changes?: { operation:string; tool:string; paths:string[]; saved:boolean; verified:boolean; edits?:FileDiff[] }[];
  proposal?: Proposal;
  status: Status;
  reason?: Code;
  mode: TaskInput['mode'];
  progress: Progress[];
  evidence: 'not_requested' | 'pending' | 'satisfied' | 'unmet';
  turns: Turn[];
  metrics: Metrics;
  model?: { id: string; kind: Model['kind'] };
}
export type EventKind =
  | 'state'
  | 'plan'
  | 'context'
  | 'model'
  | 'send'
  | 'provider'
  | 'thinking'
  | 'delta'
  | 'usage'
  | 'review'
  | 'decision'
  | 'tool'
  | 'outcome'
  | 'retry'
  | 'recovered'
  | 'stagnation';
export interface RunEvent {
  task: string;
  seq: number;
  at: number;
  kind: EventKind;
  status: Status;
  // No raw prompt, tool arguments, results or wire payload in durable events.
  info: Dict;
}
export interface RunOptions {
  signal?: AbortSignal;
  proposalReply?: ProposalReply;
  onEvent?: (event: RunEvent) => void;
  onOutcome?: (outcome: Outcome) => void;
  // Settle run-owned background checks before the final encrypted checkpoint.
  onClosing?: (status:Status)=>Promise<void>;
}
