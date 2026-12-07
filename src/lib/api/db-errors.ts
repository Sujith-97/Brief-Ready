import "server-only";

import {
  AppError,
  ConflictAppError,
  ForbiddenAppError,
  NotFoundAppError,
  ServiceUnavailableAppError,
  UnauthorizedAppError,
  UnprocessableAppError,
  ValidationAppError,
  sanitizeErrorMessage,
} from "@/lib/api/errors";

export interface DatabaseErrorLike {
  code?: unknown;
  message?: unknown;
  details?: unknown;
  hint?: unknown;
  status?: unknown;
  name?: unknown;
}

const RPC_TAG_PATTERN =
  /^\[(NOT_FOUND|CONFLICT|VALIDATION_ERROR|UNPROCESSABLE_ENTITY|UNAUTHORIZED|FORBIDDEN)\]\s*(.*)$/s;

/**
 * Matches patterns typical of raw PostgreSQL/PostgREST internals rather than
 * controlled domain error copy emitted by BriefReady SECURITY DEFINER RPCs.
 */
const RAW_DB_INTERNAL_PATTERN =
  /\b(?:relation|table|schema|column|constraint|policy|pg_catalog|sqlstate|syntax error|row-level security|permission denied|pgrst\d+)\b|DETAIL:|HINT:|SELECT\s+.+\s+FROM|INSERT\s+INTO|UPDATE\s+\S+\s+SET|DELETE\s+FROM/i;

const INFRASTRUCTURE_SQLSTATES = new Set([
  "08000",
  "08001",
  "08003",
  "08004",
  "08006",
  "08007",
  "08P01",
  "53000",
  "53100",
  "53200",
  "53300",
  "53400",
  "57P01",
  "57P02",
  "57P03",
]);

const POSTGREST_OUTAGE_CODES = new Set([
  "PGRST000",
  "PGRST001",
  "PGRST002",
  "PGRST003",
]);

function readSafeTagMessage(rawSuffix: string, fallback: string): string {
  const trimmed = rawSuffix.trim();
  if (!trimmed || RAW_DB_INTERNAL_PATTERN.test(trimmed)) {
    return fallback;
  }

  const sanitized = sanitizeErrorMessage(trimmed);
  return sanitized || fallback;
}

function asDatabaseErrorRecord(error: unknown): DatabaseErrorLike | null {
  if (!error || typeof error !== "object") {
    return null;
  }

  return error as DatabaseErrorLike;
}

/**
 * Checks whether an unknown thrown value looks like a PostgreSQL / PostgREST
 * error object or tagged RPC exception.
 */
export function isDatabaseErrorLike(error: unknown): boolean {
  if (!error || typeof error !== "object") {
    return false;
  }

  if (error instanceof AppError) {
    return false;
  }

  const record = error as DatabaseErrorLike;
  const code = typeof record.code === "string" ? record.code.trim() : "";
  const message =
    typeof record.message === "string"
      ? record.message.trim()
      : error instanceof Error
        ? error.message.trim()
        : "";

  if (RPC_TAG_PATTERN.test(message)) {
    return true;
  }

  if (/^[0-9A-Z]{5}$/.test(code) || /^PGRST\d{3}$/.test(code)) {
    return true;
  }

  return false;
}

/**
 * Translates known PostgreSQL SQLSTATE codes, PostgREST error codes, and
 * BriefReady RPC `[TAG]` exceptions into sanitized `AppError` instances.
 *
 * Returns `null` for unrecognized/non-database errors so unknown failures stay
 * safely handled as opaque `500 INTERNAL_ERROR`.
 */
export function translateDatabaseError(error: unknown): AppError | null {
  const record = asDatabaseErrorRecord(error);
  if (!record || error instanceof AppError) {
    return null;
  }

  const code =
    typeof record.code === "string" ? record.code.trim().toUpperCase() : "";
  const rawMessage =
    typeof record.message === "string"
      ? record.message.trim()
      : error instanceof Error
        ? error.message.trim()
        : "";
  const details =
    typeof record.details === "string" ? record.details.trim() : "";

  // 1. Inspect explicit RPC bracketed tags first (Postgres defaults custom RAISE EXCEPTION to P0001)
  const tagMatch = RPC_TAG_PATTERN.exec(rawMessage);
  if (tagMatch) {
    const tag = tagMatch[1];
    const suffix = tagMatch[2] ?? "";

    switch (tag) {
      case "NOT_FOUND":
        return new NotFoundAppError(
          readSafeTagMessage(suffix, "Requested resource was not found."),
        );
      case "CONFLICT":
        return new ConflictAppError(
          readSafeTagMessage(
            suffix,
            "The requested operation conflicts with the current resource state.",
          ),
        );
      case "VALIDATION_ERROR":
        return new ValidationAppError(
          readSafeTagMessage(suffix, "Request validation failed."),
        );
      case "UNPROCESSABLE_ENTITY":
        return new UnprocessableAppError(
          readSafeTagMessage(
            suffix,
            "The request violates a domain business rule.",
          ),
        );
      case "UNAUTHORIZED":
        return new UnauthorizedAppError("Authentication required.");
      case "FORBIDDEN":
        return new ForbiddenAppError(
          "You do not have permission to perform this action.",
        );
    }
  }

  // 2. Map PostgreSQL & PostgREST error codes cleanly without exposing internals
  if (code === "P0002") {
    return new NotFoundAppError("Requested resource was not found.");
  }

  if (code === "P0001") {
    return new ConflictAppError(
      "The requested operation conflicts with the current resource state.",
    );
  }

  if (code === "23505") {
    return new ConflictAppError("A conflicting record already exists.");
  }

  if (code === "23503") {
    return new ConflictAppError(
      "The requested operation conflicts with referenced or dependent records.",
    );
  }

  if (code === "23514") {
    return new UnprocessableAppError(
      "Submitted values violate data integrity rules.",
    );
  }

  if (code === "22P02") {
    return new ValidationAppError(
      "One or more input values have an invalid format.",
    );
  }

  if (code === "42501") {
    return new ForbiddenAppError(
      "You do not have permission to perform this action.",
    );
  }

  if (code === "PGRST301") {
    return new UnauthorizedAppError(
      "Authentication session is invalid or expired.",
    );
  }

  if (code === "PGRST116" && /\b0 rows\b/i.test(details)) {
    return new NotFoundAppError("Requested resource was not found.");
  }

  if (
    INFRASTRUCTURE_SQLSTATES.has(code) ||
    POSTGREST_OUTAGE_CODES.has(code) ||
    code.startsWith("08") ||
    code.startsWith("53")
  ) {
    return new ServiceUnavailableAppError(
      "The database service is temporarily unavailable.",
    );
  }

  return null;
}
