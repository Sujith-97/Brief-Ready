import { z } from "zod";
import {
  handleRouteError,
  parseAndValidateBody,
  parseRequiredProjectIdQuery,
} from "@/lib/api/handler";
import { apiSuccess } from "@/lib/api/response";
import { requireAuthenticatedUser } from "@/lib/auth/session";
import {
  createClarificationQuestionInputSchema,
  reviewClarificationResponseInputSchema,
  submitClarificationResponseInputSchema,
} from "@/lib/validation";
import { clarificationService } from "@/services";

const clarificationPostSchema = z.discriminatedUnion("action", [
  createClarificationQuestionInputSchema.extend({
    action: z.literal("create_question"),
  }),
  submitClarificationResponseInputSchema.extend({
    action: z.literal("submit_response"),
  }),
]);

export async function GET(request: Request) {
  try {
    const queryResult = parseRequiredProjectIdQuery(request);
    if (!queryResult.ok) return queryResult.response;

    const auth = await requireAuthenticatedUser();
    if (!auth.ok) return auth.response;

    const clarifications = await clarificationService.listByProject(
      { userId: auth.user.id },
      queryResult.projectId,
    );
    return apiSuccess({ clarifications });
  } catch (error) {
    return handleRouteError(error);
  }
}

export async function POST(request: Request) {
  try {
    const bodyResult = await parseAndValidateBody(
      request,
      clarificationPostSchema,
    );
    if (!bodyResult.ok) return bodyResult.response;

    const auth = await requireAuthenticatedUser();
    if (!auth.ok) return auth.response;

    if (bodyResult.data.action === "create_question") {
      const question = await clarificationService.createQuestion(
        { userId: auth.user.id },
        bodyResult.data,
      );
      return apiSuccess({ question }, 201);
    }

    const response = await clarificationService.submitResponse(
      { userId: auth.user.id },
      bodyResult.data,
    );
    return apiSuccess({ response }, 201);
  } catch (error) {
    return handleRouteError(error);
  }
}

export async function PATCH(request: Request) {
  try {
    const bodyResult = await parseAndValidateBody(
      request,
      reviewClarificationResponseInputSchema,
    );
    if (!bodyResult.ok) return bodyResult.response;

    const auth = await requireAuthenticatedUser();
    if (!auth.ok) return auth.response;

    const response = await clarificationService.reviewResponse(
      { userId: auth.user.id },
      bodyResult.data,
    );
    return apiSuccess({ response });
  } catch (error) {
    return handleRouteError(error);
  }
}
