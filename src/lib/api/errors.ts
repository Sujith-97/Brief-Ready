import type { ApiErrorCode } from "@/types";

const MAX_SANITIZED_ERROR_MESSAGE_LENGTH = 300;

export function sanitizeErrorMessage(message: string): string {
  const redacted = message
    .replace(/([?&](?:key|api_key|token|secret)=)[^&\s"']+/gi, "$1[REDACTED]")
    .replace(/\bAIza[0-9A-Za-z_-]{10,}\b/g, "[REDACTED_API_KEY]")
    .replace(/\bBearer\s+[A-Za-z0-9._~+/=-]+\b/gi, "Bearer [REDACTED]")
    .replace(
      /\beyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\b/g,
      "[REDACTED_JWT]",
    )
    .replace(
      /\bpostgres(?:ql)?:\/\/[^\s"']+/gi,
      "postgresql://[REDACTED]",
    )
    .replace(
      /"(?:rawText|sourceText|authorization|apiKey|password|claimToken|p_claim_token)"\s*:\s*"[^"]*"/gi,
      '"redacted":"[REDACTED]"',
    )
    .replace(/DETAIL:\s*[^\n]+/gi, "DETAIL: [REDACTED]")
    .trim();

  if (redacted.length <= MAX_SANITIZED_ERROR_MESSAGE_LENGTH) {
    return redacted;
  }

  return `${redacted.slice(0, MAX_SANITIZED_ERROR_MESSAGE_LENGTH)}...`;
}

export interface SanitizedErrorLog {
  name: string;
  message: string;
  code?: string;
  status?: number;
}

export function sanitizeErrorForLog(error: unknown): SanitizedErrorLog {
  if (error instanceof AppError) {
    return {
      name: error.name,
      message: sanitizeErrorMessage(error.message),
      code: error.code,
      status: error.status,
    };
  }

  if (error instanceof Error) {
    const record = error as Error & { code?: unknown; httpStatusHint?: unknown };
    return {
      name: error.name,
      message: sanitizeErrorMessage(error.message),
      ...(typeof record.code === "string" ? { code: record.code } : {}),
      ...(typeof record.httpStatusHint === "number"
        ? { status: record.httpStatusHint }
        : {}),
    };
  }

  if (typeof error === "string") {
    return {
      name: "NonErrorThrown",
      message: sanitizeErrorMessage(error),
    };
  }

  if (error && typeof error === "object") {
    const record = error as {
      name?: unknown;
      message?: unknown;
      code?: unknown;
      status?: unknown;
    };
    const message =
      typeof record.message === "string"
        ? sanitizeErrorMessage(record.message)
        : "Structured non-error object thrown during request handling.";

    return {
      name:
        typeof record.name === "string" && record.name.trim()
          ? record.name
          : "DatabaseOrObjectError",
      message,
      ...(typeof record.code === "string" ? { code: record.code } : {}),
      ...(typeof record.status === "number" ? { status: record.status } : {}),
    };
  }

  return {
    name: "UnknownError",
    message: "Non-error value thrown during request handling.",
  };
}

export function getDefaultSafeServerMessage(code: ApiErrorCode): string {
  switch (code) {
    case "CONFIGURATION_ERROR":
      return "Required server configuration is unavailable.";
    case "UPSTREAM_ERROR":
      return "Upstream AI provider request failed. Please retry.";
    case "GATEWAY_TIMEOUT":
      return "Upstream AI provider request timed out. Please retry.";
    case "AI_INVALID_OUTPUT":
      return "AI analysis returned invalid structured output.";
    case "GROUNDING_ERROR":
      return "AI analysis failed deterministic evidence grounding.";
    case "SERVICE_UNAVAILABLE":
      return "The service is temporarily unavailable. Please retry.";
    default:
      return "An unexpected server error occurred.";
  }
}

export interface AppErrorOptions {
  code: ApiErrorCode;
  message: string;
  status: number;
  details?: unknown;
  exposeDetails?: boolean;
  exposeMessage?: boolean;
  cause?: unknown;
}

export class AppError extends Error {
  readonly code: ApiErrorCode;
  readonly status: number;
  readonly details?: unknown;
  readonly exposeDetails: boolean;
  readonly exposeMessage: boolean;

  constructor(options: AppErrorOptions) {
    super(sanitizeErrorMessage(options.message), { cause: options.cause });
    this.name = new.target.name;
    this.code = options.code;
    this.status = options.status;
    this.details = options.details;
    this.exposeDetails = options.exposeDetails ?? options.status < 500;
    this.exposeMessage = options.exposeMessage ?? options.status < 500;
  }
}

export class ValidationAppError extends AppError {
  constructor(message = "Request validation failed.", details?: unknown) {
    super({
      code: "VALIDATION_ERROR",
      message,
      status: 400,
      details,
      exposeDetails: details !== undefined,
      exposeMessage: true,
    });
  }
}

export class UnauthorizedAppError extends AppError {
  constructor(message = "Authentication required.") {
    super({
      code: "UNAUTHORIZED",
      message,
      status: 401,
      exposeDetails: false,
      exposeMessage: true,
    });
  }
}

export class ForbiddenAppError extends AppError {
  constructor(
    message = "You do not have permission to access this resource.",
  ) {
    super({
      code: "FORBIDDEN",
      message,
      status: 403,
      exposeDetails: false,
      exposeMessage: true,
    });
  }
}

export class NotFoundAppError extends AppError {
  constructor(message = "Requested resource was not found.") {
    super({
      code: "NOT_FOUND",
      message,
      status: 404,
      exposeDetails: false,
      exposeMessage: true,
    });
  }
}

export class ConflictAppError extends AppError {
  constructor(message: string, details?: unknown) {
    super({
      code: "CONFLICT",
      message,
      status: 409,
      details,
      exposeDetails: details !== undefined,
      exposeMessage: true,
    });
  }
}

export class PayloadTooLargeAppError extends AppError {
  constructor(
    message = "Request payload exceeds the 256 KiB limit.",
    details?: unknown,
  ) {
    super({
      code: "PAYLOAD_TOO_LARGE",
      message,
      status: 413,
      details,
      exposeDetails: details !== undefined,
      exposeMessage: true,
    });
  }
}

export class UnprocessableAppError extends AppError {
  constructor(message: string, details?: unknown) {
    super({
      code: "UNPROCESSABLE_ENTITY",
      message,
      status: 422,
      details,
      exposeDetails: details !== undefined,
      exposeMessage: true,
    });
  }
}

export class ConfigurationAppError extends AppError {
  constructor(message = "Server configuration error.") {
    super({
      code: "CONFIGURATION_ERROR",
      message,
      status: 503,
      exposeDetails: false,
      exposeMessage: false,
    });
  }
}

export class ServiceUnavailableAppError extends AppError {
  constructor(message = "The service is temporarily unavailable.") {
    super({
      code: "SERVICE_UNAVAILABLE",
      message,
      status: 503,
      exposeDetails: false,
      exposeMessage: false,
    });
  }
}
