import {
  handleRouteError,
  parseAndValidateBody,
  resolveRequestId,
} from "@/lib/api/handler";
import { apiSuccess, apiValidationError } from "@/lib/api/response";
import { requireAuthenticatedUser } from "@/lib/auth/session";
import {
  createProjectInputSchema,
  paginationQuerySchema,
  projectQuerySchema,
} from "@/lib/validation";
import { projectService } from "@/services";

const projectsGetQuerySchema = projectQuerySchema.merge(paginationQuerySchema);

export async function GET(request: Request) {
  const requestId = resolveRequestId(request);

  try {
    const url = new URL(request.url);
    const queryResult = projectsGetQuerySchema.safeParse({
      projectId: url.searchParams.get("projectId") ?? undefined,
      status: url.searchParams.get("status") ?? undefined,
      page: url.searchParams.get("page") ?? undefined,
      limit: url.searchParams.get("limit") ?? undefined,
    });

    if (!queryResult.success) {
      return apiValidationError(
        queryResult.error,
        "Request validation failed.",
        requestId,
      );
    }

    const auth = await requireAuthenticatedUser(requestId);
    if (!auth.ok) return auth.response;

    const { projectId, status, page, limit } = queryResult.data;
    const result = await projectService.listProjectsPage(
      { userId: auth.user.id },
      { projectId, status },
      { page, limit },
    );

    return apiSuccess(
      { projects: result.items, pagination: result.pagination },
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
      { userId: auth.user.id },
      bodyResult.data,
    );
    return apiSuccess({ project }, 201, requestId);
  } catch (error) {
    return handleRouteError(error, requestId);
  }
}
