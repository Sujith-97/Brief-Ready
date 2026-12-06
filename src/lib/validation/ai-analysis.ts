import { z } from "zod";
import {
  VERIFICATION_FINDING_KINDS,
  type AiAnalysisStructuredOutput,
  type AiExtractedRequirement,
  type GroundedAnalysisResult,
} from "@/types";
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

const verificationIssueSchema = z.object({
  relatedRequirementTempKey: z.string().trim().max(60).nullable(),
  severity: z.enum(["low", "medium", "high"]),
  summary: nonEmptyStringSchema.max(300),
  detail: nonEmptyStringSchema.max(2000),
});

export const aiMissedRequirementSchema = z.object({
  title: nonEmptyStringSchema.max(200),
  description: nonEmptyStringSchema.max(4000),
  category: requirementCategorySchema,
  suggestedClassification: requirementClassificationSchema,
  evidenceExcerpt: nonEmptyStringSchema.max(2000),
  reason: nonEmptyStringSchema.max(1000),
});

export const aiVerificationReportSchema = z.object({
  verificationSummary: nonEmptyStringSchema.max(3000),
  missedRequirements: z.array(aiMissedRequirementSchema),
  contradictions: z.array(verificationIssueSchema),
  unsupportedAssumptions: z.array(verificationIssueSchema),
  incorrectInterpretations: z.array(verificationIssueSchema),
  missingEvidence: z.array(verificationIssueSchema),
  importanceClassificationFlags: z.array(
    z.object({
      requirementTempKey: nonEmptyStringSchema.max(60),
      issue: nonEmptyStringSchema.max(1000),
      suggestedClassification: requirementClassificationSchema.optional(),
      suggestedAdjustmentNote: nonEmptyStringSchema.max(1000),
    }),
  ),
  modelMetadata: z
    .object({
      model: nonEmptyStringSchema,
      promptVersion: nonEmptyStringSchema,
    })
    .optional(),
});

