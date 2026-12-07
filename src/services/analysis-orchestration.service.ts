import "server-only";

import { ZodError } from "zod";
import type { AnalyzeRequirementsInput } from "@/lib/ai/analyze-requirements";
import {
  AppError,
  ConflictAppError,
  NotFoundAppError,
  UnauthorizedAppError,
  getDefaultSafeServerMessage,
} from "@/lib/api/errors";
import { getServerEnv } from "@/lib/env.server";
import {
  GeminiConfigurationError,
  GeminiGroundingError,
  GeminiInvalidOutputError,
  GeminiTimeoutError,
  GeminiUpstreamError,
} from "@/lib/gemini/errors";
import { buildCompleteAnalysisRunPersistencePayload } from "./analysis-persistence";
import {
  DEFAULT_ANALYSIS_LEASE_EXTEND_SECONDS,
  DEFAULT_ANALYSIS_PROMPT_VERSIONS,
  analysisRunService,
  isLeaseExpired,
} from "./analysis-run.service";
import { requirementExtractionService } from "./ai/extraction.service";
import {
  DomainInvariantError,
  type AnalysisOrchestrationService,
  type AnalysisRunService,
  type ClaimedAnalysisRunHandle,
  type RequirementExtractionService,
  type RunAnalysisExecutionInput,
  type RunAnalysisExecutionResult,
  type ServiceContext,
} from "./types";

export interface LeaseHeartbeatOptions {
  extendSeconds?: number;
  heartbeatIntervalMs?: number;
  maxConsecutiveTransientFailures?: number;
  nowMs?: () => number;
}

export interface LeaseHeartbeatController {
  readonly signal: AbortSignal;
  readonly fatalPromise: Promise<never>;
  triggerCheck(): Promise<ClaimedAnalysisRunHandle>;
  stop(): Promise<{ handle: ClaimedAnalysisRunHandle; fatalError: Error | null }>;
  getState(): { handle: ClaimedAnalysisRunHandle; fatalError: Error | null };
}

function isImmediateFatalLeaseError(
  error: Error,
  handle: ClaimedAnalysisRunHandle,
  nowMs: number,
): boolean {
  if (
    error instanceof ConflictAppError ||
    error instanceof NotFoundAppError ||
    error instanceof UnauthorizedAppError
  ) {
    return true;
  }

  if (error instanceof AppError && error.code === "GATEWAY_TIMEOUT") {
    return true;
  }

  return isLeaseExpired(handle.leaseExpiresAt, nowMs);
}

/**
 * Coordinates a single-flight, non-overlapping background heartbeat around an
 * active claimed analysis run so long Gemini calls renew their lease without
 * overlapping RPCs or leaked timers, and abort immediately if the claim turns stale
 * or exceeds the hard execution wall-clock budget.
 */
