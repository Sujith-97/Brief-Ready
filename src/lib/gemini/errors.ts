import "server-only";

export type GeminiErrorCode =
  | "GEMINI_CONFIGURATION_ERROR"
  | "GEMINI_UPSTREAM_ERROR"
  | "GEMINI_TIMEOUT_ERROR"
  | "GEMINI_INVALID_OUTPUT_ERROR"
  | "GEMINI_GROUNDING_ERROR";

export type GeminiInvalidOutputReason =
  | "EMPTY_RESPONSE"
  | "MALFORMED_JSON"
  | "SCHEMA_VALIDATION_FAILED";

export type GeminiGroundingIssueCode =
  | "EMPTY_SOURCE_TEXT"
  | "MISSING_EVIDENCE"
  | "EMPTY_EVIDENCE_EXCERPT"
  | "UNGROUNDED_EVIDENCE_EXCERPT"
  | "CLASSIFICATION_BUCKET_MISMATCH"
  | "FABRICATED_MISSING_DECISION_EVIDENCE"
  | "DUPLICATE_REQUIREMENT_TEMP_KEY"
  | "DUPLICATE_MISSING_DECISION_TEMP_KEY"
  | "DUPLICATE_CLARIFICATION_TEMP_KEY"
  | "INVALID_RELATED_REQUIREMENT_REF"
  | "INVALID_CLARIFICATION_REQUIREMENT_REF"
  | "INVALID_CLARIFICATION_MISSING_DECISION_REF"
  | "INVALID_UNRESOLVED_DETAIL_REQUIREMENT_REF";

export interface GeminiValidationIssue {
  path: string;
  message: string;
  code: string;
}

export interface GeminiGroundingIssue {
  code: GeminiGroundingIssueCode;
  targetType: "analysis" | "requirement" | "missing_decision" | "clarification";
  tempKey?: string;
  evidenceIndex?: number;
  sourceLabel?: string;
  invalidReference?: string;
  message: string;
}

/**
 * Strips API key query parameters or Google API key prefixes before attaching
 * underlying error strings to logs or exception messages.
 */
export function sanitizeGeminiErrorMessage(message: string): string {
  return message
    .replace(/([?&]key=)[^&\s]+/gi, "$1[REDACTED]")
    .replace(/\bAIza[0-9A-Za-z_-]{10,}\b/g, "[REDACTED_API_KEY]");
}

export class GeminiError extends Error {
  readonly code: GeminiErrorCode;
  readonly httpStatusHint: number;

  constructor(
    code: GeminiErrorCode,
    httpStatusHint: number,
    message: string,
    options?: { cause?: unknown },
  ) {
    super(sanitizeGeminiErrorMessage(message), options);
    this.name = new.target.name;
    this.code = code;
    this.httpStatusHint = httpStatusHint;
  }
}

export class GeminiConfigurationError extends GeminiError {
  constructor(
    message = "GEMINI_API_KEY is not configured. Set GEMINI_API_KEY in .env.local on the server.",
  ) {
    super("GEMINI_CONFIGURATION_ERROR", 503, message);
  }
}

export class GeminiUpstreamError extends GeminiError {
  readonly upstreamStatus?: number;

  constructor(
    message: string,
    options?: { upstreamStatus?: number; cause?: unknown },
  ) {
    super("GEMINI_UPSTREAM_ERROR", 502, message, { cause: options?.cause });
    this.upstreamStatus = options?.upstreamStatus;
  }
}

export class GeminiTimeoutError extends GeminiError {
  readonly timeoutMs: number;

  constructor(timeoutMs: number, options?: { cause?: unknown }) {
    super(
      "GEMINI_TIMEOUT_ERROR",
      504,
      `Gemini structured output request timed out after ${timeoutMs}ms.`,
      options,
    );
    this.timeoutMs = timeoutMs;
  }
}

export class GeminiInvalidOutputError extends GeminiError {
  readonly reason: GeminiInvalidOutputReason;
  readonly validationIssues?: GeminiValidationIssue[];
  readonly finishReason?: string;
  readonly blockReason?: string;

  constructor(
    reason: GeminiInvalidOutputReason,
    message: string,
    options?: {
      validationIssues?: GeminiValidationIssue[];
      finishReason?: string;
      blockReason?: string;
      cause?: unknown;
    },
  ) {
    super("GEMINI_INVALID_OUTPUT_ERROR", 502, message, {
      cause: options?.cause,
    });
    this.reason = reason;
    this.validationIssues = options?.validationIssues;
    this.finishReason = options?.finishReason;
    this.blockReason = options?.blockReason;
  }
}

export class GeminiGroundingError extends GeminiError {
  readonly issues: GeminiGroundingIssue[];

  constructor(
    issues: GeminiGroundingIssue[],
    message = `AI analysis failed deterministic grounding validation (${issues.length} issue${issues.length === 1 ? "" : "s"}).`,
  ) {
    super("GEMINI_GROUNDING_ERROR", 502, message);
    this.issues = issues;
  }
}
