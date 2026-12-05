import { handleRouteError, parseAndValidateBody } from "@/lib/api/handler";
import { apiNotFound, apiSuccess, apiValidationError } from "@/lib/api/response";
import { requireAuthenticatedUser } from "@/lib/auth/session";
import { updateProjectInputSchema, uuidSchema } from "@/lib/validation";
import { projectService } from "@/services";

interface RouteContext {
  params: Promise<{ projectId: string }>;
}

export async function GET(_request: Request, context: RouteContext) {
  try {
    const { projectId } = await context.params;
    const idCheck = uuidSchema.safeParse(projectId);
    if (!idCheck.success) {
      return apiValidationError(idCheck.error, "Invalid projectId parameter.");
    }

    const auth = await requireAuthenticatedUser();
    if (!auth.ok) return auth.response;

    const project = await projectService.getProjectById(
      { userId: auth.user.id },
      idCheck.data,
    );
    if (!project) {
      return apiNotFound("Project not found.");
    }

    return apiSuccess({ project });
  } catch (error) {
    return handleRouteError(error);
  }
}

export async function PATCH(request: Request, context: RouteContext) {
  try {
    const { projectId } = await context.params;
    const idCheck = uuidSchema.safeParse(projectId);
    if (!idCheck.success) {
      return apiValidationError(idCheck.error, "Invalid projectId parameter.");
    }

    const bodyResult = await parseAndValidateBody(
      request,
      updateProjectInputSchema,
    );
    if (!bodyResult.ok) return bodyResult.response;

    const auth = await requireAuthenticatedUser();
    if (!auth.ok) return auth.response;

    const project = await projectService.updateProject(
      { userId: auth.user.id },
      idCheck.data,
      bodyResult.data,
    );
    return apiSuccess({ project });
  } catch (error) {
    return handleRouteError(error);
  }
}