export function startSerializedLeaseHeartbeat(
  ctx: ServiceContext,
  runService: AnalysisRunService,
  initialHandle: ClaimedAnalysisRunHandle,
  options: LeaseHeartbeatOptions = {},
): LeaseHeartbeatController {
  const getNowMs = options.nowMs ?? Date.now;
  const maxConsecutiveTransientFailures = Math.max(
    1,
    options.maxConsecutiveTransientFailures ?? 2,
  );
  const defaultIntervalMs = Math.max(
    1_000,
    Math.min(10_000, Math.floor(initialHandle.renewThresholdMs / 3)),
  );
  const intervalMs = Math.max(5, options.heartbeatIntervalMs ?? defaultIntervalMs);

  let activeHandle = initialHandle;
  let stopped = false;
  let inFlightCheck: Promise<ClaimedAnalysisRunHandle> | null = null;
  let fatalError: Error | null = null;
  let consecutiveTransientFailures = 0;

  const abortController = new AbortController();
  let rejectFatal: ((error: Error) => void) | null = null;
  const fatalPromise = new Promise<never>((_resolve, reject) => {
    rejectFatal = reject;
  });
  // Prevent unhandled-rejection noise if the AI call finishes or throws before race attaches.
  fatalPromise.catch(() => {});

  let intervalId: ReturnType<typeof setInterval> | undefined;
  let deadlineId: ReturnType<typeof setTimeout> | undefined;

  const clearTimers = () => {
    if (intervalId !== undefined) {
      clearInterval(intervalId);
      intervalId = undefined;
    }
    if (deadlineId !== undefined) {
      clearTimeout(deadlineId);
      deadlineId = undefined;
    }
  };

  const failFatal = (error: Error) => {
    if (fatalError) {
      return;
    }
    fatalError = error;
    clearTimers();
    if (!abortController.signal.aborted) {
      abortController.abort(error);
    }
    rejectFatal?.(error);
  };

  const triggerCheck = async (): Promise<ClaimedAnalysisRunHandle> => {
    if (fatalError) {
      throw fatalError;
    }

    if (inFlightCheck) {
      return inFlightCheck;
    }

    if (stopped) {
      return activeHandle;
    }

    inFlightCheck = (async () => {
      try {
        activeHandle = await runService.ensureLeaseActiveAndRenewIfNeeded(
          ctx,
          activeHandle,
          {
            extendSeconds:
              options.extendSeconds ?? DEFAULT_ANALYSIS_LEASE_EXTEND_SECONDS,
            nowMs: getNowMs,
          },
        );
        consecutiveTransientFailures = 0;
        return activeHandle;
      } catch (error) {
        const normalizedError =
          error instanceof Error
            ? error
            : new Error("Analysis lease renewal failed.");

        if (
          isImmediateFatalLeaseError(
            normalizedError,
            activeHandle,
            getNowMs(),
          )
        ) {
          failFatal(normalizedError);
          throw normalizedError;
        }

        consecutiveTransientFailures += 1;
        if (consecutiveTransientFailures >= maxConsecutiveTransientFailures) {
          failFatal(normalizedError);
          throw normalizedError;
        }

        return activeHandle;
      } finally {
        inFlightCheck = null;
      }
    })();

    return inFlightCheck;
  };

  const remainingBudgetMs = Math.max(
    0,
    initialHandle.startedAtMs + initialHandle.hardExecutionLimitMs - getNowMs(),
  );

  if (remainingBudgetMs === 0) {
    failFatal(
      new AppError({
        code: "GATEWAY_TIMEOUT",
        message: "Analysis run exceeded the configured hard execution time limit.",
        status: 504,
        exposeMessage: true,
      }),
    );
  } else {
    intervalId = setInterval(() => {
      void triggerCheck().catch(() => {});
    }, intervalMs);
    intervalId.unref?.();

    deadlineId = setTimeout(() => {
      failFatal(
        new AppError({
          code: "GATEWAY_TIMEOUT",
          message:
            "Analysis run exceeded the configured hard execution time limit.",
          status: 504,
          exposeMessage: true,
        }),
      );
    }, remainingBudgetMs);
    deadlineId.unref?.();
  }

  return {
    signal: abortController.signal,
    fatalPromise,
    triggerCheck,
    async stop() {
      stopped = true;
      clearTimers();
      if (inFlightCheck) {
        await inFlightCheck.catch(() => activeHandle);
      }
      return {
        handle: activeHandle,
        fatalError,
      };
    },
    getState() {
      return {
        handle: activeHandle,
        fatalError,
      };
    },
  };
}

interface FailureCompensationDescriptor {
  errorCode: string;
  errorMessage: string;
  skipFailRun: boolean;
}

