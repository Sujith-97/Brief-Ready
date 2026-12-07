import { z } from "zod";
import type { ClientInstructionSourceType, SourceType } from "@/types";

/**
 * Exact ECMAScript `String.prototype.trim()` outer whitespace code points
 * (ASCII space, tab, LF, CR, FF, VT + Unicode WhiteSpace & LineTerminator + BOM).
 *
 * Mirrored in PostgreSQL Migration 000009 (`c_trim_chars`) so JS validation and
 * direct PostgreSQL RPC calls enforce the identical canonical normalization rule
 * while preserving internal whitespace, tabs, and LF/CRLF line breaks verbatim.
 */
export const CANONICAL_OUTER_WHITESPACE_CHARS =
  " \t\n\r\f\u000b\u00a0\u1680\u2000\u2001\u2002\u2003\u2004\u2005\u2006\u2007\u2008\u2009\u200a\u2028\u2029\u202f\u205f\u3000\ufeff";

/**
 * Normalizes source label inputs by trimming leading and trailing whitespace only.
 */
export function normalizeSourceLabel(value: string): string {
  return value.trim();
}

/**
 * Normalizes source text inputs by stripping leading and trailing ECMAScript
 * whitespace/line terminators while leaving internal spaces, tabs, LF, and CRLF intact.
 */
export function normalizeSourceText(value: string): string {
  return value.trim();
}

/**
 * Shared Zod factory enforcing canonical outer trimming before min/max bounds.
 */
export function createNormalizedSourceTextSchema(options: {
  minLength: number;
  maxLength: number;
  minMessage: string;
  maxMessage?: string;
}) {
  return z
    .string()
    .transform(normalizeSourceText)
    .pipe(
      z
        .string()
        .min(options.minLength, options.minMessage)
        .max(
          options.maxLength,
          options.maxMessage ??
            `Source text must be at most ${options.maxLength} characters.`,
        ),
    );
}

export interface ClaimAnalysisRunSourceItemInput {
  sourceTempKey: string;
  sourceType: SourceType;
  sourceLabel: string;
  sourceText: string;
}

export interface ClaimAnalysisRunSourceRpcItem {
  sourceTempKey: string;
  sourceType: SourceType;
  sourceLabel: string;
  sourceText: string;
}

/**
 * Serializes a source entry for `claim_analysis_run(p_sources)` with canonical
 * outer-trimmed label and text and intentionally omits `contentHash` so
 * PostgreSQL remains the sole authority computing `pg_catalog.md5(...)`, matching
 * standalone writes in `create_project_source()` / `update_project_source()`.
 */
export function serializeSourceForClaimAnalysisRun(
  input: ClaimAnalysisRunSourceItemInput,
): ClaimAnalysisRunSourceRpcItem {
  return {
    sourceTempKey: input.sourceTempKey.trim(),
    sourceType: input.sourceType,
    sourceLabel: normalizeSourceLabel(input.sourceLabel),
    sourceText: normalizeSourceText(input.sourceText),
  };
}

export interface StandaloneProjectSourceRpcParams {
  projectId: string;
  sourceType: ClientInstructionSourceType;
  sourceLabel: string;
  rawText: string;
}

/**
 * Normalizes standalone source inputs identically to `serializeSourceForClaimAnalysisRun`
 * so `create_project_source()` and `claim_analysis_run()` compute the exact same MD5 hash.
 */
export function normalizeStandaloneProjectSourceInput(
  input: StandaloneProjectSourceRpcParams,
): StandaloneProjectSourceRpcParams {
  return {
    projectId: input.projectId,
    sourceType: input.sourceType,
    sourceLabel: normalizeSourceLabel(input.sourceLabel),
    rawText: normalizeSourceText(input.rawText),
  };
}
