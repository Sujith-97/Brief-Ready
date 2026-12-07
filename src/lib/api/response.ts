import { NextResponse } from "next/server";
import { ZodError } from "zod";
import type {
  ApiErrorCode,
  ApiErrorResponse,
  ApiResponseMeta,
  ApiSuccessResponse,
} from "@/types";

export const MAX_JSON_BODY_BYTES = 262_144; // 256 KiB

function buildMeta(
  requestId?: string,
  extraMeta?: { replayed?: boolean },
): ApiResponseMeta {
  return {
    ...(requestId ? { requestId } : {}),
    timestamp: new Date().toISOString(),
    ...(extraMeta?.replayed !== undefined
      ? { replayed: extraMeta.replayed }
      : {}),
  };
}

function buildResponseHeaders(requestId?: string): HeadersInit | undefined {
  return requestId ? { "x-request-id": requestId } : undefined;
}

export function apiSuccess<T>(
  data: T,
  status = 200,
  requestId?: string,
  options?: { replayed?: boolean },
): NextResponse<ApiSuccessResponse<T>> {
  return NextResponse.json(
    {
      ok: true,
      data,
      meta: buildMeta(requestId, options),
    },
    {
      status,
      headers: buildResponseHeaders(requestId),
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
      headers: buildResponseHeaders(requestId),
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

export function apiConflict(
  message: string,
  details?: unknown,
  requestId?: string,
): NextResponse<ApiErrorResponse> {
  return apiError("CONFLICT", message, 409, details, requestId);
}

export function apiPayloadTooLarge(
  message = "Request payload exceeds the 256 KiB limit.",
  details?: unknown,
  requestId?: string,
): NextResponse<ApiErrorResponse> {
  return apiError("PAYLOAD_TOO_LARGE", message, 413, details, requestId);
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

function buildPayloadTooLargeResult(requestId?: string) {
  return {
    ok: false as const,
    response: apiPayloadTooLarge(
      "Request payload exceeds the 256 KiB limit.",
      { maxBytes: MAX_JSON_BODY_BYTES },
      requestId,
    ),
  };
}

function buildInvalidJsonResult(requestId?: string) {
  return {
    ok: false as const,
    response: apiError(
      "VALIDATION_ERROR",
      "Request body must be valid JSON.",
      400,
      undefined,
      requestId,
    ),
  };
}

async function readBodyWithinLimit(
  request: Request,
): Promise<{ tooLarge: true } | { tooLarge: false; rawText: string }> {
  if (request.body && typeof request.body.getReader === "function") {
    const reader = request.body.getReader();
    const chunks: Uint8Array[] = [];
    let totalBytes = 0;

    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value) continue;

      totalBytes += value.byteLength;
      if (totalBytes > MAX_JSON_BODY_BYTES) {
        await reader.cancel().catch(() => undefined);
        return { tooLarge: true };
      }

      chunks.push(value);
    }

    const merged = new Uint8Array(totalBytes);
    let offset = 0;
    for (const chunk of chunks) {
      merged.set(chunk, offset);
      offset += chunk.byteLength;
    }

    return {
      tooLarge: false,
      rawText: new TextDecoder().decode(merged),
    };
  }

  const rawText = await request.text();
  const byteLength = new TextEncoder().encode(rawText).byteLength;
  if (byteLength > MAX_JSON_BODY_BYTES) {
    return { tooLarge: true };
  }

  return { tooLarge: false, rawText };
}

export async function parseJsonBody(
  request: Request,
  requestId?: string,
): Promise<
  | { ok: true; body: unknown }
  | { ok: false; response: NextResponse<ApiErrorResponse> }
> {
  const rawContentLength = request.headers.get("content-length");
  if (rawContentLength !== null) {
    const declaredBytes = Number(rawContentLength);
    if (Number.isFinite(declaredBytes) && declaredBytes > MAX_JSON_BODY_BYTES) {
      return buildPayloadTooLargeResult(requestId);
    }
  }

  try {
    const bodyResult = await readBodyWithinLimit(request);
    if (bodyResult.tooLarge) {
      return buildPayloadTooLargeResult(requestId);
    }

    const body: unknown = JSON.parse(bodyResult.rawText);
    return { ok: true, body };
  } catch {
    return buildInvalidJsonResult(requestId);
  }
}