function classifyFailureForCompensation(
  error: unknown,
  staleDbConflict: boolean,
): FailureCompensationDescriptor {
  if (staleDbConflict) {
    return {
      errorCode: "CONFLICT",
      errorMessage: "Analysis claim is stale or no longer active.",
      skipFailRun: true,
    };
  }

  if (error instanceof GeminiConfigurationError) {
    return {
      errorCode: "CONFIGURATION_ERROR",
      errorMessage: "AI analysis service configuration is unavailable.",
      skipFailRun: false,
    };
  }

  if (error instanceof GeminiTimeoutError) {
    return {
      errorCode: "GATEWAY_TIMEOUT",
      errorMessage: "AI analysis request timed out during execution.",
      skipFailRun: false,
    };
  }

  if (error instanceof GeminiUpstreamError) {
    return {
      errorCode: "UPSTREAM_ERROR",
      errorMessage: "Upstream AI provider request failed.",
      skipFailRun: false,
    };
  }

  if (error instanceof GeminiInvalidOutputError) {
    return {
      errorCode: "AI_INVALID_OUTPUT",
      errorMessage: `AI analysis returned invalid structured output (${error.reason}).`,
      skipFailRun: false,
    };
  }

  if (error instanceof GeminiGroundingError) {
    return {
      errorCode: "GROUNDING_ERROR",
      errorMessage: `AI analysis failed deterministic evidence grounding (${error.issues.length} issue(s)).`,
      skipFailRun: false,
    };
  }

  if (error instanceof DomainInvariantError) {
    return {
      errorCode: "UNPROCESSABLE_ENTITY",
      errorMessage: error.message,
      skipFailRun: false,
    };
  }

  if (error instanceof ZodError) {
    return {
      errorCode: "VALIDATION_ERROR",
      errorMessage: "AI analysis output failed validation.",
      skipFailRun: false,
    };
  }

  if (error instanceof AppError) {
    return {
      errorCode: error.code,
      errorMessage: error.exposeMessage
        ? error.message
        : getDefaultSafeServerMessage(error.code),
      skipFailRun: false,
    };
  }

  return {
    errorCode: "INTERNAL_ERROR",
    errorMessage: "Analysis run failed due to an unexpected internal error.",
    skipFailRun: false,
  };
}

export interface SupabaseAnalysisOrchestrationDependencies {
  analysisRunService?: AnalysisRunService;
  extractionService?: RequirementExtractionService;
  startHeartbeat?: typeof startSerializedLeaseHeartbeat;
}

