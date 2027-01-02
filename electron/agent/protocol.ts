import type { EditorId, EditorRegistry } from './editor/contract';
import type { Outcome, Decision, Permission, Report, Review, RunEvent } from './core/protocol';
import type { Code } from './core/data';
import type { Vendor } from './providers/wire';
import type { Effort, ThinkingControl } from './providers/effort';
import type { Engine } from './speech/runtime-pins';

// A cold language service can take several seconds. Keep this below the
// document commit RPC timeout and verify the edited revision on every poll.
export const diagnosticWaitMs=8_000;

export type SpeechRequest = { type: 'speech' } & (
  | { action: 'enable'; enabled: boolean }
  | { action: 'select'; engine: Engine }
  | { action: 'install' | 'cancel' | 'uninstall'; engine: Engine }
);
export interface SpeechStatus {
  supported: boolean;
  enabled: boolean;
  engine: Engine;
  ready: boolean;
  installed: boolean;
  present: boolean;
  shared: boolean;
  phase: 'checking' | 'idle' | 'downloading' | 'verifying' | 'removing';
  received: number;
  downloadBytes: number;
  modelBytes: number;
  runtimeBytes: number;
  issue?: 'network' | 'integrity' | 'storage' | 'load' | 'space';
}

export interface ModelEntry {
  contextTokens?: number;
  inputTokens?: number;
  outputTokens?: number;
  detectedContext?: number;
  detectedInput?: number;
  detectedOutput?: number;
  model: string;
  name?: string;
  // User preference for automatic previews only. Never a capability verdict.
  vision?: boolean;
  detectedVision?:boolean;
  detectedTools?:boolean;
  toolsOverride?:boolean;
  defaultEffort?:Effort;
  catalog?:import('../model-capabilities/controls').Match;
  // Directory capability and optional per-model user choice. [] disables the control.
  efforts?: Effort[];
  thinking?: ThinkingControl;
  effortOverride?: Effort[];
}
export interface Profile extends ModelEntry {
  visionOverride?:boolean;
  id: string;
  provider: string;
  providerEnabled?: boolean;
  vendor: Vendor;
  endpoint: string;
  keyed: boolean;
}
/** A configured compatible endpoint can legitimately run without credentials. */
export const profileAvailable = (profile: Profile) =>
  profile.providerEnabled !== false && (profile.vendor === 'compatible' || profile.keyed);
export interface ProviderDraft {
  id?: string;
  vendor: Vendor;
  endpoint: string;
  key?: string;
  keyFile?: boolean;
  clearKey?: boolean;
}
export type Mode = 'ask' | 'react' | 'plan';
export interface Attachment {
  name: string;
  image?: string;
  text?: string;
  /** Local bytes for a user-selected native file or archive, never a model message. */
  nativeData?: string;
}
export type JobState='running'|'done'|'failed'|'cancelled';
export type TaskState='pending'|'running'|'done'|'blocked'|'cancelled';
export interface WorkItem { id:string;title:string;state:TaskState;note?:string }
export interface ActivityJob {
  id:string; title:string; state:JobState; started:number; ended?:number; error?:Code;
}
export interface AgentJob extends ActivityJob {
  prompt:string; parentId?:string; answer?:string;
  turns:{thinking?:string;text:string;calls:{name:string;input:string;ok:boolean;output:string}[]}[];
  requests:number; calls:number; current?:string; truncated?:boolean;
  usage?:{input:number;output:number};
}
export interface TerminalJob extends ActivityJob {
  background:boolean;
  result?:import('./core/data').Dict;
}
export interface Activity {
  tasks:WorkItem[];
  agents:AgentJob[];
  terminals:TerminalJob[];
}
export interface Message {
  /** Display only: execution grants do not follow a moved/copied archive. */
  historyOnly?: true;
  activity?:Activity;
  id: string;
  seq: number;
  thread: string;
  at: number;
  goal: string;
  mode: Mode;
  permission?: Permission;
  effort?: Effort;
  profile: string;
  attachments: string[];
  reference?: string;
  report: Report;
}
export interface Thread {
  thread: string;
  title: string;
  preview: string;
  at: number;
  mode: Mode;
  profile: string;
  status: Report['status'];
}
export interface Reference {
  path: string;
  revision?: number;
  image?: string;
}
export interface Info {
  servers?:import('./mcp/config').ServerView[];
  referenceFolder?:string;
  profiles: Profile[];
  catalogStatus?:{updated?:number;offline?:boolean};
  // Effective global composer model. Empty when no callable profile is configured.
  selectedProfile: string;
  speech: SpeechStatus;
  offering: boolean;
  connected: boolean;
  persistent: boolean;
}
export interface LiveDocument {
  handle: string;
  path: string;
  disk: string;
  text: string;
  revision: number;
  dirty: boolean;
  active: boolean;
  locked: boolean;
  saving?: boolean;
  external?: boolean;
  readOnly?: boolean;
  semantic?: import('./core/data').Dict;
  diagnostics?: {
    errors: number; warnings: number; other: number; lines: number[];
    issues?: { line: number; severity: number; message: string }[];
  };
  selection?: { start: number; end: number; firstLine: number; lastLine: number };
  inspector?: { kind: string; label: string; identifier: string; icon: string };
}
export interface DocumentList {
  documents: Omit<LiveDocument, 'text' | 'inspector' | 'selection' | 'semantic'>[];
  pending?: { settings: boolean; translations: boolean; inspector: boolean };
  busy?: boolean;
  inspected?: { path:string; hash:string };
}
export interface Commit<P extends EditorId> {
  native?: boolean;
  applyAndSave?: boolean;
  save?: boolean;
  resources?: EditorRegistry[P]['resources'];
  before: LiveDocument;
  replacement: string;
  expires: number;
  operation: string;
}
export type Event<P extends EditorId> =
  | {type:'artworkChanged'}
  | {type:'mcpRaster';id:string;source:string}
  | { type:'liveOperation';key:string }
  | { type:'liveTarget';target:`${string}:${string}` }
  | { type:'activity'; thread:string; activity:Activity }
  | { type: 'documents'; id: string; removed?: string[] }
  | { type: 'uiPreview'; id: string; job: EditorRegistry[P]['preview'] }
  | { type: 'document'; thread?: string; id: string; path?: string; commit?: Commit<P>;remoteKey?:string }
  | { type: 'result'; thread?: string; outcome: Outcome }
  | { type: 'run'; thread: string; event: RunEvent }
  | { type: 'review'; thread?: string; review: Review }
  | { type: 'partial'; take: string; text: string }
  | { type: 'speech'; speech: SpeechStatus }
  | { type: 'info'; info: Info };
