import { performance } from 'node:perf_hooks';
import { setTimeout as wait, setImmediate as yieldToHost } from 'node:timers/promises';
import { Authority as CoreAuthority, type Grants } from '../core/authority';
import { Catalog as CoreCatalog } from '../core/catalog';
import { pack as packContext } from '../core/context';
import type { ToolDomain } from '../core/domain';
import { Harness as CoreHarness, type HarnessOptions } from '../core/harness';
import { Observations as CoreObservations } from '../core/observations';
import type { Identity, Reviewer, Tool } from '../core/protocol';
import type { AgentRuntime } from '../core/runtime';
import { deadline, digest, uid } from './data';

export type { ApprovalRequest, Grants } from '../core/authority';

export const nodeRuntime: AgentRuntime = Object.freeze({
  uid, digest, deadline,
  now: () => Date.now(),
  monotonic: () => performance.now(),
  wait: (ms: number, signal: AbortSignal) => wait(ms, undefined, { signal }),
  yieldToHost: () => yieldToHost(),
});

// Keep the Node entry points explicit. Pure callers supply their own runtime.
export class Authority extends CoreAuthority {
  constructor(identity: Identity, grants: Grants, reviewer?: Reviewer, generation?: string) {
    super(nodeRuntime, identity, grants, reviewer, generation);
  }
}

export class Harness extends CoreHarness {
  constructor(options: HarnessOptions) {
    super(nodeRuntime, options);
  }
}

export class Catalog extends CoreCatalog {
  constructor(tools: readonly Tool[], domain?:import('../core/domain').ToolDomain) {
    super(nodeRuntime, tools, domain);
  }
}

export class Observations extends CoreObservations {
  constructor(changesProject?: (name: string) => boolean, domain?: ToolDomain) {
    super(nodeRuntime, changesProject, domain);
  }
}

export const pack = packContext.bind(undefined, nodeRuntime);
