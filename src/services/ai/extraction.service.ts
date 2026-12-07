import "server-only";

import {
  analyzeRequirements,
  type AnalyzeRequirementsDependencies,
  type AnalyzeRequirementsInput,
  type AnalyzeRequirementsResult,
} from "@/lib/ai/analyze-requirements";
import { GeminiUpstreamError } from "@/lib/gemini/errors";
import { generateStructuredOutput } from "@/lib/gemini/structured-output";
import type { AiAnalysisStructuredOutput } from "@/types";
import type { ExtractionInput, RequirementExtractionService } from "../types";

const MAX_TRANSIENT_UPSTREAM_ATTEMPTS = 4;
const TRANSIENT_UPSTREAM_BASE_DELAY_MS = 700;
const PIPELINE_STAGE_TIMEOUT_MS = 35_000;
const RETRYABLE_UPSTREAM_STATUSES = new Set([503, 504]);

function createAbortError(signal?: AbortSignal): Error {
  const reason = signal?.reason;
  if (reason instanceof Error) {
    return reason;
  }
  const err = new Error(
    typeof reason === "string" && reason.trim()
      ? reason
      : "Gemini extraction aborted.",
  );
  err.name = "AbortError";
  return err;
}

function sleepWithAbortSignal(
  ms: number,
  signal?: AbortSignal,
): Promise<void> {
  if (signal?.aborted) {
    return Promise.reject(createAbortError(signal));
  }

  return new Promise<void>((resolve, reject) => {
    let onAbort: (() => void) | undefined;
    const timer = setTimeout(() => {
      if (onAbort && signal) {
        signal.removeEventListener("abort", onAbort);
      }
      resolve();
    }, ms);

    if (signal) {
      onAbort = () => {
        clearTimeout(timer);
        reject(createAbortError(signal));
      };
      signal.addEventListener("abort", onAbort, { once: true });
    }
  });
}

export function createTransientUpstreamResilientGenerator(
  baseGenerateStructured: typeof generateStructuredOutput = generateStructuredOutput,
  baseDelayMs: number = TRANSIENT_UPSTREAM_BASE_DELAY_MS,
): typeof generateStructuredOutput {
  return (async (options) => {
    for (
      let attempt = 1;
      attempt <= MAX_TRANSIENT_UPSTREAM_ATTEMPTS;
      attempt += 1
    ) {
      if (options.abortSignal?.aborted) {
        throw createAbortError(options.abortSignal);
      }

      try {
        return await baseGenerateStructured({
          ...options,
          timeoutMs: options.timeoutMs ?? PIPELINE_STAGE_TIMEOUT_MS,
        });
      } catch (error) {
        const isRetryableUpstream =
          error instanceof GeminiUpstreamError &&
          typeof error.upstreamStatus === "number" &&
          RETRYABLE_UPSTREAM_STATUSES.has(error.upstreamStatus) &&
          attempt < MAX_TRANSIENT_UPSTREAM_ATTEMPTS &&
          !options.abortSignal?.aborted;

        if (!isRetryableUpstream) {
          throw error;
        }

        await sleepWithAbortSignal(
          baseDelayMs * attempt,
          options.abortSignal,
        );
      }
    }

    throw new GeminiUpstreamError("Gemini API request failed (503).", {
      upstreamStatus: 503,
    });
  }) as typeof generateStructuredOutput;
}

export class GeminiExtractionService implements RequirementExtractionService {
  async analyze(
    input: AnalyzeRequirementsInput,
    dependencies?: AnalyzeRequirementsDependencies,
  ): Promise<AnalyzeRequirementsResult> {
    const resolvedDependencies: AnalyzeRequirementsDependencies = {
      ...dependencies,
      generateStructured:
        dependencies?.generateStructured ??
        createTransientUpstreamResilientGenerator(),
    };
    return analyzeRequirements(input, resolvedDependencies);
  }

  async extract(input: ExtractionInput): Promise<AiAnalysisStructuredOutput> {
    const result = await this.analyze({
      projectId: input.projectId,
      projectName: input.projectName,
      sourceLabel: input.sourceLabel,
      sourceType: input.sourceType,
      sourceText: input.sourceText,
    });

    return result.structuredOutput;
  }
}

export const requirementExtractionService: RequirementExtractionService =
  new GeminiExtractionService();
