import { z } from "zod";
import { READINESS_REASON_SEVERITIES, READINESS_STATUSES } from "@/types";
import { nonEmptyStringSchema, uuidSchema } from "./common";

export const readinessStatusSchema = z.enum(READINESS_STATUSES);
export const readinessReasonSeveritySchema = z.enum(
  READINESS_REASON_SEVERITIES,
);

export const readinessDimensionKeySchema = z.enum([
  "requirement_approval",
  "missing_information",
  "clarification_review",
  "checklist_coverage",
  "project_brief",
]);

export const readinessWorkspaceTabSchema = z.enum([
  "overview",
  "requirements",
  "clarifications",
  "brief",
  "checklist",
  "readiness",
]);

export const readinessReasonSchema = z.object({
  code: nonEmptyStringSchema,
  severity: readinessReasonSeveritySchema,
  title: nonEmptyStringSchema,
  detail: nonEmptyStringSchema,
  affectedCount: z.number().int().min(0).optional(),
  dimension: readinessDimensionKeySchema.optional(),
  targetTab: readinessWorkspaceTabSchema.optional(),
  targetIds: z.array(uuidSchema).optional(),
});

export const readinessRequestSchema = z
  .object({
    projectId: uuidSchema,
  })
  .strict();

export const readinessMetricsSchema = z.object({
  totalRequirements: z.number().int().min(0),
  confirmedRequirements: z.number().int().min(0),
  unclearRequirements: z.number().int().min(0),
  approvedRequirements: z.number().int().min(0),
  openMissingInfoCount: z.number().int().min(0),
  pendingClarificationReviewCount: z.number().int().min(0),
  checklistTaskCount: z.number().int().min(0),
  rejectedRequirements: z.number().int().min(0).optional(),
  supersededRequirements: z.number().int().min(0).optional(),
});

export const readinessAssessmentSchema = z.object({
  projectId: uuidSchema,
  score: z.number().min(0).max(100),
  status: readinessStatusSchema,
  isBriefReady: z.boolean(),
  metrics: readinessMetricsSchema,
  reasons: z.array(readinessReasonSchema).min(1),
  assessedAt: z.string(),
});
