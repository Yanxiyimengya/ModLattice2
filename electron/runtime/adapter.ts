import type { ProjectInfo } from '../application/contracts';
import type { Text } from '../i18n';
import type { GameLine, Input, Level, LogProbe, RunState, Settings, SourceLink, Target } from './protocol';

export interface Monitor {
  start(): Promise<void>;
  finish?(exited?:boolean): Promise<void>;
  stop(): void;
}
export interface LogSink {
  write(lines: GameLine[], file?: string): void;
  observe?(probe: LogProbe): void;
  status?(status: 'disabled' | 'missing' | 'empty' | 'pending' | 'waiting', file: string): void;
  warn(reason: Text): void;
}

// Only an owned process may expose exit. Activation via a shared OS
// handler has neither an exit handle nor a promise of process completion.
export type LaunchResult =
  | { status: 'manual' | 'requested'; message: Text }
  | { status: 'running'; message: Text; exited?: Promise<void>; detach?: () => void; exit?: () => Promise<void> };
export interface Build {
  stopPolicy?: RunState['stopPolicy'];
  /** A child-process stream cannot exist on a deploy-only operation. */
  monitorRequiresLaunch?:boolean;
  deploy?(): Promise<void>;
  /** Remove this deployment only after the game has exited. */
  cleanup?(receipt:unknown):Promise<void>;
  monitor?(sink: LogSink): Monitor;
  launch?(): Promise<LaunchResult>;
}
// A publisher owns the deployed bytes. The receipt store must check them
// again after asynchronous preparation and on both sides of persistence.
export interface DeploymentChecks {
  beforeSave(): Promise<void>;
  afterSave(): Promise<void>;
}
// The host retains its native signal type, including any cancellation listeners
// needed by platform processes. The manager observes cancellation through ES only.
export interface RuntimeSignal {
  readonly aborted: boolean;
  readonly reason: unknown;
  throwIfAborted(): void;
}
export interface RuntimeController<Signal extends RuntimeSignal> {
  readonly signal: Signal;
  abort(reason: unknown): void;
}
export interface BuildContext<Signal extends RuntimeSignal = RuntimeSignal> {
  project: ProjectInfo;
  action: RunState['action'];
  owner: string;
  inputs: Input[];
  signal: Signal;
  report(message: Text, level?: Level, link?: SourceLink): void;
  // Stop offering cancellation before publishing irreversible resources.
  beginCommit(): void;
  // The deployment transaction calls this once at its irreversible boundary.
  // Failure must propagate to its rollback handler.
  commit(receipt: unknown, checks: DeploymentChecks): Promise<void>;
}

// Each adapter binds its own typed installation, settings and build output
// in closures. Only untrusted data read from disk crosses as unknown.
export interface Installation<Signal extends RuntimeSignal = RuntimeSignal> {
  key: string;
  /** An editable version must be one of this installation's advertised choices. */
  versionField?: string;
  /** Output-only targets can use a different build profile from the writable mount. */
  runProfile?:RunState['profile'];
  scope?: string;
  describe(saved: unknown): Omit<Target, 'id' | 'platform'>;
  configure(saved: unknown, fields: Settings, approved: ReadonlySet<string>): Promise<unknown>;
  build(context: BuildContext<Signal>, saved: unknown, receipt: unknown): Promise<Build>;
  latest?(): Promise<void>;
}
export interface Migration {
  owner: string;
  selected?: string;
  profiles: Record<string, unknown>;
  deployments: Record<string, unknown>;
}
export interface RuntimeAdapter<Signal extends RuntimeSignal = RuntimeSignal> {
  id: string;
  name: string;
  discover(project: ProjectInfo, signal: Signal, pinned?: (key:string)=>string|undefined): Promise<Installation<Signal>[]>;
  migrate?(directory: string, hash: string): Promise<Migration | undefined>;
}
