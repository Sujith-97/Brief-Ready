import { handleRouteError, parseAndValidateBody } from "@/lib/api/handler";
import { apiSuccess } from "@/lib/api/response";
import { requireAuthenticatedUser } from "@/lib/auth/session";
import { runAnalysisRequestSchema } from "@/lib/validation";
import { requirementExtractionService } from "@/services";

export async function POST(request: Request) {
  try {
    const bodyResult = await parseAndValidateBody(
      request,
      runAnalysisRequestSchema,
    );
    if (!bodyResult.ok) return bodyResult.response;

    const auth = await requireAuthenticatedUser();
    if (!auth.ok) return auth.response;

    const analysis = await requirementExtractionService.extract({
      projectId: bodyResult.data.projectId,
      projectName: "Project Analysis",
      sourceLabel: bodyResult.data.sourceLabel,
      sourceType: bodyResult.data.sourceType,
      sourceText: bodyResult.data.sourceText,
    });

    return apiSuccess({ analysis, triggeredBy: auth.user.id });
  } catch (error) {
    return handleRouteError(error);
  }
}