export function normalizeTextForGrounding(text: string): string {
  return text
    .toLowerCase()
    .replace(/\s+/g, " ")
    .replace(/[“”"‘’']/g, "'")
    .trim();
}

export function isExcerptGroundedInSource(
  excerpt: string,
  sourceText: string,
): boolean {
  const normalizedExcerpt = normalizeTextForGrounding(excerpt);
  const normalizedSource = normalizeTextForGrounding(sourceText);

  if (normalizedExcerpt.length < 8 || normalizedSource.length === 0) {
    return false;
  }

  return normalizedSource.includes(normalizedExcerpt);
}

/**
 * Exact substring verification used when promoting Pass 2 missed requirements.
 * Trims only leading/trailing whitespace and requires an exact case-, whitespace-,
 * and quote-sensitive match of at least 8 characters against stored `sourceText`.
 */
export function isExactExcerptInSource(
  excerpt: string,
  sourceText: string | null | undefined,
): boolean {
  if (typeof sourceText !== "string" || sourceText.trim().length === 0) {
    return false;
  }

  const trimmedExcerpt = excerpt.trim();
  if (trimmedExcerpt.length < 8) {
    return false;
  }

  return sourceText.includes(trimmedExcerpt);
}

/**
 * Validates cross-entity tempKey integrity and verifies that AI-confirmed
 * requirements have at least one excerpt grounded in `sourceText`.
 * Unsupported "confirmed" items are downgraded to "unclear" rather than trusted.
 */
export function validateAndGroundAiAnalysis(
  output: AiAnalysisStructuredOutput,
  sourceText: string,
): GroundedAnalysisResult {
  const seenReqKeys = new Set<string>();
  const dedupedConfirmed: AiExtractedRequirement[] = [];
  const dedupedUnclear: AiExtractedRequirement[] = [];
  const downgradedRequirementTempKeys: string[] = [];
  const ungroundedEvidenceItems: Array<{
    requirementTempKey: string;
    excerpt: string;
  }> = [];

  for (const item of output.confirmedRequirements) {
    if (seenReqKeys.has(item.tempKey)) {
      continue;
    }
    seenReqKeys.add(item.tempKey);

    let hasGroundedEvidence = false;
    for (const ev of item.evidence) {
      if (isExcerptGroundedInSource(ev.excerpt, sourceText)) {
        hasGroundedEvidence = true;
      } else {
        ungroundedEvidenceItems.push({
          requirementTempKey: item.tempKey,
          excerpt: ev.excerpt,
        });
      }
    }

    if (hasGroundedEvidence) {
      dedupedConfirmed.push(item);
    } else {
      downgradedRequirementTempKeys.push(item.tempKey);
      const note =
        "Downgraded from AI-confirmed to unclear: cited evidence excerpt could not be verified in source text.";
      dedupedUnclear.push({
        ...item,
        classification: "unclear",
        ambiguityNotes: item.ambiguityNotes
          ? `${item.ambiguityNotes} (${note})`
          : note,
      });
    }
  }

  for (const item of output.unclearRequirements) {
    if (seenReqKeys.has(item.tempKey)) {
      continue;
    }
    seenReqKeys.add(item.tempKey);

    for (const ev of item.evidence) {
      if (!isExcerptGroundedInSource(ev.excerpt, sourceText)) {
        ungroundedEvidenceItems.push({
          requirementTempKey: item.tempKey,
          excerpt: ev.excerpt,
        });
      }
    }

    dedupedUnclear.push(item);
  }

  const seenGapKeys = new Set<string>();
  let droppedInvalidLinksCount = 0;

  const validatedMissingDecisions = output.missingDecisions
    .filter((gap) => {
      if (seenGapKeys.has(gap.tempKey)) {
        return false;
      }
      seenGapKeys.add(gap.tempKey);
      return true;
    })
    .map((gap) => {
      const validReqKeys = gap.relatedRequirementTempKeys.filter((k) => {
        const exists = seenReqKeys.has(k);
        if (!exists) droppedInvalidLinksCount += 1;
        return exists;
      });
      return {
        ...gap,
        relatedRequirementTempKeys: Array.from(new Set(validReqKeys)),
      };
    });

  const seenClarKeys = new Set<string>();
  const validatedClarifications = output.clarificationQuestions
    .filter((q) => {
      if (seenClarKeys.has(q.tempKey)) {
        return false;
      }
      seenClarKeys.add(q.tempKey);
      return true;
    })
    .map((q) => {
      let targetMissingDecisionTempKey = q.targetMissingDecisionTempKey;
      if (
        targetMissingDecisionTempKey &&
        !seenGapKeys.has(targetMissingDecisionTempKey)
      ) {
        droppedInvalidLinksCount += 1;
        targetMissingDecisionTempKey = null;
      }

      let targetRequirementTempKey = q.targetRequirementTempKey;
      if (targetRequirementTempKey && !seenReqKeys.has(targetRequirementTempKey)) {
        droppedInvalidLinksCount += 1;
        targetRequirementTempKey = null;
      }

      return {
        ...q,
        targetMissingDecisionTempKey,
        targetRequirementTempKey,
      };
    });

  return {
    analysis: {
      ...output,
      confirmedRequirements: dedupedConfirmed,
      unclearRequirements: dedupedUnclear,
      missingDecisions: validatedMissingDecisions,
      clarificationQuestions: validatedClarifications,
    },
    downgradedRequirementTempKeys,
    droppedInvalidLinksCount,
    ungroundedEvidenceItems,
  };
}

export const verificationFindingKindSchema = z.enum(
  VERIFICATION_FINDING_KINDS,
);

export const acceptMissedRequirementInputSchema = z.object({
  analysisRunId: uuidSchema,
  findingIndex: z.number().int().min(0).max(500),
  importanceFactors: importanceFactorScoresSchema.optional(),
  reason: z.string().trim().max(2000).nullable().optional(),
});

export const dismissVerificationFindingInputSchema = z.object({
  analysisRunId: uuidSchema,
  findingKind: verificationFindingKindSchema,
  findingIndex: z.number().int().min(0).max(500),
  reason: nonEmptyStringSchema
    .min(3, "Provide a brief reason for dismissing this verification finding.")
    .max(2000),
});

export type RunAnalysisRequest = z.infer<typeof runAnalysisRequestSchema>;
export type AcceptMissedRequirementInput = z.infer<
  typeof acceptMissedRequirementInputSchema
>;
export type DismissVerificationFindingInput = z.infer<
  typeof dismissVerificationFindingInputSchema
>;
