import { LocatedError } from '../../../diagnostics/issue';
import { msg } from '../../../i18n';

class SourceConflict extends LocatedError {
  readonly code: string;
  constructor(kind: string, readonly path: string) {
    const code = 'bedrock.' + kind;
    const reason = msg(kind.startsWith('artwork') ? 'errors.artworkConflict' : 'errors.localeConflict');
    super(msg('errors.file', { path, reason }), { path, code });
    this.code = code;
  }
}

export function requireSource(value: unknown, kind: string, path: string): asserts value {
  if (!value) throw new SourceConflict(kind, path);
}

export class KeyReference extends LocatedError {
  readonly code = 'bedrock.keyReference';
  constructor(readonly path: string, field?: (string | number)[]) {
    super(msg('errors.reference', { path }), { path, field, code: 'bedrock.keyReference' });
  }
}
