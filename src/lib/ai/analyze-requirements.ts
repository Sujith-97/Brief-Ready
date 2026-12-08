import "server-only";

import { ZodError, z } from "zod";
import { getServerEnv } from "@/lib/env.server";
import {
  GeminiGroundingError,
  type GeminiGroundingIssue,
} from "@/lib/gemini/errors";
import {
  assertAnalysisGrounded,
  isExcerptGroundedInSource,
  normalizeGroundingText,
  validateAnalysisReferenceIntegrity,
  validateMissingDecisionsIntegrity,
} from "@/lib/gemini/grounding";
import {
  generateStructuredOutput,
  type GeminiJsonSchema,
} from "@/lib/gemini/structured-output";
import {
  buildImportanceAssessment,
  formatImportanceRationale,
} from "@/lib/scoring/importance";
import {
  buildClassificationPromptParts,
  buildMissingInfoPromptParts,
  buildRequirementExtractionPromptParts,
  CLASSIFICATION_PROMPT_VERSION,
  EXTRACTION_PROMPT_VERSION,
  MISSING_INFO_PROMPT_VERSION,
} from "@/prompts";
import {
  aiAnalysisStructuredOutputSchema,
  aiClarificationQuestionSchema,
  aiMissingDecisionSchema,
  nonEmptyStringSchema,
  runAnalysisRequestSchema,
} from "@/lib/validation";
import {
  areMissingDecisionsEquivalent,
  deduplicateMissingDecisions,
  extractSemanticConceptTokens,
  type DeduplicatedMissingInfoResult,
} from "./missing-decisions";
import {
  aiClassificationStageOutputSchema,
  aiUnresolvedImplementationDetailSchema,
  createClassificationStageJsonSchema,
  reconcileStageCConflictsWithConfirmedRequirements,
  resolveFinalAnalysisSummary,
  UNRESOLVED_IMPLEMENTATION_DETAILS_ARRAY_JSON_SCHEMA,
  validateAndNormalizeStageBClassification,
  validateClassificationStageReferences,
  type AiClassificationStageOutput,
  type AiUnresolvedImplementationDetail,
  type NormalizedClassificationStageResult,
} from "./classification-consistency";
import {
  MISSING_INFO_SEVERITIES,
  REQUIREMENT_CATEGORIES,
  SOURCE_TYPES,
  type AiAnalysisStructuredOutput,
  type AiClarificationQuestion,
  type AiExtractedRequirement,
  type AiMissingDecision,
  type Requirement,
  type RequirementClassification,
  type SourceType,
} from "@/types";

export interface AnalysisSourceInput {
  sourceLabel: string;
  sourceType: SourceType;
  sourceText: string;
}

export type AnalyzeRequirementsInput =
  | {
      projectId: string;
      projectName: string;
      projectSummary?: string | null;
      sourceLabel: string;
      sourceType: SourceType;
      sourceText: string;
    }
  | {
      projectId: string;
      projectName: string;
      projectSummary?: string | null;
      sources: AnalysisSourceInput[];
    };

export interface AnalyzeRequirementsDependencies {
  generateStructured?: typeof generateStructuredOutput;
  model?: string;
  signal?: AbortSignal;
}

export interface AnalyzedRequirementDraft {
  tempKey: string;
  requirement: Omit<Requirement, "id" | "createdAt" | "updatedAt">;
}

export interface AnalyzeRequirementsResult {
  projectId: string;
  analysisSummary: string;
  structuredOutput: AiAnalysisStructuredOutput;
  requirements: AnalyzedRequirementDraft[];
  missingDecisions: AiMissingDecision[];
  clarificationQuestions: AiClarificationQuestion[];
  modelMetadata: {
    model: string;
    promptVersions: {
      extraction: string;
      classification: string;
      missingInfo: string;
    };
  };
}

const SOURCE_EVIDENCE_JSON_SCHEMA: GeminiJsonSchema = {
  type: "object",
  properties: {
    sourceType: { type: "string", enum: [...SOURCE_TYPES] },
    sourceLabel: { type: "string" },
    excerpt: { type: "string" },
    locationHint: { type: ["string", "null"] },
    confidenceNote: { type: ["string", "null"] },
  },
  required: [
    "sourceType",
    "sourceLabel",
    "excerpt",
    "locationHint",
    "confidenceNote",
  ],
  additionalProperties: false,
};

