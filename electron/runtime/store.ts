import type { DeploymentChecks, RuntimeAdapter, RuntimeController, RuntimeSignal } from './adapter';
import type { TargetId } from './protocol';

export const targetId = (platform: string, key: string): TargetId => `${platform}:${key}`;
export const dictionary = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === 'object' && !Array.isArray(value);
export interface RuntimeData {
  version: 1;
  owner: string;
  selected?: TargetId;
  versions: Record<TargetId, string>;
  profiles: Record<TargetId, unknown>;
  deployments: Record<TargetId, unknown>;
}

export interface RuntimeStore {
  readonly data: RuntimeData;
  save(): Promise<void>;
  saveDeployment(target: TargetId, version: string, scope: TargetId,
    receipt: unknown, checks: DeploymentChecks): Promise<void>;
}

export interface RuntimeHost<Signal extends RuntimeSignal> {
  uuid(): string;
  controller(): RuntimeController<Signal>;
  open(project: string, adapters: Iterable<RuntimeAdapter<Signal>>): Promise<RuntimeStore>;
  verifyView(path: string): Promise<void>;
}
