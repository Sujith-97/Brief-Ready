import { NextResponse } from "next/server";
import { z, ZodError } from "zod";
import { translateDatabaseError } from "@/lib/api/db-errors";
import {
  AppError,
  getDefaultSafeServerMessage,
  sanitizeErrorForLog,
  sanitizeErrorMessage,
} from "@/lib/api/errors";
import {
  apiError,
  apiNotImplemented,
  apiValidationError,
  parseJsonBody,
} from "@/lib/api/response";
import {
  GeminiConfigurationError,
  GeminiError,
  GeminiGroundingError,
  GeminiInvalidOutputError,
  GeminiTimeoutError,
  GeminiUpstreamError,
} from "@/lib/gemini/errors";
import { idempotencyKeySchema, uuidSchema } from "@/lib/validation";
import { DomainInvariantError, NotImplementedServiceError } from "@/services";
import type { ApiErrorResponse } from "@/types";

const REQUEST_ID_HEADER_PATTERN = /^[A-Za-z0-9._:-]{1,128}$/;

export function resolveRequestId(request?: Request): string {
  const incoming = request?.headers.get("x-request-id")?.trim();
  if (incoming && REQUEST_ID_HEADER_PATTERN.test(incoming)) {
    return incoming;
  }

  return crypto.randomUUID();
}

function handleGeminiError(
  error: GeminiError,
  requestId?: string,
): NextResponse<ApiErrorResponse> {
  console.error("[BriefReady AI Error]", {
    requestId,
    ...sanitizeErrorForLog(error),
  });

  if (error instanceof GeminiConfigurationError) {
    return apiError(
      "CONFIGURATION_ERROR",
      "AI analysis service configuration is unavailable.",
      503,
      undefined,
      requestId,
    );
  }

  if (error instanceof GeminiTimeoutError) {
    return apiError(
      "GATEWAY_TIMEOUT",
      "AI analysis request timed out. Please retry.",
      504,
      undefined,
      requestId,
    );
  }

  if (error instanceof GeminiUpstreamError) {
    return apiError(
      "UPSTREAM_ERROR",
      "Upstream AI provider request failed. Please retry.",
      502,
      undefined,
      requestId,
    );
  }

  if (error instanceof GeminiInvalidOutputError) {
    return apiError(
      "AI_INVALID_OUTPUT",
      "AI analysis returned invalid structured output.",
      502,
      {
        reason: error.reason,
        issueCount: error.validationIssues?.length ?? 0,
      },
      requestId,
    );
  }

  if (error instanceof GeminiGroundingError) {
    return apiError(
      "GROUNDING_ERROR",
      "AI analysis failed deterministic evidence grounding.",
      502,
      {
        issueCount: error.issues.length,
        issueCodes: Array.from(
          new Set(error.issues.map((issue) => issue.code)),
        ),
      },
      requestId,
    );
  }

  return apiError(
    "UPSTREAM_ERROR",
    "AI analysis service encountered an upstream error.",
    502,
    undefined,
    requestId,
  );
}

export function handleRouteError(
  error: unknown,
  requestId?: string,
): NextResponse<ApiErrorResponse> {
  if (error instanceof AppError) {
    if (error.status >= 500) {
      console.error("[BriefReady API Error]", {
        requestId,
        ...sanitizeErrorForLog(error),
      });
    }

    const message = error.exposeMessage
      ? sanitizeErrorMessage(error.message)
      : getDefaultSafeServerMessage(error.code);
    const details = error.exposeDetails ? error.details : undefined;

    return apiError(error.code, message, error.status, details, requestId);
  }

  if (error instanceof GeminiError) {
    return handleGeminiError(error, requestId);
  }

  if (error instanceof NotImplementedServiceError) {
    return apiNotImplemented(
      error.message.replace(/ is not yet implemented\.$/, ""),
      {
        module: error.moduleName,
        todo: error.todo,
      },
      requestId,
    );
  }

  if (error instanceof DomainInvariantError) {
    return apiError("UNPROCESSABLE_ENTITY", error.message, 422, undefined, requestId);
  }

  if (error instanceof ZodError) {
    return apiValidationError(error, undefined, requestId);
  }

  const dbError = translateDatabaseError(error);
  if (dbError) {
    console.error("[BriefReady DB Error]", {
      requestId,
      ...sanitizeErrorForLog(error),
      mappedCode: dbError.code,
      mappedStatus: dbError.status,
    });

    const message = dbError.exposeMessage
      ? sanitizeErrorMessage(dbError.message)
      : getDefaultSafeServerMessage(dbError.code);
    const details = dbError.exposeDetails ? dbError.details : undefined;

    return apiError(dbError.code, message, dbError.status, details, requestId);
  }

  console.error("[BriefReady API Error]", {
    requestId,
    ...sanitizeErrorForLog(error),
  });
  return apiError(
    "INTERNAL_ERROR",
    "An unexpected server error occurred.",
    500,
    undefined,
    requestId,
  );
}

export async function parseAndValidateBody<TSchema extends z.ZodTypeAny>(
  request: Request,
  schema: TSchema,
  requestId?: string,
): Promise<
  | { ok: true; data: z.output<TSchema> }
  | { ok: false; response: NextResponse<ApiErrorResponse> }
> {
  const jsonResult = await parseJsonBody(request, requestId);
  if (!jsonResult.ok) {
    return jsonResult;
  }

  const parsed = schema.safeParse(jsonResult.body);
  if (!parsed.success) {
    return {
      ok: false,
      response: apiValidationError(parsed.error, undefined, requestId),
    };
  }

  return { ok: true, data: parsed.data };
}

export function parseRequiredIdempotencyKeyHeader(
  request: Request,
  requestId?: string,
):
  | { ok: true; idempotencyKey: string }
  | { ok: false; response: NextResponse<ApiErrorResponse> } {
  const rawHeader = request.headers.get("idempotency-key");
  const parsed = idempotencyKeySchema.safeParse(rawHeader ?? "");

  if (!parsed.success) {
    return {
      ok: false,
      response: apiError(
        "VALIDATION_ERROR",
        'Header "Idempotency-Key" is required and must be a non-empty key up to 128 characters.',
        400,
        {
          issues: parsed.error.issues.map((issue) => ({
            path: "headers.idempotency-key",
            message: issue.message,
            code: issue.code,
          })),
        },
        requestId,
      ),
    };
  }

  return { ok: true, idempotencyKey: parsed.data };
}

export function parseRequiredProjectIdQuery(
  request: Request,
  requestId?: string,
): { ok: true; projectId: string } | { ok: false; response: NextResponse<ApiErrorResponse> } {
  const url = new URL(request.url);
  const rawProjectId = url.searchParams.get("projectId");
  const parsed = uuidSchema.safeParse(rawProjectId);

  if (!parsed.success) {
    return {
      ok: false,
      response: apiValidationError(
        parsed.error,
        'Query parameter "projectId" must be a valid UUID.',
        requestId,
      ),
    };
  }

  return { ok: true, projectId: parsed.data };
}
