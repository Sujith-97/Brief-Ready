import {
  handleRouteError,
  parseAndValidateBody,
  resolveRequestId,
} from "@/lib/api/handler";
import { apiNotFound, apiSuccess, apiValidationError } from "@/lib/api/response";
import { requireAuthenticatedUser } from "@/lib/auth/session";
import { updateProjectInputSchema, uuidSchema } from "@/lib/validation";
import { createServiceContext, projectService } from "@/services";

interface RouteContext {
  params: Promise<{ projectId: string }>;
}

export async function GET(request: Request, context: RouteContext) {
  const requestId = resolveRequestId(request);

  try {
    const { projectId } = await context.params;
    const idCheck = uuidSchema.safeParse(projectId);
    if (!idCheck.success) {
      return apiValidationError(
        idCheck.error,
        "Invalid projectId parameter.",
        requestId,
      );
    }

    const auth = await requireAuthenticatedUser(requestId);
    if (!auth.ok) return auth.response;

    const detail = await projectService.getProjectDetail(
      createServiceContext(auth, requestId),
      idCheck.data,
    );
    if (!detail) {
      return apiNotFound("Project not found.", requestId);
    }

    return apiSuccess(
      { project: detail.project, sources: detail.sources },
      200,
      requestId,
    );
  } catch (error) {
    return handleRouteError(error, requestId);
  }
}

export async function PATCH(request: Request, context: RouteContext) {
  const requestId = resolveRequestId(request);

  try {
    const { projectId } = await context.params;
    const idCheck = uuidSchema.safeParse(projectId);
    if (!idCheck.success) {
      return apiValidationError(
        idCheck.error,
        "Invalid projectId parameter.",
        requestId,
      );
    }

    const bodyResult = await parseAndValidateBody(
      request,
      updateProjectInputSchema,
      requestId,
    );
    if (!bodyResult.ok) return bodyResult.response;

    const auth = await requireAuthenticatedUser(requestId);
    if (!auth.ok) return auth.response;

    const project = await projectService.updateProject(
      createServiceContext(auth, requestId),
      idCheck.data,
      bodyResult.data,
    );
    return apiSuccess({ project }, 200, requestId);
  } catch (error) {
    return handleRouteError(error, requestId);
  }
}
