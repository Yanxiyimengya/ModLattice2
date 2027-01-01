// Copyright (c) Microsoft Corporation.
// Licensed under the MIT License.

// ModLattice: protocol types only.


/**
 * Hover content structure (platform-agnostic)
 */
export interface IHoverContent {
  /** Markdown content sections */
  sections: IHoverSection[];
}


/**
 * A section of hover content
 */
export interface IHoverSection {
  /** Markdown content */
  markdown: string;
  /** Whether this is code (should be formatted in a code block) */
  isCode?: boolean;
  /** Language for code blocks */
  language?: string;
}
