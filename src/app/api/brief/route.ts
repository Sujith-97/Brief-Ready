import { z } from "zod";
import {
  handleRouteError,
  parseAndValidateBody,
  parseRequiredProjectIdQuery,
  resolveRequestId,
} from "@/lib/api/handler";
import { apiSuccess, apiValidationError } from "@/lib/api/response";
import { requireAuthenticatedUser } from "@/lib/auth/session";
import {
  generateBriefInputSchema,
  paginationQuerySchema,
  updateBriefMetadataInputSchema,
  updateBriefSectionInputSchema,
  uuidSchema,
} from "@/lib/validation";
import { briefService } from "@/services";

const briefGetQuerySchema = paginationQuerySchema.extend({
  version: z.coerce.number().int().min(1).optional(),
  briefId: uuidSchema.optional(),
});

const briefPatchSchema = z.union([
  updateBriefMetadataInputSchema.and(
    z.object({
      action: z.literal("update_brief"),
    }),
  ),
  updateBriefSectionInputSchema.extend({
    action: z.literal("update_section").optional(),
  }),
]);

export async function GET(request: Request) {
  const requestId = resolveRequestId(request);

  try {
    const queryResult = parseRequiredProjectIdQuery(request, requestId);
    if (!queryResult.ok) return queryResult.response;

    const url = new URL(request.url);
    const pageResult = briefGetQuerySchema.safeParse({
      version: url.searchParams.get("version") ?? undefined,
      briefId: url.searchParams.get("briefId") ?? undefined,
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

    const { page, limit, version, briefId } = pageResult.data;
    const requestedBriefPromise = briefId
      ? briefService.getBriefById(
          { userId: auth.user.id },
          queryResult.projectId,
          briefId,
        )
      : version !== undefined
        ? briefService.getBriefByVersion(
            { userId: auth.user.id },
            queryResult.projectId,
            version,
          )
        : briefService.getLatestBrief(
            { userId: auth.user.id },
            queryResult.projectId,
          );

    const [brief, versionsPage] = await Promise.all([
      requestedBriefPromise,
      briefService.listBriefVersions(
        { userId: auth.user.id },
        queryResult.projectId,
        { page, limit },
      ),
    ]);

    return apiSuccess(
      {
        brief,
        versions: versionsPage.items,
        pagination: versionsPage.pagination,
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
      generateBriefInputSchema,
      requestId,
    );
    if (!bodyResult.ok) return bodyResult.response;

    const auth = await requireAuthenticatedUser(requestId);
    if (!auth.ok) return auth.response;

    const brief = await briefService.generateBrief(
      { userId: auth.user.id },
      bodyResult.data.projectId,
      {
        title: bodyResult.data.title,
        includeUnresolvedBlockers: bodyResult.data.includeUnresolvedBlockers,
      },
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
      briefPatchSchema,
      requestId,
    );
    if (!bodyResult.ok) return bodyResult.response;

    const auth = await requireAuthenticatedUser(requestId);
    if (!auth.ok) return auth.response;

    if (bodyResult.data.action === "update_brief") {
      const brief = await briefService.updateBrief(
        { userId: auth.user.id },
        bodyResult.data,
      );
      return apiSuccess({ brief }, 200, requestId);
    }

    const brief = await briefService.updateSection(
      { userId: auth.user.id },
      bodyResult.data,
    );
    return apiSuccess({ brief }, 200, requestId);
  } catch (error) {
    return handleRouteError(error, requestId);
  }
}
