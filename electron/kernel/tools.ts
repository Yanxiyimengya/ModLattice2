import type { BuildProfile, BuildResult, Diagnostic, ProjectSnapshot } from './types';

// Issued by a trusted host and resolved against its own registry.
// A serialized project value can never stand in for a workspace or executable.
declare const jobToken: unique symbol;
export interface JobDirectory { readonly [jobToken]: true }

export interface Cancellation {
  readonly aborted: boolean;
  throwIfAborted(): void;
  subscribe(cancel: () => void): () => void;
}

export type ToolEvent =
  | { channel: 'stdout' | 'stderr'; text: string }
  | { channel: 'diagnostic'; diagnostic: Diagnostic };

export interface ToolExecution {
  stream: AsyncIterable<ToolEvent>;
  exit: Promise<{ code: number | null; cancelled: boolean; signal?: string }>;
}

export interface ToolRequest {
  toolId: string;
  args: readonly string[];
  directory: JobDirectory;
  cancellation: Cancellation;
}

export interface ToolchainHost {
  execute(request: ToolRequest): Promise<ToolExecution>;
}

export interface RunRequest {
  targetId: string;
  profile: BuildProfile;
  artifacts: BuildResult;
  directory: JobDirectory;
  cancellation: Cancellation;
}

export interface RunHost {
  run(request: RunRequest): Promise<ToolExecution>;
}

// Optional external toolchain stages. Tool registration, pin validation and
// argument policies belong to the host, never to user-authored commands.
export interface ToolchainAdapter {
  generate(snapshot: ProjectSnapshot, profile: BuildProfile, job: JobDirectory): Promise<BuildResult>;
  compile(host: ToolchainHost, request: ToolRequest, generated: BuildResult): Promise<BuildResult>;
  package(host: ToolchainHost, request: ToolRequest, compiled: BuildResult): Promise<BuildResult>;
  run(host: RunHost, request: RunRequest): Promise<ToolExecution>;
}
