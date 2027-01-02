export type JsonValue = string | number | boolean | null | JsonObject | JsonValue[];
export type JsonObject = { [key: string]: JsonValue };

export const currentFormat = 2;

export interface Manifest {
  format: 'modlattice';
  formatVersion: typeof currentFormat;
  id: string;
  name: string;
  namespace: string;
  defaultProfile: string;
}

export interface ResourceReference {
  role: string;
  target: string;
}

export interface ResourceRecord {
  id: string;
  kind: string;
  name: string;
  key?: string;
  properties: JsonObject;
  references: ResourceReference[];
  source?: string;
  import?: JsonObject;
}

export interface BuildProfile {
  id: string;
  platform: string;
  version: string;
  mode: 'debug' | 'release';
  loader?: { id: string; version: string };
  options: JsonObject;
}

// JSON values are frozen. Binary entries are copied on read, including iteration.
export interface ProjectSnapshot {
  readonly revision: number;
  readonly manifest: Manifest;
  readonly content: ReadonlyMap<string, ResourceRecord>;
  readonly assets: ReadonlyMap<string, ResourceRecord>;
  readonly profiles: ReadonlyMap<string, BuildProfile>;
  readonly extensions: ReadonlyMap<string, JsonObject>;
  readonly sources: ReadonlyMap<string, Uint8Array>;
  readonly text: ReadonlyMap<string, string>;
  readonly hashes: ReadonlyMap<string, string>;
}

export type ProjectEdit =
  | { path: string; value: object }
  | { path: string; text: string }
  | { path: string; bytes: Uint8Array }
  | { path: string; remove: true };

export interface ProjectEvent {
  readonly type: 'commit' | 'undo' | 'redo' | 'refresh';
  readonly label: string;
  readonly revision: number;
  readonly paths: readonly string[];
  readonly affected: readonly string[];
}

export interface Diagnostic {
  code: string;
  severity: 'error' | 'warning' | 'info';
  message: string;
  resourceId?: string;
  path?: string;
  field?: readonly (string | number)[];
  line?: number;
  column?: number;
  revision?: number;
}

export class ProjectError extends Error {
  constructor(readonly code: string, readonly path?: string, options?: ErrorOptions) {
    super(path ? code + ': ' + path : code, options);
    this.name = 'ProjectError';
  }

  diagnostic(): Diagnostic {
    return { code: this.code, path: this.path, severity: 'error', message: this.message };
  }
}

// A host can preserve a provider-specific code while reporting a projection
// integrity failure to the application in a provider-independent way.
export class ProjectionConflict extends ProjectError {}

// The host is selected by the application. A project cannot provide implementations.
export interface KernelHost {
  uuid(): string;
  digest(bytes: Uint8Array): string;
  encode(text: string): Uint8Array;
  decode(bytes: Uint8Array): string;
}

export interface FileDelta {
  readonly path: string;
  readonly before: Uint8Array | null;
  readonly after: Uint8Array | null;
}

export interface ProjectStorage {
  read(): Promise<ReadonlyMap<string, Uint8Array>>;
  verify(expected: ReadonlyMap<string, string>): Promise<void>;
  apply(expected: ReadonlyMap<string, string>, changes: readonly FileDelta[], create: boolean): Promise<void>;
}

export interface BuildFile { path: string; bytes: Uint8Array }
export interface BuildContext {
  snapshot: ProjectSnapshot;
  profile: BuildProfile;
  dependencies: ReadonlyMap<string, readonly BuildFile[]>;
}
export interface BuildUnit {
  key: string;
  inputs: readonly string[];
  dependsOn?: readonly string[];
  build(ctx: BuildContext): readonly BuildFile[] | Promise<readonly BuildFile[]>;
}
export interface BuildAdapter {
  id: string;
  version: string;
  plan(snapshot: ProjectSnapshot, profile: BuildProfile): readonly BuildUnit[] | Promise<readonly BuildUnit[]>;
}
export interface BuildResult {
  files: ReadonlyMap<string, Uint8Array>;
  stats: { hits: number; discarded: number; rebuilt: number };
}
export interface BuildAccess {
  read(key: string, fingerprint: string): Promise<readonly BuildFile[] | 'discarded' | undefined>;
  write(key: string, fingerprint: string, files: readonly BuildFile[]): Promise<void>;
}

export interface BuildCache extends BuildAccess {
  /** Optional build-scoped access. finish drains all buffered writes on every exit path. */
  beginBuild?():Promise<BuildAccess & {finish():Promise<void>}>;
  clear(): Promise<number>;
}
