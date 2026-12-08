import { z } from "zod";
import {
  CLARIFICATION_REVIEW_STATUSES,
  CLARIFICATION_STATUSES,
  MISSING_INFO_STATUSES,
} from "@/types";
import { nonEmptyStringSchema, uuidSchema } from "./common";

export const clarificationStatusSchema = z.enum(CLARIFICATION_STATUSES);
export const clarificationReviewStatusSchema = z.enum(
  CLARIFICATION_REVIEW_STATUSES,
);

const createClarificationQuestionFields = {
  projectId: uuidSchema,
  missingInfoId: uuidSchema.nullable().optional(),
  requirementId: uuidSchema.nullable().optional(),
  associatedRequirementIds: z.array(uuidSchema).max(25).optional(),
  question: nonEmptyStringSchema.max(1000),
  context: z.string().trim().max(2000).default(""),
  recipientRole: z.string().trim().max(120).nullable().optional(),
};

export const createClarificationQuestionInputSchema = z
  .object(createClarificationQuestionFields)
  .strict();

const submitClarificationResponseFields = {
  questionId: uuidSchema,
  responderName: z.string().trim().max(120).nullable().optional(),
  responseText: nonEmptyStringSchema.max(5000),
};

export const submitClarificationResponseInputSchema = z
  .object(submitClarificationResponseFields)
  .strict();

export const reviewDecisionStatusSchema = z.enum([
  "approved",
  "rejected",
  "needs_followup",
]);

export const reviewClarificationResponseInputSchema = z
  .object({
    responseId: uuidSchema,
    reviewStatus: reviewDecisionStatusSchema,
    reviewNotes: z.string().trim().max(2000).nullable().optional(),
    /**
     * Explicit list of requirement IDs to receive `"clarification"` source evidence
     * when the developer approves this response. Distinct from question-level
     * `requirementId` / `associatedRequirementIds`. Never auto-approves requirements.
     */
    evidenceTargetRequirementIds: z.array(uuidSchema).max(25).optional(),
  })
  .superRefine((value, ctx) => {
    const targets = value.evidenceTargetRequirementIds ?? [];

    if (value.reviewStatus !== "approved" && targets.length > 0) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["evidenceTargetRequirementIds"],
        message:
          'Clarification evidence target requirements may only be selected when reviewStatus is "approved".',
      });
    }

    const seen = new Set<string>();
    targets.forEach((reqId, index) => {
      if (seen.has(reqId)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["evidenceTargetRequirementIds", index],
          message: `Duplicate target requirement ID "${reqId}".`,
        });
      } else {
        seen.add(reqId);
      }
    });
  });

export type CreateClarificationQuestionInput = z.infer<
  typeof createClarificationQuestionInputSchema
>;
export type SubmitClarificationResponseInput = z.infer<
  typeof submitClarificationResponseInputSchema
>;
export type ReviewClarificationResponseInput = z.infer<
  typeof reviewClarificationResponseInputSchema
>;

export const clarificationQuestionEditableStatusSchema = z.enum([
  "draft",
  "sent",
]);

const updateClarificationQuestionFields = {
  questionId: uuidSchema,
  question: nonEmptyStringSchema.max(1000).optional(),
  context: z.string().trim().max(2000).optional(),
  recipientRole: z.string().trim().max(120).nullable().optional(),
  associatedRequirementIds: z.array(uuidSchema).max(25).optional(),
  status: clarificationQuestionEditableStatusSchema.optional(),
};

function addUniqueUuidListIssue(
  ids: readonly string[] | undefined,
  field: string,
  label: string,
  ctx: z.RefinementCtx,
): void {
  if (!ids || ids.length === 0) return;
  if (new Set(ids).size !== ids.length) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: [field],
      message: `${label} cannot contain duplicate requirement IDs.`,
    });
  }
}

