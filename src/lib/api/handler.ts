import { NextResponse } from "next/server";
import { z, ZodError } from "zod";
import {
  apiError,
  apiNotImplemented,
  apiValidationError,
  parseJsonBody,
} from "@/lib/api/response";
import { uuidSchema } from "@/lib/validation";
import { DomainInvariantError, NotImplementedServiceError } from "@/services";
import type { ApiErrorResponse } from "@/types";

export function handleRouteError(error: unknown): NextResponse<ApiErrorResponse> {
  if (error instanceof NotImplementedServiceError) {
    const isProd = process.env.NODE_ENV === "production";
    return apiNotImplemented(
      error.message.replace(/ is not yet implemented\.$/, ""),
      isProd
        ? undefined
        : {
            module: error.moduleName,
            todo: error.todo,
          },
    );
  }

  if (error instanceof DomainInvariantError) {
    return apiError("UNPROCESSABLE_ENTITY", error.message, 422);
  }

  if (error instanceof ZodError) {
    return apiValidationError(error);
  }

  console.error("[BriefReady API Error]", error);
  return apiError("INTERNAL_ERROR", "An unexpected server error occurred.", 500);
}

export async function parseAndValidateBody<TSchema extends z.ZodTypeAny>(
  request: Request,
  schema: TSchema,
): Promise<
  | { ok: true; data: z.output<TSchema> }
  | { ok: false; response: NextResponse<ApiErrorResponse> }
> {
  const jsonResult = await parseJsonBody(request);
  if (!jsonResult.ok) {
    return jsonResult;
  }

  const parsed = schema.safeParse(jsonResult.body);
  if (!parsed.success) {
    return {
      ok: false,
      response: apiValidationError(parsed.error),
    };
  }

  return { ok: true, data: parsed.data };
}

export function parseRequiredProjectIdQuery(
  request: Request,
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
      ),
    };
  }

  return { ok: true, projectId: parsed.data };
}
