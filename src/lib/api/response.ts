import { NextResponse } from "next/server";
import { ZodError } from "zod";
import type { ApiErrorCode, ApiErrorResponse, ApiSuccessResponse } from "@/types";

function buildMeta(requestId?: string) {
  return {
    ...(requestId ? { requestId } : {}),
    timestamp: new Date().toISOString(),
  };
}

export function apiSuccess<T>(
  data: T,
  status = 200,
  requestId?: string,
): NextResponse<ApiSuccessResponse<T>> {
  return NextResponse.json(
    {
      ok: true,
      data,
      meta: buildMeta(requestId),
    },
    { status },
  );
}

export function apiError(
  code: ApiErrorCode,
  message: string,
  status: number,
  details?: unknown,
  requestId?: string,
): NextResponse<ApiErrorResponse> {
  return NextResponse.json(
    {
      ok: false,
      error: {
        code,
        message,
        ...(details !== undefined ? { details } : {}),
      },
      meta: buildMeta(requestId),
    },
    { status },
  );
}

export function apiValidationError(
  error: ZodError,
  message = "Request validation failed.",
): NextResponse<ApiErrorResponse> {
  return apiError("VALIDATION_ERROR", message, 400, {
    issues: error.issues.map((issue) => ({
      path: issue.path.join("."),
      message: issue.message,
      code: issue.code,
    })),
  });
}

export function apiUnauthorized(
  message = "Authentication required.",
): NextResponse<ApiErrorResponse> {
  return apiError("UNAUTHORIZED", message, 401);
}

export function apiForbidden(
  message = "You do not have permission to access this resource.",
): NextResponse<ApiErrorResponse> {
  return apiError("FORBIDDEN", message, 403);
}

export function apiNotFound(
  message = "Requested resource was not found.",
): NextResponse<ApiErrorResponse> {
  return apiError("NOT_FOUND", message, 404);
}

export function apiConfigurationError(
  message: string,
  details?: unknown,
): NextResponse<ApiErrorResponse> {
  return apiError("CONFIGURATION_ERROR", message, 503, details);
}

export function apiNotImplemented(
  feature: string,
  details?: { module?: string; todo?: string },
): NextResponse<ApiErrorResponse> {
  return apiError(
    "NOT_IMPLEMENTED",
    `${feature} is scaffolded for team implementation and is not yet implemented.`,
    501,
    details,
  );
}

export const MAX_JSON_BODY_BYTES = 256 * 1024;

export async function parseJsonBody(
  request: Request,
): Promise<{ ok: true; body: unknown } | { ok: false; response: NextResponse<ApiErrorResponse> }> {
  try {
    const rawText = await request.text();
    if (!rawText.trim()) {
      return {
        ok: false,
        response: apiError(
          "VALIDATION_ERROR",
          "Request body must be valid JSON.",
          400,
        ),
      };
    }

    if (Buffer.byteLength(rawText, "utf8") > MAX_JSON_BODY_BYTES) {
      return {
        ok: false,
        response: apiError(
          "VALIDATION_ERROR",
          "Request payload exceeds maximum allowed size.",
          413,
        ),
      };
    }

    const body: unknown = JSON.parse(rawText);
    return { ok: true, body };
  } catch {
    return {
      ok: false,
      response: apiError(
        "VALIDATION_ERROR",
        "Request body must be valid JSON.",
        400,
      ),
    };
  }
}
