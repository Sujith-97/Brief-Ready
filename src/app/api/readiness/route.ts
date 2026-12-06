import {
  handleRouteError,
  parseAndValidateBody,
  parseRequiredProjectIdQuery,
  resolveRequestId,
} from "@/lib/api/handler";
import { apiSuccess, apiValidationError } from "@/lib/api/response";
import { requireAuthenticatedUser } from "@/lib/auth/session";
import {
  paginationQuerySchema,
  readinessRequestSchema,
} from "@/lib/validation";
import { readinessService } from "@/services";

export async function GET(request: Request) {
  const requestId = resolveRequestId(request);

  try {
    const queryResult = parseRequiredProjectIdQuery(request, requestId);
    if (!queryResult.ok) return queryResult.response;

    const url = new URL(request.url);
    const pageResult = paginationQuerySchema.safeParse({
      page: url.searchParams.get("page") ?? undefined,
      limit: url.searchParams.get("limit") ?? undefined,
    });
    if (!pageResult.success) {
      return apiValidationError(
        pageResult.error,
        "Request validation failed.",
        requestId,
      );
    }

    const auth = await requireAuthenticatedUser(requestId);
    if (!auth.ok) return auth.response;

    const { page, limit } = pageResult.data;
    const [assessment, history] = await Promise.all([
      readinessService.evaluateReadOnly(
        { userId: auth.user.id },
        queryResult.projectId,
      ),
      readinessService.listHistory(
        { userId: auth.user.id },
        queryResult.projectId,
        { page, limit },
      ),
    ]);

    return apiSuccess(
      {
        assessment,
        history: history.items,
        pagination: history.pagination,
      },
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
      readinessRequestSchema,
      requestId,
    );
    if (!bodyResult.ok) return bodyResult.response;

    const auth = await requireAuthenticatedUser(requestId);
    if (!auth.ok) return auth.response;

    const assessment = await readinessService.assessProject(
      { userId: auth.user.id },
      bodyResult.data.projectId,
    );
    return apiSuccess({ assessment }, 200, requestId);
  } catch (error) {
    return handleRouteError(error, requestId);
  }
}
