// Copyright (c) Microsoft Corporation.
// Licensed under the MIT License.

// ModLattice: protocol types only.
// Copyright (c) Microsoft Corporation.
// Licensed under the MIT License.

/**
 * JsonDiagnostics - Platform-agnostic diagnostic generation
 *
 * This module provides utilities for generating diagnostics (errors, warnings)
 * for Minecraft JSON files. Integrates with the ProjectInfoSet validation
 * infrastructure to provide consistent validation across platforms.
 */

/**
 * Diagnostic severity levels (platform-agnostic)
 */
export enum DiagnosticSeverity {
  Error = 1,
  Warning = 2,
  Information = 3,
  Hint = 4,
}


/**
 * A diagnostic (platform-agnostic)
 */
export interface IDiagnostic {
  /** Start line (1-based) */
  startLine: number;
  /** Start column (1-based) */
  startColumn: number;
  /** End line (1-based) */
  endLine: number;
  /** End column (1-based) */
  endColumn: number;
  /** Diagnostic message */
  message: string;
  /** Severity level */
  severity: DiagnosticSeverity;
  /** Diagnostic code (for quick fixes) */
  code?: string;
  /** Source identifier */
  source: string;
  /** Generator ID (for linking to updaters) */
  generatorId?: string;
  /** Generator index (for multi-item generators) */
  generatorIndex?: number;
  /** Related information */
  relatedInfo?: Array<{
    filePath: string;
    line: number;
    column: number;
    message: string;
  }>;
}


/**
 * Quick fix information attached to a diagnostic
 */
export interface IDiagnosticFix {
  /** Title of the fix */
  title: string;
  /** Whether this is the preferred fix */
  isPreferred?: boolean;
  /** Edits to apply */
  edits: Array<{
    startLine: number;
    startColumn: number;
    endLine: number;
    endColumn: number;
    newText: string;
  }>;
}
