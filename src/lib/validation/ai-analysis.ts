import { z } from "zod";
import { ANALYSIS_RUN_STATUSES, REANALYSIS_MODES } from "@/types";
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
import { createNormalizedSourceTextSchema } from "./source-normalization";

export const MAX_ANALYSIS_SOURCES = 10;
export const MIN_SOURCE_TEXT_LENGTH = 20;
export const MAX_SOURCE_TEXT_LENGTH = 50_000;
export const MAX_AGGREGATE_SOURCE_TEXT_LENGTH = 180_000;

export const analysisRunStatusSchema = z.enum(ANALYSIS_RUN_STATUSES);
export const reanalysisModeSchema = z.enum(REANALYSIS_MODES);

const analysisNormalizedSourceTextSchema = createNormalizedSourceTextSchema({
  minLength: MIN_SOURCE_TEXT_LENGTH,
  maxLength: MAX_SOURCE_TEXT_LENGTH,
  minMessage: "Provide at least 20 characters of brief material.",
});

export const analysisSourceInputSchema = z.object({
  sourceTempKey: nonEmptyStringSchema.max(60),
  sourceType: sourceTypeSchema.default("document"),
  sourceLabel: nonEmptyStringSchema.max(140),
  sourceText: analysisNormalizedSourceTextSchema,
});

export const runAnalysisRequestSchema = z.object({
  projectId: uuidSchema,
  sourceText: analysisNormalizedSourceTextSchema,
  sourceLabel: nonEmptyStringSchema.max(140).default("Client Input"),
  sourceType: sourceTypeSchema.default("document"),
  reanalysisMode: reanalysisModeSchema.default("append"),
});

export const multiSourceAnalysisRequestSchema = z
  .object({
    projectId: uuidSchema,
    sources: z
      .array(analysisSourceInputSchema)
      .min(1, "Provide at least one analysis source.")
      .max(
        MAX_ANALYSIS_SOURCES,
        `At most ${MAX_ANALYSIS_SOURCES} sources may be submitted per analysis run.`,
      ),
    reanalysisMode: reanalysisModeSchema.default("append"),
  })
  .strict()
  .superRefine((value, ctx) => {
    let aggregateLength = 0;
    const seenTempKeys = new Set<string>();
    const seenTypeLabels = new Set<string>();

    value.sources.forEach((source, index) => {
      aggregateLength += source.sourceText.length;

      const normalizedKey = source.sourceTempKey.trim();
      if (seenTempKeys.has(normalizedKey)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["sources", index, "sourceTempKey"],
          message: `Duplicate sourceTempKey "${normalizedKey}". Each source must have a unique sourceTempKey.`,
        });
      } else {
        seenTempKeys.add(normalizedKey);
      }

      const normalizedLabelKey = `${source.sourceType}::${source.sourceLabel.trim().toLowerCase()}`;
      if (seenTypeLabels.has(normalizedLabelKey)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["sources", index, "sourceLabel"],
          message: `Duplicate sourceLabel "${source.sourceLabel}" for sourceType "${source.sourceType}".`,
        });
      } else {
        seenTypeLabels.add(normalizedLabelKey);
      }
    });

    if (aggregateLength > MAX_AGGREGATE_SOURCE_TEXT_LENGTH) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["sources"],
        message: `Aggregate source character count (${aggregateLength}) exceeds the ${MAX_AGGREGATE_SOURCE_TEXT_LENGTH} character limit.`,
      });
    }
  });

export const selectedSourcesAnalysisRequestSchema = z
  .object({
    projectId: uuidSchema,
    sourceIds: z
      .array(uuidSchema)
      .min(1, "Select at least one project source.")
      .max(
        MAX_ANALYSIS_SOURCES,
        `At most ${MAX_ANALYSIS_SOURCES} sources may be submitted per analysis run.`,
      ),
    reanalysisMode: reanalysisModeSchema.default("append"),
  })
  .strict()
  .superRefine((value, ctx) => {
    const seenIds = new Set<string>();
    value.sourceIds.forEach((sourceId, index) => {
      if (seenIds.has(sourceId)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["sourceIds", index],
          message: `Duplicate sourceId "${sourceId}". Each selected source may appear only once.`,
        });
      } else {
        seenIds.add(sourceId);
      }
    });
  });

export const runAnalysisPayloadSchema = z.union([
  runAnalysisRequestSchema.strict(),
  multiSourceAnalysisRequestSchema,
  selectedSourcesAnalysisRequestSchema,
]);

export const aiSourceEvidenceSchema = z.object({
  sourceType: sourceTypeSchema,
  sourceLabel: nonEmptyStringSchema.max(160),
  excerpt: nonEmptyStringSchema.max(2000),
  locationHint: z.string().trim().max(160).nullable(),
  confidenceNote: z.string().trim().max(500).nullable(),
  sourceTempKey: nonEmptyStringSchema.max(60).optional(),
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
  evidence: z
    .array(aiSourceEvidenceSchema)
    .min(1, "AI-unclear requirements must cite at least one source excerpt."),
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

export type AnalysisSourceInput = z.infer<typeof analysisSourceInputSchema>;
export type RunAnalysisRequest = z.infer<typeof runAnalysisRequestSchema>;
export type MultiSourceAnalysisRequest = z.infer<
  typeof multiSourceAnalysisRequestSchema
>;
export type SelectedSourcesAnalysisRequest = z.infer<
  typeof selectedSourcesAnalysisRequestSchema
>;
export type RunAnalysisPayload = z.infer<typeof runAnalysisPayloadSchema>;
