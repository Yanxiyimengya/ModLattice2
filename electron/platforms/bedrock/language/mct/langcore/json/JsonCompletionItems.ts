// Copyright (c) Microsoft Corporation.
// Licensed under the MIT License.

// ModLattice: protocol types only.


/**
 * Completion item kind (platform-agnostic)
 */
export enum CompletionItemKind {
  Property = "property",
  Value = "value",
  Enum = "enum",
  EnumMember = "enumMember",
  Component = "component",
  Entity = "entity",
  Block = "block",
  Item = "item",
  Event = "event",
  Keyword = "keyword",
  File = "file",
  Folder = "folder",
  Reference = "reference",
  Module = "module",
  Class = "class",
  Interface = "interface",
  Function = "function",
  Variable = "variable",
  Constant = "constant",
  Snippet = "snippet",
  Text = "text",
}


/**
 * A completion item (platform-agnostic)
 */
export interface ICompletionItem {
  /** Display label */
  label: string;
  /** Kind of completion */
  kind: CompletionItemKind;
  /** Brief description shown inline */
  detail?: string;
  /** Full documentation */
  documentation?: string;
  /** Text to insert (if different from label) */
  insertText?: string;
  /** Sort order prefix (lower = higher priority) */
  sortText?: string;
  /** Filter text (for fuzzy matching) */
  filterText?: string;
  /** Whether to preselect this item */
  preselect?: boolean;
  /** Whether insert text is a snippet */
  isSnippet?: boolean;
  /** Whether this item is deprecated */
  deprecated?: boolean;
  /**
   * 0-based range the insert text replaces, when the editor's own word range would be wrong. It covers the whole
   * token under the cursor, including any text after the cursor.
   */
  replaceRange?: { start: { line: number; character: number }; end: { line: number; character: number } };
}
