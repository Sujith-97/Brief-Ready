import {
  handleRouteError,
  parseAndValidateBody,
  parseRequiredIdempotencyKeyHeader,
  resolveRequestId,
} from "@/lib/api/handler";
import { apiSuccess } from "@/lib/api/response";
import { requireAuthenticatedUser } from "@/lib/auth/session";
import { runAnalysisPayloadSchema } from "@/lib/validation";
import {
  analysisOrchestrationService,
  createServiceContext,
} from "@/services";

export const maxDuration = 300;

export async function POST(request: Request) {
  const requestId = resolveRequestId(request);

  try {
    const idempotencyResult = parseRequiredIdempotencyKeyHeader(
      request,
      requestId,
    );
    if (!idempotencyResult.ok) return idempotencyResult.response;

    const bodyResult = await parseAndValidateBody(
      request,
      runAnalysisPayloadSchema,
      requestId,
    );
    if (!bodyResult.ok) return bodyResult.response;

    const auth = await requireAuthenticatedUser(requestId);
    if (!auth.ok) return auth.response;

    const executionResult =
      await analysisOrchestrationService.executeAnalysis(
        createServiceContext(auth, requestId),
        {
          idempotencyKey: idempotencyResult.idempotencyKey,
          payload: bodyResult.data,
        },
      );

    return apiSuccess(
      executionResult.data,
      executionResult.status,
      requestId,
      {
        replayed: executionResult.replayed,
      },
    );
  } catch (error) {
    return handleRouteError(error, requestId);
  }
}
