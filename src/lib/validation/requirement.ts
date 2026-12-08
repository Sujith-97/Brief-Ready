import { z } from "zod";
import {
  DEVELOPER_APPROVAL_STATUSES,
  DEVELOPER_REVIEW_DECISION_STATUSES,
  IMPORTANCE_BANDS,
  MISSING_INFO_SEVERITIES,
  MISSING_INFO_STATUSES,
  REQUIREMENT_CATEGORIES,
  REQUIREMENT_CLASSIFICATIONS,
  REQUIREMENT_CONFLICT_KINDS,
} from "@/types";
import {
  importanceFactorScoresSchema,
  nonEmptyStringSchema,
  sourceEvidenceSchema,
  uuidSchema,
} from "./common";

export const requirementClassificationSchema = z.enum(
  REQUIREMENT_CLASSIFICATIONS,
);
export const requirementCategorySchema = z.enum(REQUIREMENT_CATEGORIES);
export const developerApprovalStatusSchema = z.enum(
  DEVELOPER_APPROVAL_STATUSES,
);
export const developerReviewDecisionStatusSchema = z.enum(
  DEVELOPER_REVIEW_DECISION_STATUSES,
);
export const requirementConflictKindSchema = z.enum(
  REQUIREMENT_CONFLICT_KINDS,
);
export const importanceBandSchema = z.enum(IMPORTANCE_BANDS);
export const missingInfoSeveritySchema = z.enum(MISSING_INFO_SEVERITIES);
export const missingInfoStatusSchema = z.enum(MISSING_INFO_STATUSES);

export const requirementApprovalActionSchema = z
  .object({
    requirementId: uuidSchema,
    approvalStatus: developerReviewDecisionStatusSchema,
    reviewerNotes: z.string().trim().max(2000).nullable().optional(),
    clearNotes: z.boolean().optional(),
  })
  .strict();

export const reviewRequirementActionInputSchema =
  requirementApprovalActionSchema.extend({
    action: z.literal("review").optional(),
  });

export const updateRequirementDetailsInputSchema = z
  .object({
    action: z.literal("edit_details"),
    requirementId: uuidSchema,
    title: nonEmptyStringSchema.max(200).optional(),
    description: nonEmptyStringSchema.max(4000).optional(),
    category: requirementCategorySchema.optional(),
    classification: requirementClassificationSchema.optional(),
  })
  .strict()
  .refine(
    (value) =>
      value.title !== undefined ||
      value.description !== undefined ||
      value.category !== undefined ||
      value.classification !== undefined,
    {
      message:
        "Provide at least one updated requirement field (title or description).",
    },
  );

export const requirementPatchActionSchema = z.preprocess(
  (value) => {
    if (
      value &&
      typeof value === "object" &&
      !Array.isArray(value) &&
      !("action" in value)
    ) {
      return { ...(value as Record<string, unknown>), action: "review" };
    }
    return value;
  },
  z.discriminatedUnion("action", [
    requirementApprovalActionSchema.extend({
      action: z.literal("review"),
    }),
    z.object({
      action: z.literal("edit_details"),
      requirementId: uuidSchema,
      title: nonEmptyStringSchema.max(200).optional(),
      description: nonEmptyStringSchema.max(4000).optional(),
      category: requirementCategorySchema.optional(),
      classification: requirementClassificationSchema.optional(),
    }).strict(),
  ]),
).superRefine((value, ctx) => {
  if (
    value.action === "edit_details" &&
    value.title === undefined &&
    value.description === undefined &&
    value.category === undefined &&
    value.classification === undefined
  ) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: ["title"],
      message:
        "Provide at least one updated requirement field (title or description).",
    });
  }
});

export const createRequirementInputSchema = z.object({
  projectId: uuidSchema,
  code: nonEmptyStringSchema.max(40),
  title: nonEmptyStringSchema.max(200),
  description: nonEmptyStringSchema.max(4000),
  category: requirementCategorySchema,
  classification: requirementClassificationSchema,
  importanceFactors: importanceFactorScoresSchema,
  importanceRationale: z.string().trim().max(1000).nullable().optional(),
  evidence: z.array(sourceEvidenceSchema).default([]),
});

export const requirementSchema = z.object({
  id: uuidSchema,
  projectId: uuidSchema,
  code: nonEmptyStringSchema,
  title: nonEmptyStringSchema,
  description: nonEmptyStringSchema,
  category: requirementCategorySchema,
  classification: requirementClassificationSchema,
  approvalStatus: developerApprovalStatusSchema,
  importance: z.object({
    factors: importanceFactorScoresSchema,
    weightedScore: z.number().min(0).max(100),
    priorityBand: importanceBandSchema,
    rationale: z.string().nullable(),
    factorRationales: z
      .object({
        scopeImpact: z.string().max(400).optional(),
        timeCostImpact: z.string().max(400).optional(),
        dependencyImpact: z.string().max(400).optional(),
        urgency: z.string().max(400).optional(),
      })
      .nullable()
      .optional(),
  }),
  evidence: z.array(sourceEvidenceSchema),
  clarificationIds: z.array(uuidSchema),
  reviewerNotes: z.string().nullable(),
  approvedBy: z.string().nullable(),
  approvedAt: z.string().nullable(),
  analysisRunId: uuidSchema.nullable().optional(),
  ambiguityNotes: z.string().nullable().optional(),
  supersededByRunId: uuidSchema.nullable().optional(),
  supersededAt: z.string().nullable().optional(),
  conflictsWithRequirementId: uuidSchema.nullable().optional(),
  conflictKind: requirementConflictKindSchema.nullable().optional(),
  conflictNote: z.string().nullable().optional(),
  createdAt: z.string(),
  updatedAt: z.string(),
});

export const missingInformationSchema = z.object({
  id: uuidSchema,
  projectId: uuidSchema,
  title: nonEmptyStringSchema.max(200),
  description: nonEmptyStringSchema.max(2000),
  impactSummary: nonEmptyStringSchema.max(1000),
  severity: missingInfoSeveritySchema,
  status: missingInfoStatusSchema,
  relatedRequirementIds: z.array(uuidSchema),
  clarificationQuestionId: uuidSchema.nullable(),
  analysisRunId: uuidSchema.nullable().optional(),
  suggestedQuestion: z.string().nullable().optional(),
  resolutionNote: z.string().nullable().optional(),
  resolvedAt: z.string().nullable().optional(),
  createdAt: z.string(),
  updatedAt: z.string(),
});

export type RequirementApprovalActionInput = z.infer<
  typeof requirementApprovalActionSchema
>;
export type UpdateRequirementDetailsInput = z.infer<
  typeof updateRequirementDetailsInputSchema
>;
export type RequirementPatchActionInput = z.infer<
  typeof requirementPatchActionSchema
>;
export type CreateRequirementInput = z.infer<
  typeof createRequirementInputSchema
>;
