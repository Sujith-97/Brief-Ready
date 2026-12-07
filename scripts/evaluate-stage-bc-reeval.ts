import { mkdir, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import nextEnv from "@next/env";
import type { GenerateContentResponse } from "@google/genai";
import { ZodError, z } from "zod";
import {
  AI_CLASSIFICATION_STAGE_JSON_SCHEMA,
  aiClassificationStageOutputSchema,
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
import { buildImportanceAssessment } from "@/lib/scoring/importance";
import {
  generateStructuredOutput,
  type GenerateStructuredOutputOptions,
} from "@/lib/gemini/structured-output";
import {
  CLASSIFICATION_PROMPT_VERSION,
  EXTRACTION_PROMPT_VERSION,
  MISSING_INFO_PROMPT_VERSION,
} from "@/prompts";
import type {
  AiClarificationQuestion,
  AiExtractedRequirement,
  AiMissingDecision,
  RequirementClassification,
} from "@/types";
import {
  EVALUATION_BRIEFS,
  MILESTONE_6A_EXTRACTION_BASELINE,
  type EvaluationBriefFixture,
} from "../tests/fixtures/ai-evaluation";

const { loadEnvConfig } = nextEnv;

const REEVAL_PROJECT_IDS: Record<string, string> = {
  "brief-a-ecommerce": "11111111-1111-4111-8111-111111111111",
  "brief-b-college": "22222222-2222-4222-8222-222222222222",
  "brief-c-freelancer": "33333333-3333-4333-8333-333333333333",
};

export interface StageTokenUsage {
  promptTokenCount: number | null;
  candidatesTokenCount: number | null;
  thoughtsTokenCount: number | null;
  totalTokenCount: number | null;
}

export interface StageCallMetrics {
  promptVersion: string;
  requestOutcome: "success" | "failed" | "not_run";
  latencyMs: number | null;
  tokenUsage: StageTokenUsage | null;
  errorCategory: string | null;
  errorDetail: string | null;
}

export interface StageBDeltaItem {
  tempKey: string;
  stageAClassification: RequirementClassification | null;
  rawStageBClassification: RequirementClassification | null;
  normalizedByApplication: boolean;
  stageBClassification: RequirementClassification | null;
  transition: string;
  title: string | null;
  titleChanged: boolean;
  descriptionChanged: boolean;
  evidenceExcerptChanged: boolean;
  sourceMetadataPreserved: boolean;
  stageAAmbiguityNotes: string | null;
  rawStageBAmbiguityNotes: string | null;
  stageBAmbiguityNotes: string | null;
  approvalStatus: string | null;
  weightedScore: number | null;
  priorityBand: string | null;
  deterministicScoreMatches: boolean | null;
}

export interface StageBNormalizationSummary {
  normalizationDowngradeCount: number;
  normalizedRequirementTempKeys: string[];
}

export interface StageBCBriefReevalRecord {
  briefId: string;
  briefTitle: string;
  projectName: string;
  modelName: string;
  promptVersions: {
    extractionBaseline: string;
    classification: string;
    missingInfo: string;
  };
  overallPassed: boolean;
  failureStage: "stage_b" | "stage_c" | "stage_e_grounding" | "unexpected" | null;
  failureCategory: string | null;
  failureDetail: string | null;
  stageB: StageCallMetrics;
  stageC: StageCallMetrics;
  combinedTotals: {
    totalLiveRequests: number;
    totalLatencyMs: number;
    promptTokenCount: number | null;
    candidatesTokenCount: number | null;
    totalTokenCount: number | null;
  };
  validation: {
    schemaPassed: boolean;
    groundingPassed: boolean;
    groundingIssues: GeminiGroundingIssue[];
    validationIssues: GeminiValidationIssue[];
    approvalAllPending: boolean;
    deterministicScoringAuthoritative: boolean;
    sourceMetadataMismatches: number;
  };
  counts: {
    stageAConfirmed: number;
    stageAUnclear: number;
    stageAMissingDecisions: number;
    rawStageBConfirmed: number;
    rawStageBUnclear: number;
    stageBConfirmed: number;
    stageBUnclear: number;
    stageCMissingDecisions: number;
    stageCClarificationQuestions: number;
  };
  stageBTransitionsSummary: {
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
  stageBUnresolvedImplementationDetails: AiUnresolvedImplementationDetail[];
  stageBNormalizationSummary: StageBNormalizationSummary;
  finalAnalysisSummary: string | null;
  requirementDeltas: StageBDeltaItem[];
  stageBMissingDecisions: AiMissingDecision[];
  stageCMissingDecisions: AiMissingDecision[];
  stageCClarificationQuestions: AiClarificationQuestion[];
  finalRequirements: AnalyzedRequirementDraft[];
  stageCReturnedRequirementArrays: boolean;
  stageBRawOutput: AiClassificationStageOutput | null;
  stageCRawOutput: AiMissingInfoStageOutput | null;
}

export interface StageBCReevalRunReport {
  executedAt: string;
  modelName: string;
  promptVersions: {
    extractionBaseline: string;
    classification: string;
    missingInfo: string;
  };
  loadedEnvFiles: string[];
  briefCount: number;
  passedBriefCount: number;
  failedBriefCount: number;
  results: StageBCBriefReevalRecord[];
}

function extractTokenUsage(
  usage: GenerateContentResponse["usageMetadata"] | undefined,
): StageTokenUsage | null {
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
      detail: issues.map((issue) => `${issue.path}: ${issue.message}`).join("; "),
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
  const rawStageBByKey = new Map(rawStageBRequirements.map((r) => [r.tempKey, r]));
  const stageBByKey = new Map(finalStageBRequirements.map((r) => [r.tempKey, r]));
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

  const deltas: StageBDeltaItem[] = [];

  for (const key of allKeys) {
    const before = stageAByKey.get(key) ?? null;
    const rawStageB = rawStageBByKey.get(key) ?? null;
    const after = stageBByKey.get(key) ?? null;
    const draft = draftByKey.get(key) ?? null;

    if (before && !after) droppedTempKeys.push(key);
    if (!before && after) addedTempKeys.push(key);

    if (before && after) {
      if (before.classification === "confirmed" && after.classification === "confirmed") {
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
      stageBClassification: after?.classification ?? null,
      transition,
      title: after?.title ?? rawStageB?.title ?? before?.title ?? null,
      titleChanged,
      descriptionChanged,
      evidenceExcerptChanged,
      sourceMetadataPreserved,
      stageAAmbiguityNotes: before?.ambiguityNotes ?? null,
      rawStageBAmbiguityNotes: rawStageB?.ambiguityNotes ?? null,
      stageBAmbiguityNotes: after?.ambiguityNotes ?? null,
      approvalStatus: draft?.approvalStatus ?? null,
      weightedScore: draft?.importance.weightedScore ?? null,
      priorityBand: draft?.importance.priorityBand ?? null,
      deterministicScoreMatches,
    });
  }

  return {
    deltas,
    stageBNormalizationSummary: {
      normalizationDowngradeCount: normalizedRequirementTempKeys.length,
      normalizedRequirementTempKeys,
    },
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

function sumNullable(a: number | null, b: number | null): number | null {
  if (a === null && b === null) return null;
  return (a ?? 0) + (b ?? 0);
}

async function evaluateBriefStageBC(
  brief: EvaluationBriefFixture,
  baseHandle: GeminiClientHandle,
): Promise<StageBCBriefReevalRecord> {
  const baseline = MILESTONE_6A_EXTRACTION_BASELINE[brief.briefId];
  if (!baseline) {
    throw new Error(
      `Missing Milestone 6A baseline fixture for brief "${brief.briefId}".`,
    );
  }

  const stageABaseline = baseline.extractedOutput;
  const stageARequirements = [
    ...stageABaseline.confirmedRequirements,
    ...stageABaseline.unclearRequirements,
  ];

  const stageBMetrics: StageCallMetrics = {
    promptVersion: CLASSIFICATION_PROMPT_VERSION,
    requestOutcome: "not_run",
    latencyMs: null,
    tokenUsage: null,
    errorCategory: null,
    errorDetail: null,
  };

  const stageCMetrics: StageCallMetrics = {
    promptVersion: MISSING_INFO_PROMPT_VERSION,
    requestOutcome: "not_run",
    latencyMs: null,
    tokenUsage: null,
    errorCategory: null,
    errorDetail: null,
  };

  const stageState: {
    stageBRawOutput: AiClassificationStageOutput | null;
    stageCRawOutput: AiMissingInfoStageOutput | null;
    stageCReturnedRequirementArrays: boolean;
    activeStage: "stage_b" | "stage_c" | null;
  } = {
    stageBRawOutput: null,
    stageCRawOutput: null,
    stageCReturnedRequirementArrays: false,
    activeStage: null,
  };
  let liveRequestCount = 0;

  async function interceptedGenerateStructured<TSchema extends z.ZodTypeAny>(
    options: GenerateStructuredOutputOptions<TSchema>,
  ): Promise<z.output<TSchema>> {
    // Stage A uses frozen Milestone 6A baseline without calling Gemini.
    if (options.userPrompt.includes(EXTRACTION_PROMPT_VERSION)) {
      return options.schema.parse(structuredClone(stageABaseline));
    }

    const isStageB = options.userPrompt.includes(CLASSIFICATION_PROMPT_VERSION);
    const isStageC = options.userPrompt.includes(MISSING_INFO_PROMPT_VERSION);

    if (!isStageB && !isStageC) {
      throw new Error("Unrecognized stage prompt passed by analyzeRequirements.");
    }

    if (isStageB) {
      if (options.responseJsonSchema !== AI_CLASSIFICATION_STAGE_JSON_SCHEMA) {
        throw new Error(
          "Preflight assertion failed: Stage B responseJsonSchema must strictly equal AI_CLASSIFICATION_STAGE_JSON_SCHEMA.",
        );
      }
      if ((options.schema as unknown) !== aiClassificationStageOutputSchema) {
        throw new Error(
          "Preflight assertion failed: Stage B schema must strictly equal aiClassificationStageOutputSchema.",
        );
      }
    }

    stageState.activeStage = isStageB ? "stage_b" : "stage_c";
    const metricsTarget = isStageB ? stageBMetrics : stageCMetrics;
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

      if (isStageB) {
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

  const projectId =
    REEVAL_PROJECT_IDS[brief.briefId] ?? "99999999-9999-4999-8999-999999999999";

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

    const rawStageBAllRequirements = [
      ...(stageState.stageBRawOutput?.confirmedRequirements ?? []),
      ...(stageState.stageBRawOutput?.unclearRequirements ?? []),
    ];
    const stageBAllRequirements = [
      ...result.structuredOutput.confirmedRequirements,
      ...result.structuredOutput.unclearRequirements,
    ];

    const { deltas, stageBNormalizationSummary, transitionsSummary } =
      buildRequirementDeltas(
        brief,
        stageARequirements,
        rawStageBAllRequirements,
        stageBAllRequirements,
        result.requirements,
      );

    let metadataMismatches = 0;
    for (const draft of result.requirements) {
      for (const ev of draft.requirement.evidence) {
        if (
          ev.sourceType !== brief.sourceType ||
          ev.sourceLabel !== brief.sourceLabel
        ) {
          metadataMismatches += 1;
        }
      }
    }

    const approvalAllPending = result.requirements.every(
      (draft) =>
        draft.requirement.approvalStatus === "pending" &&
        draft.requirement.approvedBy === null &&
        draft.requirement.approvedAt === null,
    );
    const deterministicScoringAuthoritative = deltas.every(
      (d) => d.deterministicScoreMatches !== false,
    );

    return {
      briefId: brief.briefId,
      briefTitle: brief.briefTitle,
      projectName: brief.projectName,
      modelName: baseHandle.model,
      promptVersions: {
        extractionBaseline: baseline.promptVersion,
        classification: CLASSIFICATION_PROMPT_VERSION,
        missingInfo: MISSING_INFO_PROMPT_VERSION,
      },
      overallPassed: true,
      failureStage: null,
      failureCategory: null,
      failureDetail: null,
      stageB: stageBMetrics,
      stageC: stageCMetrics,
      combinedTotals: {
        totalLiveRequests: liveRequestCount,
        totalLatencyMs:
          (stageBMetrics.latencyMs ?? 0) + (stageCMetrics.latencyMs ?? 0),
        promptTokenCount: sumNullable(
          stageBMetrics.tokenUsage?.promptTokenCount ?? null,
          stageCMetrics.tokenUsage?.promptTokenCount ?? null,
        ),
        candidatesTokenCount: sumNullable(
          stageBMetrics.tokenUsage?.candidatesTokenCount ?? null,
          stageCMetrics.tokenUsage?.candidatesTokenCount ?? null,
        ),
        totalTokenCount: sumNullable(
          stageBMetrics.tokenUsage?.totalTokenCount ?? null,
          stageCMetrics.tokenUsage?.totalTokenCount ?? null,
        ),
      },
      validation: {
        schemaPassed: true,
        groundingPassed: true,
        groundingIssues: [],
        validationIssues: [],
        approvalAllPending,
        deterministicScoringAuthoritative,
        sourceMetadataMismatches: metadataMismatches,
      },
      counts: {
        stageAConfirmed: stageABaseline.confirmedRequirements.length,
        stageAUnclear: stageABaseline.unclearRequirements.length,
        stageAMissingDecisions: stageABaseline.missingDecisions.length,
        rawStageBConfirmed:
          stageState.stageBRawOutput?.confirmedRequirements.length ?? 0,
        rawStageBUnclear:
          stageState.stageBRawOutput?.unclearRequirements.length ?? 0,
        stageBConfirmed: result.structuredOutput.confirmedRequirements.length,
        stageBUnclear: result.structuredOutput.unclearRequirements.length,
        stageCMissingDecisions: result.missingDecisions.length,
        stageCClarificationQuestions: result.clarificationQuestions.length,
      },
      stageBTransitionsSummary: transitionsSummary,
      stageBUnresolvedImplementationDetails:
        stageState.stageBRawOutput?.unresolvedImplementationDetails ?? [],
      stageBNormalizationSummary,
      finalAnalysisSummary: result.analysisSummary,
      requirementDeltas: deltas,
      stageBMissingDecisions: stageState.stageBRawOutput?.missingDecisions ?? [],
      stageCMissingDecisions: result.missingDecisions,
      stageCClarificationQuestions: result.clarificationQuestions,
      finalRequirements: result.requirements,
      stageCReturnedRequirementArrays: stageState.stageCReturnedRequirementArrays,
      stageBRawOutput: stageState.stageBRawOutput,
      stageCRawOutput: stageState.stageCRawOutput,
    };
  } catch (error) {
    const errInfo = classifyError(error);
    const stageBAllRequirements = [
      ...(stageState.stageBRawOutput?.confirmedRequirements ?? []),
      ...(stageState.stageBRawOutput?.unclearRequirements ?? []),
    ];
    const { deltas, stageBNormalizationSummary, transitionsSummary } =
      buildRequirementDeltas(
        brief,
        stageARequirements,
        stageBAllRequirements,
        stageBAllRequirements,
        [],
      );

    const failureStage: StageBCBriefReevalRecord["failureStage"] =
      error instanceof GeminiGroundingError
        ? "stage_e_grounding"
        : stageState.activeStage ??
          (stageCMetrics.requestOutcome === "failed"
            ? "stage_c"
            : stageBMetrics.requestOutcome === "failed"
              ? "stage_b"
              : "unexpected");

    const schemaPassed =
      stageBMetrics.requestOutcome === "success" &&
      stageCMetrics.requestOutcome === "success" &&
      !(error instanceof GeminiInvalidOutputError) &&
      !(error instanceof ZodError);

    return {
      briefId: brief.briefId,
      briefTitle: brief.briefTitle,
      projectName: brief.projectName,
      modelName: baseHandle.model,
      promptVersions: {
        extractionBaseline: baseline.promptVersion,
        classification: CLASSIFICATION_PROMPT_VERSION,
        missingInfo: MISSING_INFO_PROMPT_VERSION,
      },
      overallPassed: false,
      failureStage,
      failureCategory: errInfo.category,
      failureDetail: errInfo.detail,
      stageB: stageBMetrics,
      stageC: stageCMetrics,
      combinedTotals: {
        totalLiveRequests: liveRequestCount,
        totalLatencyMs:
          (stageBMetrics.latencyMs ?? 0) + (stageCMetrics.latencyMs ?? 0),
        promptTokenCount: sumNullable(
          stageBMetrics.tokenUsage?.promptTokenCount ?? null,
          stageCMetrics.tokenUsage?.promptTokenCount ?? null,
        ),
        candidatesTokenCount: sumNullable(
          stageBMetrics.tokenUsage?.candidatesTokenCount ?? null,
          stageCMetrics.tokenUsage?.candidatesTokenCount ?? null,
        ),
        totalTokenCount: sumNullable(
          stageBMetrics.tokenUsage?.totalTokenCount ?? null,
          stageCMetrics.tokenUsage?.totalTokenCount ?? null,
        ),
      },
      validation: {
        schemaPassed,
        groundingPassed: false,
        groundingIssues: errInfo.groundingIssues,
        validationIssues: errInfo.validationIssues,
        approvalAllPending: true,
        deterministicScoringAuthoritative: true,
        sourceMetadataMismatches: 0,
      },
      counts: {
        stageAConfirmed: stageABaseline.confirmedRequirements.length,
        stageAUnclear: stageABaseline.unclearRequirements.length,
        stageAMissingDecisions: stageABaseline.missingDecisions.length,
        rawStageBConfirmed:
          stageState.stageBRawOutput?.confirmedRequirements.length ?? 0,
        rawStageBUnclear:
          stageState.stageBRawOutput?.unclearRequirements.length ?? 0,
        stageBConfirmed: stageState.stageBRawOutput?.confirmedRequirements.length ?? 0,
        stageBUnclear: stageState.stageBRawOutput?.unclearRequirements.length ?? 0,
        stageCMissingDecisions:
          stageState.stageCRawOutput?.missingDecisions.length ?? 0,
        stageCClarificationQuestions:
          stageState.stageCRawOutput?.clarificationQuestions.length ?? 0,
      },
      stageBTransitionsSummary: transitionsSummary,
      stageBUnresolvedImplementationDetails:
        stageState.stageBRawOutput?.unresolvedImplementationDetails ?? [],
      stageBNormalizationSummary,
      finalAnalysisSummary: null,
      requirementDeltas: deltas,
      stageBMissingDecisions: stageState.stageBRawOutput?.missingDecisions ?? [],
      stageCMissingDecisions: stageState.stageCRawOutput?.missingDecisions ?? [],
      stageCClarificationQuestions:
        stageState.stageCRawOutput?.clarificationQuestions ?? [],
      finalRequirements: [],
      stageCReturnedRequirementArrays: stageState.stageCReturnedRequirementArrays,
      stageBRawOutput: stageState.stageBRawOutput,
      stageCRawOutput: stageState.stageCRawOutput,
    };
  }
}

export async function runStageBCReevaluation(
  cliArgs: string[] = [],
): Promise<StageBCReevalRunReport> {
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
  const results: StageBCBriefReevalRecord[] = [];

  for (const brief of briefs) {
    const record = await evaluateBriefStageBC(brief, baseHandle);
    results.push(record);
  }

  const passedBriefCount = results.filter((item) => item.overallPassed).length;

  const report: StageBCReevalRunReport = {
    executedAt: new Date().toISOString(),
    modelName: baseHandle.model,
    promptVersions: {
      extractionBaseline: EXTRACTION_PROMPT_VERSION,
      classification: CLASSIFICATION_PROMPT_VERSION,
      missingInfo: MISSING_INFO_PROMPT_VERSION,
    },
    loadedEnvFiles,
    briefCount: results.length,
    passedBriefCount,
    failedBriefCount: results.length - passedBriefCount,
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
    stageBOutcome: item.stageB.requestOutcome,
    stageBLatencyMs: item.stageB.latencyMs,
    stageBTokens: item.stageB.tokenUsage,
    stageCOutcome: item.stageC.requestOutcome,
    stageCLatencyMs: item.stageC.latencyMs,
    stageCTokens: item.stageC.tokenUsage,
    counts: item.counts,
    stageBTransitionsSummary: item.stageBTransitionsSummary,
    stageBUnresolvedImplementationDetails:
      item.stageBUnresolvedImplementationDetails,
    stageBNormalizationSummary: item.stageBNormalizationSummary,
    finalAnalysisSummary: item.finalAnalysisSummary,
    validation: item.validation,
    stageCReturnedRequirementArrays: item.stageCReturnedRequirementArrays,
    stageCMissingDecisionTitles: item.stageCMissingDecisions.map((d) => d.title),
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
        results: conciseSummary,
        ...(outPath ? { savedReportPath: outPath } : {}),
      },
      null,
      2,
    ),
  );

  return report;
}