const IMPORTANCE_FACTORS_JSON_SCHEMA: GeminiJsonSchema = {
  type: "object",
  properties: {
    scopeImpact: { type: "number", minimum: 0, maximum: 100 },
    timeCostImpact: { type: "number", minimum: 0, maximum: 100 },
    dependencyImpact: { type: "number", minimum: 0, maximum: 100 },
    urgency: { type: "number", minimum: 0, maximum: 100 },
  },
  required: ["scopeImpact", "timeCostImpact", "dependencyImpact", "urgency"],
  additionalProperties: false,
};

const FACTOR_RATIONALES_JSON_SCHEMA: GeminiJsonSchema = {
  type: "object",
  properties: {
    scopeImpact: { type: "string" },
    timeCostImpact: { type: "string" },
    dependencyImpact: { type: "string" },
    urgency: { type: "string" },
  },
  required: ["scopeImpact", "timeCostImpact", "dependencyImpact", "urgency"],
  additionalProperties: false,
};

function createRequirementJsonSchema(
  classification: RequirementClassification,
): GeminiJsonSchema {
  return {
    type: "object",
    properties: {
      tempKey: { type: "string" },
      title: { type: "string" },
      description: { type: "string" },
      category: { type: "string", enum: [...REQUIREMENT_CATEGORIES] },
      classification: { type: "string", enum: [classification] },
      importanceFactors: IMPORTANCE_FACTORS_JSON_SCHEMA,
      factorRationales: FACTOR_RATIONALES_JSON_SCHEMA,
      evidence: {
        type: "array",
        items: SOURCE_EVIDENCE_JSON_SCHEMA,
        minItems: 1,
      },
      ambiguityNotes: { type: ["string", "null"] },
    },
    required: [
      "tempKey",
      "title",
      "description",
      "category",
      "classification",
      "importanceFactors",
      "factorRationales",
      "evidence",
      "ambiguityNotes",
    ],
    additionalProperties: false,
  };
}

export {
  aiClassificationStageOutputSchema,
  aiUnresolvedImplementationDetailSchema,
  areMissingDecisionsEquivalent,
  deduplicateMissingDecisions,
  extractSemanticConceptTokens,
  reconcileStageCConflictsWithConfirmedRequirements,
  resolveFinalAnalysisSummary,
  UNRESOLVED_IMPLEMENTATION_DETAILS_ARRAY_JSON_SCHEMA,
  validateAndNormalizeStageBClassification,
  validateClassificationStageReferences,
  type AiClassificationStageOutput,
  type AiUnresolvedImplementationDetail,
  type DeduplicatedMissingInfoResult,
  type NormalizedClassificationStageResult,
};

const MISSING_DECISIONS_ARRAY_JSON_SCHEMA: GeminiJsonSchema = {
  type: "array",
  items: {
    type: "object",
    properties: {
      tempKey: { type: "string" },
      title: { type: "string" },
      description: { type: "string" },
      impactSummary: { type: "string" },
      severity: { type: "string", enum: [...MISSING_INFO_SEVERITIES] },
      relatedRequirementTempKeys: {
        type: "array",
        items: { type: "string" },
      },
      suggestedQuestion: { type: "string" },
    },
    required: [
      "tempKey",
      "title",
      "description",
      "impactSummary",
      "severity",
      "relatedRequirementTempKeys",
      "suggestedQuestion",
    ],
    additionalProperties: false,
  },
};

const CLARIFICATION_QUESTIONS_ARRAY_JSON_SCHEMA: GeminiJsonSchema = {
  type: "array",
  items: {
    type: "object",
    properties: {
      tempKey: { type: "string" },
      question: { type: "string" },
      context: { type: "string" },
      recipientRole: { type: ["string", "null"] },
      targetMissingDecisionTempKey: { type: ["string", "null"] },
      targetRequirementTempKey: { type: ["string", "null"] },
    },
    required: [
      "tempKey",
      "question",
      "context",
      "recipientRole",
      "targetMissingDecisionTempKey",
      "targetRequirementTempKey",
    ],
    additionalProperties: false,
  },
};

