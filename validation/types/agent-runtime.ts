import type { randomUUID } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import type { Authority as CoreAuthority } from '../../electron/agent/core/authority';
import type { Catalog as CoreCatalog } from '../../electron/agent/core/catalog';
import type { pack as corePack } from '../../electron/agent/core/context';
import type { Harness as CoreHarness } from '../../electron/agent/core/harness';
import type { Observations as CoreObservations } from '../../electron/agent/core/observations';
import type { AgentRuntime } from '../../electron/agent/core/runtime';
import type { Store } from '../../electron/agent/core/store';
import type { Authority, Catalog, Harness, Observations, pack } from '../../electron/agent/node/runtime';
import type { deadline, digest, uid } from '../../electron/agent/node/data';
import type { EncryptedStore, MemoryStore } from '../../electron/agent/node/store';

type Expect<T extends true> = T;
type Equal<A, B> = (<T>() => T extends A ? 1 : 2) extends (<T>() => T extends B ? 1 : 2) ? true : false;
type WithoutHost<T> = T extends [unknown, ...infer Args] ? Args : never;

export type NodeAgentTypes = [
  Expect<Equal<ConstructorParameters<typeof Authority>, WithoutHost<ConstructorParameters<typeof CoreAuthority>>>>,
  Expect<Equal<ConstructorParameters<typeof Harness>, WithoutHost<ConstructorParameters<typeof CoreHarness>>>>,
  Expect<Equal<ConstructorParameters<typeof Catalog>, WithoutHost<ConstructorParameters<typeof CoreCatalog>>>>,
  Expect<Equal<ConstructorParameters<typeof Observations>, WithoutHost<ConstructorParameters<typeof CoreObservations>>>>,
  Expect<Equal<Parameters<typeof pack>, WithoutHost<Parameters<typeof corePack>>>>,
  Expect<Equal<ReturnType<typeof pack>, ReturnType<typeof corePack>>>,
  Expect<Equal<Authority['review'], CoreAuthority['review']>>,
  Expect<Equal<Harness['start'], CoreHarness['start']>>,
  Expect<Equal<Harness['resume'], CoreHarness['resume']>>,
  Expect<Equal<typeof deadline, AgentRuntime['deadline']>>,
  Expect<Equal<typeof uid, () => ReturnType<typeof randomUUID>>>,
  Expect<Equal<typeof digest, (text: string | Buffer) => string>>,
  Expect<typeof uid extends AgentRuntime['uid'] ? true : false>,
  Expect<typeof digest extends AgentRuntime['digest'] ? true : false>,
  Expect<Equal<ConstructorParameters<typeof MemoryStore>, []>>,
  Expect<Equal<ConstructorParameters<typeof EncryptedStore>, [DatabaseSync, Uint8Array]>>,
  Expect<MemoryStore extends Store ? true : false>,
  Expect<EncryptedStore extends Store ? true : false>,
];
