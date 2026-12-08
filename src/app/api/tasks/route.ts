import {
  handleRouteError,
  parseAndValidateBody,
  parseRequiredProjectIdQuery,
  resolveRequestId,
} from "@/lib/api/handler";
import { apiSuccess, apiValidationError } from "@/lib/api/response";
import { requireAuthenticatedUser } from "@/lib/auth/session";
import {
  checklistPostActionSchema,
  deleteChecklistTaskInputSchema,
  updateChecklistTaskInputSchema,
  uuidSchema,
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
      checklistPostActionSchema,
      requestId,
    );
    if (!bodyResult.ok) return bodyResult.response;

    const auth = await requireAuthenticatedUser(requestId);
    if (!auth.ok) return auth.response;

    const ctx = createServiceContext(auth, requestId);

    if (bodyResult.data.action === "generate_from_approved") {
      const generation = await checklistService.generateFromApproved(
        ctx,
        bodyResult.data.projectId,
      );
      const createdAny = generation.createdCount > 0;
      return apiSuccess(
        { generation },
        createdAny ? 201 : 200,
        requestId,
        createdAny ? undefined : { replayed: true },
      );
    }

    const { action: _action, ...createInput } = bodyResult.data;
    void _action;
    const task = await checklistService.createTask(ctx, createInput);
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

export async function DELETE(request: Request) {
  const requestId = resolveRequestId(request);

  try {
    const url = new URL(request.url);
    const queryTaskId = url.searchParams.get("taskId");
    let taskId: string;

    if (queryTaskId !== null) {
      const parsedQuery = uuidSchema.safeParse(queryTaskId);
      if (!parsedQuery.success) {
        return apiValidationError(
          parsedQuery.error,
          'Query parameter "taskId" must be a valid UUID.',
          requestId,
        );
      }
      taskId = parsedQuery.data;
    } else {
      const bodyResult = await parseAndValidateBody(
        request,
        deleteChecklistTaskInputSchema,
        requestId,
      );
      if (!bodyResult.ok) return bodyResult.response;
      taskId = bodyResult.data.taskId;
    }

    const auth = await requireAuthenticatedUser(requestId);
    if (!auth.ok) return auth.response;

    const result = await checklistService.deleteTask(
      createServiceContext(auth, requestId),
      taskId,
    );
    return apiSuccess(result, 200, requestId);
  } catch (error) {
    return handleRouteError(error, requestId);
  }
}