const CONFIRMED_REQUIREMENTS_ARRAY_JSON_SCHEMA: GeminiJsonSchema = {
  type: "array",
  items: createRequirementJsonSchema("confirmed"),
};

const UNCLEAR_REQUIREMENTS_ARRAY_JSON_SCHEMA: GeminiJsonSchema = {
  type: "array",
  items: createRequirementJsonSchema("unclear"),
};

export const AI_ANALYSIS_STRUCTURED_OUTPUT_JSON_SCHEMA: GeminiJsonSchema = {
  type: "object",
  properties: {
    analysisSummary: { type: "string" },
    confirmedRequirements: CONFIRMED_REQUIREMENTS_ARRAY_JSON_SCHEMA,
    unclearRequirements: UNCLEAR_REQUIREMENTS_ARRAY_JSON_SCHEMA,
    missingDecisions: MISSING_DECISIONS_ARRAY_JSON_SCHEMA,
    clarificationQuestions: CLARIFICATION_QUESTIONS_ARRAY_JSON_SCHEMA,
  },
  required: [
    "analysisSummary",
    "confirmedRequirements",
    "unclearRequirements",
    "missingDecisions",
    "clarificationQuestions",
  ],
  additionalProperties: false,
};

/**
 * Strict Stage B schema with explicit requirement-linked
 * `unresolvedImplementationDetails` ordered before classification buckets and
 * `analysisSummary` ordered last to enforce item-to-summary consistency.
 */
export const AI_CLASSIFICATION_STAGE_JSON_SCHEMA: GeminiJsonSchema =
  createClassificationStageJsonSchema({
    analysisSummary: { type: "string" },
    confirmedRequirements: CONFIRMED_REQUIREMENTS_ARRAY_JSON_SCHEMA,
    unclearRequirements: UNCLEAR_REQUIREMENTS_ARRAY_JSON_SCHEMA,
    missingDecisions: MISSING_DECISIONS_ARRAY_JSON_SCHEMA,
    clarificationQuestions: CLARIFICATION_QUESTIONS_ARRAY_JSON_SCHEMA,
  });

/**
 * Narrowed Stage C output schema returning missing decisions, clarification
 * questions, any newly discovered material unresolved details on Stage B
 * confirmed items, and summary ordered last so structured audits govern prose.
 */
export const AI_MISSING_INFO_STAGE_JSON_SCHEMA: GeminiJsonSchema = {
  type: "object",
  properties: {
    unresolvedImplementationDetails:
      UNRESOLVED_IMPLEMENTATION_DETAILS_ARRAY_JSON_SCHEMA,
    missingDecisions: MISSING_DECISIONS_ARRAY_JSON_SCHEMA,
    clarificationQuestions: CLARIFICATION_QUESTIONS_ARRAY_JSON_SCHEMA,
    analysisSummary: { type: "string" },
  },
  required: [
    "unresolvedImplementationDetails",
    "missingDecisions",
    "clarificationQuestions",
    "analysisSummary",
  ],
  propertyOrdering: [
    "unresolvedImplementationDetails",
    "missingDecisions",
    "clarificationQuestions",
    "analysisSummary",
  ],
  additionalProperties: false,
};

export const aiStageCMissingDecisionSchema = aiMissingDecisionSchema.strict();

export const aiStageCClarificationQuestionSchema =
  aiClarificationQuestionSchema.strict();

export const aiMissingInfoStageOutputSchema = z
  .object({
    analysisSummary: nonEmptyStringSchema.max(3000),
    unresolvedImplementationDetails: z
      .array(aiUnresolvedImplementationDetailSchema)
      .optional(),
    missingDecisions: z.array(aiStageCMissingDecisionSchema),
    clarificationQuestions: z.array(aiStageCClarificationQuestionSchema),
  })
  .strict();

export type AiMissingInfoStageOutput = z.infer<
  typeof aiMissingInfoStageOutputSchema
>;

export interface ClassificationCandidateInput {
  tempKey: string;
  title: string;
  description: string;
  category: AiExtractedRequirement["category"];
  evidence: AiExtractedRequirement["evidence"];
}

/**
 * Strips Stage A classification, importanceFactors, factorRationales, and
 * ambiguityNotes so Stage B must independently audit each candidate against
 * the original source text without anchoring bias.
 */
