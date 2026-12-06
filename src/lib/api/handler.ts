import { NextResponse } from "next/server";
import { z, ZodError } from "zod";
import { isAppError, type AppError } from "@/backend/errors";
import { logger } from "@/backend/logger";
import {
  apiError,
  apiNotImplemented,
  apiValidationError,
  parseJsonBody,
} from "@/lib/api/response";
import { uuidSchema } from "@/lib/validation";
import { DomainInvariantError, NotImplementedServiceError } from "@/services";
import type { ApiErrorResponse } from "@/types";

export function validateOrGenerateRequestId(candidate?: string | null): string {
  const trimmed = candidate?.trim();
  if (trimmed) {
    const parsed = uuidSchema.safeParse(trimmed);
    if (parsed.success) {
      return parsed.data;
    }
  }
  return crypto.randomUUID();
}

export function resolveRequestId(request?: Request): string {
  return validateOrGenerateRequestId(request?.headers.get("x-request-id"));
}

function getSafeServerErrorMessage(error: AppError): string {
  if (error.code === "CONFIGURATION_ERROR" || error.statusCode === 503) {
    return "The server is temporarily unavailable or not configured to handle this request.";
  }
  if (error.statusCode === 502 || error.statusCode === 504) {
    return "An upstream service request failed. Please try again later.";
  }
  return "An unexpected server error occurred.";
}

/**
 * Maps known application/validation errors to standard API error envelopes with a
 * validated `meta.requestId`.
 * Note: Existing starter routes still call `handleRouteError(error)` without `request`
 * and will be updated to pass `request` during their respective migration milestones.
 */
export function handleRouteError(
  error: unknown,
  requestOrId?: Request | string,
): NextResponse<ApiErrorResponse> {
  const requestId =
    typeof requestOrId === "string"
      ? validateOrGenerateRequestId(requestOrId)
      : resolveRequestId(requestOrId);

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

  if (isAppError(error)) {
    if (error.statusCode >= 500) {
      logger.error("Server application error", {
        requestId,
        code: error.code,
        statusCode: error.statusCode,
        error,
        ...(error.details !== undefined ? { details: error.details } : {}),
      });
      return apiError(
        error.code,
        getSafeServerErrorMessage(error),
        error.statusCode,
        undefined,
        requestId,
      );
    }

    if (error.details !== undefined) {
      logger.warn("Client application error", {
        requestId,
        code: error.code,
        statusCode: error.statusCode,
        error,
        details: error.details,
      });
    }

    return apiError(
      error.code,
      error.message,
      error.statusCode,
      error.publicDetails,
      requestId,
    );
  }

  if (error instanceof ZodError) {
    return apiValidationError(error, "Request validation failed.", requestId);
  }

  logger.error("Unhandled API route error", { requestId, error });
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
  const resolvedRequestId = requestId
    ? validateOrGenerateRequestId(requestId)
    : resolveRequestId(request);

  const jsonResult = await parseJsonBody(request, resolvedRequestId);
  if (!jsonResult.ok) {
    return jsonResult;
  }

  const parsed = schema.safeParse(jsonResult.body);
  if (!parsed.success) {
    return {
      ok: false,
      response: apiValidationError(
        parsed.error,
        "Request validation failed.",
        resolvedRequestId,
      ),
    };
  }

  return { ok: true, data: parsed.data };
}

export function parseRequiredProjectIdQuery(
  request: Request,
  requestId?: string,
): { ok: true; projectId: string } | { ok: false; response: NextResponse<ApiErrorResponse> } {
  const resolvedRequestId = requestId
    ? validateOrGenerateRequestId(requestId)
    : resolveRequestId(request);

  const url = new URL(request.url);
  const rawProjectId = url.searchParams.get("projectId");
  const parsed = uuidSchema.safeParse(rawProjectId);

  if (!parsed.success) {
    return {
      ok: false,
      response: apiValidationError(
        parsed.error,
        'Query parameter "projectId" must be a valid UUID.',
        resolvedRequestId,
      ),
    };
  }

  return { ok: true, projectId: parsed.data };
}
