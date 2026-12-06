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
  addRequirementEvidenceInputSchema,
  developerApprovalStatusSchema,
  paginationQuerySchema,
  requirementApprovalActionSchema,
  requirementClassificationSchema,
  updateMissingInfoStatusInputSchema,
  updateRequirementDetailsInputSchema,
} from "@/lib/validation";
import { requirementService } from "@/services";

const requirementsQueryFilterSchema = paginationQuerySchema.extend({
  approvalStatus: developerApprovalStatusSchema.optional(),
  classification: requirementClassificationSchema.optional(),
});

const requirementsPatchSchema = z.union([
  updateRequirementDetailsInputSchema.extend({
    action: z.literal("update_details"),
  }),
  addRequirementEvidenceInputSchema.extend({
    action: z.literal("add_evidence"),
  }),
  updateMissingInfoStatusInputSchema.extend({
    action: z.literal("update_missing_info_status"),
  }),
  requirementApprovalActionSchema.extend({
    action: z.literal("update_approval").optional(),
  }),
]);

export async function GET(request: Request) {
  const requestId = resolveRequestId(request);

  try {
    const queryResult = parseRequiredProjectIdQuery(request, requestId);
    if (!queryResult.ok) return queryResult.response;

    const url = new URL(request.url);
    const filterResult = requirementsQueryFilterSchema.safeParse({
      approvalStatus: url.searchParams.get("approvalStatus") ?? undefined,
      classification: url.searchParams.get("classification") ?? undefined,
      page: url.searchParams.get("page") ?? undefined,
      limit: url.searchParams.get("limit") ?? undefined,
    });
    if (!filterResult.success) {
      return apiValidationError(
        filterResult.error,
        "Request validation failed.",
        requestId,
      );
    }

    const auth = await requireAuthenticatedUser(requestId);
    if (!auth.ok) return auth.response;

    const { approvalStatus, classification, page, limit } = filterResult.data;
    const [reqPage, missingPage] = await Promise.all([
      requirementService.listPageByProject(
        { userId: auth.user.id },
        queryResult.projectId,
        { approvalStatus, classification },
        { page, limit },
      ),
      requirementService.listMissingInfoPageByProject(
        { userId: auth.user.id },
        queryResult.projectId,
        undefined,
        { page, limit },
      ),
    ]);

    return apiSuccess(
      {
        requirements: reqPage.items,
        missingInformation: missingPage.items,
        pagination: {
          requirements: reqPage.pagination,
          missingInformation: missingPage.pagination,
        },
      },
      200,
      requestId,
    );
  } catch (error) {
    return handleRouteError(error, requestId);
  }
}

export async function PATCH(request: Request) {
  const requestId = resolveRequestId(request);

  try {
    const bodyResult = await parseAndValidateBody(
      request,
      requirementsPatchSchema,
      requestId,
    );
    if (!bodyResult.ok) return bodyResult.response;

    const auth = await requireAuthenticatedUser(requestId);
    if (!auth.ok) return auth.response;

    const payload = bodyResult.data;
    if (payload.action === "update_details") {
      const requirement = await requirementService.updateDetails(
        { userId: auth.user.id },
        payload,
      );
      return apiSuccess({ requirement }, 200, requestId);
    }

    if (payload.action === "add_evidence") {
      const evidence = await requirementService.addEvidence(
        { userId: auth.user.id },
        payload,
      );
      return apiSuccess({ evidence }, 200, requestId);
    }

    if (payload.action === "update_missing_info_status") {
      const missingInformation = await requirementService.updateMissingInfoStatus(
        { userId: auth.user.id },
        payload,
      );
      return apiSuccess({ missingInformation }, 200, requestId);
    }

    const requirement = await requirementService.updateApprovalStatus(
      { userId: auth.user.id },
      payload,
    );

    return apiSuccess({ requirement }, 200, requestId);
  } catch (error) {
    return handleRouteError(error, requestId);
  }
}
