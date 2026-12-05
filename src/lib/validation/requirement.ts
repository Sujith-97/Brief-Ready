import { z } from "zod";
import {
  DEVELOPER_APPROVAL_STATUSES,
  IMPORTANCE_BANDS,
  MISSING_INFO_SEVERITIES,
  MISSING_INFO_STATUSES,
  REQUIREMENT_CATEGORIES,
  REQUIREMENT_CLASSIFICATIONS,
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
export const importanceBandSchema = z.enum(IMPORTANCE_BANDS);
export const missingInfoSeveritySchema = z.enum(MISSING_INFO_SEVERITIES);
export const missingInfoStatusSchema = z.enum(MISSING_INFO_STATUSES);

export const requirementApprovalActionSchema = z.object({
  requirementId: uuidSchema,
  approvalStatus: developerApprovalStatusSchema,
  reviewerNotes: z.string().trim().max(2000).nullable().optional(),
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
    weightedScore: z.number().min(0).max(10),
    priorityBand: importanceBandSchema,
    rationale: z.string().nullable(),
  }),
  evidence: z.array(sourceEvidenceSchema),
  clarificationIds: z.array(uuidSchema),
  reviewerNotes: z.string().nullable(),
  approvedBy: z.string().nullable(),
  approvedAt: z.string().nullable(),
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
  createdAt: z.string(),
  updatedAt: z.string(),
});

export type RequirementApprovalActionInput = z.infer<
  typeof requirementApprovalActionSchema
>;
export type CreateRequirementInput = z.infer<
  typeof createRequirementInputSchema
>;
