import { mkdir, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import nextEnv from "@next/env";
const { loadEnvConfig } = nextEnv;
import type { GenerateContentResponse } from "@google/genai";
import { ZodError } from "zod";
import { AI_ANALYSIS_STRUCTURED_OUTPUT_JSON_SCHEMA } from "@/lib/ai/analyze-requirements";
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
import { aiAnalysisStructuredOutputSchema } from "@/lib/validation";
import {
  buildRequirementExtractionPromptParts,
  EXTRACTION_PROMPT_VERSION,
} from "@/prompts";
import type { AiAnalysisStructuredOutput } from "@/types";
import {
  EVALUATION_BRIEFS,
  type EvaluationBriefFixture,
} from "../tests/fixtures/ai-evaluation";

export interface ExtractedTokenUsage {
  promptTokenCount: number | null;
  candidatesTokenCount: number | null;
  thoughtsTokenCount: number | null;
  totalTokenCount: number | null;
}

export interface BriefEvaluationRecord {
  briefId: string;
  briefTitle: string;
  projectName: string;
  sourceType: string;
  sourceLabel: string;
  modelName: string;
  promptVersion: string;
  requestOutcome: "success" | "failed";
  errorCategory: string | null;
  upstreamStatus: number | null;
  errorDetail: string | null;
  latencyMs: number;
  tokenUsage: ExtractedTokenUsage | null;
  schemaValidation: {
    passed: boolean;
    reason: GeminiInvalidOutputReason | null;
    validationIssues: GeminiValidationIssue[];
  };
  groundingValidation: {
    passed: boolean;
    issueCount: number;
    issues: GeminiGroundingIssue[];
  };
  uniqueTempKeyValidation: {
    passed: boolean;
    duplicateIssues: GeminiGroundingIssue[];
  };
  sourceMetadataCheck: {
    totalEvidenceItems: number;
    sourceTypeMismatches: number;
    sourceLabelMismatches: number;
  };
  overallExtractionPassed: boolean;
  counts: {
    confirmedRequirements: number;
    unclearRequirements: number;
    totalExtractedRequirements: number;
    missingDecisions: number;
    clarificationQuestions: number;
  };
  extractedOutput: AiAnalysisStructuredOutput | null;
}

export interface ExtractionEvaluationRunReport {
  executedAt: string;
  modelName: string;
  promptVersion: string;
  loadedEnvFiles: string[];
  briefCount: number;
  passedBriefCount: number;
  failedBriefCount: number;
  results: BriefEvaluationRecord[];
}

const DUPLICATE_KEY_ISSUE_CODES = new Set<string>([
  "DUPLICATE_REQUIREMENT_TEMP_KEY",
  "DUPLICATE_MISSING_DECISION_TEMP_KEY",
  "DUPLICATE_CLARIFICATION_TEMP_KEY",
]);

function extractTokenUsage(
  usage: GenerateContentResponse["usageMetadata"] | undefined,
): ExtractedTokenUsage | null {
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

async function evaluateSingleBrief(
  brief: EvaluationBriefFixture,
  baseHandle: GeminiClientHandle,
): Promise<BriefEvaluationRecord> {
  const promptParts = buildRequirementExtractionPromptParts({
    projectName: brief.projectName,
    sourceLabel: brief.sourceLabel,
    sourceType: brief.sourceType,
    sourceText: brief.sourceText,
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
    // Strictly one controlled live request per brief using the canonical schema & generator.
    const output = await generateStructuredOutput({
      clientHandle: instrumentedHandle,
      systemInstruction: promptParts.systemInstruction,
      userPrompt: promptParts.userPrompt,
      responseJsonSchema: AI_ANALYSIS_STRUCTURED_OUTPUT_JSON_SCHEMA,
      schema: aiAnalysisStructuredOutputSchema,
    });
    const latencyMs = Math.round(performance.now() - startedAt);

    // Run deterministic grounding & reference-integrity validation against immutable brief text.
    const groundingResult = validateAnalysisGrounding(output, brief.sourceText);
    const duplicateIssues = groundingResult.issues.filter((issue) =>
      DUPLICATE_KEY_ISSUE_CODES.has(issue.code),
    );
    const uniqueTempKeysValid = duplicateIssues.length === 0;

    const allRequirements = [
      ...output.confirmedRequirements,
      ...output.unclearRequirements,
    ];
    let totalEvidenceItems = 0;
    let sourceTypeMismatches = 0;
    let sourceLabelMismatches = 0;

    for (const req of allRequirements) {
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

    const overallExtractionPassed = groundingResult.valid && uniqueTempKeysValid;

    return {
      briefId: brief.briefId,
      briefTitle: brief.briefTitle,
      projectName: brief.projectName,
      sourceType: brief.sourceType,
      sourceLabel: brief.sourceLabel,
      modelName: baseHandle.model,
      promptVersion: promptParts.version,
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
      groundingValidation: {
        passed: groundingResult.valid,
        issueCount: groundingResult.issues.length,
        issues: groundingResult.issues,
      },
      uniqueTempKeyValidation: {
        passed: uniqueTempKeysValid,
        duplicateIssues,
      },
      sourceMetadataCheck: {
        totalEvidenceItems,
        sourceTypeMismatches,
        sourceLabelMismatches,
      },
      overallExtractionPassed,
      counts: {
        confirmedRequirements: output.confirmedRequirements.length,
        unclearRequirements: output.unclearRequirements.length,
        totalExtractedRequirements: allRequirements.length,
        missingDecisions: output.missingDecisions.length,
        clarificationQuestions: output.clarificationQuestions.length,
      },
      extractedOutput: output,
    };
  } catch (error) {
    const latencyMs = Math.round(performance.now() - startedAt);
    const classified = classifyRequestError(error);

    return {
      briefId: brief.briefId,
      briefTitle: brief.briefTitle,
      projectName: brief.projectName,
      sourceType: brief.sourceType,
      sourceLabel: brief.sourceLabel,
      modelName: baseHandle.model,
      promptVersion: promptParts.version,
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
      groundingValidation: {
        passed: false,
        issueCount: 0,
        issues: [],
      },
      uniqueTempKeyValidation: {
        passed: false,
        duplicateIssues: [],
      },
      sourceMetadataCheck: {
        totalEvidenceItems: 0,
        sourceTypeMismatches: 0,
        sourceLabelMismatches: 0,
      },
      overallExtractionPassed: false,
      counts: {
        confirmedRequirements: 0,
        unclearRequirements: 0,
        totalExtractedRequirements: 0,
        missingDecisions: 0,
        clarificationQuestions: 0,
      },
      extractedOutput: null,
    };
  }
}

export async function runExtractionEvaluation(
  cliArgs: string[] = [],
): Promise<ExtractionEvaluationRunReport> {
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
  const results: BriefEvaluationRecord[] = [];

  for (const brief of briefs) {
    const record = await evaluateSingleBrief(brief, baseHandle);
    results.push(record);
  }

  const passedBriefCount = results.filter(
    (item) => item.overallExtractionPassed,
  ).length;

  const report: ExtractionEvaluationRunReport = {
    executedAt: new Date().toISOString(),
    modelName: baseHandle.model,
    promptVersion: EXTRACTION_PROMPT_VERSION,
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

  // Print sanitized operational summary (never exposing API keys or raw env vars).
  const conciseSummary = results.map((item) => ({
    briefId: item.briefId,
    modelName: item.modelName,
    promptVersion: item.promptVersion,
    requestOutcome: item.requestOutcome,
    errorCategory: item.errorCategory,
    latencyMs: item.latencyMs,
    tokenUsage: item.tokenUsage,
    schemaPassed: item.schemaValidation.passed,
    groundingPassed: item.groundingValidation.passed,
    groundingIssueCount: item.groundingValidation.issueCount,
    uniqueTempKeysPassed: item.uniqueTempKeyValidation.passed,
    counts: item.counts,
    sourceMetadataCheck: item.sourceMetadataCheck,
    overallExtractionPassed: item.overallExtractionPassed,
  }));

  console.info(
    JSON.stringify(
      {
        executedAt: report.executedAt,
        modelName: report.modelName,
        promptVersion: report.promptVersion,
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