function validateUpdateClarificationQuestionFields(
  value: {
    question?: string;
    context?: string;
    recipientRole?: string | null;
    associatedRequirementIds?: string[];
    status?: "draft" | "sent";
  },
  ctx: z.RefinementCtx,
): void {
  if (
    value.question === undefined &&
    value.context === undefined &&
    value.recipientRole === undefined &&
    value.associatedRequirementIds === undefined &&
    value.status === undefined
  ) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: ["question"],
      message:
        "Provide at least one updated clarification field (question, context, recipientRole, associatedRequirementIds, or status).",
    });
  }

  addUniqueUuidListIssue(
    value.associatedRequirementIds,
    "associatedRequirementIds",
    "associatedRequirementIds",
    ctx,
  );
}

export const updateClarificationQuestionInputSchema = z
  .object(updateClarificationQuestionFields)
  .strict()
  .superRefine((value, ctx) => {
    validateUpdateClarificationQuestionFields(value, ctx);
  });

export type UpdateClarificationQuestionInput = z.infer<
  typeof updateClarificationQuestionInputSchema
>;

const updateMissingInformationFields = {
  missingInfoId: uuidSchema,
  status: z.enum(MISSING_INFO_STATUSES).optional(),
  resolutionNote: z.string().trim().max(1000).nullable().optional(),
};

function validateUpdateMissingInformationFields(
  value: {
    status?: (typeof MISSING_INFO_STATUSES)[number];
    resolutionNote?: string | null;
  },
  ctx: z.RefinementCtx,
): void {
  if (value.status === undefined && value.resolutionNote === undefined) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: ["status"],
      message:
        "Provide at least one missing-decision update field (status or resolutionNote).",
    });
  }
}

export const updateMissingInformationInputSchema = z
  .object(updateMissingInformationFields)
  .strict()
  .superRefine((value, ctx) => {
    validateUpdateMissingInformationFields(value, ctx);
  });

export type UpdateMissingInformationInput = z.infer<
  typeof updateMissingInformationInputSchema
>;

const reviewClarificationResponseActionFields = {
  action: z.literal("review_response"),
  responseId: uuidSchema,
  reviewStatus: reviewDecisionStatusSchema,
  reviewNotes: z.string().trim().max(2000).nullable().optional(),
  evidenceTargetRequirementIds: z.array(uuidSchema).max(25).optional(),
};

export const clarificationPatchActionSchema = z
  .preprocess(
    (value) => {
      if (
        value &&
        typeof value === "object" &&
        !Array.isArray(value) &&
        !("action" in value)
      ) {
        return { ...(value as Record<string, unknown>), action: "review_response" };
      }
      return value;
    },
    z.discriminatedUnion("action", [
      z.object(reviewClarificationResponseActionFields).strict(),
      z
        .object({
          action: z.literal("update_question"),
          ...updateClarificationQuestionFields,
        })
        .strict(),
      z
        .object({
          action: z.literal("update_missing_info"),
          ...updateMissingInformationFields,
        })
        .strict(),
    ]),
  )
  .superRefine((value, ctx) => {
    if (value.action === "review_response") {
      if (
        value.reviewStatus !== "approved" &&
        (value.evidenceTargetRequirementIds?.length ?? 0) > 0
      ) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["evidenceTargetRequirementIds"],
          message:
            "Evidence target requirements can only be attached when reviewStatus is 'approved'.",
        });
      }
      addUniqueUuidListIssue(
        value.evidenceTargetRequirementIds,
        "evidenceTargetRequirementIds",
        "evidenceTargetRequirementIds",
        ctx,
      );
      return;
    }

    if (value.action === "update_question") {
      validateUpdateClarificationQuestionFields(value, ctx);
      return;
    }

    validateUpdateMissingInformationFields(value, ctx);
  });

export type ClarificationPatchActionInput = z.infer<
  typeof clarificationPatchActionSchema
>;

export const clarificationPostActionSchema = z.discriminatedUnion("action", [
  z
    .object({
      action: z.literal("create_question"),
      ...createClarificationQuestionFields,
    })
    .strict(),
  z
    .object({
      action: z.literal("submit_response"),
      ...submitClarificationResponseFields,
    })
    .strict(),
]);

export type ClarificationPostActionInput = z.infer<
  typeof clarificationPostActionSchema
>;
