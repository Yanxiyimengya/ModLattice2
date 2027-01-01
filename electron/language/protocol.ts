import type { CodeAction, CompletionItem, Diagnostic, Hover, Location, Position, Range, SignatureHelp,
  TextEdit, TextDocumentEdit } from 'vscode-languageserver-types';

export type { Diagnostic, Position, Range, TextEdit };
export type Plan = { documentChanges: (TextDocumentEdit & { hash?: string })[] };
export interface QueryResults {
  completion: CompletionItem[];
  resolve: CompletionItem;
  hover: (Hover & {apiMember?:string}) | null;
  definition: Location[];
  references: Location[];
  signatureHelp: SignatureHelp | null;
  prepareRename: { range: Range; placeholder: string } | null;
  rename: Plan | null;
  codeAction: (Pick<CodeAction, 'title' | 'kind' | 'isPreferred'> & { edit: Plan })[];
  formatting: TextEdit[];
  declaration: string | null;
}
export type Query = keyof QueryResults;
export type Message =
  | { type: 'start' | 'refresh' }
  | { type: 'cancel'; id: number }
  | { type: 'open'; path: string; language: string; version: number; text: string }
  | { type: 'change'; path: string; version: number; changes: { range?: Range; text: string }[] }
  | { type: 'close'; path: string }
  | { type: 'query'; id: number; method: Query; path: string; version: number;
      position?: Position; range?: Range; newName?: string; includeDeclaration?: boolean; item?: CompletionItem;
      tabSize?: number; insertSpaces?: boolean };
export type Publication = { session: string } & (
  | { type: 'diagnostics'; path: string; version?: number; diagnostics: Diagnostic[] }
  | { type: 'restart' | 'failed' | 'warning'; detail?: string }
  | { type: 'ready'; files: number; elapsed: number; rss: number }
);
export interface PreviewLine { file: string; line: number; before: string; after: string }
