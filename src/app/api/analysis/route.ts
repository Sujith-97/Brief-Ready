import {
  handleRouteError,
  parseAndValidateBody,
  parseRequiredIdempotencyKeyHeader,
  resolveRequestId,
} from "@/lib/api/handler";
import { apiSuccess } from "@/lib/api/response";
import { requireAuthenticatedUser } from "@/lib/auth/session";
import { runAnalysisPayloadSchema } from "@/lib/validation";
import { requirementExtractionService } from "@/services";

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

    const payload = bodyResult.data;
    const primarySource =
      "sources" in payload
        ? payload.sources[0]!
        : {
            sourceLabel: payload.sourceLabel,
            sourceType: payload.sourceType,
            sourceText: payload.sourceText,
          };

    const analysis = await requirementExtractionService.extract({
      projectId: payload.projectId,
      projectName: "Project Analysis",
      sourceLabel: primarySource.sourceLabel,
      sourceType: primarySource.sourceType,
      sourceText: primarySource.sourceText,
    });

    return apiSuccess(
      {
        analysis,
        triggeredBy: auth.user.id,
        idempotencyKey: idempotencyResult.idempotencyKey,
        reanalysisMode: payload.reanalysisMode,
      },
      200,
      requestId,
    );
  } catch (error) {
    return handleRouteError(error, requestId);
  }
}
