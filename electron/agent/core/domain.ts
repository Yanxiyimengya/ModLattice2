import type { Code, Dict, Json } from './data';
import type { Call, Outcome, Result, ToolSpec } from './protocol';
import type { SourceFragment } from './sourceEvidence';

export type ObservationKind = 'read' | 'listing' | 'job' | 'poll' | 'plan' | 'tasks' | 'other';

// Stable domain facts are evidence, not authority. Lookup novelty is distinct
// from producing code, reducing diagnostics or changing project data.
export interface ObservationFacts {
  keys: readonly string[];
  negativeKeys?: readonly string[];
  phase: 'lookup'|'check'|'candidate';
  substantive?: boolean;
  note?: Dict;
}
export interface VerificationFact {
  key:string;
  surface:'disk'|'draft';
  revision:string;
  valid:boolean;
  ready:boolean;
}

interface Families {
  core(name: string): boolean;
  change(name: string): boolean;
  companion(name: string): boolean;
}

// Selection and model guidance cannot grant access. The catalog and Authority
// still check every dispatch, retry, consent decision and recovered operation.
export interface ToolDomain {
  readonly prompts: Readonly<{
    reads: string;
    images: string;
    uploads: string;
    workspace: string;
    scope: string;
    tools: string;
    plan: string;
    conflict: string;
  }>;
  guidance(tools: readonly ToolSpec[]): string;
  /** Evaluate the user's goal against this run's host receipts, oldest first. */
  completionGaps?(goal:string,outcomes:readonly Outcome[]):{tool:string;need:string}[];
  families(hot: ReadonlySet<string>): Families;
  // Exact previous shapes are used only to authenticate paused checkpoints
  // after the native authoring size upgrade.
  previousInput?(tool:ToolSpec):void;
  largePreview?(name:string):boolean;
  // Observed typed resources may request already-authorized companion schemas.
  routes?(outcomes: readonly Outcome[],goal:string,search?:(query:string)=>string[]): readonly string[];
  // Exact domain-defined aliases only. The catalog retains strict validation.
  normalizeInput?(name:string,input:Dict):Dict;
  // Machine-visible guidance for valid-schema but mutually exclusive inputs.
  inputHint?(name:string,input:Dict):string|undefined;
  resultLimit(outcome: Outcome): number;
  // A short-lived, condensed reference. Does not raise the context budget.
  referenceBytes?(outcome: Outcome): number;
  compact(name: string, result: Result): Result;
  observation(name: string): ObservationKind;
  // Only the registered platform can attest exact normalized source slices.
  // Search/probe output without authenticated resource/version metadata is never
  // treated as original project bytes by the generic context packer.
  sourceFragments?(outcome:Outcome):readonly SourceFragment[];
  facts?(outcome:Outcome): ObservationFacts|undefined;
  verification?(outcome:Outcome): VerificationFact|undefined;
  // Identifies writable creative sessions for real current-source verification.
  authoringTools?(): readonly string[];
  sameTarget(call: Call, code: Code, repair: Call, rejectedSchema?:ToolSpec['input'], receipt?:Json): boolean;
  preflightInputError(name: string): boolean;
  recordsFailure(name: string): boolean;
  verifiesJob(name: string): boolean;
  retryObservation(name: string): boolean;
  delegated(name: string): boolean;
  picksImport(name: string): boolean;
  editableSource(name: string): boolean;
}

const no = () => false;

// A standalone harness has no implicit product tools, retries or cancellation
// privileges. A repair must repeat the same request unless a domain proves
// that the target is unchanged.
export const genericDomain: ToolDomain = Object.freeze<ToolDomain>({
  prompts: Object.freeze({
    reads: '', images: '', uploads: '', workspace: '', scope: '', tools: '', plan: '',
    conflict: 'Resource changed. Prior approval is invalid. Inspect the current version and adapt the edit.',
  }),
  guidance: () => '',
  families: () => ({ core: no, change: no, companion: no }),
  resultLimit: () => 4096,
  compact: (_name, result) => result,
  observation: () => 'other',
  sameTarget: (call, _code, repair) => JSON.stringify(call.input) === JSON.stringify(repair.input),
  preflightInputError: no,
  recordsFailure: () => true,
  verifiesJob: no,
  retryObservation: no,
  delegated: no,
  picksImport: no,
  editableSource: no,
});
