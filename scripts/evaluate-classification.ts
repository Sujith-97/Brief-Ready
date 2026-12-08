import { mkdir, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import nextEnv from "@next/env";
import type { GenerateContentResponse } from "@google/genai";
import { ZodError } from "zod";
import {
  AI_CLASSIFICATION_STAGE_JSON_SCHEMA,
  aiClassificationStageOutputSchema,
  sanitizeCandidatesForClassification,
  validateAndNormalizeStageBClassification,
} from "@/lib/ai/analyze-requirements";
import { requireGeminiClient, type GeminiClientHandle } from "@/lib/gemini/client";
import {
  GeminiConfigurationError,
  GeminiInvalidOutputError,
  GeminiTimeoutError,
  GeminiUpstreamError,
  sanitizeGeminiErrorMessage,
  type GeminiGroundingIssue,
  type GeminiInvalidOutputReason,
  type GeminiValidationIssue,
} from "@/lib/gemini/errors";
import { validateAnalysisGrounding } from "@/lib/gemini/grounding";
import { generateStructuredOutput } from "@/lib/gemini/structured-output";
import { buildImportanceAssessment } from "@/lib/scoring/importance";
import {
  buildClassificationPromptParts,
  CLASSIFICATION_PROMPT_VERSION,
} from "@/prompts";
import type {
  AiAnalysisStructuredOutput,
  AiExtractedRequirement,
  RequirementClassification,
} from "@/types";
import {
  EVALUATION_BRIEFS,
  MILESTONE_6A_EXTRACTION_BASELINE,
  type EvaluationBriefFixture,
} from "../tests/fixtures/ai-evaluation";

const { loadEnvConfig } = nextEnv;

export interface ClassificationTokenUsage {
  promptTokenCount: number | null;
  candidatesTokenCount: number | null;
  thoughtsTokenCount: number | null;
  totalTokenCount: number | null;
}

export interface ClassificationRequirementDelta {
  tempKey: string;
  stageAClassification: RequirementClassification | null;
  stageBClassification: RequirementClassification | null;
  transition: string;
  stageATitle: string | null;
  stageBTitle: string | null;
  titleChanged: boolean;
  descriptionChanged: boolean;
  evidenceExcerptChanged: boolean;
  stageACategory: string | null;
  stageBCategory: string | null;
  stageAAmbiguityNotes: string | null;
  stageBAmbiguityNotes: string | null;
  computedWeightedScore: number | null;
  computedPriorityBand: string | null;
}

export interface ClassificationBriefEvaluationRecord {
  briefId: string;
  briefTitle: string;
  projectName: string;
  modelName: string;
  extractionBaselineModel: string;
  extractionPromptVersion: string;
  classificationPromptVersion: string;
  requestOutcome: "success" | "failed";
  errorCategory: string | null;
  upstreamStatus: number | null;
  errorDetail: string | null;
  latencyMs: number;
  tokenUsage: ClassificationTokenUsage | null;
  schemaValidation: {
    passed: boolean;
    reason: GeminiInvalidOutputReason | null;
    validationIssues: GeminiValidationIssue[];
  };
  evidenceGrounding: {
    passed: boolean;
    issues: GeminiGroundingIssue[];
  };
  tempKeyIntegrity: {
    passed: boolean;
    issues: GeminiGroundingIssue[];
  };
  referenceIntegrity: {
    passed: boolean;
    issues: GeminiGroundingIssue[];
  };
  sourceMetadataCheck: {
    totalEvidenceItems: number;
    sourceTypeMismatches: number;
    sourceLabelMismatches: number;
  };
  counts: {
    inputCandidates: number;
    stageAConfirmed: number;
    stageAUnclear: number;
    stageAMissingDecisions: number;
    stageBConfirmed: number;
    stageBUnclear: number;
    stageBMissingDecisions: number;
    stageBClarificationQuestions: number;
  };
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
  deltas: ClassificationRequirementDelta[];
  overallClassificationPassed: boolean;
  classifiedOutput: AiAnalysisStructuredOutput | null;
}

export interface ClassificationEvaluationRunReport {
  executedAt: string;
  modelName: string;
  classificationPromptVersion: string;
  loadedEnvFiles: string[];
  briefCount: number;
  passedBriefCount: number;
  failedBriefCount: number;
  results: ClassificationBriefEvaluationRecord[];
}

const EVIDENCE_GROUNDING_CODES = new Set<string>([
  "EMPTY_SOURCE_TEXT",
  "MISSING_EVIDENCE",
  "EMPTY_EVIDENCE_EXCERPT",
  "UNGROUNDED_EVIDENCE_EXCERPT",
  "CLASSIFICATION_BUCKET_MISMATCH",
  "FABRICATED_MISSING_DECISION_EVIDENCE",
]);

const TEMP_KEY_CODES = new Set<string>([
  "DUPLICATE_REQUIREMENT_TEMP_KEY",
  "DUPLICATE_MISSING_DECISION_TEMP_KEY",
  "DUPLICATE_CLARIFICATION_TEMP_KEY",
]);

const REFERENCE_INTEGRITY_CODES = new Set<string>([
  "INVALID_RELATED_REQUIREMENT_REF",
  "INVALID_CLARIFICATION_REQUIREMENT_REF",
  "INVALID_CLARIFICATION_MISSING_DECISION_REF",
]);

function extractTokenUsage(
  usage: GenerateContentResponse["usageMetadata"] | undefined,
): ClassificationTokenUsage | null {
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

function classifyRequestError(error: unknown): {
  category: string;
  upstreamStatus: number | null;
  detail: string;
  schemaReason: GeminiInvalidOutputReason | null;
  validationIssues: GeminiValidationIssue[];
} {
  if (error instanceof GeminiConfigurationError) {
    return {
      category: "CONFIGURATION_ERROR",
      upstreamStatus: null,
      detail: sanitizeGeminiErrorMessage(error.message),
      schemaReason: null,
      validationIssues: [],
    };
  }

  if (error instanceof GeminiTimeoutError) {
    return {
      category: "TIMEOUT_ERROR",
      upstreamStatus: null,
      detail: `${sanitizeGeminiErrorMessage(error.message)} (timeoutMs=${error.timeoutMs})`,
      schemaReason: null,
      validationIssues: [],
    };
  }

  if (error instanceof GeminiInvalidOutputError) {
    return {
      category: `MALFORMED_RESPONSE_ERROR:${error.reason}`,
      upstreamStatus: null,
      detail: sanitizeGeminiErrorMessage(error.message),
      schemaReason: error.reason,
      validationIssues: error.validationIssues ?? [],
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
      upstreamStatus: null,
      detail: issues.map((issue) => `${issue.path}: ${issue.message}`).join("; "),
      schemaReason: "SCHEMA_VALIDATION_FAILED",
      validationIssues: issues,
    };
  }

  if (error instanceof GeminiUpstreamError) {
    const detail = sanitizeGeminiErrorMessage(error.message);
    if (
      error.upstreamStatus === 401 ||
      error.upstreamStatus === 403 ||
      /api[ _-]?key|unauthenticated|permission denied/i.test(detail)
    ) {
      return {
        category: "AUTHENTICATION_ERROR",
        upstreamStatus: error.upstreamStatus ?? null,
        detail,
        schemaReason: null,
        validationIssues: [],
      };
    }

    if (
      error.upstreamStatus === 429 ||
      /quota|rate limit|resource_exhausted/i.test(detail)
    ) {
      return {
        category: "QUOTA_ERROR",
        upstreamStatus: error.upstreamStatus ?? null,
        detail,
        schemaReason: null,
        validationIssues: [],
      };
    }

    return {
      category: "UPSTREAM_ERROR",
      upstreamStatus: error.upstreamStatus ?? null,
      detail,
      schemaReason: null,
      validationIssues: [],
    };
  }

  return {
    category: "UNEXPECTED_ERROR",
    upstreamStatus: null,
    detail:
      error instanceof Error
        ? sanitizeGeminiErrorMessage(error.message)
        : "Unknown unexpected error.",
    schemaReason: null,
    validationIssues: [],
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

function compareBaselineVsClassified(
  stageARequirements: AiExtractedRequirement[],
  stageBRequirements: AiExtractedRequirement[],
) {
  const stageAByKey = new Map<string, AiExtractedRequirement>(
    stageARequirements.map((item) => [item.tempKey, item]),
  );
  const stageBByKey = new Map<string, AiExtractedRequirement>(
    stageBRequirements.map((item) => [item.tempKey, item]),
  );

  const orderedKeys = [
    ...stageARequirements.map((item) => item.tempKey),
    ...stageBRequirements
      .filter((item) => !stageAByKey.has(item.tempKey))
      .map((item) => item.tempKey),
  ];

  const uniqueKeys = [...new Set(orderedKeys)];
  const deltas: ClassificationRequirementDelta[] = [];

  let unchangedConfirmed = 0;
  let unchangedUnclear = 0;
  let confirmedToUnclear = 0;
  let unclearToConfirmed = 0;
  let rewrittenTitles = 0;
  let rewrittenDescriptions = 0;
  let changedEvidenceExcerpts = 0;
  const droppedTempKeys: string[] = [];
  const addedTempKeys: string[] = [];

  for (const key of uniqueKeys) {
    const before = stageAByKey.get(key) ?? null;
    const after = stageBByKey.get(key) ?? null;

    if (before && !after) {
      droppedTempKeys.push(key);
    } else if (!before && after) {
      addedTempKeys.push(key);
    }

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

    const importance = after
      ? buildImportanceAssessment(after.importanceFactors, after.ambiguityNotes)
      : null;

    const transition =
      before && after
        ? `${before.classification} -> ${after.classification}`
        : before
          ? `${before.classification} -> DROPPED`
          : `ADDED -> ${after!.classification}`;

    deltas.push({
      tempKey: key,
      stageAClassification: before?.classification ?? null,
      stageBClassification: after?.classification ?? null,
      transition,
      stageATitle: before?.title ?? null,
      stageBTitle: after?.title ?? null,
      titleChanged,
      descriptionChanged,
      evidenceExcerptChanged,
      stageACategory: before?.category ?? null,
      stageBCategory: after?.category ?? null,
      stageAAmbiguityNotes: before?.ambiguityNotes ?? null,
      stageBAmbiguityNotes: after?.ambiguityNotes ?? null,
      computedWeightedScore: importance?.weightedScore ?? null,
      computedPriorityBand: importance?.priorityBand ?? null,
    });
  }

  return {
    deltas,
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

async function evaluateClassificationForBrief(
  brief: EvaluationBriefFixture,
  baseHandle: GeminiClientHandle,
): Promise<ClassificationBriefEvaluationRecord> {
  const baseline = MILESTONE_6A_EXTRACTION_BASELINE[brief.briefId];
  if (!baseline) {
    throw new Error(
      `Missing Milestone 6A baseline fixture for brief "${brief.briefId}".`,
    );
  }

  const stageAOutput = baseline.extractedOutput;
  const extractedCandidates = [
    ...stageAOutput.confirmedRequirements,
    ...stageAOutput.unclearRequirements,
  ];
  const sanitizedCandidates =
    sanitizeCandidatesForClassification(extractedCandidates);

  const promptParts = buildClassificationPromptParts({
    projectName: brief.projectName,
    candidateCount: sanitizedCandidates.length,
    serializedCandidates: JSON.stringify(sanitizedCandidates),
    sources: [
      {
        sourceLabel: brief.sourceLabel,
        sourceType: brief.sourceType,
        sourceText: brief.sourceText,
      },
    ],
  });

  let capturedUsage: GenerateContentResponse["usageMetadata"] | undefined;
  const instrumentedHandle = createMetadataCapturingHandle(
    baseHandle,
    (usage) => {
      capturedUsage = usage;
    },
  );

  const startedAt = performance.now();
  try {
    // Strictly one live Stage B classification request per brief; zero retries.
    const rawClassifiedOutput = await generateStructuredOutput({
      clientHandle: instrumentedHandle,
      systemInstruction: promptParts.systemInstruction,
      userPrompt: promptParts.userPrompt,
      responseJsonSchema: AI_CLASSIFICATION_STAGE_JSON_SCHEMA,
      schema: aiClassificationStageOutputSchema,
    });
    const latencyMs = Math.round(performance.now() - startedAt);
    const normalizedStageB =
      validateAndNormalizeStageBClassification(rawClassifiedOutput);
    const classifiedOutput: AiAnalysisStructuredOutput = {
      analysisSummary: normalizedStageB.analysisSummary,
      confirmedRequirements: normalizedStageB.confirmedRequirements,
      unclearRequirements: normalizedStageB.unclearRequirements,
      missingDecisions: normalizedStageB.missingDecisions,
      clarificationQuestions: normalizedStageB.clarificationQuestions,
      ...(normalizedStageB.modelMetadata
        ? { modelMetadata: normalizedStageB.modelMetadata }
        : {}),
    };

    const groundingResult = validateAnalysisGrounding(
      classifiedOutput,
      brief.sourceText,
    );
    const groundingIssues = groundingResult.issues.filter((issue) =>
      EVIDENCE_GROUNDING_CODES.has(issue.code),
    );
    const tempKeyIssues = groundingResult.issues.filter((issue) =>
      TEMP_KEY_CODES.has(issue.code),
    );
    const referenceIssues = groundingResult.issues.filter((issue) =>
      REFERENCE_INTEGRITY_CODES.has(issue.code),
    );

    const stageBRequirements = [
      ...classifiedOutput.confirmedRequirements,
      ...classifiedOutput.unclearRequirements,
    ];

    let totalEvidenceItems = 0;
    let sourceTypeMismatches = 0;
    let sourceLabelMismatches = 0;

    for (const req of stageBRequirements) {
      for (const item of req.evidence) {
        totalEvidenceItems += 1;
        if (item.sourceType !== brief.sourceType) {
          sourceTypeMismatches += 1;
        }
        if (item.sourceLabel !== brief.sourceLabel) {
          sourceLabelMismatches += 1;
        }
      }
    }

    const { deltas, transitionsSummary } = compareBaselineVsClassified(
      extractedCandidates,
      stageBRequirements,
    );

    return {
      briefId: brief.briefId,
      briefTitle: brief.briefTitle,
      projectName: brief.projectName,
      modelName: baseHandle.model,
      extractionBaselineModel: baseline.modelName,
      extractionPromptVersion: baseline.promptVersion,
      classificationPromptVersion: promptParts.version,
      requestOutcome: "success",
      errorCategory: groundingResult.valid ? null : "GROUNDING_VALIDATION_FAILED",
      upstreamStatus: null,
      errorDetail: groundingResult.valid
        ? null
        : `${groundingResult.issues.length} grounding/integrity issue(s) detected.`,
      latencyMs,
      tokenUsage: extractTokenUsage(capturedUsage),
      schemaValidation: {
        passed: true,
        reason: null,
        validationIssues: [],
      },
      evidenceGrounding: {
        passed: groundingIssues.length === 0,
        issues: groundingIssues,
      },
      tempKeyIntegrity: {
        passed: tempKeyIssues.length === 0,
        issues: tempKeyIssues,
      },
      referenceIntegrity: {
        passed: referenceIssues.length === 0,
        issues: referenceIssues,
      },
      sourceMetadataCheck: {
        totalEvidenceItems,
        sourceTypeMismatches,
        sourceLabelMismatches,
      },
      counts: {
        inputCandidates: extractedCandidates.length,
        stageAConfirmed: stageAOutput.confirmedRequirements.length,
        stageAUnclear: stageAOutput.unclearRequirements.length,
        stageAMissingDecisions: stageAOutput.missingDecisions.length,
        stageBConfirmed: classifiedOutput.confirmedRequirements.length,
        stageBUnclear: classifiedOutput.unclearRequirements.length,
        stageBMissingDecisions: classifiedOutput.missingDecisions.length,
        stageBClarificationQuestions:
          classifiedOutput.clarificationQuestions.length,
      },
      transitionsSummary,
      deltas,
      overallClassificationPassed: groundingResult.valid,
      classifiedOutput,
    };
  } catch (error) {
    const latencyMs = Math.round(performance.now() - startedAt);
    const classified = classifyRequestError(error);

    return {
      briefId: brief.briefId,
      briefTitle: brief.briefTitle,
      projectName: brief.projectName,
      modelName: baseHandle.model,
      extractionBaselineModel: baseline.modelName,
      extractionPromptVersion: baseline.promptVersion,
      classificationPromptVersion: promptParts.version,
      requestOutcome: "failed",
      errorCategory: classified.category,
      upstreamStatus: classified.upstreamStatus,
      errorDetail: classified.detail,
      latencyMs,
      tokenUsage: extractTokenUsage(capturedUsage),
      schemaValidation: {
        passed: false,
        reason: classified.schemaReason,
        validationIssues: classified.validationIssues,
      },
      evidenceGrounding: {
        passed: false,
        issues: [],
      },
      tempKeyIntegrity: {
        passed: false,
        issues: [],
      },
      referenceIntegrity: {
        passed: false,
        issues: [],
      },
      sourceMetadataCheck: {
        totalEvidenceItems: 0,
        sourceTypeMismatches: 0,
        sourceLabelMismatches: 0,
      },
      counts: {
        inputCandidates: extractedCandidates.length,
        stageAConfirmed: stageAOutput.confirmedRequirements.length,
        stageAUnclear: stageAOutput.unclearRequirements.length,
        stageAMissingDecisions: stageAOutput.missingDecisions.length,
        stageBConfirmed: 0,
        stageBUnclear: 0,
        stageBMissingDecisions: 0,
        stageBClarificationQuestions: 0,
      },
      transitionsSummary: {
        unchangedConfirmed: 0,
        unchangedUnclear: 0,
        confirmedToUnclear: 0,
        unclearToConfirmed: 0,
        droppedTempKeys: [],
        addedTempKeys: [],
        rewrittenTitles: 0,
        rewrittenDescriptions: 0,
        changedEvidenceExcerpts: 0,
      },
      deltas: [],
      overallClassificationPassed: false,
      classifiedOutput: null,
    };
  }
}

export async function runClassificationEvaluation(
  cliArgs: string[] = [],
): Promise<ClassificationEvaluationRunReport> {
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
  const results: ClassificationBriefEvaluationRecord[] = [];

  for (const brief of briefs) {
    const record = await evaluateClassificationForBrief(brief, baseHandle);
    results.push(record);
  }

  const passedBriefCount = results.filter(
    (item) => item.overallClassificationPassed,
  ).length;

  const report: ClassificationEvaluationRunReport = {
    executedAt: new Date().toISOString(),
    modelName: baseHandle.model,
    classificationPromptVersion: CLASSIFICATION_PROMPT_VERSION,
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
    classificationPromptVersion: item.classificationPromptVersion,
    requestOutcome: item.requestOutcome,
    errorCategory: item.errorCategory,
    latencyMs: item.latencyMs,
    tokenUsage: item.tokenUsage,
    schemaPassed: item.schemaValidation.passed,
    evidenceGroundingPassed: item.evidenceGrounding.passed,
    tempKeyIntegrityPassed: item.tempKeyIntegrity.passed,
    referenceIntegrityPassed: item.referenceIntegrity.passed,
    counts: item.counts,
    transitionsSummary: item.transitionsSummary,
    overallClassificationPassed: item.overallClassificationPassed,
  }));

  console.info(
    JSON.stringify(
      {
        executedAt: report.executedAt,
        modelName: report.modelName,
        classificationPromptVersion: report.classificationPromptVersion,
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
