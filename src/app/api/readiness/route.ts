import {
  handleRouteError,
  parseAndValidateBody,
  parseRequiredProjectIdQuery,
} from "@/lib/api/handler";
import { apiSuccess } from "@/lib/api/response";
import { requireAuthenticatedUser } from "@/lib/auth/session";
import { readinessRequestSchema } from "@/lib/validation";
import { readinessService } from "@/services";

export async function GET(request: Request) {
  try {
    const queryResult = parseRequiredProjectIdQuery(request);
    if (!queryResult.ok) return queryResult.response;

    const auth = await requireAuthenticatedUser();
    if (!auth.ok) return auth.response;

    const assessment = await readinessService.assessProject(
      { userId: auth.user.id },
      queryResult.projectId,
    );
    return apiSuccess({ assessment });
  } catch (error) {
    return handleRouteError(error);
  }
}

export async function POST(request: Request) {
  try {
    const bodyResult = await parseAndValidateBody(
      request,
      readinessRequestSchema,
    );
    if (!bodyResult.ok) return bodyResult.response;

    const auth = await requireAuthenticatedUser();
    if (!auth.ok) return auth.response;

    const assessment = await readinessService.assessProject(
      { userId: auth.user.id },
      bodyResult.data.projectId,
    );
    return apiSuccess({ assessment });
  } catch (error) {
    return handleRouteError(error);
  }
}
