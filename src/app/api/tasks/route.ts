import { z } from "zod";
import {
  handleRouteError,
  parseAndValidateBody,
  parseRequiredProjectIdQuery,
  resolveRequestId,
} from "@/lib/api/handler";
import { apiSuccess, apiValidationError } from "@/lib/api/response";
import { requireAuthenticatedUser } from "@/lib/auth/session";
import {
  checklistTaskPrioritySchema,
  checklistTaskStatusSchema,
  createChecklistTaskInputSchema,
  generateChecklistFromApprovedInputSchema,
  paginationQuerySchema,
  updateChecklistTaskInputSchema,
  uuidSchema,
} from "@/lib/validation";
import { checklistService } from "@/services";

const tasksGetFilterSchema = paginationQuerySchema.extend({
  status: checklistTaskStatusSchema.optional(),
  priority: checklistTaskPrioritySchema.optional(),
  requirementId: uuidSchema.optional(),
});

const tasksPostSchema = z.union([
  generateChecklistFromApprovedInputSchema.extend({
    action: z.literal("generate_from_approved"),
  }),
  createChecklistTaskInputSchema.extend({
    action: z.literal("create_task").optional(),
  }),
]);

export async function GET(request: Request) {
  const requestId = resolveRequestId(request);

  try {
    const queryResult = parseRequiredProjectIdQuery(request, requestId);
    if (!queryResult.ok) return queryResult.response;

    const url = new URL(request.url);
    const filterResult = tasksGetFilterSchema.safeParse({
      status: url.searchParams.get("status") ?? undefined,
      priority: url.searchParams.get("priority") ?? undefined,
      requirementId: url.searchParams.get("requirementId") ?? undefined,
      page: url.searchParams.get("page") ?? undefined,
      limit: url.searchParams.get("limit") ?? undefined,
    });
    if (!filterResult.success) {
      return apiValidationError(
        filterResult.error,
        "Request validation failed.",
        requestId,
      );
    }

    const auth = await requireAuthenticatedUser(requestId);
    if (!auth.ok) return auth.response;

    const { status, priority, requirementId, page, limit } = filterResult.data;
    const result = await checklistService.listPageByProject(
      { userId: auth.user.id },
      queryResult.projectId,
      { status, priority, requirementId },
      { page, limit },
    );

    return apiSuccess(
      { tasks: result.items, pagination: result.pagination },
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
      tasksPostSchema,
      requestId,
    );
    if (!bodyResult.ok) return bodyResult.response;

    const auth = await requireAuthenticatedUser(requestId);
    if (!auth.ok) return auth.response;

    if (bodyResult.data.action === "generate_from_approved") {
      const tasks = await checklistService.generateFromApproved(
        { userId: auth.user.id },
        bodyResult.data.projectId,
      );
      return apiSuccess({ tasks }, 201, requestId);
    }

    const task = await checklistService.createTask(
      { userId: auth.user.id },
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
      { userId: auth.user.id },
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
    const taskIdCheck = uuidSchema.safeParse(url.searchParams.get("taskId"));
    if (!taskIdCheck.success) {
      return apiValidationError(
        taskIdCheck.error,
        'Query parameter "taskId" must be a valid UUID.',
        requestId,
      );
    }

    const auth = await requireAuthenticatedUser(requestId);
    if (!auth.ok) return auth.response;

    await checklistService.deleteTask(
      { userId: auth.user.id },
      taskIdCheck.data,
    );
    return apiSuccess(
      { deleted: true, taskId: taskIdCheck.data },
      200,
      requestId,
    );
  } catch (error) {
    return handleRouteError(error, requestId);
  }
}