export class SupabaseAnalysisOrchestrationService
  implements AnalysisOrchestrationService
{
  private readonly runService: AnalysisRunService;
  private readonly extractionService: RequirementExtractionService;
  private readonly startHeartbeat: typeof startSerializedLeaseHeartbeat;

  constructor(dependencies: SupabaseAnalysisOrchestrationDependencies = {}) {
    this.runService = dependencies.analysisRunService ?? analysisRunService;
    this.extractionService =
      dependencies.extractionService ?? requirementExtractionService;
    this.startHeartbeat =
      dependencies.startHeartbeat ?? startSerializedLeaseHeartbeat;
  }

  async executeAnalysis(
    ctx: ServiceContext,
    input: RunAnalysisExecutionInput,
  ): Promise<RunAnalysisExecutionResult> {
    const getNowMs = input.nowMs ?? Date.now;
    const requestedModel =
      input.modelName?.trim() || getServerEnv().geminiModel;
    const requestedPromptVersions =
      input.promptVersions ?? DEFAULT_ANALYSIS_PROMPT_VERSIONS;

    const claimResult = await this.runService.claimRun(ctx, {
      idempotencyKey: input.idempotencyKey,
      payload: input.payload,
      modelName: requestedModel,
      promptVersions: requestedPromptVersions,
      ...(typeof input.leaseSeconds === "number"
        ? { leaseSeconds: input.leaseSeconds }
        : {}),
      ...(typeof input.hardExecutionLimitMs === "number"
        ? { hardExecutionLimitMs: input.hardExecutionLimitMs }
        : {}),
      ...(typeof input.renewThresholdMs === "number"
        ? { renewThresholdMs: input.renewThresholdMs }
        : {}),
      nowMs: getNowMs(),
    });

    if (claimResult.outcome === "already_running") {
      return {
        status: 200,
        replayed: true,
        data: {
          outcome: "already_running",
          run: claimResult.run,
        },
      };
    }

    if (claimResult.outcome === "completed") {
      const hydrated = await this.runService.hydrateCompletedRunResult(
        ctx,
        claimResult.run,
        { replayed: true },
      );

      return {
        status: 200,
        replayed: true,
        data: hydrated,
      };
    }

    const claimedHandle = claimResult.run;
    let currentHandle = claimedHandle;
    let staleDbConflict = false;
    let heartbeat: LeaseHeartbeatController | null = null;

    try {
      const snapshots = await this.runService.loadClaimedRunSourceSnapshots(
        ctx,
        claimedHandle,
      );

      const aiInput: AnalyzeRequirementsInput = {
        projectId: claimedHandle.projectId,
        projectName: claimedHandle.projectName,
        projectSummary: claimedHandle.projectSummary.trim() || null,
        sources: snapshots.map((snapshot) => ({
          sourceLabel: snapshot.sourceLabel,
          sourceType: snapshot.sourceType,
          sourceText: snapshot.sourceText,
        })),
      };

      heartbeat = this.startHeartbeat(ctx, this.runService, claimedHandle, {
        ...(typeof input.extendSeconds === "number"
          ? { extendSeconds: input.extendSeconds }
          : {}),
        ...(typeof input.heartbeatIntervalMs === "number"
          ? { heartbeatIntervalMs: input.heartbeatIntervalMs }
          : {}),
        ...(typeof input.maxConsecutiveRenewalFailures === "number"
          ? {
              maxConsecutiveTransientFailures:
                input.maxConsecutiveRenewalFailures,
            }
          : {}),
        nowMs: getNowMs,
      });

      const aiResult = await Promise.race([
        this.extractionService.analyze(aiInput, {
          model: requestedModel,
          signal: heartbeat.signal,
        }),
        heartbeat.fatalPromise,
      ]);

      const stoppedHeartbeat = await heartbeat.stop();
      heartbeat = null;
      currentHandle = stoppedHeartbeat.handle;
      if (stoppedHeartbeat.fatalError) {
        if (stoppedHeartbeat.fatalError instanceof ConflictAppError) {
          staleDbConflict =
            stoppedHeartbeat.fatalError.message
              .toLowerCase()
              .includes("stale") ||
            !isLeaseExpired(currentHandle.leaseExpiresAt, getNowMs());
        }
        throw stoppedHeartbeat.fatalError;
      }

      const executionNowMs = getNowMs();
      if (
        executionNowMs - currentHandle.startedAtMs >=
        currentHandle.hardExecutionLimitMs
      ) {
        throw new AppError({
          code: "GATEWAY_TIMEOUT",
          message:
            "Analysis run exceeded the configured hard execution time limit.",
          status: 504,
          exposeMessage: true,
        });
      }

      if (isLeaseExpired(currentHandle.leaseExpiresAt, executionNowMs)) {
        throw new ConflictAppError(
          "Analysis run lease has expired; cannot persist stale attempt.",
        );
      }

      const completionInput = buildCompleteAnalysisRunPersistencePayload({
        handle: currentHandle,
        snapshots,
        aiResult,
        nowMs: executionNowMs,
      });

      let completionResult;
      try {
        completionResult = await this.runService.completeRun(
          ctx,
          completionInput,
        );
      } catch (completeError) {
        if (completeError instanceof ConflictAppError) {
          staleDbConflict = true;
        }
        throw completeError;
      }

      const hydrated = await this.runService.hydrateCompletedRunResult(
        ctx,
        {
          runId: completionResult.analysisRun.id,
          projectId: completionResult.analysisRun.projectId,
          reanalysisMode: completionResult.analysisRun.reanalysisMode,
          attemptNumber: completionResult.analysisRun.attemptNumber,
          projectName: currentHandle.projectName,
          projectSummary: currentHandle.projectSummary,
          sources: currentHandle.sources,
          analysisSummary: completionResult.analysisRun.analysisSummary,
          resultSummary: completionResult.analysisRun.resultSummary,
          completedAt: completionResult.analysisRun.completedAt,
          modelName: aiResult.modelMetadata.model || requestedModel,
          promptVersions: aiResult.modelMetadata.promptVersions,
          supersededRequirementIds:
            completionResult.persisted.supersededRequirementIds,
        },
        { replayed: false },
      );

      return {
        status: 200,
        replayed: false,
        data: hydrated,
      };
    } catch (error) {
      if (heartbeat) {
        const stoppedHeartbeat = await heartbeat.stop().catch(() => ({
          handle: currentHandle,
          fatalError: null,
        }));
        currentHandle = stoppedHeartbeat.handle;
        heartbeat = null;
      }

      const descriptor = classifyFailureForCompensation(error, staleDbConflict);
      if (!descriptor.skipFailRun) {
        try {
          await this.runService.failRun(ctx, {
            runId: claimedHandle.runId,
            claimToken: claimedHandle.claimToken,
            attemptNumber: claimedHandle.attemptNumber,
            errorCode: descriptor.errorCode,
            errorMessage: descriptor.errorMessage,
          });
        } catch {
          // Never mask the primary analysis failure if compensation cannot reach Postgres.
        }
      }

      throw error;
    }
  }
}

export const analysisOrchestrationService: AnalysisOrchestrationService =
  new SupabaseAnalysisOrchestrationService();
