import { handleRouteError, parseAndValidateBody } from "@/lib/api/handler";
import { apiSuccess, apiValidationError } from "@/lib/api/response";
import { requireAuthenticatedUser } from "@/lib/auth/session";
import { createProjectInputSchema, projectQuerySchema } from "@/lib/validation";
import { projectService } from "@/services";

export async function GET(request: Request) {
  try {
    const url = new URL(request.url);
    const queryResult = projectQuerySchema.safeParse({
      projectId: url.searchParams.get("projectId") ?? undefined,
      status: url.searchParams.get("status") ?? undefined,
    });

    if (!queryResult.success) {
      return apiValidationError(queryResult.error);
    }

    const auth = await requireAuthenticatedUser();
    if (!auth.ok) return auth.response;

    const projects = await projectService.listProjects(
      { userId: auth.user.id },
      queryResult.data,
    );
    return apiSuccess({ projects });
  } catch (error) {
    return handleRouteError(error);
  }
}

export async function POST(request: Request) {
  try {
    const bodyResult = await parseAndValidateBody(
      request,
      createProjectInputSchema,
    );
    if (!bodyResult.ok) return bodyResult.response;

    const auth = await requireAuthenticatedUser();
    if (!auth.ok) return auth.response;

    const project = await projectService.createProject(
      { userId: auth.user.id },
      bodyResult.data,
    );
    return apiSuccess({ project }, 201);
  } catch (error) {
    return handleRouteError(error);
  }
}
