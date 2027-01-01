import { createHash, randomUUID } from 'node:crypto';
import { abortCode, alive, Fault } from '../core/data';
export * from '../core/data';

export const digest = (s: string | Buffer) => createHash('sha256').update(s).digest('hex');
export const uid = () => randomUUID();

export async function deadline<T>(
  signal: AbortSignal,
  ms: number,
  action: (s: AbortSignal, refresh?:()=>void) => Promise<T>
): Promise<T> {
  alive(signal);
  const timer = new AbortController();
  const timeout = setTimeout(() => timer.abort('timeout'), ms);
  const local = AbortSignal.any([timer.signal, signal]);
  let rejectAbort!: (e: Fault) => void;
  const stop = () => rejectAbort(new Fault(abortCode(local)));
  const abort = new Promise<never>((_, reject) => {
    rejectAbort = reject;
  });
  local.addEventListener('abort', stop, { once: true });
  try {
    // Only streaming model requests use the refresh callback. Consent,
    // document writes and tools keep their original absolute deadlines.
    return await Promise.race([action(local,()=>{if(!local.aborted)timeout.refresh();}), abort]);
  } finally {
    clearTimeout(timeout);
    local.removeEventListener('abort', stop);
    timer.abort('finished');
  }
}
