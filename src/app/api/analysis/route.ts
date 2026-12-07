import { handleRouteError, parseAndValidateBody } from "@/lib/api/handler";
import { apiNotFound, apiSuccess } from "@/lib/api/response";
import { requireAuthenticatedUser } from "@/lib/auth/session";
import { runAnalysisRequestSchema } from "@/lib/validation";
import { projectService, requirementExtractionService } from "@/services";

export async function POST(request: Request) {
  try {
    const bodyResult = await parseAndValidateBody(
      request,
      runAnalysisRequestSchema,
    );
    if (!bodyResult.ok) return bodyResult.response;

    const auth = await requireAuthenticatedUser();
    if (!auth.ok) return auth.response;

    const project = await projectService.getProjectById(
      { userId: auth.user.id },
      bodyResult.data.projectId,
    );
    if (!project) {
      return apiNotFound("Project not found.");
    }

    const analysis = await requirementExtractionService.extract({
      projectId: project.id,
      projectName: project.name,
      sourceLabel: bodyResult.data.sourceLabel,
      sourceType: bodyResult.data.sourceType,
      sourceText: bodyResult.data.sourceText,
    });

    return apiSuccess({ analysis, triggeredBy: auth.user.id });
  } catch (error) {
    return handleRouteError(error);
  }
}
