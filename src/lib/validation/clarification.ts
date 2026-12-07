import { z } from "zod";
import {
  CLARIFICATION_REVIEW_STATUSES,
  CLARIFICATION_STATUSES,
} from "@/types";
import { nonEmptyStringSchema, uuidSchema } from "./common";

export const clarificationStatusSchema = z.enum(CLARIFICATION_STATUSES);
export const clarificationReviewStatusSchema = z.enum(
  CLARIFICATION_REVIEW_STATUSES,
);

export const createClarificationQuestionInputSchema = z.object({
  projectId: uuidSchema,
  missingInfoId: uuidSchema.nullable().optional(),
  requirementId: uuidSchema.nullable().optional(),
  associatedRequirementIds: z.array(uuidSchema).max(25).optional(),
  question: nonEmptyStringSchema.max(1000),
  context: z.string().trim().max(2000).default(""),
  recipientRole: z.string().trim().max(120).nullable().optional(),
});

export const submitClarificationResponseInputSchema = z.object({
  questionId: uuidSchema,
  responderName: z.string().trim().max(120).nullable().optional(),
  responseText: nonEmptyStringSchema.max(5000),
});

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
