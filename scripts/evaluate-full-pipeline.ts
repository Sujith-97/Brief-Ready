import { mkdir, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import nextEnv from "@next/env";
import type { GenerateContentResponse } from "@google/genai";
import { ZodError, z } from "zod";
import {
  AI_ANALYSIS_STRUCTURED_OUTPUT_JSON_SCHEMA,
  AI_CLASSIFICATION_STAGE_JSON_SCHEMA,
  AI_MISSING_INFO_STAGE_JSON_SCHEMA,
  aiClassificationStageOutputSchema,
  aiMissingInfoStageOutputSchema,
  analyzeRequirements,
  type AiClassificationStageOutput,
  type AiMissingInfoStageOutput,
  type AiUnresolvedImplementationDetail,
  type AnalyzedRequirementDraft,
} from "@/lib/ai/analyze-requirements";
import { requireGeminiClient, type GeminiClientHandle } from "@/lib/gemini/client";
import {
  GeminiConfigurationError,
  GeminiGroundingError,
  GeminiInvalidOutputError,
  GeminiTimeoutError,
  GeminiUpstreamError,
  sanitizeGeminiErrorMessage,
  type GeminiGroundingIssue,
  type GeminiInvalidOutputReason,
  type GeminiValidationIssue,
} from "@/lib/gemini/errors";
import { validateAnalysisGrounding } from "@/lib/gemini/grounding";
import {
  generateStructuredOutput,
  type GenerateStructuredOutputOptions,
} from "@/lib/gemini/structured-output";
import {
  buildImportanceAssessment,
  getImportanceBand,
  IMPORTANCE_FACTOR_MAX,
  IMPORTANCE_FACTOR_MIN,
  IMPORTANCE_WEIGHTS,
} from "@/lib/scoring/importance";
import { aiAnalysisStructuredOutputSchema } from "@/lib/validation";
import {
  CLASSIFICATION_PROMPT_VERSION,
  EXTRACTION_PROMPT_VERSION,
  MISSING_INFO_PROMPT_VERSION,
} from "@/prompts";
import type {
  AiAnalysisStructuredOutput,
  AiExtractedRequirement,
  RequirementClassification,
  SourceType,
} from "@/types";
import {
  EVALUATION_BRIEFS,
  type EvaluationBriefFixture,
} from "../tests/fixtures/ai-evaluation";

const { loadEnvConfig } = nextEnv;

const FULL_EVAL_PROJECT_IDS: Record<string, string> = {
  "brief-a-ecommerce": "11111111-1111-4111-8111-111111111111",
  "brief-b-college": "22222222-2222-4222-8222-222222222222",
  "brief-c-freelancer": "33333333-3333-4333-8333-333333333333",
};

export interface PipelineStageTokenUsage {
  promptTokenCount: number | null;
  candidatesTokenCount: number | null;
  thoughtsTokenCount: number | null;
  totalTokenCount: number | null;
}

export interface PipelineStageCallMetrics {
  promptVersion: string;
  requestOutcome: "success" | "failed" | "not_run";
  latencyMs: number | null;
  tokenUsage: PipelineStageTokenUsage | null;
  errorCategory: string | null;
  errorDetail: string | null;
}

export interface FullPipelineRequirementDelta {
  tempKey: string;
  stageAClassification: RequirementClassification | null;
  rawStageBClassification: RequirementClassification | null;
  normalizedByApplication: boolean;
  finalClassification: RequirementClassification | null;
  transition: string;
  title: string | null;
  category: string | null;
  titleChanged: boolean;
  descriptionChanged: boolean;
  evidenceExcerptChanged: boolean;
  sourceMetadataPreserved: boolean;
  stageAAmbiguityNotes: string | null;
  rawStageBAmbiguityNotes: string | null;
  finalAmbiguityNotes: string | null;
  approvalStatus: string | null;
  weightedScore: number | null;
  priorityBand: string | null;
  deterministicScoreMatches: boolean | null;
}

export interface FullPipelineBriefRecord {
  briefId: string;
  briefTitle: string;
  projectId: string;
  projectName: string;
  modelName: string;
  promptVersions: {
    extraction: string;
    classification: string;
    missingInfo: string;
  };
  sourceMetadata: {
    sourceType: SourceType;
    sourceLabel: string;
    sourceTextCharacterCount: number;
    sourceText: string;
    expectedSignals: EvaluationBriefFixture["expectedSignals"];
  };
  overallPassed: boolean;
  failureStage:
    | "stage_a"
    | "stage_b"
    | "stage_c"
    | "stage_e_grounding"
    | "unexpected"
    | null;
  failureCategory: string | null;
  failureDetail: string | null;
  stageA: PipelineStageCallMetrics;
  stageB: PipelineStageCallMetrics;
  stageC: PipelineStageCallMetrics;
  combinedTotals: {
    totalLiveRequests: number;
    totalPipelineLatencyMs: number;
    summedStageLatencyMs: number;
    tokenUsageAvailability: "complete" | "partial" | "unavailable";
    promptTokenCount: number | null;
    candidatesTokenCount: number | null;
    thoughtsTokenCount: number | null;
    totalTokenCount: number | null;
  };
  stageAMetrics: {
    extractedConfirmed: number;
    extractedUnclear: number;
    totalExtracted: number;
    categoryDistribution: Record<string, number>;
    missingDecisionsCount: number;
    clarificationQuestionsCount: number;
  };
  stageBMetrics: {
    rawStageBConfirmed: number;
    rawStageBUnclear: number;
    finalStageBConfirmed: number;
    finalStageBUnclear: number;
    categoryDistribution: Record<string, number>;
    unresolvedImplementationDetails: AiUnresolvedImplementationDetail[];
    normalizationDowngradeCount: number;
    normalizedRequirementTempKeys: string[];
    transitionsSummary: {
      unchangedConfirmed: number;
      unchangedUnclear: number;
      confirmedToUnclear: number;
      unclearToConfirmed: number;
      droppedTempKeys: string[];
      addedTempKeys: string[];
      rewrittenTitles: number;
      rewrittenDescriptions: number;
      changedEvidenceExcerpts: number;
    };
  };
  stageCMetrics: {
    missingDecisionsCount: number;
    clarificationQuestionsCount: number;
    stageCReturnedRequirementArrays: boolean;
  };
  validation: {
    schemaPassed: boolean;
    groundingPassed: boolean;
    groundingIssues: GeminiGroundingIssue[];
    validationIssues: GeminiValidationIssue[];
    tempKeysUnique: boolean;
    crossReferencesValid: boolean;
    missingDecisionsHaveZeroEvidence: boolean;
    approvalAllPending: boolean;
    deterministicScoringVerified: boolean;
    evidenceItemsChecked: number;
    sourceMetadataMismatches: number;
  };
  finalAnalysisSummary: string | null;
  stageAToStageBDeltas: FullPipelineRequirementDelta[];
  stageARawOutput: AiAnalysisStructuredOutput | null;
  stageBRawOutput: AiClassificationStageOutput | null;
  stageCRawOutput: AiMissingInfoStageOutput | null;
  finalStructuredOutput: AiAnalysisStructuredOutput | null;
  finalRequirements: AnalyzedRequirementDraft[];
}

export interface FullPipelineEvalRunReport {
  executedAt: string;
  modelName: string;
  promptVersions: {
    extraction: string;
    classification: string;
    missingInfo: string;
  };
  loadedEnvFiles: string[];
  briefCount: number;
  passedBriefCount: number;
  failedBriefCount: number;
  totalLiveRequests: number;
  results: FullPipelineBriefRecord[];
}

export function computeCategoryDistribution(
  requirements: Array<{ category: string }>,
): Record<string, number> {
  const counts: Record<string, number> = {};
  for (const req of requirements) {
    counts[req.category] = (counts[req.category] ?? 0) + 1;
  }
  return counts;
}

/**
 * Sums non-null SDK token counters across stages without estimating or
 * fabricating missing metrics. Returns null unless every executed stage
 * provided that counter.
 */
export function sumStageTokenField(
  usages: Array<PipelineStageTokenUsage | null>,
  field: keyof PipelineStageTokenUsage,
): number | null {
  if (usages.length === 0) {
    return null;
  }

  let total = 0;
  for (const usage of usages) {
    const val = usage?.[field];
    if (typeof val !== "number" || !Number.isFinite(val)) {
      return null;
    }
    total += val;
  }
  return total;
}

export function determineTokenUsageAvailability(
  stageMetrics: PipelineStageCallMetrics[],
): "complete" | "partial" | "unavailable" {
  const executed = stageMetrics.filter((s) => s.requestOutcome !== "not_run");
  if (executed.length === 0) {
    return "unavailable";
  }

  const withTokens = executed.filter((s) => s.tokenUsage !== null).length;
  if (withTokens === 0) {
    return "unavailable";
  }
  if (withTokens === executed.length) {
    return "complete";
  }
  return "partial";
}

/**
 * Independently recomputes deterministic weighted scores, bounds, and
 * unrounded priority bands against every final requirement draft.
 */
export function verifyDeterministicScoringForDrafts(
  drafts: AnalyzedRequirementDraft[],
  finalRequirements: AiExtractedRequirement[],
): boolean {
  if (drafts.length !== finalRequirements.length) {
    return false;
  }

  const reqByKey = new Map(finalRequirements.map((r) => [r.tempKey, r]));

  for (const draft of drafts) {
    const sourceReq = reqByKey.get(draft.tempKey);
    if (!sourceReq) {
      return false;
    }

    const { scopeImpact, timeCostImpact, dependencyImpact, urgency } =
      draft.requirement.importance.factors;

    for (const val of [scopeImpact, timeCostImpact, dependencyImpact, urgency]) {
      if (
        !Number.isFinite(val) ||
        val < IMPORTANCE_FACTOR_MIN ||
        val > IMPORTANCE_FACTOR_MAX
      ) {
        return false;
      }
    }

    const rawWeighted =
      scopeImpact * IMPORTANCE_WEIGHTS.scopeImpact +
      timeCostImpact * IMPORTANCE_WEIGHTS.timeCostImpact +
      dependencyImpact * IMPORTANCE_WEIGHTS.dependencyImpact +
      urgency * IMPORTANCE_WEIGHTS.urgency;
    const expectedRoundedScore = Math.round(rawWeighted * 100) / 100;
    const expectedBand = getImportanceBand(rawWeighted);
    const appAssessment = buildImportanceAssessment(
      sourceReq.importanceFactors,
      sourceReq.ambiguityNotes,
    );

    if (
      draft.requirement.importance.weightedScore !== expectedRoundedScore ||
      draft.requirement.importance.priorityBand !== expectedBand ||
      draft.requirement.importance.weightedScore !==
        appAssessment.weightedScore ||
      draft.requirement.importance.priorityBand !== appAssessment.priorityBand
    ) {
      return false;
    }
  }

  return true;
}

function extractTokenUsage(
  usage: GenerateContentResponse["usageMetadata"] | undefined,
): PipelineStageTokenUsage | null {
  if (!usage) {
    return null;
  }

  return {
    promptTokenCount: usage.promptTokenCount ?? null,
    candidatesTokenCount: usage.candidatesTokenCount ?? null,
    thoughtsTokenCount: usage.thoughtsTokenCount ?? null,
    totalTokenCount: usage.totalTokenCount ?? null,
  };
}

function classifyError(error: unknown): {
  category: string;
  detail: string;
  reason: GeminiInvalidOutputReason | null;
  validationIssues: GeminiValidationIssue[];
  groundingIssues: GeminiGroundingIssue[];
} {
  if (error instanceof GeminiGroundingError) {
    return {
      category: "GROUNDING_VALIDATION_FAILED",
      detail: sanitizeGeminiErrorMessage(error.message),
      reason: null,
      validationIssues: [],
      groundingIssues: error.issues,
    };
  }

  if (error instanceof GeminiConfigurationError) {
    return {
      category: "CONFIGURATION_ERROR",
      detail: sanitizeGeminiErrorMessage(error.message),
      reason: null,
      validationIssues: [],
      groundingIssues: [],
    };
  }

  if (error instanceof GeminiTimeoutError) {
    return {
      category: "TIMEOUT_ERROR",
      detail: `${sanitizeGeminiErrorMessage(error.message)} (timeoutMs=${error.timeoutMs})`,
      reason: null,
      validationIssues: [],
      groundingIssues: [],
    };
  }

  if (error instanceof GeminiInvalidOutputError) {
    return {
      category: `MALFORMED_RESPONSE_ERROR:${error.reason}`,
      detail: sanitizeGeminiErrorMessage(error.message),
      reason: error.reason,
      validationIssues: error.validationIssues ?? [],
      groundingIssues: [],
    };
  }

  if (error instanceof ZodError) {
    const issues = error.issues.map((issue) => ({
      path: issue.path.join("."),
      message: issue.message,
      code: issue.code,
    }));
    return {
      category: "MALFORMED_RESPONSE_ERROR:SCHEMA_VALIDATION_FAILED",
      detail: sanitizeGeminiErrorMessage(
        issues.map((issue) => `${issue.path}: ${issue.message}`).join("; "),
      ),
      reason: "SCHEMA_VALIDATION_FAILED",
      validationIssues: issues,
      groundingIssues: [],
    };
  }

  if (error instanceof GeminiUpstreamError) {
    const detail = sanitizeGeminiErrorMessage(error.message);
    if (error.upstreamStatus === 401 || error.upstreamStatus === 403) {
      return {
        category: "AUTHENTICATION_ERROR",
        detail,
        reason: null,
        validationIssues: [],
        groundingIssues: [],
      };
    }
    if (error.upstreamStatus === 429) {
      return {
        category: "QUOTA_ERROR",
        detail,
        reason: null,
        validationIssues: [],
        groundingIssues: [],
      };
    }
    return {
      category: "UPSTREAM_ERROR",
      detail,
      reason: null,
      validationIssues: [],
      groundingIssues: [],
    };
  }

  return {
    category: "UNEXPECTED_ERROR",
    detail:
      error instanceof Error
        ? sanitizeGeminiErrorMessage(error.message)
        : "Unknown error.",
    reason: null,
    validationIssues: [],
    groundingIssues: [],
  };
}

function createMetadataCapturingHandle(
  baseHandle: GeminiClientHandle,
  onUsage: (usage: GenerateContentResponse["usageMetadata"] | undefined) => void,
): GeminiClientHandle {
  const proxiedModels = new Proxy(baseHandle.client.models, {
    get(target, prop, receiver) {
      if (prop === "generateContent") {
        return async (
          ...args: Parameters<typeof target.generateContent>
        ): Promise<GenerateContentResponse> => {
          const boundGenerateContent = target.generateContent.bind(target);
          const response = await boundGenerateContent(...args);
          onUsage(response.usageMetadata);
          return response;
        };
      }
      return Reflect.get(target, prop, receiver);
    },
  });

  const proxiedClient = new Proxy(baseHandle.client, {
    get(target, prop, receiver) {
      if (prop === "models") {
        return proxiedModels;
      }
      return Reflect.get(target, prop, receiver);
    },
  });

  return {
    client: proxiedClient,
    model: baseHandle.model,
  };
}

function buildRequirementDeltas(
  brief: EvaluationBriefFixture,
  stageARequirements: AiExtractedRequirement[],
  rawStageBRequirements: AiExtractedRequirement[],
  finalStageBRequirements: AiExtractedRequirement[],
  drafts: AnalyzedRequirementDraft[],
) {
  const stageAByKey = new Map(stageARequirements.map((r) => [r.tempKey, r]));
  const rawStageBByKey = new Map(
    rawStageBRequirements.map((r) => [r.tempKey, r]),
  );
  const finalByKey = new Map(
    finalStageBRequirements.map((r) => [r.tempKey, r]),
  );
  const draftByKey = new Map(drafts.map((d) => [d.tempKey, d.requirement]));

  const allKeys = [
    ...new Set([
      ...stageARequirements.map((r) => r.tempKey),
      ...rawStageBRequirements.map((r) => r.tempKey),
      ...finalStageBRequirements.map((r) => r.tempKey),
    ]),
  ];

  let unchangedConfirmed = 0;
  let unchangedUnclear = 0;
  let confirmedToUnclear = 0;
  let unclearToConfirmed = 0;
  let rewrittenTitles = 0;
  let rewrittenDescriptions = 0;
  let changedEvidenceExcerpts = 0;
  const droppedTempKeys: string[] = [];
  const addedTempKeys: string[] = [];
  const normalizedRequirementTempKeys: string[] = [];

  const deltas: FullPipelineRequirementDelta[] = [];

  for (const key of allKeys) {
    const before = stageAByKey.get(key) ?? null;
    const rawStageB = rawStageBByKey.get(key) ?? null;
    const after = finalByKey.get(key) ?? null;
    const draft = draftByKey.get(key) ?? null;

    if (before && !after) droppedTempKeys.push(key);
    if (!before && after) addedTempKeys.push(key);

    if (before && after) {
      if (
        before.classification === "confirmed" &&
        after.classification === "confirmed"
      ) {
        unchangedConfirmed += 1;
      } else if (
        before.classification === "unclear" &&
        after.classification === "unclear"
      ) {
        unchangedUnclear += 1;
      } else if (
        before.classification === "confirmed" &&
        after.classification === "unclear"
      ) {
        confirmedToUnclear += 1;
      } else if (
        before.classification === "unclear" &&
        after.classification === "confirmed"
      ) {
        unclearToConfirmed += 1;
      }
    }

    const normalizedByApplication = Boolean(
      rawStageB &&
        after &&
        rawStageB.classification === "confirmed" &&
        after.classification === "unclear",
    );
    if (normalizedByApplication) {
      normalizedRequirementTempKeys.push(key);
    }

    const titleChanged = Boolean(before && after && before.title !== after.title);
    const descriptionChanged = Boolean(
      before && after && before.description !== after.description,
    );
    const beforeExcerpts =
      before?.evidence.map((ev) => ev.excerpt).join("\n") ?? "";
    const afterExcerpts =
      after?.evidence.map((ev) => ev.excerpt).join("\n") ?? "";
    const evidenceExcerptChanged = Boolean(
      before && after && beforeExcerpts !== afterExcerpts,
    );

    if (titleChanged) rewrittenTitles += 1;
    if (descriptionChanged) rewrittenDescriptions += 1;
    if (evidenceExcerptChanged) changedEvidenceExcerpts += 1;

    const sourceMetadataPreserved = Boolean(
      after &&
        after.evidence.every(
          (ev) =>
            ev.sourceType === brief.sourceType &&
            ev.sourceLabel === brief.sourceLabel,
        ),
    );

    let deterministicScoreMatches: boolean | null = null;
    if (after && draft) {
      const expectedImportance = buildImportanceAssessment(
        after.importanceFactors,
        after.ambiguityNotes,
      );
      deterministicScoreMatches =
        draft.importance.weightedScore === expectedImportance.weightedScore &&
        draft.importance.priorityBand === expectedImportance.priorityBand;
    }

    const transition =
      before && after
        ? `${before.classification} -> ${after.classification}`
        : before
          ? `${before.classification} -> DROPPED`
          : `ADDED -> ${after!.classification}`;

    deltas.push({
      tempKey: key,
      stageAClassification: before?.classification ?? null,
      rawStageBClassification: rawStageB?.classification ?? null,
      normalizedByApplication,
      finalClassification: after?.classification ?? null,
      transition,
      title: after?.title ?? rawStageB?.title ?? before?.title ?? null,
      category: after?.category ?? rawStageB?.category ?? before?.category ?? null,
      titleChanged,
      descriptionChanged,
      evidenceExcerptChanged,
      sourceMetadataPreserved,
      stageAAmbiguityNotes: before?.ambiguityNotes ?? null,
      rawStageBAmbiguityNotes: rawStageB?.ambiguityNotes ?? null,
      finalAmbiguityNotes: after?.ambiguityNotes ?? null,
      approvalStatus: draft?.approvalStatus ?? null,
      weightedScore: draft?.importance.weightedScore ?? null,
      priorityBand: draft?.importance.priorityBand ?? null,
      deterministicScoreMatches,
    });
  }

  return {
    deltas,
    normalizationDowngradeCount: normalizedRequirementTempKeys.length,
    normalizedRequirementTempKeys,
    transitionsSummary: {
      unchangedConfirmed,
      unchangedUnclear,
      confirmedToUnclear,
      unclearToConfirmed,
      droppedTempKeys,
      addedTempKeys,
      rewrittenTitles,
      rewrittenDescriptions,
      changedEvidenceExcerpts,
    },
  };
}

function initStageMetrics(promptVersion: string): PipelineStageCallMetrics {
  return {
    promptVersion,
    requestOutcome: "not_run",
    latencyMs: null,
    tokenUsage: null,
    errorCategory: null,
    errorDetail: null,
  };
}

function buildCombinedMetrics(
  executedStages: PipelineStageCallMetrics[],
  totalLiveRequests: number,
  totalPipelineLatencyMs: number,
) {
  const executed = executedStages.filter((s) => s.requestOutcome !== "not_run");
  const usages = executed.map((s) => s.tokenUsage);
  const summedStageLatencyMs = executed.reduce(
    (sum, s) => sum + (s.latencyMs ?? 0),
    0,
  );

  return {
    totalLiveRequests,
    totalPipelineLatencyMs,
    summedStageLatencyMs,
    tokenUsageAvailability: determineTokenUsageAvailability(executedStages),
    promptTokenCount: sumStageTokenField(usages, "promptTokenCount"),
    candidatesTokenCount: sumStageTokenField(usages, "candidatesTokenCount"),
    thoughtsTokenCount: sumStageTokenField(usages, "thoughtsTokenCount"),
    totalTokenCount: sumStageTokenField(usages, "totalTokenCount"),
  };
}

async function evaluateFullPipelineForBrief(
  brief: EvaluationBriefFixture,
  baseHandle: GeminiClientHandle,
): Promise<FullPipelineBriefRecord> {
  const projectId =
    FULL_EVAL_PROJECT_IDS[brief.briefId] ??
    "99999999-9999-4999-8999-999999999999";

  const stageAMetrics = initStageMetrics(EXTRACTION_PROMPT_VERSION);
  const stageBMetrics = initStageMetrics(CLASSIFICATION_PROMPT_VERSION);
  const stageCMetrics = initStageMetrics(MISSING_INFO_PROMPT_VERSION);

  const stageState: {
    stageARawOutput: AiAnalysisStructuredOutput | null;
    stageBRawOutput: AiClassificationStageOutput | null;
    stageCRawOutput: AiMissingInfoStageOutput | null;
    stageCReturnedRequirementArrays: boolean;
    activeStage: "stage_a" | "stage_b" | "stage_c" | null;
  } = {
    stageARawOutput: null,
    stageBRawOutput: null,
    stageCRawOutput: null,
    stageCReturnedRequirementArrays: false,
    activeStage: null,
  };

  let liveRequestCount = 0;

  async function interceptedGenerateStructured<TSchema extends z.ZodTypeAny>(
    options: GenerateStructuredOutputOptions<TSchema>,
  ): Promise<z.output<TSchema>> {
    const isStageA = options.userPrompt.includes(EXTRACTION_PROMPT_VERSION);
    const isStageB = options.userPrompt.includes(CLASSIFICATION_PROMPT_VERSION);
    const isStageC = options.userPrompt.includes(MISSING_INFO_PROMPT_VERSION);

    if (!isStageA && !isStageB && !isStageC) {
      throw new Error("Unrecognized stage prompt passed by analyzeRequirements.");
    }

    if (isStageA) {
      if (
        options.responseJsonSchema !== AI_ANALYSIS_STRUCTURED_OUTPUT_JSON_SCHEMA
      ) {
        throw new Error(
          "Stage A schema assertion failed: expected AI_ANALYSIS_STRUCTURED_OUTPUT_JSON_SCHEMA.",
        );
      }
      if ((options.schema as unknown) !== aiAnalysisStructuredOutputSchema) {
        throw new Error(
          "Stage A Zod schema assertion failed: expected aiAnalysisStructuredOutputSchema.",
        );
      }
    } else if (isStageB) {
      if (options.responseJsonSchema !== AI_CLASSIFICATION_STAGE_JSON_SCHEMA) {
        throw new Error(
          "Stage B schema assertion failed: expected AI_CLASSIFICATION_STAGE_JSON_SCHEMA.",
        );
      }
      if ((options.schema as unknown) !== aiClassificationStageOutputSchema) {
        throw new Error(
          "Stage B Zod schema assertion failed: expected aiClassificationStageOutputSchema.",
        );
      }
    } else if (isStageC) {
      if (options.responseJsonSchema !== AI_MISSING_INFO_STAGE_JSON_SCHEMA) {
        throw new Error(
          "Stage C schema assertion failed: expected AI_MISSING_INFO_STAGE_JSON_SCHEMA.",
        );
      }
      if ((options.schema as unknown) !== aiMissingInfoStageOutputSchema) {
        throw new Error(
          "Stage C Zod schema assertion failed: expected aiMissingInfoStageOutputSchema.",
        );
      }
    }

    stageState.activeStage = isStageA
      ? "stage_a"
      : isStageB
        ? "stage_b"
        : "stage_c";
    const metricsTarget = isStageA
      ? stageAMetrics
      : isStageB
        ? stageBMetrics
        : stageCMetrics;

    let capturedUsage: GenerateContentResponse["usageMetadata"] | undefined;
    const instrumentedHandle = createMetadataCapturingHandle(
      baseHandle,
      (usage) => {
        capturedUsage = usage;
      },
    );

    const startedAt = performance.now();
    liveRequestCount += 1;
    try {
      const parsed = await generateStructuredOutput({
        ...options,
        clientHandle: instrumentedHandle,
      });
      metricsTarget.latencyMs = Math.round(performance.now() - startedAt);
      metricsTarget.tokenUsage = extractTokenUsage(capturedUsage);
      metricsTarget.requestOutcome = "success";

      if (isStageA) {
        stageState.stageARawOutput = parsed as AiAnalysisStructuredOutput;
      } else if (isStageB) {
        stageState.stageBRawOutput = parsed as AiClassificationStageOutput;
      } else {
        const rawRecord = parsed as Record<string, unknown>;
        stageState.stageCReturnedRequirementArrays =
          "confirmedRequirements" in rawRecord ||
          "unclearRequirements" in rawRecord;
        stageState.stageCRawOutput = parsed as AiMissingInfoStageOutput;
      }

      return parsed;
    } catch (error) {
      metricsTarget.latencyMs = Math.round(performance.now() - startedAt);
      metricsTarget.tokenUsage = extractTokenUsage(capturedUsage);
      metricsTarget.requestOutcome = "failed";
      const errInfo = classifyError(error);
      metricsTarget.errorCategory = errInfo.category;
      metricsTarget.errorDetail = errInfo.detail;
      throw error;
    } finally {
      stageState.activeStage = null;
    }
  }

  const pipelineStartedAt = performance.now();
  try {
    const result = await analyzeRequirements(
      {
        projectId,
        projectName: brief.projectName,
        sourceLabel: brief.sourceLabel,
        sourceType: brief.sourceType,
        sourceText: brief.sourceText,
      },
      {
        generateStructured:
          interceptedGenerateStructured as typeof generateStructuredOutput,
        model: baseHandle.model,
      },
    );
    const totalPipelineLatencyMs = Math.round(
      performance.now() - pipelineStartedAt,
    );

    const stageARequirements = [
      ...(stageState.stageARawOutput?.confirmedRequirements ?? []),
      ...(stageState.stageARawOutput?.unclearRequirements ?? []),
    ];
    const rawStageBRequirements = [
      ...(stageState.stageBRawOutput?.confirmedRequirements ?? []),
      ...(stageState.stageBRawOutput?.unclearRequirements ?? []),
    ];
    const finalStageBRequirements = [
      ...result.structuredOutput.confirmedRequirements,
      ...result.structuredOutput.unclearRequirements,
    ];

    const {
      deltas,
      normalizationDowngradeCount,
      normalizedRequirementTempKeys,
      transitionsSummary,
    } = buildRequirementDeltas(
      brief,
      stageARequirements,
      rawStageBRequirements,
      finalStageBRequirements,
      result.requirements,
    );

    const groundingCheck = validateAnalysisGrounding(
      result.structuredOutput,
      brief.sourceText,
    );

    const tempKeysUnique = !groundingCheck.issues.some((issue) =>
      issue.code.startsWith("DUPLICATE_"),
    );
    const crossReferencesValid = !groundingCheck.issues.some((issue) =>
      issue.code.startsWith("INVALID_"),
    );
    const missingDecisionsHaveZeroEvidence = !groundingCheck.issues.some(
      (issue) => issue.code === "FABRICATED_MISSING_DECISION_EVIDENCE",
    );

    let evidenceItemsChecked = 0;
    let sourceMetadataMismatches = 0;
    for (const draft of result.requirements) {
      for (const ev of draft.requirement.evidence) {
        evidenceItemsChecked += 1;
        if (
          ev.sourceType !== brief.sourceType ||
          ev.sourceLabel !== brief.sourceLabel
        ) {
          sourceMetadataMismatches += 1;
        }
      }
    }

    const approvalAllPending = result.requirements.every(
      (draft) =>
        draft.requirement.approvalStatus === "pending" &&
        draft.requirement.approvedBy === null &&
        draft.requirement.approvedAt === null,
    );
    const deterministicScoringVerified = verifyDeterministicScoringForDrafts(
      result.requirements,
      finalStageBRequirements,
    );

    return {
      briefId: brief.briefId,
      briefTitle: brief.briefTitle,
      projectId,
      projectName: brief.projectName,
      modelName: result.modelMetadata.model,
      promptVersions: result.modelMetadata.promptVersions,
      sourceMetadata: {
        sourceType: brief.sourceType,
        sourceLabel: brief.sourceLabel,
        sourceTextCharacterCount: brief.sourceText.length,
        sourceText: brief.sourceText,
        expectedSignals: brief.expectedSignals,
      },
      overallPassed:
        groundingCheck.valid &&
        approvalAllPending &&
        deterministicScoringVerified &&
        sourceMetadataMismatches === 0 &&
        !stageState.stageCReturnedRequirementArrays,
      failureStage: null,
      failureCategory: null,
      failureDetail: null,
      stageA: stageAMetrics,
      stageB: stageBMetrics,
      stageC: stageCMetrics,
      combinedTotals: buildCombinedMetrics(
        [stageAMetrics, stageBMetrics, stageCMetrics],
        liveRequestCount,
        totalPipelineLatencyMs,
      ),
      stageAMetrics: {
        extractedConfirmed:
          stageState.stageARawOutput?.confirmedRequirements.length ?? 0,
        extractedUnclear:
          stageState.stageARawOutput?.unclearRequirements.length ?? 0,
        totalExtracted: stageARequirements.length,
        categoryDistribution: computeCategoryDistribution(stageARequirements),
        missingDecisionsCount:
          stageState.stageARawOutput?.missingDecisions.length ?? 0,
        clarificationQuestionsCount:
          stageState.stageARawOutput?.clarificationQuestions.length ?? 0,
      },
      stageBMetrics: {
        rawStageBConfirmed:
          stageState.stageBRawOutput?.confirmedRequirements.length ?? 0,
        rawStageBUnclear:
          stageState.stageBRawOutput?.unclearRequirements.length ?? 0,
        finalStageBConfirmed:
          result.structuredOutput.confirmedRequirements.length,
        finalStageBUnclear: result.structuredOutput.unclearRequirements.length,
        categoryDistribution: computeCategoryDistribution(
          finalStageBRequirements,
        ),
        unresolvedImplementationDetails:
          stageState.stageBRawOutput?.unresolvedImplementationDetails ?? [],
        normalizationDowngradeCount,
        normalizedRequirementTempKeys,
        transitionsSummary,
      },
      stageCMetrics: {
        missingDecisionsCount: result.missingDecisions.length,
        clarificationQuestionsCount: result.clarificationQuestions.length,
        stageCReturnedRequirementArrays:
          stageState.stageCReturnedRequirementArrays,
      },
      validation: {
        schemaPassed: true,
        groundingPassed: groundingCheck.valid,
        groundingIssues: groundingCheck.issues,
        validationIssues: [],
        tempKeysUnique,
        crossReferencesValid,
        missingDecisionsHaveZeroEvidence,
        approvalAllPending,
        deterministicScoringVerified,
        evidenceItemsChecked,
        sourceMetadataMismatches,
      },
      finalAnalysisSummary: result.analysisSummary,
      stageAToStageBDeltas: deltas,
      stageARawOutput: stageState.stageARawOutput,
      stageBRawOutput: stageState.stageBRawOutput,
      stageCRawOutput: stageState.stageCRawOutput,
      finalStructuredOutput: result.structuredOutput,
      finalRequirements: result.requirements,
    };
  } catch (error) {
    const totalPipelineLatencyMs = Math.round(
      performance.now() - pipelineStartedAt,
    );
    const errInfo = classifyError(error);
    const stageARequirements = [
      ...(stageState.stageARawOutput?.confirmedRequirements ?? []),
      ...(stageState.stageARawOutput?.unclearRequirements ?? []),
    ];
    const rawStageBRequirements = [
      ...(stageState.stageBRawOutput?.confirmedRequirements ?? []),
      ...(stageState.stageBRawOutput?.unclearRequirements ?? []),
    ];

    const {
      deltas,
      normalizationDowngradeCount,
      normalizedRequirementTempKeys,
      transitionsSummary,
    } = buildRequirementDeltas(
      brief,
      stageARequirements,
      rawStageBRequirements,
      rawStageBRequirements,
      [],
    );

    const failureStage: FullPipelineBriefRecord["failureStage"] =
      error instanceof GeminiGroundingError
        ? "stage_e_grounding"
        : stageState.activeStage ??
          (stageCMetrics.requestOutcome === "failed"
            ? "stage_c"
            : stageBMetrics.requestOutcome === "failed"
              ? "stage_b"
              : stageAMetrics.requestOutcome === "failed"
                ? "stage_a"
                : "unexpected");

    const schemaPassed =
      !(error instanceof GeminiInvalidOutputError) &&
      !(error instanceof ZodError);

    return {
      briefId: brief.briefId,
      briefTitle: brief.briefTitle,
      projectId,
      projectName: brief.projectName,
      modelName: baseHandle.model,
      promptVersions: {
        extraction: EXTRACTION_PROMPT_VERSION,
        classification: CLASSIFICATION_PROMPT_VERSION,
        missingInfo: MISSING_INFO_PROMPT_VERSION,
      },
      sourceMetadata: {
        sourceType: brief.sourceType,
        sourceLabel: brief.sourceLabel,
        sourceTextCharacterCount: brief.sourceText.length,
        sourceText: brief.sourceText,
        expectedSignals: brief.expectedSignals,
      },
      overallPassed: false,
      failureStage,
      failureCategory: errInfo.category,
      failureDetail: errInfo.detail,
      stageA: stageAMetrics,
      stageB: stageBMetrics,
      stageC: stageCMetrics,
      combinedTotals: buildCombinedMetrics(
        [stageAMetrics, stageBMetrics, stageCMetrics],
        liveRequestCount,
        totalPipelineLatencyMs,
      ),
      stageAMetrics: {
        extractedConfirmed:
          stageState.stageARawOutput?.confirmedRequirements.length ?? 0,
        extractedUnclear:
          stageState.stageARawOutput?.unclearRequirements.length ?? 0,
        totalExtracted: stageARequirements.length,
        categoryDistribution: computeCategoryDistribution(stageARequirements),
        missingDecisionsCount:
          stageState.stageARawOutput?.missingDecisions.length ?? 0,
        clarificationQuestionsCount:
          stageState.stageARawOutput?.clarificationQuestions.length ?? 0,
      },
      stageBMetrics: {
        rawStageBConfirmed:
          stageState.stageBRawOutput?.confirmedRequirements.length ?? 0,
        rawStageBUnclear:
          stageState.stageBRawOutput?.unclearRequirements.length ?? 0,
        finalStageBConfirmed:
          stageState.stageBRawOutput?.confirmedRequirements.length ?? 0,
        finalStageBUnclear:
          stageState.stageBRawOutput?.unclearRequirements.length ?? 0,
        categoryDistribution: computeCategoryDistribution(rawStageBRequirements),
        unresolvedImplementationDetails:
          stageState.stageBRawOutput?.unresolvedImplementationDetails ?? [],
        normalizationDowngradeCount,
        normalizedRequirementTempKeys,
        transitionsSummary,
      },
      stageCMetrics: {
        missingDecisionsCount:
          stageState.stageCRawOutput?.missingDecisions.length ?? 0,
        clarificationQuestionsCount:
          stageState.stageCRawOutput?.clarificationQuestions.length ?? 0,
        stageCReturnedRequirementArrays:
          stageState.stageCReturnedRequirementArrays,
      },
      validation: {
        schemaPassed,
        groundingPassed: false,
        groundingIssues: errInfo.groundingIssues,
        validationIssues: errInfo.validationIssues,
        tempKeysUnique: false,
        crossReferencesValid: false,
        missingDecisionsHaveZeroEvidence: false,
        approvalAllPending: true,
        deterministicScoringVerified: false,
        evidenceItemsChecked: 0,
        sourceMetadataMismatches: 0,
      },
      finalAnalysisSummary: null,
      stageAToStageBDeltas: deltas,
      stageARawOutput: stageState.stageARawOutput,
      stageBRawOutput: stageState.stageBRawOutput,
      stageCRawOutput: stageState.stageCRawOutput,
      finalStructuredOutput: null,
      finalRequirements: [],
    };
  }
}

function parseCliArgs(args: string[]): {
  briefIdFilter: string | null;
  outPath: string | null;
} {
  let briefIdFilter: string | null = null;
  let outPath: string | null = null;

  for (let i = 0; i < args.length; i += 1) {
    const arg = args[i];
    if (!arg) continue;

    if (arg.startsWith("--brief=")) {
      briefIdFilter = arg.slice("--brief=".length).trim() || null;
    } else if (arg === "--brief" && args[i + 1]) {
      briefIdFilter = args[i + 1]!.trim() || null;
      i += 1;
    } else if (arg.startsWith("--out=")) {
      outPath = arg.slice("--out=".length).trim() || null;
    } else if (arg === "--out" && args[i + 1]) {
      outPath = args[i + 1]!.trim() || null;
      i += 1;
    }
  }

  return { briefIdFilter, outPath };
}

export async function runFullPipelineEvaluation(
  cliArgs: string[] = [],
): Promise<FullPipelineEvalRunReport> {
  const { briefIdFilter, outPath } = parseCliArgs(cliArgs);

  const previousNodeEnv = process.env.NODE_ENV;
  let loadedEnvFiles: string[] = [];
  try {
    if (previousNodeEnv === "test") {
      (process.env as Record<string, string | undefined>).NODE_ENV =
        "development";
    }
    const envLoadResult = loadEnvConfig(
      process.cwd(),
      true,
      console,
      previousNodeEnv === "test",
    );
    loadedEnvFiles = envLoadResult.loadedEnvFiles.map((file) => file.path);
  } finally {
    if (previousNodeEnv === undefined) {
      delete (process.env as Record<string, string | undefined>).NODE_ENV;
    } else {
      (process.env as Record<string, string | undefined>).NODE_ENV =
        previousNodeEnv;
    }
  }

  const briefs = briefIdFilter
    ? EVALUATION_BRIEFS.filter((item) => item.briefId === briefIdFilter)
    : [...EVALUATION_BRIEFS];

  if (briefs.length === 0) {
    throw new Error(
      `No evaluation brief matched filter "${briefIdFilter}". Available: ${EVALUATION_BRIEFS.map((b) => b.briefId).join(", ")}`,
    );
  }

  const baseHandle = requireGeminiClient();
  const results: FullPipelineBriefRecord[] = [];

  for (const brief of briefs) {
    const record = await evaluateFullPipelineForBrief(brief, baseHandle);
    results.push(record);
  }

  const passedBriefCount = results.filter((item) => item.overallPassed).length;
  const totalLiveRequests = results.reduce(
    (sum, item) => sum + item.combinedTotals.totalLiveRequests,
    0,
  );

  const report: FullPipelineEvalRunReport = {
    executedAt: new Date().toISOString(),
    modelName: baseHandle.model,
    promptVersions: {
      extraction: EXTRACTION_PROMPT_VERSION,
      classification: CLASSIFICATION_PROMPT_VERSION,
      missingInfo: MISSING_INFO_PROMPT_VERSION,
    },
    loadedEnvFiles,
    briefCount: results.length,
    passedBriefCount,
    failedBriefCount: results.length - passedBriefCount,
    totalLiveRequests,
    results,
  };

  if (outPath) {
    const resolvedOutPath = resolve(process.cwd(), outPath);
    await mkdir(dirname(resolvedOutPath), { recursive: true });
    await writeFile(
      resolvedOutPath,
      `${JSON.stringify(report, null, 2)}\n`,
      "utf8",
    );
  }

  const conciseSummary = results.map((item) => ({
    briefId: item.briefId,
    modelName: item.modelName,
    promptVersions: item.promptVersions,
    overallPassed: item.overallPassed,
    failureStage: item.failureStage,
    failureCategory: item.failureCategory,
    stageAOutcome: item.stageA.requestOutcome,
    stageALatencyMs: item.stageA.latencyMs,
    stageATokens: item.stageA.tokenUsage,
    stageBOutcome: item.stageB.requestOutcome,
    stageBLatencyMs: item.stageB.latencyMs,
    stageBTokens: item.stageB.tokenUsage,
    stageCOutcome: item.stageC.requestOutcome,
    stageCLatencyMs: item.stageC.latencyMs,
    stageCTokens: item.stageC.tokenUsage,
    combinedTotals: item.combinedTotals,
    stageAMetrics: item.stageAMetrics,
    stageBMetrics: item.stageBMetrics,
    stageCMetrics: item.stageCMetrics,
    validation: item.validation,
    finalAnalysisSummary: item.finalAnalysisSummary,
  }));

  console.info(
    JSON.stringify(
      {
        executedAt: report.executedAt,
        modelName: report.modelName,
        promptVersions: report.promptVersions,
        loadedEnvFiles: report.loadedEnvFiles,
        briefCount: report.briefCount,
        passedBriefCount: report.passedBriefCount,
        failedBriefCount: report.failedBriefCount,
        totalLiveRequests: report.totalLiveRequests,
        results: conciseSummary,
        ...(outPath ? { savedReportPath: outPath } : {}),
      },
      null,
      2,
    ),
  );

  return report;
}
