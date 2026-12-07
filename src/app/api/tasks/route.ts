import {
  handleRouteError,
  parseAndValidateBody,
  parseRequiredProjectIdQuery,
  resolveRequestId,
} from "@/lib/api/handler";
import { apiSuccess } from "@/lib/api/response";
import { requireAuthenticatedUser } from "@/lib/auth/session";
import {
  createChecklistTaskInputSchema,
  updateChecklistTaskInputSchema,
} from "@/lib/validation";
import { checklistService, createServiceContext } from "@/services";

export async function GET(request: Request) {
  const requestId = resolveRequestId(request);

  try {
    const queryResult = parseRequiredProjectIdQuery(request, requestId);
    if (!queryResult.ok) return queryResult.response;

    const auth = await requireAuthenticatedUser(requestId);
    if (!auth.ok) return auth.response;

    const tasks = await checklistService.listByProject(
      createServiceContext(auth, requestId),
      queryResult.projectId,
    );
    return apiSuccess({ tasks }, 200, requestId);
  } catch (error) {
    return handleRouteError(error, requestId);
  }
}

export async function POST(request: Request) {
  const requestId = resolveRequestId(request);

  try {
    const bodyResult = await parseAndValidateBody(
      request,
      createChecklistTaskInputSchema,
      requestId,
    );
    if (!bodyResult.ok) return bodyResult.response;

    const auth = await requireAuthenticatedUser(requestId);
    if (!auth.ok) return auth.response;

    const task = await checklistService.createTask(
      createServiceContext(auth, requestId),
      bodyResult.data,
    );
    return apiSuccess({ task }, 201, requestId);
  } catch (error) {
    return handleRouteError(error, requestId);
  }
}

export async function PATCH(request: Request) {
  const requestId = resolveRequestId(request);

  try {
    const bodyResult = await parseAndValidateBody(
      request,
      updateChecklistTaskInputSchema,
      requestId,
    );
    if (!bodyResult.ok) return bodyResult.response;

    const auth = await requireAuthenticatedUser(requestId);
    if (!auth.ok) return auth.response;

    const task = await checklistService.updateTask(
      createServiceContext(auth, requestId),
      bodyResult.data,
    );
    return apiSuccess({ task }, 200, requestId);
  } catch (error) {
    return handleRouteError(error, requestId);
  }
}
