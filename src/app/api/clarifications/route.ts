import { z } from "zod";
import {
  handleRouteError,
  parseAndValidateBody,
  parseRequiredProjectIdQuery,
  resolveRequestId,
} from "@/lib/api/handler";
import { apiSuccess, apiValidationError } from "@/lib/api/response";
import { requireAuthenticatedUser } from "@/lib/auth/session";
import {
  clarificationStatusSchema,
  createClarificationQuestionInputSchema,
  paginationQuerySchema,
  reviewClarificationResponseInputSchema,
  submitClarificationResponseInputSchema,
  uuidSchema,
} from "@/lib/validation";
import { clarificationService } from "@/services";

const clarificationGetFilterSchema = paginationQuerySchema.extend({
  status: clarificationStatusSchema.optional(),
  missingInfoId: uuidSchema.optional(),
  requirementId: uuidSchema.optional(),
});

const clarificationPostSchema = z.discriminatedUnion("action", [
  createClarificationQuestionInputSchema.extend({
    action: z.literal("create_question"),
  }),
  submitClarificationResponseInputSchema.extend({
    action: z.literal("submit_response"),
  }),
]);

export async function GET(request: Request) {
  const requestId = resolveRequestId(request);

  try {
    const queryResult = parseRequiredProjectIdQuery(request, requestId);
    if (!queryResult.ok) return queryResult.response;

    const url = new URL(request.url);
    const filterResult = clarificationGetFilterSchema.safeParse({
      status: url.searchParams.get("status") ?? undefined,
      missingInfoId: url.searchParams.get("missingInfoId") ?? undefined,
      requirementId: url.searchParams.get("requirementId") ?? undefined,
      page: url.searchParams.get("page") ?? undefined,
      limit: url.searchParams.get("limit") ?? undefined,
    });
    if (!filterResult.success) {
      return apiValidationError(
        filterResult.error,
        "Request validation failed.",
        requestId,
      );
    }

    const auth = await requireAuthenticatedUser(requestId);
    if (!auth.ok) return auth.response;

    const { status, missingInfoId, requirementId, page, limit } =
      filterResult.data;
    const result = await clarificationService.listPageByProject(
      { userId: auth.user.id },
      queryResult.projectId,
      { status, missingInfoId, requirementId },
      { page, limit },
    );

    return apiSuccess(
      { clarifications: result.items, pagination: result.pagination },
      200,
      requestId,
    );
  } catch (error) {
    return handleRouteError(error, requestId);
  }
}

export async function POST(request: Request) {
  const requestId = resolveRequestId(request);

  try {
    const bodyResult = await parseAndValidateBody(
      request,
      clarificationPostSchema,
      requestId,
    );
    if (!bodyResult.ok) return bodyResult.response;

    const auth = await requireAuthenticatedUser(requestId);
    if (!auth.ok) return auth.response;

    if (bodyResult.data.action === "create_question") {
      const question = await clarificationService.createQuestion(
        { userId: auth.user.id },
        bodyResult.data,
      );
      return apiSuccess({ question }, 201, requestId);
    }

    const response = await clarificationService.submitResponse(
      { userId: auth.user.id },
      bodyResult.data,
    );
    return apiSuccess({ response }, 201, requestId);
  } catch (error) {
    return handleRouteError(error, requestId);
  }
}

export async function PATCH(request: Request) {
  const requestId = resolveRequestId(request);

  try {
    const bodyResult = await parseAndValidateBody(
      request,
      reviewClarificationResponseInputSchema,
      requestId,
    );
    if (!bodyResult.ok) return bodyResult.response;

    const auth = await requireAuthenticatedUser(requestId);
    if (!auth.ok) return auth.response;

    const response = await clarificationService.reviewResponse(
      { userId: auth.user.id },
      bodyResult.data,
    );
    return apiSuccess({ response }, 200, requestId);
  } catch (error) {
    return handleRouteError(error, requestId);
  }
}
