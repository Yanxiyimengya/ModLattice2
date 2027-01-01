import { display, type Locale } from '../i18n';
import { safeName } from '../serialization/names';
import type { GameLine, LogRecord, SessionLog, SourceLink } from './protocol';

export function clock() {
  const now = new Date();
  return now.toTimeString().slice(0, 8) + '.' + String(now.getMilliseconds()).padStart(3, '0');
}

// Adapters supply evidence. Only a relative project path with valid
// one-based coordinates may become an editor action.
export function location(link?: SourceLink): SourceLink | undefined {
  if (!link || !link.path.split('/').every(safeName)) return;
  if (!link.line || !Number.isSafeInteger(link.line) || link.line < 1 ||
      (link.column !== undefined && (!Number.isSafeInteger(link.column) || link.column < 1))) {
    return { path: link.path, hash: link.hash, evidence: 'file' };
  }
  return link;
}
export function gameRecord(row: GameLine, fallback: string): LogRecord {
  const { raw, message, level, severity, file } = row;
  return { origin: 'game', raw, message, level, severity, file, link: location(row.link),
    source: row.source || fallback, time: row.time || clock() };
}

export function formatLog({ run, started, target, lines }: SessionLog, structured: boolean, locale: Locale) {
  const start = new Date(started).toISOString();
  if (structured) return lines.map(row => JSON.stringify({
    run, target, started: start, ...row, message: display(row.message, locale),
  })).join('\n') + '\n';
  return [start + ' ' + run + ' ' + target, ...lines.map(row => row.origin === 'game' ? row.raw :
    '[' + row.time + '][' + row.source + '][' + row.level + '] ' + display(row.message, locale)), ''].join('\n');
}
