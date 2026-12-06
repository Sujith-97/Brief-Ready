import {
  handleRouteError,
  parseAndValidateBody,
  resolveRequestId,
} from "@/lib/api/handler";
import { apiNotFound, apiSuccess, apiValidationError } from "@/lib/api/response";
import { requireAuthenticatedUser } from "@/lib/auth/session";
import { updateProjectInputSchema, uuidSchema } from "@/lib/validation";
import { projectService } from "@/services";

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

    const project = await projectService.getProjectById(
      { userId: auth.user.id },
      idCheck.data,
    );
    if (!project) {
      return apiNotFound("Project not found.", requestId);
    }

    return apiSuccess({ project }, 200, requestId);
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
      { userId: auth.user.id },
      idCheck.data,
      bodyResult.data,
    );
    return apiSuccess({ project }, 200, requestId);
  } catch (error) {
    return handleRouteError(error, requestId);
  }
}

export async function DELETE(request: Request, context: RouteContext) {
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

    await projectService.deleteProject(
      { userId: auth.user.id },
      idCheck.data,
    );
    return apiSuccess({ deleted: true, projectId: idCheck.data }, 200, requestId);
  } catch (error) {
    return handleRouteError(error, requestId);
  }
}
