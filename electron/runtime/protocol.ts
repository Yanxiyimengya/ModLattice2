import type { Message, Text } from '../i18n';

// Only serializable, renderer-safe descriptions cross IPC. Native install
// handles, paths used for writing and persisted adapter data stay in main.
export type TargetId = `${string}:${string}`;
export type StopPolicy = 'game' | 'listen';
export interface Capabilities {
  deploy: boolean;
  launch: 'direct' | 'manual' | 'none';
  monitor: boolean;
  latest: boolean;
  terminate: boolean;
  copy?: { label: Text; value: string }[];
}
export interface TargetInfo {
  id: TargetId;
  platform: string;
  name: Text;
  version: string;
  instance: string;
  capabilities: Capabilities;
}
export type Field =
  | { kind: 'choice'; key: string; label: Text; value: string; options: { value: string; label: Text }[] }
  | { kind: 'folders'; key: string; label: Text; value: string[]; add: Text };
export type Settings = Record<string, string | string[]>;
export interface Target extends TargetInfo {
  configured: boolean;
  changedVersion?: string;
  issue?: Message;
  fields: Field[];
  details?: { label: Text; value: string }[];
}
export type Input = { path: string; hash: string };
export type Request =
  | { type: 'inspect' | 'current' }
  | { type: 'cancel' | 'stop' | 'stopLogs' | 'exit'; run: string }
  | { type: 'build' | 'run' | 'deploy'; target: TargetId; inputs: Input[]; context?: {profile: string; revision: number; generation: number} }
  | { type: 'latest' | 'select'; target: TargetId }
  | { type: 'configure'; target: TargetId; version: string; settings: Settings };
export interface SourceLink {
  path: string;
  hash?: string;
  line?: number;
  column?: number;
  evidence: 'file' | 'component' | 'identifier' | 'frame';
}
export type Level = 'verbose' | 'info' | 'warning' | 'error';
export interface GameLine {
  raw: string;
  time?: string;
  source?: string;
  severity?: string;
  message: string;
  level: Level;
  file?: string;
  link?: SourceLink;
}
export type LogRecord = { time: string; source: string } & (
  | { origin: 'game' } & GameLine
  | { origin: 'runtime'; message: Text; level: Level; link?: SourceLink }
);
export interface LogProbe {
  folder: string;
  enabled?: boolean;
  directory?: boolean;
  latest?: string;
  modified?: number;
  activity?: 'empty' | 'bytes' | 'outdated';
  records?: number;
  error?: Text;
}
export interface RunState {
  id: string;
  profile?: {id: string; version: string};
  target: TargetId;
  info?: TargetInfo;
  started: number;
  action: 'build' | 'run' | 'deploy';
  phase: 'checking' | 'building' | 'deploying' | 'launching' | 'complete' | 'failed' | 'cancelled';
  cancellable: boolean;
  deployed: boolean;
  launch: 'none' | 'requested' | 'manual' | 'running' | 'failed' | 'exited' | 'detached';
  stopPolicy?: StopPolicy;
  stopping?: boolean;
  canExit: boolean;
  monitoring: boolean;
  probe?: LogProbe;
  log: 'off' | 'disabled' | 'missing' | 'empty' | 'pending' | 'waiting' | 'reading' | 'failed' | 'stopped';
  file?: string;
  issue?: Text;
}
export interface SessionLog {
  run: string;
  target: TargetId;
  started: number;
  lines: LogRecord[];
}
export interface Snapshot {
  selected?: TargetId;
  /** Effective selection returned by a version-changing configuration. */
  configuredTarget?: Target;
  targets?: Target[];
  errors?: Text[];
  state?: RunState;
}
export interface RuntimeEvent { session: string; state: RunState; alongside?: boolean; lines?: LogRecord[] }

export interface ScriptDebugger<Reload extends string = string> {
  module: string;
  breakpoints(source: string, lines: number[]): Promise<number[]>;
  step(mode: 'into' | 'over' | 'out' | 'continue'): Promise<void>;
  variables(frame: number): Promise<unknown[]>;
  original(frame: SourceLink): SourceLink | undefined;
  reload(kind: Reload): Promise<void>;
  disconnect(): Promise<void>;
}
