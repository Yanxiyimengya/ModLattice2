import type { Locale } from '../../i18n';
import type { RunWork } from '../activity';
import type { Authority, Grants } from '../core/authority';
import type { Code, Dict, Json } from '../core/data';
import type { ToolDomain } from '../core/domain';
import type { Call, Identity, Outcome, Permission, Reviewer, TaskInput, Tool } from '../core/protocol';
import type { PeerPolicy } from '../mcp/peer';
import type { ReferenceFolder } from '../local/external';
import type { AssetRequest } from '../local/assets';
import type { Commit, DocumentList, LiveDocument, Mode, Request } from '../protocol';
import type { EditorId, EditorRegistry, InputFile } from './contract';

export interface RunContext<P extends EditorId> {
  readonly goal: string;
  readonly reference?: string;
  readonly workspace?: boolean;
  readonly files?: InputFile<P>[];
  readonly images: string[];
  readonly visual?:import('../providers/image').VisualContext;
  readonly baseline?: number;
}

type Focus = (topic: string, previous: readonly Outcome[]) => (name: string) => boolean;

export interface SessionRequest<P extends EditorId> {
  readonly session: string;
  identity: Identity;
  current(): void;
  document(path?: string, commit?: Commit<P>): Promise<LiveDocument | undefined>;
  documents(): Promise<DocumentList>;
  locale: Locale;
  selected?: LiveDocument;
  receipts: Map<string, Dict>;
  input?: Extract<Request, { type: 'start' }>;
  resume?: RunContext<P>;
  direct: boolean;
  liveWorkspace?:boolean;
  localRoot?:string;
  permission: Permission;
  assets?: ReferenceFolder;
  assetRequest?: AssetRequest;
  renderUI(job: EditorRegistry[P]['preview']): Promise<string>;
  afterDeletion(removed: string[]): Promise<DocumentList>;
}

interface PreparedRun<P extends EditorId> {
  context: string;
  files: InputFile<P>[];
  names: string[];
  images: string[];
}

interface BoundEditor<P extends EditorId> {
  active: string;
  handle: string;
  reference?: string;
  workspace: boolean;
  attachments?: PreparedRun<P>;
  write: boolean;
  undo: boolean;
  allowExternal: boolean;
  authority(identity: Identity, grants: Omit<Grants, 'project' | 'localTools' | 'permission'>,
    reviewer: Reviewer, generation: string): Authority;
  grantKey(folder: string | undefined, plainContext: boolean): readonly Json[];
  tools(meta: RunContext<P>, work: RunWork): Promise<Tool[]>;
  focus(meta: RunContext<P>): Focus | undefined;
  // Initial tool priorities depend on the trusted bound platform inputs.
  priorities?(meta:RunContext<P>):readonly string[];
  summary(): Dict;
}

export interface EditorService<P extends EditorId> {
  artwork?(request:Extract<Request,{type:'artwork'}>,documents:()=>Promise<DocumentList>,current:()=>void,follow?:import('../../artwork/follower').TrackedAsset):Promise<import('../protocol').ArtView>;
  readonly domain: ToolDomain;
  readonly peer: PeerPolicy;
  offer(request: Pick<SessionRequest<P>, 'session' | 'identity' | 'document' | 'current'>):
    Promise<{active:string; tools:Tool[]}>;
  hint(call: Call, code: Code): string | undefined;
  investigator: Focus;
  delegate(name: string): boolean;
  external(folder: ReferenceFolder): Tool;
  nativeMutation(name: string): boolean;
  bind(request: SessionRequest<P>): Promise<BoundEditor<P>>;
  task(goal: string, mode: Mode, active: string, model: boolean, path?: string, permission?: Permission): TaskInput;
}
