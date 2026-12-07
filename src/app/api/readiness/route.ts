import {
  handleRouteError,
  parseAndValidateBody,
  parseRequiredProjectIdQuery,
  resolveRequestId,
} from "@/lib/api/handler";
import { apiSuccess } from "@/lib/api/response";
import { requireAuthenticatedUser } from "@/lib/auth/session";
import { readinessRequestSchema } from "@/lib/validation";
import { createServiceContext, readinessService } from "@/services";

export async function GET(request: Request) {
  const requestId = resolveRequestId(request);

  try {
    const queryResult = parseRequiredProjectIdQuery(request, requestId);
    if (!queryResult.ok) return queryResult.response;

    const auth = await requireAuthenticatedUser(requestId);
    if (!auth.ok) return auth.response;

    const assessment = await readinessService.assessProject(
      createServiceContext(auth, requestId),
      queryResult.projectId,
    );
    return apiSuccess({ assessment }, 200, requestId);
  } catch (error) {
    return handleRouteError(error, requestId);
  }
}

export async function POST(request: Request) {
  const requestId = resolveRequestId(request);

  try {
    const bodyResult = await parseAndValidateBody(
      request,
      readinessRequestSchema,
      requestId,
    );
    if (!bodyResult.ok) return bodyResult.response;

    const auth = await requireAuthenticatedUser(requestId);
    if (!auth.ok) return auth.response;

    const assessment = await readinessService.assessProject(
      createServiceContext(auth, requestId),
      bodyResult.data.projectId,
    );
    return apiSuccess({ assessment }, 200, requestId);
  } catch (error) {
    return handleRouteError(error, requestId);
  }
}
