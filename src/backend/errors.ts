import type { ApiErrorCode } from "@/types";

export interface AppErrorOptions {
  /**
   * Internal diagnostic details for sanitized server logs only.
   * NEVER exposed in HTTP responses.
   */
  details?: unknown;
  /**
   * Explicit, safe user-facing details allowed only on 4xx client errors.
   * Ignored for all 5xx server errors.
   */
  publicDetails?: Record<string, unknown>;
  cause?: unknown;
}

/**
 * Base class for predictable, user-safe backend errors.
 * Every subclass maps to one of the standard BriefReady API error codes
 * and a specific HTTP status code.
 */
export class AppError extends Error {
  readonly code: ApiErrorCode;
  readonly statusCode: number;
  readonly details?: unknown;
  readonly publicDetails?: Record<string, unknown>;

  constructor(
    code: ApiErrorCode,
    message: string,
    statusCode: number,
    options: AppErrorOptions = {},
  ) {
    super(message, options.cause !== undefined ? { cause: options.cause } : undefined);
    this.name = new.target.name;
    this.code = code;
    this.statusCode = statusCode;
    this.details = options.details;
    this.publicDetails = options.publicDetails;
  }
}

export class ValidationError extends AppError {
  constructor(message = "Request validation failed.", options: AppErrorOptions = {}) {
    super("VALIDATION_ERROR", message, 400, options);
  }
}

export class UnauthorizedError extends AppError {
  constructor(message = "Authentication required.", options: AppErrorOptions = {}) {
    super("UNAUTHORIZED", message, 401, options);
  }
}

export class ForbiddenError extends AppError {
  constructor(
    message = "You do not have permission to access this resource.",
    options: AppErrorOptions = {},
  ) {
    super("FORBIDDEN", message, 403, options);
  }
}

export class NotFoundError extends AppError {
  constructor(message = "Requested resource was not found.", options: AppErrorOptions = {}) {
    super("NOT_FOUND", message, 404, options);
  }
}

export class ConflictError extends AppError {
  constructor(
    message = "The request conflicts with the current resource state.",
    options: AppErrorOptions = {},
  ) {
    super("CONFLICT", message, 409, options);
  }
}

export class UnprocessableEntityError extends AppError {
  constructor(
    message = "The operation violates a business rule.",
    options: AppErrorOptions = {},
  ) {
    super("UNPROCESSABLE_ENTITY", message, 422, options);
  }
}

export class ConfigurationError extends AppError {
  constructor(
    message = "Required server configuration is missing.",
    options: AppErrorOptions = {},
  ) {
    super("CONFIGURATION_ERROR", message, 503, options);
  }
}

export class ExternalServiceError extends AppError {
  constructor(
    message = "An upstream service request failed.",
    statusCode: 502 | 503 | 504 = 502,
    options: AppErrorOptions = {},
  ) {
    super("INTERNAL_ERROR", message, statusCode, options);
  }
}

export function isAppError(error: unknown): error is AppError {
  return error instanceof AppError;
}
