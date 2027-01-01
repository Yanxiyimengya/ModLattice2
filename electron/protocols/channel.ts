import { once } from 'node:events';
import { bytes, check, record, type Dict } from '../agent/core/data';

const limit = 256 * 1024;

// Keep the writable half alive until accepted requests settle, including
// when a CLI caller sends a complete batch and closes stdin immediately.
export async function send(packet: object, cap = limit) {
  const line = JSON.stringify(packet);
  check(bytes(line) <= cap && process.stdout.writableLength <= cap * 8, 'too_large');
  if (!process.stdout.write(line + '\n')) await once(process.stdout, 'drain');
}

export async function receive(handler: (packet: Dict) => Promise<void>, malformed: () => Promise<void>) {
  const decoder = new TextDecoder('utf8', { fatal: true });
  const pending = new Set<Promise<void>>();
  let partial = '';
  let problem: unknown;
  async function accept(line: string) {
    if (problem) throw problem;
    if (pending.size >= 8) await Promise.race(pending);
    let packet: Dict;
    try { packet = record(line, limit); }
    catch { return malformed(); }
    const task = handler(packet).catch(e => { problem = e; }).finally(() => pending.delete(task));
    pending.add(task);
  }
  try {
    for await (const data of process.stdin) {
      check(data instanceof Uint8Array && data.length <= limit, 'protocol');
      const lines = (partial + decoder.decode(data, { stream:true })).split('\n');
      partial = lines.pop()!;
      check(bytes(partial) <= limit, 'too_large');
      for (const line of lines) await accept(line);
    }
    partial += decoder.decode();
    if (partial) await accept(partial);
  } finally { await Promise.allSettled(pending); }
  if (problem) throw problem;
}

export function requestId(id: unknown): id is string | number {
  return typeof id === 'string' && id.length <= 128 || typeof id === 'number' && Number.isSafeInteger(id);
}
