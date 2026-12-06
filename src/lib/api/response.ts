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
    {
      status,
      ...(requestId ? { headers: { "x-request-id": requestId } } : {}),
    },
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
    {
      status,
      ...(requestId ? { headers: { "x-request-id": requestId } } : {}),
    },
  );
}

export function apiValidationError(
  error: ZodError,
  message = "Request validation failed.",
  requestId?: string,
): NextResponse<ApiErrorResponse> {
  return apiError(
    "VALIDATION_ERROR",
    message,
    400,
    {
      issues: error.issues.map((issue) => ({
        path: issue.path.join("."),
        message: issue.message,
        code: issue.code,
      })),
    },
    requestId,
  );
}

export function apiUnauthorized(
  message = "Authentication required.",
  requestId?: string,
): NextResponse<ApiErrorResponse> {
  return apiError("UNAUTHORIZED", message, 401, undefined, requestId);
}

export function apiForbidden(
  message = "You do not have permission to access this resource.",
  requestId?: string,
): NextResponse<ApiErrorResponse> {
  return apiError("FORBIDDEN", message, 403, undefined, requestId);
}

export function apiNotFound(
  message = "Requested resource was not found.",
  requestId?: string,
): NextResponse<ApiErrorResponse> {
  return apiError("NOT_FOUND", message, 404, undefined, requestId);
}

export function apiConfigurationError(
  message: string,
  details?: unknown,
  requestId?: string,
): NextResponse<ApiErrorResponse> {
  return apiError("CONFIGURATION_ERROR", message, 503, details, requestId);
}

export function apiNotImplemented(
  feature: string,
  details?: { module?: string; todo?: string },
  requestId?: string,
): NextResponse<ApiErrorResponse> {
  return apiError(
    "NOT_IMPLEMENTED",
    `${feature} is scaffolded for team implementation and is not yet implemented.`,
    501,
    details,
    requestId,
  );
}

export const MAX_JSON_BODY_BYTES = 262_144;

export async function parseJsonBody(
  request: Request,
  requestId?: string,
  maxBytes = MAX_JSON_BODY_BYTES,
): Promise<{ ok: true; body: unknown } | { ok: false; response: NextResponse<ApiErrorResponse> }> {
  const declaredLength = request.headers.get("content-length");
  if (declaredLength !== null) {
    const parsedLength = Number(declaredLength);
    if (Number.isFinite(parsedLength) && parsedLength > maxBytes) {
      return {
        ok: false,
        response: apiError(
          "VALIDATION_ERROR",
          "Request payload exceeds maximum allowed size.",
          413,
          { maxBytes },
          requestId,
        ),
      };
    }
  }

  try {
    const rawText = await request.text();
    const byteLength = new TextEncoder().encode(rawText).byteLength;
    if (byteLength > maxBytes) {
      return {
        ok: false,
        response: apiError(
          "VALIDATION_ERROR",
          "Request payload exceeds maximum allowed size.",
          413,
          { maxBytes },
          requestId,
        ),
      };
    }

    if (!rawText.trim()) {
      return {
        ok: false,
        response: apiError(
          "VALIDATION_ERROR",
          "Request body must be valid JSON.",
          400,
          undefined,
          requestId,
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
        undefined,
        requestId,
      ),
    };
  }
}
