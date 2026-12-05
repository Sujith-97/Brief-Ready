import { z } from "zod";
import {
  importanceFactorScoresSchema,
  nonEmptyStringSchema,
  sourceTypeSchema,
  uuidSchema,
} from "./common";
import {
  missingInfoSeveritySchema,
  requirementCategorySchema,
  requirementClassificationSchema,
} from "./requirement";

export const runAnalysisRequestSchema = z.object({
  projectId: uuidSchema,
  sourceText: z
    .string()
    .trim()
    .min(20, "Provide at least 20 characters of brief material.")
    .max(50000),
  sourceLabel: nonEmptyStringSchema.max(140).default("Client Input"),
  sourceType: sourceTypeSchema.default("document"),
});

export const aiSourceEvidenceSchema = z.object({
  sourceType: sourceTypeSchema,
  sourceLabel: nonEmptyStringSchema.max(160),
  excerpt: nonEmptyStringSchema.max(2000),
  locationHint: z.string().trim().max(160).nullable(),
  confidenceNote: z.string().trim().max(500).nullable(),
});

const baseAiRequirementSchema = z.object({
  tempKey: nonEmptyStringSchema.max(60),
  title: nonEmptyStringSchema.max(200),
  description: nonEmptyStringSchema.max(4000),
  category: requirementCategorySchema,
  classification: requirementClassificationSchema,
  importanceFactors: importanceFactorScoresSchema,
  factorRationales: z
    .object({
      scopeImpact: z.string().max(400).optional(),
      timeCostImpact: z.string().max(400).optional(),
      dependencyImpact: z.string().max(400).optional(),
      urgency: z.string().max(400).optional(),
    })
    .optional(),
  evidence: z.array(aiSourceEvidenceSchema),
  ambiguityNotes: z.string().trim().max(1000).nullable(),
});

export const aiConfirmedRequirementSchema = baseAiRequirementSchema.extend({
  classification: z.literal("confirmed"),
  evidence: z
    .array(aiSourceEvidenceSchema)
    .min(1, "AI-confirmed requirements must cite at least one source excerpt."),
});

export const aiUnclearRequirementSchema = baseAiRequirementSchema.extend({
  classification: z.literal("unclear"),
});

export const aiMissingDecisionSchema = z.object({
  tempKey: nonEmptyStringSchema.max(60),
  title: nonEmptyStringSchema.max(200),
  description: nonEmptyStringSchema.max(2000),
  impactSummary: nonEmptyStringSchema.max(1000),
  severity: missingInfoSeveritySchema,
  relatedRequirementTempKeys: z.array(nonEmptyStringSchema.max(60)).default([]),
  suggestedQuestion: nonEmptyStringSchema.max(1000),
});

export const aiClarificationQuestionSchema = z.object({
  tempKey: nonEmptyStringSchema.max(60),
  question: nonEmptyStringSchema.max(1000),
  context: nonEmptyStringSchema.max(2000),
  recipientRole: z.string().trim().max(120).nullable(),
  targetMissingDecisionTempKey: z.string().trim().max(60).nullable(),
  targetRequirementTempKey: z.string().trim().max(60).nullable(),
});

/**
 * Canonical Zod contract for Gemini structured analysis output.
 * Intentionally excludes weightedScore and approvalStatus so application logic
 * remains responsible for scoring math and developer sign-off.
 */
export const aiAnalysisStructuredOutputSchema = z.object({
  analysisSummary: nonEmptyStringSchema.max(3000),
  confirmedRequirements: z.array(aiConfirmedRequirementSchema),
  unclearRequirements: z.array(aiUnclearRequirementSchema),
  missingDecisions: z.array(aiMissingDecisionSchema),
  clarificationQuestions: z.array(aiClarificationQuestionSchema),
  modelMetadata: z
    .object({
      model: nonEmptyStringSchema,
      promptVersion: nonEmptyStringSchema,
    })
    .optional(),
});

export type RunAnalysisRequest = z.infer<typeof runAnalysisRequestSchema>;
