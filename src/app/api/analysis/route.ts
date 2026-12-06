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
  runAnalysisRequestSchema,
} from "@/lib/validation";
import { analysisService } from "@/services";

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

    const auth = await requireAuthenticatedUser();
    if (!auth.ok) return auth.response;

    const { page, limit } = pageResult.data;
    const runsPage = analysisService.listAnalysisRuns
      ? await analysisService.listAnalysisRuns(
          { userId: auth.user.id },
          queryResult.projectId,
          { page, limit },
        )
      : {
          items: [],
          pagination: {
            page,
            limit,
            total: 0,
            totalPages: 0,
            hasMore: false,
          },
        };

    return apiSuccess(
      {
        analysisRuns: runsPage.items,
        pagination: runsPage.pagination,
      },
      200,
      requestId,
    );
  } catch (error) {
    return handleRouteError(error, request);
  }
}

export async function POST(request: Request) {
  const requestId = resolveRequestId(request);

  try {
    const bodyResult = await parseAndValidateBody(
      request,
      runAnalysisRequestSchema,
      requestId,
    );
    if (!bodyResult.ok) return bodyResult.response;

    const auth = await requireAuthenticatedUser();
    if (!auth.ok) return auth.response;

    const result = await analysisService.runProjectAnalysis(
      { userId: auth.user.id },
      bodyResult.data,
    );

    return apiSuccess(
      {
        analysisRunId: result.analysisRunId ?? null,
        analysis: result.analysis,
        verification: result.verification,
        grounding: result.grounding,
        persisted: result.persisted,
        triggeredBy: auth.user.id,
      },
      200,
      requestId,
    );
  } catch (error) {
    return handleRouteError(error, request);
  }
}
