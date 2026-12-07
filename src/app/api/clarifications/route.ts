import { z } from "zod";
import {
  handleRouteError,
  parseAndValidateBody,
  parseRequiredProjectIdQuery,
  resolveRequestId,
} from "@/lib/api/handler";
import { apiSuccess } from "@/lib/api/response";
import { requireAuthenticatedUser } from "@/lib/auth/session";
import {
  createClarificationQuestionInputSchema,
  reviewClarificationResponseInputSchema,
  submitClarificationResponseInputSchema,
} from "@/lib/validation";
import { clarificationService, createServiceContext } from "@/services";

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

    const auth = await requireAuthenticatedUser(requestId);
    if (!auth.ok) return auth.response;

    const clarifications = await clarificationService.listByProject(
      createServiceContext(auth, requestId),
      queryResult.projectId,
    );
    return apiSuccess({ clarifications }, 200, requestId);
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

    const ctx = createServiceContext(auth, requestId);

    if (bodyResult.data.action === "create_question") {
      const question = await clarificationService.createQuestion(
        ctx,
        bodyResult.data,
      );
      return apiSuccess({ question }, 201, requestId);
    }

    const response = await clarificationService.submitResponse(
      ctx,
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
      createServiceContext(auth, requestId),
      bodyResult.data,
    );
    return apiSuccess({ response }, 200, requestId);
  } catch (error) {
    return handleRouteError(error, requestId);
  }
}
