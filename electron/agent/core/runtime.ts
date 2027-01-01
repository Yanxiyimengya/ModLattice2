// Bound by the trusted host. Wall-clock expiry and elapsed task time are distinct.
export interface AuthorityHost {
  readonly uid: () => string;
  readonly digest: (text: string) => string;
  readonly now: () => number;
}

export type DigestHost = Pick<AuthorityHost, 'digest'>;

export interface AgentRuntime extends AuthorityHost {
  readonly monotonic: () => number;
  readonly wait: (ms: number, signal: AbortSignal) => Promise<void>;
  readonly yieldToHost: () => Promise<void>;
  readonly deadline: <T>(signal: AbortSignal, ms: number, action: (local: AbortSignal, refresh?:()=>void) => Promise<T>) => Promise<T>;
}
