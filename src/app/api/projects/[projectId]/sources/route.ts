import {
  handleRouteError,
  parseAndValidateBody,
  resolveRequestId,
} from "@/lib/api/handler";
import { apiSuccess, apiValidationError } from "@/lib/api/response";
import { requireAuthenticatedUser } from "@/lib/auth/session";
import {
  createProjectSourceBodySchema,
  updateProjectSourceBodySchema,
  uuidSchema,
} from "@/lib/validation";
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

    const sources = await projectService.listProjectSources(
      createServiceContext(auth, requestId),
      idCheck.data,
    );

    return apiSuccess({ sources }, 200, requestId);
  } catch (error) {
    return handleRouteError(error, requestId);
  }
}

export async function POST(request: Request, context: RouteContext) {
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
      createProjectSourceBodySchema,
      requestId,
    );
    if (!bodyResult.ok) return bodyResult.response;

    const auth = await requireAuthenticatedUser(requestId);
    if (!auth.ok) return auth.response;

    const result = await projectService.createProjectSource(
      createServiceContext(auth, requestId),
      {
        ...bodyResult.data,
        projectId: idCheck.data,
      },
    );

    return apiSuccess(
      { source: result.source },
      result.replayed ? 200 : 201,
      requestId,
      { replayed: result.replayed },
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
      updateProjectSourceBodySchema,
      requestId,
    );
    if (!bodyResult.ok) return bodyResult.response;

    const auth = await requireAuthenticatedUser(requestId);
    if (!auth.ok) return auth.response;

    const source = await projectService.updateProjectSource(
      createServiceContext(auth, requestId),
      {
        ...bodyResult.data,
        projectId: idCheck.data,
      },
    );

    return apiSuccess({ source }, 200, requestId);
  } catch (error) {
    return handleRouteError(error, requestId);
  }
}
