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

export const reviewClarificationResponseInputSchema = z.object({
  responseId: uuidSchema,
  reviewStatus: reviewDecisionStatusSchema,
  reviewNotes: z.string().trim().max(2000).nullable().optional(),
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
