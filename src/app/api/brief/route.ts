import {
  handleRouteError,
  parseAndValidateBody,
  parseRequiredProjectIdQuery,
} from "@/lib/api/handler";
import { apiSuccess } from "@/lib/api/response";
import { requireAuthenticatedUser } from "@/lib/auth/session";
import {
  generateBriefInputSchema,
  updateBriefSectionInputSchema,
} from "@/lib/validation";
import { briefService } from "@/services";

export async function GET(request: Request) {
  try {
    const queryResult = parseRequiredProjectIdQuery(request);
    if (!queryResult.ok) return queryResult.response;

    const auth = await requireAuthenticatedUser();
    if (!auth.ok) return auth.response;

    const brief = await briefService.getLatestBrief(
      { userId: auth.user.id },
      queryResult.projectId,
    );
    return apiSuccess({ brief });
  } catch (error) {
    return handleRouteError(error);
  }
}

export async function POST(request: Request) {
  try {
    const bodyResult = await parseAndValidateBody(
      request,
      generateBriefInputSchema,
    );
    if (!bodyResult.ok) return bodyResult.response;

    const auth = await requireAuthenticatedUser();
    if (!auth.ok) return auth.response;

    const brief = await briefService.generateBrief(
      { userId: auth.user.id },
      bodyResult.data.projectId,
      bodyResult.data.title,
    );
    return apiSuccess({ brief }, 201);
  } catch (error) {
    return handleRouteError(error);
  }
}

export async function PATCH(request: Request) {
  try {
    const bodyResult = await parseAndValidateBody(
      request,
      updateBriefSectionInputSchema,
    );
    if (!bodyResult.ok) return bodyResult.response;

    const auth = await requireAuthenticatedUser();
    if (!auth.ok) return auth.response;

    const brief = await briefService.updateSection(
      { userId: auth.user.id },
      bodyResult.data,
    );
    return apiSuccess({ brief });
  } catch (error) {
    return handleRouteError(error);
  }
}