export function sanitizeCandidatesForClassification(
  candidates: AiExtractedRequirement[],
): ClassificationCandidateInput[] {
  const seen = new Set<string>();
  const reserved = new Set<string>(candidates.map((candidate) => candidate.tempKey));
  let nextSeq = 1;

  return candidates.map((candidate) => {
    let tempKey = candidate.tempKey;
    if (seen.has(tempKey)) {
      while (reserved.has(`req-${nextSeq}`) || seen.has(`req-${nextSeq}`)) {
        nextSeq += 1;
      }
      tempKey = `req-${nextSeq}`;
      nextSeq += 1;
    }
    seen.add(tempKey);
    reserved.add(tempKey);

    return {
      tempKey,
      title: candidate.title,
      description: candidate.description,
      category: candidate.category,
      evidence: candidate.evidence,
    };
  });
}

function normalizeAndValidateInput(input: AnalyzeRequirementsInput): {
  projectId: string;
  projectName: string;
  projectSummary: string | null;
  projectContextName: string;
  sources: AnalysisSourceInput[];
} {
  if (!input.projectName.trim()) {
    throw new ZodError([
      {
        code: z.ZodIssueCode.custom,
        path: ["projectName"],
        message: "Project name is required for analysis.",
      },
    ]);
  }

  const rawSources: AnalysisSourceInput[] =
    "sources" in input
      ? input.sources
      : [
          {
            sourceLabel: input.sourceLabel,
            sourceType: input.sourceType,
            sourceText: input.sourceText,
          },
        ];

  if (rawSources.length === 0) {
    throw new ZodError([
      {
        code: z.ZodIssueCode.custom,
        path: ["sources"],
        message: "At least one source input is required for analysis.",
      },
    ]);
  }

  const validatedSources = rawSources.map((source) => {
    const parsed = runAnalysisRequestSchema.parse({
      projectId: input.projectId,
      sourceLabel: source.sourceLabel,
      sourceType: source.sourceType,
      sourceText: source.sourceText,
    });

    return {
      sourceLabel: parsed.sourceLabel,
      sourceType: parsed.sourceType,
      sourceText: parsed.sourceText,
    };
  });

  const trimmedName = input.projectName.trim();
  const trimmedSummary = input.projectSummary?.trim() || null;
  const summarySuffix = trimmedSummary ? ` — ${trimmedSummary}` : "";

  return {
    projectId: input.projectId,
    projectName: trimmedName,
    projectSummary: trimmedSummary,
    projectContextName: `${trimmedName}${summarySuffix}`,
    sources: validatedSources,
  };
}

function validateMultiSourceAnalysisGrounding(
  analysis: AiAnalysisStructuredOutput,
  sources: AnalysisSourceInput[],
): void {
  const issues: GeminiGroundingIssue[] = [];

  const checkBucket = (
    requirements: AiExtractedRequirement[],
    expectedClassification: RequirementClassification,
  ) => {
    for (const requirement of requirements) {
      if (requirement.classification !== expectedClassification) {
        issues.push({
          code: "CLASSIFICATION_BUCKET_MISMATCH",
          targetType: "requirement",
          tempKey: requirement.tempKey,
          message: `Requirement "${requirement.tempKey}" has classification "${requirement.classification}" inside "${expectedClassification}" list.`,
        });
      }

      if (requirement.evidence.length === 0) {
        issues.push({
          code: "MISSING_EVIDENCE",
          targetType: "requirement",
          tempKey: requirement.tempKey,
          message: `Requirement "${requirement.tempKey}" (${requirement.classification}) must cite at least one source evidence item.`,
        });
        continue;
      }

      requirement.evidence.forEach((evidenceItem, evidenceIndex) => {
        if (!normalizeGroundingText(evidenceItem.excerpt)) {
          issues.push({
            code: "EMPTY_EVIDENCE_EXCERPT",
            targetType: "requirement",
            tempKey: requirement.tempKey,
            evidenceIndex,
            sourceLabel: evidenceItem.sourceLabel,
            message: `Requirement "${requirement.tempKey}" evidence[${evidenceIndex}] has an empty excerpt.`,
          });
          return;
        }

        const originatingSources = sources.filter(
          (source) =>
            source.sourceLabel === evidenceItem.sourceLabel &&
            source.sourceType === evidenceItem.sourceType,
        );

        if (originatingSources.length === 0) {
          issues.push({
            code: "UNGROUNDED_EVIDENCE_EXCERPT",
            targetType: "requirement",
            tempKey: requirement.tempKey,
            evidenceIndex,
            sourceLabel: evidenceItem.sourceLabel,
            message: `Requirement "${requirement.tempKey}" evidence[${evidenceIndex}] cites unknown or mismatched source "${evidenceItem.sourceLabel}" (${evidenceItem.sourceType}).`,
          });
          return;
        }

        const matched = originatingSources.some((source) =>
          isExcerptGroundedInSource(evidenceItem.excerpt, source.sourceText),
        );

        if (!matched) {
          issues.push({
            code: "UNGROUNDED_EVIDENCE_EXCERPT",
            targetType: "requirement",
            tempKey: requirement.tempKey,
            evidenceIndex,
            sourceLabel: evidenceItem.sourceLabel,
            message: `Requirement "${requirement.tempKey}" evidence[${evidenceIndex}] excerpt does not appear verbatim in originating source "${evidenceItem.sourceLabel}".`,
          });
        }
      });
    }
  };

  checkBucket(analysis.confirmedRequirements, "confirmed");
  checkBucket(analysis.unclearRequirements, "unclear");

  issues.push(
    ...validateMissingDecisionsIntegrity(analysis.missingDecisions),
    ...validateAnalysisReferenceIntegrity(analysis),
  );

  if (issues.length > 0) {
    throw new GeminiGroundingError(issues);
  }
}

