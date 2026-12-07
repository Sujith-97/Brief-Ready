import {
  handleRouteError,
  parseAndValidateBody,
  resolveRequestId,
} from "@/lib/api/handler";
import { apiSuccess, apiValidationError } from "@/lib/api/response";
import { requireAuthenticatedUser } from "@/lib/auth/session";
import { createProjectInputSchema, projectQuerySchema } from "@/lib/validation";
import { createServiceContext, projectService } from "@/services";

export async function GET(request: Request) {
  const requestId = resolveRequestId(request);

  try {
    const url = new URL(request.url);
    const queryResult = projectQuerySchema.safeParse({
      projectId: url.searchParams.get("projectId") ?? undefined,
      status: url.searchParams.get("status") ?? undefined,
      page: url.searchParams.get("page") ?? undefined,
      pageSize: url.searchParams.get("pageSize") ?? undefined,
    });

    if (!queryResult.success) {
      return apiValidationError(queryResult.error, undefined, requestId);
    }

    const auth = await requireAuthenticatedUser(requestId);
    if (!auth.ok) return auth.response;

    const result = await projectService.listProjectsPaginated(
      createServiceContext(auth, requestId),
      queryResult.data,
    );
    return apiSuccess(
      { projects: result.projects, pagination: result.pagination },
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
      createProjectInputSchema,
      requestId,
    );
    if (!bodyResult.ok) return bodyResult.response;

    const auth = await requireAuthenticatedUser(requestId);
    if (!auth.ok) return auth.response;

    const project = await projectService.createProject(
      createServiceContext(auth, requestId),
      bodyResult.data,
    );
    return apiSuccess({ project }, 201, requestId);
  } catch (error) {
    return handleRouteError(error, requestId);
  }
}
