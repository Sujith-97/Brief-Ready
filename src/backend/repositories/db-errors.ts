import {
  AppError,
  ConflictError,
  ForbiddenError,
  isAppError,
  NotFoundError,
  UnauthorizedError,
  UnprocessableEntityError,
  ValidationError,
} from "@/backend/errors";
import type { DbErrorContext } from "./types";

interface PostgresErrorLike {
  code?: unknown;
  message?: unknown;
  details?: unknown;
  hint?: unknown;
  status?: unknown;
}

function asOptionalString(value: unknown): string | undefined {
  if (typeof value !== "string") {
    return undefined;
  }
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : undefined;
}

function asOptionalNumber(value: unknown): number | undefined {
  return typeof value === "number" && Number.isFinite(value) ? value : undefined;
}

function extractPostgresErrorFields(error: unknown) {
  if (error instanceof Error) {
    const record = error as unknown as PostgresErrorLike;
    return {
      code: asOptionalString(record.code),
      message: asOptionalString(error.message),
      details: asOptionalString(record.details),
      hint: asOptionalString(record.hint),
      status: asOptionalNumber(record.status),
    };
  }

  if (typeof error === "object" && error !== null) {
    const record = error as PostgresErrorLike;
    return {
      code: asOptionalString(record.code),
      message: asOptionalString(record.message),
      details: asOptionalString(record.details),
      hint: asOptionalString(record.hint),
      status: asOptionalNumber(record.status),
    };
  }

  return {
    code: undefined,
    message: typeof error === "string" ? asOptionalString(error) : undefined,
    details: undefined,
    hint: undefined,
    status: undefined,
  };
}

function isMultipleRowsPgrst116(details?: string, message?: string): boolean {
  const combined = `${details ?? ""} ${message ?? ""}`.toLowerCase();
  return (
    combined.includes("multiple") ||
    /\b([2-9]|\d{2,})\s+rows\b/.test(combined)
  );
}

function isZeroRowsPgrst116(details?: string, message?: string): boolean {
  const combined = `${details ?? ""} ${message ?? ""}`.toLowerCase();
  return combined.includes("0 rows") || combined.includes("contains 0 rows");
}

function extractConstraintName(message?: string): string | undefined {
  if (!message) {
    return undefined;
  }
  const match = /\bconstraint\s+"([a-zA-Z_][a-zA-Z0-9_]*)"/.exec(message);
  return match?.[1];
}

/**
 * Translates PostgreSQL / PostgREST errors into typed, client-safe AppError instances.
 * Raw database messages, SQL, row dumps, hints, and user-supplied values are never
 * attached to `details` or `cause`, keeping both HTTP responses and server logs safe.
 */
export function mapPostgresError(
  error: unknown,
  context: DbErrorContext,
): AppError {
  if (isAppError(error)) {
    return error;
  }

  const parsed = extractPostgresErrorFields(error);
  const constraintName = extractConstraintName(parsed.message);
  const internalDetails = {
    resource: context.resource,
    operation: context.operation,
    pgCode: parsed.code ?? null,
    httpStatus: parsed.status ?? null,
    ...(constraintName ? { constraintName } : {}),
  };

  const options = {
    details: internalDetails,
  };

  switch (parsed.code) {
    case "23505":
      return new ConflictError(
        context.conflictMessage ?? "A conflicting record already exists.",
        options,
      );

    case "23503":
      if (context.operation === "delete") {
        return new ConflictError(
          "This record cannot be deleted because other records depend on it.",
          options,
        );
      }
      if (context.missingReferenceAsNotFound) {
        return new NotFoundError(
          context.notFoundMessage ?? "Referenced resource was not found.",
          options,
        );
      }
      return new UnprocessableEntityError(
        "The referenced resource does not exist or cannot be linked.",
        options,
      );

    case "23514":
      return new UnprocessableEntityError(
        "The submitted data violates a domain integrity constraint.",
        options,
      );

    case "23502":
      return new ValidationError("A required field is missing.", options);

    case "22P02":
    case "22003":
    case "22007":
    case "22008":
    case "22023":
      return new ValidationError(
        "One or more input values have an invalid format.",
        options,
      );

    case "42501":
      return new ForbiddenError(
        "You do not have permission to access or modify this resource.",
        options,
      );

    case "PGRST301":
    case "PGRST302":
      return new UnauthorizedError(
        "Your authentication session is invalid or expired.",
        options,
      );

    case "PGRST116": {
      if (isMultipleRowsPgrst116(parsed.details, parsed.message)) {
        return new AppError(
          "INTERNAL_ERROR",
          "A database integrity error occurred.",
          500,
          options,
        );
      }

      const singleRowLookup =
        context.operation === "select_single" ||
        context.operation === "update" ||
        context.operation === "delete";

      if (singleRowLookup && isZeroRowsPgrst116(parsed.details, parsed.message)) {
        return new NotFoundError(
          context.notFoundMessage ?? "Requested resource was not found.",
          options,
        );
      }

      return new AppError(
        "INTERNAL_ERROR",
        "A database operation returned an unexpected row count.",
        500,
        options,
      );
    }

    case "P0001":
      return new UnprocessableEntityError(
        "The operation violates a database business rule.",
        options,
      );

    default:
      if (parsed.status === 401) {
        return new UnauthorizedError(
          "Your authentication session is invalid or expired.",
          options,
        );
      }
      if (parsed.status === 403) {
        return new ForbiddenError(
          "You do not have permission to access or modify this resource.",
          options,
        );
      }
      return new AppError(
        "INTERNAL_ERROR",
        "A database operation failed.",
        500,
        options,
      );
  }
}
