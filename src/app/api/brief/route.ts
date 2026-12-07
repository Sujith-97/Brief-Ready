import {
  handleRouteError,
  parseAndValidateBody,
  parseRequiredProjectIdQuery,
  resolveRequestId,
} from "@/lib/api/handler";
import { apiSuccess } from "@/lib/api/response";
import { requireAuthenticatedUser } from "@/lib/auth/session";
import {
  generateBriefInputSchema,
  updateBriefSectionInputSchema,
} from "@/lib/validation";
import { briefService, createServiceContext } from "@/services";

export async function GET(request: Request) {
  const requestId = resolveRequestId(request);

  try {
    const queryResult = parseRequiredProjectIdQuery(request, requestId);
    if (!queryResult.ok) return queryResult.response;

    const auth = await requireAuthenticatedUser(requestId);
    if (!auth.ok) return auth.response;

    const brief = await briefService.getLatestBrief(
      createServiceContext(auth, requestId),
      queryResult.projectId,
    );
    return apiSuccess({ brief }, 200, requestId);
  } catch (error) {
    return handleRouteError(error, requestId);
  }
}

export async function POST(request: Request) {
  const requestId = resolveRequestId(request);

  try {
    const bodyResult = await parseAndValidateBody(
      request,
      generateBriefInputSchema,
      requestId,
    );
    if (!bodyResult.ok) return bodyResult.response;

    const auth = await requireAuthenticatedUser(requestId);
    if (!auth.ok) return auth.response;

    const brief = await briefService.generateBrief(
      createServiceContext(auth, requestId),
      bodyResult.data.projectId,
      bodyResult.data.title,
    );
    return apiSuccess({ brief }, 201, requestId);
  } catch (error) {
    return handleRouteError(error, requestId);
  }
}

export async function PATCH(request: Request) {
  const requestId = resolveRequestId(request);

  try {
    const bodyResult = await parseAndValidateBody(
      request,
      updateBriefSectionInputSchema,
      requestId,
    );
    if (!bodyResult.ok) return bodyResult.response;

    const auth = await requireAuthenticatedUser(requestId);
    if (!auth.ok) return auth.response;

    const brief = await briefService.updateSection(
      createServiceContext(auth, requestId),
      bodyResult.data,
    );
    return apiSuccess({ brief }, 200, requestId);
  } catch (error) {
    return handleRouteError(error, requestId);
  }
}
