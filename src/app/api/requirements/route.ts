import {
  handleRouteError,
  parseAndValidateBody,
  parseRequiredProjectIdQuery,
  resolveRequestId,
} from "@/lib/api/handler";
import { apiSuccess } from "@/lib/api/response";
import { requireAuthenticatedUser } from "@/lib/auth/session";
import { requirementPatchActionSchema } from "@/lib/validation";
import { createServiceContext, requirementService } from "@/services";

export async function GET(request: Request) {
  const requestId = resolveRequestId(request);

  try {
    const queryResult = parseRequiredProjectIdQuery(request, requestId);
    if (!queryResult.ok) return queryResult.response;

    const auth = await requireAuthenticatedUser(requestId);
    if (!auth.ok) return auth.response;

    const ctx = createServiceContext(auth, requestId);
    const [requirements, missingInformation] = await Promise.all([
      requirementService.listByProject(ctx, queryResult.projectId),
      requirementService.listMissingInfoByProject(ctx, queryResult.projectId),
    ]);

    return apiSuccess({ requirements, missingInformation }, 200, requestId);
  } catch (error) {
    return handleRouteError(error, requestId);
  }
}

export async function PATCH(request: Request) {
  const requestId = resolveRequestId(request);

  try {
    const bodyResult = await parseAndValidateBody(
      request,
      requirementPatchActionSchema,
      requestId,
    );
    if (!bodyResult.ok) return bodyResult.response;

    const auth = await requireAuthenticatedUser(requestId);
    if (!auth.ok) return auth.response;

    const ctx = createServiceContext(auth, requestId);

    if (bodyResult.data.action === "edit_details") {
      const requirement = await requirementService.updateDetails(
        ctx,
        bodyResult.data,
      );
      return apiSuccess({ requirement }, 200, requestId);
    }

    const { action: _action, ...approvalInput } = bodyResult.data;
    void _action;

    const requirement = await requirementService.updateApprovalStatus(
      ctx,
      approvalInput,
    );

    return apiSuccess({ requirement }, 200, requestId);
  } catch (error) {
    return handleRouteError(error, requestId);
  }
}
