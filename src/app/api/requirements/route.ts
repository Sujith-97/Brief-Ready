import {
  handleRouteError,
  parseAndValidateBody,
  parseRequiredProjectIdQuery,
} from "@/lib/api/handler";
import { apiSuccess } from "@/lib/api/response";
import { requireAuthenticatedUser } from "@/lib/auth/session";
import { requirementApprovalActionSchema } from "@/lib/validation";
import { requirementService } from "@/services";

export async function GET(request: Request) {
  try {
    const queryResult = parseRequiredProjectIdQuery(request);
    if (!queryResult.ok) return queryResult.response;

    const auth = await requireAuthenticatedUser();
    if (!auth.ok) return auth.response;

    const [requirements, missingInformation] = await Promise.all([
      requirementService.listByProject(
        { userId: auth.user.id },
        queryResult.projectId,
      ),
      requirementService.listMissingInfoByProject(
        { userId: auth.user.id },
        queryResult.projectId,
      ),
    ]);

    return apiSuccess({ requirements, missingInformation });
  } catch (error) {
    return handleRouteError(error);
  }
}

export async function PATCH(request: Request) {
  try {
    const bodyResult = await parseAndValidateBody(
      request,
      requirementApprovalActionSchema,
    );
    if (!bodyResult.ok) return bodyResult.response;

    const auth = await requireAuthenticatedUser();
    if (!auth.ok) return auth.response;

    const requirement = await requirementService.updateApprovalStatus(
      { userId: auth.user.id },
      bodyResult.data,
    );

    return apiSuccess({ requirement });
  } catch (error) {
    return handleRouteError(error);
  }
}
