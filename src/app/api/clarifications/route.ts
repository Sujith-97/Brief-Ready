import {
  handleRouteError,
  parseAndValidateBody,
  parseRequiredProjectIdQuery,
  resolveRequestId,
} from "@/lib/api/handler";
import { apiSuccess } from "@/lib/api/response";
import { requireAuthenticatedUser } from "@/lib/auth/session";
import {
  clarificationPatchActionSchema,
  clarificationPostActionSchema,
} from "@/lib/validation";
import {
  clarificationService,
  createServiceContext,
  requirementService,
} from "@/services";

export async function GET(request: Request) {
  const requestId = resolveRequestId(request);

  try {
    const queryResult = parseRequiredProjectIdQuery(request, requestId);
    if (!queryResult.ok) return queryResult.response;

    const auth = await requireAuthenticatedUser(requestId);
    if (!auth.ok) return auth.response;

    const ctx = createServiceContext(auth, requestId);
    const [clarifications, missingInformation] = await Promise.all([
      clarificationService.listByProject(ctx, queryResult.projectId),
      requirementService.listMissingInfoByProject(ctx, queryResult.projectId),
    ]);

    return apiSuccess({ clarifications, missingInformation }, 200, requestId);
  } catch (error) {
    return handleRouteError(error, requestId);
  }
}

export async function POST(request: Request) {
  const requestId = resolveRequestId(request);

  try {
    const bodyResult = await parseAndValidateBody(
      request,
      clarificationPostActionSchema,
      requestId,
    );
    if (!bodyResult.ok) return bodyResult.response;

    const auth = await requireAuthenticatedUser(requestId);
    if (!auth.ok) return auth.response;

    const ctx = createServiceContext(auth, requestId);

    if (bodyResult.data.action === "create_question") {
      const { action: _action, ...createInput } = bodyResult.data;
      void _action;
      const question = await clarificationService.createQuestion(
        ctx,
        createInput,
      );
      return apiSuccess({ question }, 201, requestId);
    }

    const { action: _action, ...submitInput } = bodyResult.data;
    void _action;
    const response = await clarificationService.submitResponse(
      ctx,
      submitInput,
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
      clarificationPatchActionSchema,
      requestId,
    );
    if (!bodyResult.ok) return bodyResult.response;

    const auth = await requireAuthenticatedUser(requestId);
    if (!auth.ok) return auth.response;

    const ctx = createServiceContext(auth, requestId);

    if (bodyResult.data.action === "update_question") {
      const { action: _action, ...updateInput } = bodyResult.data;
      void _action;
      const question = await clarificationService.updateQuestion(
        ctx,
        updateInput,
      );
      return apiSuccess({ question }, 200, requestId);
    }

    if (bodyResult.data.action === "update_missing_info") {
      const { action: _action, ...missingInput } = bodyResult.data;
      void _action;
      const missingInformation =
        await clarificationService.updateMissingInformation(ctx, missingInput);
      return apiSuccess({ missingInformation }, 200, requestId);
    }

    const { action: _action, ...reviewInput } = bodyResult.data;
    void _action;
    const result = await clarificationService.reviewResponse(ctx, reviewInput);
    return apiSuccess(
      {
        response: result.response,
        attachedEvidenceIds: result.attachedEvidenceIds,
      },
      200,
      requestId,
      { replayed: result.replayed },
    );
  } catch (error) {
    return handleRouteError(error, requestId);
  }
}