function buildScoredRequirementDraft(
  projectId: string,
  code: string,
  candidate: AiExtractedRequirement,
): AnalyzedRequirementDraft {
  return {
    tempKey: candidate.tempKey,
    requirement: {
      projectId,
      code,
      title: candidate.title,
      description: candidate.description,
      category: candidate.category,
      classification: candidate.classification,
      // Invariant: AI Confirmed never bypasses explicit developer sign-off.
      approvalStatus: "pending",
      // Invariant: Weighted score and priority band are always computed deterministically.
      // Importance rationale summarizes factor rationales (or deterministic score fallback)
      // and stays strictly separate from classification ambiguityNotes.
      importance: buildImportanceAssessment(
        candidate.importanceFactors,
        formatImportanceRationale(
          candidate.importanceFactors,
          candidate.factorRationales,
        ),
      ),
      evidence: candidate.evidence.map((item, idx) => ({
        id: `${code}-ev-${idx + 1}`,
        ...item,
      })),
      clarificationIds: [],
      reviewerNotes: null,
      approvedBy: null,
      approvedAt: null,
    },
  };
}

function throwIfAnalysisAborted(signal?: AbortSignal): void {
  if (!signal?.aborted) {
    return;
  }

  if (signal.reason instanceof Error) {
    throw signal.reason;
  }

  const abortError = new Error(
    typeof signal.reason === "string" && signal.reason.trim()
      ? signal.reason
      : "AI requirement analysis aborted.",
  );
  abortError.name = "AbortError";
  throw abortError;
}

/**
 * Orchestrates the full AI Requirement Intelligence pipeline:
 * Stage A: Requirement Extraction (per source to preserve attribution)
 * Stage B: Requirement Classification & Importance Factor Scoring
 * Stage C: Context-Aware Missing-Information & Clarification Generation
 * Stage D: Deterministic Weighted Importance Scoring (application layer)
 * Stage E: Deterministic Evidence Grounding & Reference Integrity Validation
 */
