import { EditorError, type Message } from '../i18n';
import type { DiagnosticLocation } from './location';

type Issue = Partial<Omit<DiagnosticLocation,'channel'>>;

// The implementation knows which finding explains the rejection. IPC adds
// the channel and validates the resulting user-visible logical location.
export class LocatedError extends EditorError {
  constructor(detail:Message,readonly issue:Issue) {super(detail);}
}