export type Request =
  | {type:'integration';action:'status'|'install'|'remove'|'config'|'command';client?:string;headless?:boolean}
  | {type:'artwork';session:string;action:'list'|'open'|'inspect'|'apply'|'follow'|'unfollow';asset?:string;folder?:string;virtualFolder?:string;target?:string;review?:string}
  | {type:'mcpMedia';session:string;thread:string;operation:string;slot:number;action:'preview'|'view'|'save'}
  | import('./mcp/config').McpRequest
  | { type:'referenceFolder'; session:string; action:'choose'|'remove' }
  | { type:'stopJob'; session:string; thread:string; id:string }
  | { type: 'documents'; session: string; id: string; list: DocumentList }
  | { type: 'uiPreview'; session: string; id: string; image?: string }
  | SpeechRequest
  | { type: 'info' }
  | { type:'refreshCatalog' }
  | { type:'probeModel';id:string;effort:Effort }
  | { type: 'selectModel'; id: string }
  | { type: 'setProviderEnabled'; id: string; enabled: boolean }
  | { type: 'configure'; provider: ProviderDraft; models: ModelEntry[] }
  | { type: 'discover'; provider: ProviderDraft }
  | { type: 'remove'; id: string }
  | { type: 'threads'; session: string }
  | { type: 'openLink' | 'loadImage'; session: string; url: string }
  | { type: 'history'; session: string; thread?: string; before?: number; after?: number }
  | { type: 'exportHistory'; session:string; scope:'all'; thread?:never }
  | { type: 'exportHistory'; session:string; scope:'thread'; thread:string }
  | { type: 'forget'; session: string; thread: string }
  | {
      type: 'start';
      continueFrom?:string;
      session: string;
      thread: string;
      goal: string;
      mode: Mode;
      permission?: Permission;
      effort?: Effort;
      profile: string;
      attachments: Attachment[];
      reference?: Reference;
    }
  | { type: 'resume'; session: string; id: string; permission?: Permission; proposalReply?: import('./core/protocol').ProposalReply }
  | { type: 'stop'; thread: string; session: string; cancel: boolean }
  | { type: 'review'; session: string; decision: Decision }
  | { type: 'document'; session: string; id: string; document?: LiveDocument }
  | { type: 'peer'; session: string; action: 'offer' | 'disconnect' | 'connect' | 'close' }
  | { type: 'mic'; session: string; take: string; action: 'arm' | 'begin' | 'finish' | 'cancel' }
  | { type: 'pcm'; session: string; take: string; samples: Float32Array };
export interface ArtView {
  folders:string[];total:number;targets:{id:string;name:string}[];
  following?:string[];paused?:string[];
  selection?:{asset:string;revision:number;baseline:string;action:string;files:number;overwrites?:string[];image?:string;review:string;slots:string[]};
  issue?:string;
}
export interface Reply {
  artwork?:ArtView;
  servers?:import('./mcp/config').ServerView[];
  serverDraft?:import('./mcp/config').ServerDraft;
  error?: Code;
  image?: string;
  models?: ModelEntry[];
  info?: Info;
  threads?: Thread[];
  older?: boolean;
  newer?: boolean;
  messages?: Message[];
  historyExport?: {path:string;messages:number};
  text?: string;
  message?: Message;
}
