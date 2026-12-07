import {
  handleRouteError,
  parseAndValidateBody,
  parseRequiredIdempotencyKeyHeader,
  resolveRequestId,
} from "@/lib/api/handler";
import { apiSuccess } from "@/lib/api/response";
import { requireAuthenticatedUser } from "@/lib/auth/session";
import { runAnalysisPayloadSchema } from "@/lib/validation";
import { analysisRunService, createServiceContext } from "@/services";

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

    const claimResult = await analysisRunService.claimRun(
      createServiceContext(auth, requestId),
      {
        idempotencyKey: idempotencyResult.idempotencyKey,
        payload: bodyResult.data,
      },
    );

    const responseData = analysisRunService.toPublicRunResponse(claimResult);
    const status = claimResult.replayed ? 200 : 201;

    return apiSuccess(responseData, status, requestId, {
      replayed: claimResult.replayed,
    });
  } catch (error) {
    return handleRouteError(error, requestId);
  }
}