export async function analyzeRequirements(
  input: AnalyzeRequirementsInput,
  dependencies: AnalyzeRequirementsDependencies = {},
): Promise<AnalyzeRequirementsResult> {
  throwIfAnalysisAborted(dependencies.signal);

  const { projectId, projectName, projectSummary, projectContextName, sources } =
    normalizeAndValidateInput(input);
  const runStructured =
    dependencies.generateStructured ?? generateStructuredOutput;

  // Stage A: Extract requirements from each source independently
  const stageAConfirmed: AiExtractedRequirement[] = [];
  const stageAUnclear: AiExtractedRequirement[] = [];
  const stageASummaries: string[] = [];

  for (const source of sources) {
    throwIfAnalysisAborted(dependencies.signal);
    const extractionPrompt = buildRequirementExtractionPromptParts({
      projectName: projectContextName,
      sourceLabel: source.sourceLabel,
      sourceType: source.sourceType,
      sourceText: source.sourceText,
    });

    const stageAOutput = await runStructured({
      systemInstruction: extractionPrompt.systemInstruction,
      userPrompt: extractionPrompt.userPrompt,
      responseJsonSchema: AI_ANALYSIS_STRUCTURED_OUTPUT_JSON_SCHEMA,
      schema: aiAnalysisStructuredOutputSchema,
      ...(dependencies.model ? { model: dependencies.model } : {}),
      ...(dependencies.signal ? { abortSignal: dependencies.signal } : {}),
    });

    stageAConfirmed.push(...stageAOutput.confirmedRequirements);
    stageAUnclear.push(...stageAOutput.unclearRequirements);
    if (stageAOutput.analysisSummary.trim()) {
      stageASummaries.push(stageAOutput.analysisSummary.trim());
    }
  }

  throwIfAnalysisAborted(dependencies.signal);

  // Stage B: Independently classify sanitized candidates against attributed original sources
  const extractedCandidates = [...stageAConfirmed, ...stageAUnclear];
  const classificationCandidates =
    sanitizeCandidatesForClassification(extractedCandidates);
  const classificationPrompt = buildClassificationPromptParts({
    projectName,
    projectSummary,
    candidateCount: classificationCandidates.length,
    serializedCandidates: JSON.stringify(classificationCandidates),
    sources,
  });

  const rawStageBOutput = await runStructured({
    systemInstruction: classificationPrompt.systemInstruction,
    userPrompt: classificationPrompt.userPrompt,
    responseJsonSchema: AI_CLASSIFICATION_STAGE_JSON_SCHEMA,
    schema: aiClassificationStageOutputSchema,
    ...(dependencies.model ? { model: dependencies.model } : {}),
    ...(dependencies.signal ? { abortSignal: dependencies.signal } : {}),
  });

  throwIfAnalysisAborted(dependencies.signal);

  // Enforce strict schema & deterministic reference/classification consistency
  // even when callers inject a custom generateStructured dependency in tests.
  const parsedStageBOutput =
    aiClassificationStageOutputSchema.parse(rawStageBOutput);
  const stageBOutput =
    validateAndNormalizeStageBClassification(parsedStageBOutput);

  // Stage C: Context-aware missing-information & clarification generation
  const classifiedRequirements = [
    ...stageBOutput.confirmedRequirements,
    ...stageBOutput.unclearRequirements,
  ];

  const missingInfoSourceText =
    sources.length === 1
      ? sources[0]!.sourceText
      : sources
          .map(
            (source) =>
              `[Source: ${source.sourceLabel} | Type: ${source.sourceType}]\n${source.sourceText}`,
          )
          .join("\n\n");

  const missingInfoPrompt = buildMissingInfoPromptParts({
    projectName,
    projectSummary,
    sourceText: missingInfoSourceText,
    sources,
    extractedRequirementTitles: classifiedRequirements.map((req) => req.title),
    extractedRequirementHints: classifiedRequirements.map((req) => ({
      tempKey: req.tempKey,
      title: req.title,
      description: req.description,
      classification: req.classification,
      ambiguityNotes: req.ambiguityNotes,
    })),
    unresolvedImplementationDetails: stageBOutput.unresolvedImplementationDetails,
  });

  throwIfAnalysisAborted(dependencies.signal);

  const rawStageCOutput = await runStructured({
    systemInstruction: missingInfoPrompt.systemInstruction,
    userPrompt: missingInfoPrompt.userPrompt,
    responseJsonSchema: AI_MISSING_INFO_STAGE_JSON_SCHEMA,
    schema: aiMissingInfoStageOutputSchema,
    ...(dependencies.model ? { model: dependencies.model } : {}),
    ...(dependencies.signal ? { abortSignal: dependencies.signal } : {}),
  });

  throwIfAnalysisAborted(dependencies.signal);

  // Fail closed on any non-null fabricated evidence before strict Zod checks,
  // then validate strict Stage C properties even when generateStructured is injected.
  if (
    rawStageCOutput &&
    typeof rawStageCOutput === "object" &&
    "missingDecisions" in rawStageCOutput &&
    Array.isArray(rawStageCOutput.missingDecisions)
  ) {
    const missingDecisionIssues = validateMissingDecisionsIntegrity(
      rawStageCOutput.missingDecisions,
    );
    if (missingDecisionIssues.length > 0) {
      throw new GeminiGroundingError(missingDecisionIssues);
    }
  }

  const stageCOutput = aiMissingInfoStageOutputSchema.parse(rawStageCOutput);
  const reconciledStageB =
    reconcileStageCConflictsWithConfirmedRequirements(
      stageBOutput,
      stageCOutput.unresolvedImplementationDetails ?? [],
    );

  // Authoritative ownership:
  // - Stage B owns classified requirements, reconciled only if Stage C flags a material
  //   unresolved detail on a still-confirmed item.
  // - Stage C owns `missingDecisions` and `clarificationQuestions` (deduplicated semantically).
  const deduplicatedMissingInfo = deduplicateMissingDecisions(
    stageCOutput.missingDecisions,
    stageCOutput.clarificationQuestions,
  );

  const resolvedModel =
    reconciledStageB.modelMetadata?.model ??
    dependencies.model ??
    getServerEnv().geminiModel;

  const combinedOutput: AiAnalysisStructuredOutput = {
    analysisSummary: resolveFinalAnalysisSummary({
      stageBAnalysisSummary: reconciledStageB.analysisSummary,
      stageASummaries,
      stageCAnalysisSummary: stageCOutput.analysisSummary,
      confirmedRequirements: reconciledStageB.confirmedRequirements,
      unclearRequirements: reconciledStageB.unclearRequirements,
      missingDecisions: deduplicatedMissingInfo.missingDecisions,
      clarificationQuestions: deduplicatedMissingInfo.clarificationQuestions,
      stageBMissingDecisions: reconciledStageB.missingDecisions,
      stageBClarificationQuestions: reconciledStageB.clarificationQuestions,
      downgradedRequirementTempKeys:
        reconciledStageB.downgradedRequirementTempKeys,
    }),
    confirmedRequirements: reconciledStageB.confirmedRequirements,
    unclearRequirements: reconciledStageB.unclearRequirements,
    missingDecisions: deduplicatedMissingInfo.missingDecisions,
    clarificationQuestions: deduplicatedMissingInfo.clarificationQuestions,
    modelMetadata: {
      model: resolvedModel,
      promptVersion: `${EXTRACTION_PROMPT_VERSION}+${CLASSIFICATION_PROMPT_VERSION}+${MISSING_INFO_PROMPT_VERSION}`,
    },
  };

  // Re-validate combined structure against the canonical Zod contract
  const finalSchemaCheck =
    aiAnalysisStructuredOutputSchema.parse(combinedOutput);

  // Stage E: Grounding & reference integrity validation before returning
  if (sources.length === 1) {
    assertAnalysisGrounded(finalSchemaCheck, sources[0]!.sourceText);
  } else {
    validateMultiSourceAnalysisGrounding(finalSchemaCheck, sources);
  }

  // Stage D: Deterministic weighted importance scoring & pending-approval mapping
  const allValidatedRequirements = [
    ...finalSchemaCheck.confirmedRequirements,
    ...finalSchemaCheck.unclearRequirements,
  ];
  const requirements = allValidatedRequirements.map((candidate, index) => {
    const code = `REQ-${String(index + 1).padStart(3, "0")}`;
    return buildScoredRequirementDraft(projectId, code, candidate);
  });

  return {
    projectId,
    analysisSummary: finalSchemaCheck.analysisSummary,
    structuredOutput: finalSchemaCheck,
    requirements,
    missingDecisions: finalSchemaCheck.missingDecisions,
    clarificationQuestions: finalSchemaCheck.clarificationQuestions,
    modelMetadata: {
      model: resolvedModel,
      promptVersions: {
        extraction: EXTRACTION_PROMPT_VERSION,
        classification: CLASSIFICATION_PROMPT_VERSION,
        missingInfo: MISSING_INFO_PROMPT_VERSION,
      },
    },
  };
}
