import { EditorError, failure } from '../i18n';

interface ReadScope {
  readonly session: { readonly id: string } | undefined;
  readonly signal: AbortSignal;
  readonly queue: Promise<void>;
  serialized<T>(operation: () => Promise<T>): Promise<T>;
}

export type ReadChannel = 'catalog' | 'projectHistory' | 'projectBuild';

/** A valid in-flight request lost its owning session on release. */
export class ReleasedRead extends EditorError {
  constructor(readonly session: string, readonly channel: ReadChannel) { super({ key: 'errors.closed' }); }
}

// Only explicitly cancellable reads use this lane. Queued writes and their
// validators always run to completion. A failed switch keeps the same owner.
export async function sessionRead<T>(scope: ReadScope, id: string, read: (signal: AbortSignal) => Promise<T>,
  channel: ReadChannel = 'catalog'): Promise<T> {
  const owner = scope.session;
  if (!owner || owner.id !== id) throw failure('errors.closed');
  for (;;) {
    const signal = scope.signal;
    try {
      return await scope.serialized(async () => {
        if (scope.session !== owner) throw new ReleasedRead(id, channel);
        signal.throwIfAborted();
        const value = await read(signal);
        signal.throwIfAborted();
        if (scope.session !== owner) throw new ReleasedRead(id, channel);
        return value;
      });
    } catch (error) {
      if (!signal.aborted || error !== signal.reason) throw error;
      // Wait outside the FIFO. The switch must finish before deciding
      // whether this request can retry or was cancelled by a release.
      await scope.queue;
      if (scope.session !== owner) throw new ReleasedRead(id, channel);
      if (scope.signal === signal) throw error;
    }
  }
}
