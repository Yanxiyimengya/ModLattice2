import type { editor, IRange, IPosition } from 'monaco-editor';
import type { Position, Range, Diagnostic, TextEdit } from '../../electron/language/protocol';

export const position = (p: IPosition): Position => ({ line: p.lineNumber - 1, character: p.column - 1 });
export const range = (r: IRange): Range => ({
  start: { line: r.startLineNumber - 1, character: r.startColumn - 1 },
  end: { line: r.endLineNumber - 1, character: r.endColumn - 1 },
});
export const selection = (r: Range): IRange => ({
  startLineNumber: r.start.line + 1, startColumn: r.start.character + 1,
  endLineNumber: r.end.line + 1, endColumn: r.end.character + 1,
});
export const edit = (e: TextEdit) => ({ range: selection(e.range), text: e.newText });
export type EditorMarker = editor.IMarkerData & { finding?: string };
export const marker = (d: Diagnostic): EditorMarker => ({
  ...(d.source === 'Bedrock' && typeof d.data?.finding === 'string' ? { finding: d.data.finding } : {}),
  ...selection(d.range), message: d.message, source: d.source, code: d.code === undefined ? undefined : String(d.code),
  severity: d.severity === 1 ? 8 : d.severity === 2 ? 4 : d.severity === 3 ? 2 : 1,
});
