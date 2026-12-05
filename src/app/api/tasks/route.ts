import {
  handleRouteError,
  parseAndValidateBody,
  parseRequiredProjectIdQuery,
} from "@/lib/api/handler";
import { apiSuccess } from "@/lib/api/response";
import { requireAuthenticatedUser } from "@/lib/auth/session";
import {
  createChecklistTaskInputSchema,
  updateChecklistTaskInputSchema,
} from "@/lib/validation";
import { checklistService } from "@/services";

export async function GET(request: Request) {
  try {
    const queryResult = parseRequiredProjectIdQuery(request);
    if (!queryResult.ok) return queryResult.response;

    const auth = await requireAuthenticatedUser();
    if (!auth.ok) return auth.response;

    const tasks = await checklistService.listByProject(
      { userId: auth.user.id },
      queryResult.projectId,
    );
    return apiSuccess({ tasks });
  } catch (error) {
    return handleRouteError(error);
  }
}

export async function POST(request: Request) {
  try {
    const bodyResult = await parseAndValidateBody(
      request,
      createChecklistTaskInputSchema,
    );
    if (!bodyResult.ok) return bodyResult.response;

    const auth = await requireAuthenticatedUser();
    if (!auth.ok) return auth.response;

    const task = await checklistService.createTask(
      { userId: auth.user.id },
      bodyResult.data,
    );
    return apiSuccess({ task }, 201);
  } catch (error) {
    return handleRouteError(error);
  }
}

export async function PATCH(request: Request) {
  try {
    const bodyResult = await parseAndValidateBody(
      request,
      updateChecklistTaskInputSchema,
    );
    if (!bodyResult.ok) return bodyResult.response;

    const auth = await requireAuthenticatedUser();
    if (!auth.ok) return auth.response;

    const task = await checklistService.updateTask(
      { userId: auth.user.id },
      bodyResult.data,
    );
    return apiSuccess({ task });
  } catch (error) {
    return handleRouteError(error);
  }
}
