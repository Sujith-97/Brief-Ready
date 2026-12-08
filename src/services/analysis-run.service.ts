import "server-only";

import { createHash } from "node:crypto";
import { z } from "zod";
import {
  AppError,
  ConflictAppError,
  NotFoundAppError,
  ValidationAppError,
  sanitizeErrorMessage,
} from "@/lib/api/errors";
import { DomainInvariantError } from "./types";
import { getServerEnv } from "@/lib/env.server";
import {
  ANALYSIS_RUN_STATUSES,
  REANALYSIS_MODES,
  SOURCE_TYPES,
  type AnalysisRunLifecycleResponseData,
  type AnalysisRunResultSummary,
  type AnalysisRunSource,
  type AnalysisRunSourceSnapshot,
  type CompletedAnalysisRunResponseData,
  type Database,
  type Json,
  type PublicAnalysisRunState,
  type ReanalysisMode,
} from "@/types";
import {
  hydrateCompletedAnalysisEntities,
  normalizePromptVersionRecord,
} from "./analysis-persistence";
import {
  CLASSIFICATION_PROMPT_VERSION,
  EXTRACTION_PROMPT_VERSION,
  MISSING_INFO_PROMPT_VERSION,
} from "@/prompts";
import {
  MAX_AGGREGATE_SOURCE_TEXT_LENGTH,
  MAX_ANALYSIS_SOURCES,
  MAX_SOURCE_TEXT_LENGTH,
  MIN_SOURCE_TEXT_LENGTH,
  idempotencyKeySchema,
  normalizeSourceLabel,
  normalizeSourceText,
  runAnalysisPayloadSchema,
  serializeSourceForClaimAnalysisRun,
  uuidSchema,
  type ClaimAnalysisRunSourceRpcItem,
  type RunAnalysisPayload,
} from "@/lib/validation";
import {
  SupabaseDomainService,
  type SupabaseServiceDependencies,
} from "./supabase-service";
import type {
  AnalysisLeaseTarget,
  AnalysisRunService,
  ClaimAnalysisRunInput,
  ClaimAnalysisRunResult,
  ClaimedAnalysisRunHandle,
  CompleteAnalysisRunInput,
  CompleteAnalysisRunResult,
  EnsureLeaseOptions,
  FailAnalysisRunInput,
  FailAnalysisRunResult,
  RenewAnalysisLeaseOptions,
  ServiceContext,
} from "./types";

export const MIN_ANALYSIS_LEASE_SECONDS = 30;
export const MAX_ANALYSIS_LEASE_SECONDS = 1800;
export const DEFAULT_ANALYSIS_INITIAL_LEASE_SECONDS = 150;
export const DEFAULT_ANALYSIS_LEASE_EXTEND_SECONDS = 120;
export const DEFAULT_ANALYSIS_RENEW_THRESHOLD_MS = 45_000;
export const DEFAULT_ANALYSIS_HARD_EXECUTION_LIMIT_MS = 270_000;

export const DEFAULT_ANALYSIS_PROMPT_VERSIONS: Readonly<Record<string, string>> = {
  extraction: EXTRACTION_PROMPT_VERSION,
  classification: CLASSIFICATION_PROMPT_VERSION,
  missingInfo: MISSING_INFO_PROMPT_VERSION,
};

const ACTIVE_LEASE_CONFLICT_PATTERN =
  /^\[CONFLICT\]\s*Analysis run ([0-9a-f-]{36}) is currently executing with an active lease\.?$/i;

const MAX_STORED_ERROR_MESSAGE_LENGTH = 280;

const jsonValueSchema: z.ZodType<Json> = z.lazy(() =>
  z.union([
    z.string(),
    z.number(),
    z.boolean(),
    z.null(),
    z.array(jsonValueSchema),
    z.record(jsonValueSchema),
  ]),
);

const analysisRunSourceRpcSchema = z.object({
  id: uuidSchema,
  analysisRunId: uuidSchema,
  projectSourceId: uuidSchema,
  sourceTempKey: z.string().min(1),
  sourceLabel: z.string().min(1),
  sourceType: z.enum(SOURCE_TYPES),
  characterCount: z.number().int().nonnegative(),
  orderIndex: z.number().int().nonnegative(),
  createdAt: z.string().min(1),
});

const analysisRunResultSummaryRpcSchema = z.object({
  runId: uuidSchema,
  projectId: uuidSchema,
  reanalysisMode: z.enum(REANALYSIS_MODES),
  status: z.enum(ANALYSIS_RUN_STATUSES),
  replayed: z.boolean().optional(),
  confirmedCount: z.number().int().nonnegative(),
  unclearCount: z.number().int().nonnegative(),
  missingInfoCount: z.number().int().nonnegative(),
  clarificationQuestionCount: z.number().int().nonnegative(),
  supersededCount: z.number().int().nonnegative(),
  duplicateCandidateCount: z.number().int().nonnegative(),
});

const claimAnalysisRunFreshRpcSchema = z.object({
  replayed: z.literal(false),
  runId: uuidSchema,
  projectId: uuidSchema,
  status: z.literal("running"),
  reanalysisMode: z.enum(REANALYSIS_MODES),
  attemptNumber: z.number().int().min(1),
  claimToken: uuidSchema,
  leaseExpiresAt: z.string().min(1),
  projectName: z.string(),
  projectSummary: z.string(),
  sources: z.array(analysisRunSourceRpcSchema),
});

const claimAnalysisRunCompletedReplayRpcSchema = z.object({
  replayed: z.literal(true),
  runId: uuidSchema,
  projectId: uuidSchema,
  status: z.literal("completed"),
  reanalysisMode: z.enum(REANALYSIS_MODES),
  attemptNumber: z.number().int().min(1),
  claimToken: z.null(),
  leaseExpiresAt: z.null(),
  analysisSummary: z.string().nullable(),
  resultSummary: analysisRunResultSummaryRpcSchema.nullable(),
  projectName: z.string(),
  projectSummary: z.string(),
  sources: z.array(analysisRunSourceRpcSchema),
});

const claimAnalysisRunRpcResponseSchema = z.union([
  claimAnalysisRunFreshRpcSchema,
  claimAnalysisRunCompletedReplayRpcSchema,
]);

const completeAnalysisRunRpcResponseSchema = z.object({
  analysisRun: z.object({
    id: uuidSchema,
    projectId: uuidSchema,
    status: z.literal("completed"),
    attemptNumber: z.number().int().min(1),
    reanalysisMode: z.enum(REANALYSIS_MODES),
    analysisSummary: z.string(),
    resultSummary: analysisRunResultSummaryRpcSchema,
    completedAt: z.string().min(1),
  }),
  persisted: z.object({
    requirementIds: z.array(uuidSchema),
    missingInfoIds: z.array(uuidSchema),
    clarificationQuestionIds: z.array(uuidSchema),
    supersededRequirementIds: z.array(uuidSchema),
  }),
  tempKeyMap: z.object({
    requirements: z.record(z.string()),
    missingDecisions: z.record(z.string()),
  }),
});

type AnalysisRunSourceRow =
  Database["public"]["Tables"]["analysis_run_sources"]["Row"];

function mapAnalysisRunSourceRow(row: AnalysisRunSourceRow): AnalysisRunSource {
  return {
    id: row.id,
    analysisRunId: row.analysis_run_id,
    projectSourceId: row.project_source_id,
    sourceTempKey: row.source_temp_key,
    sourceLabel: row.source_label,
    sourceType: row.source_type,
    characterCount: row.character_count,
    orderIndex: row.order_index,
    createdAt: row.created_at,
  };
}

/**
 * Clamps lease and renewal durations into PostgreSQL `claim_analysis_run()`
 * and `renew_analysis_run_lease()` bounds (`30..1800` seconds).
 */
export function clampLeaseSeconds(
  requested: number | undefined,
  fallback: number,
): number {
  const numeric =
    typeof requested === "number" && Number.isFinite(requested)
      ? Math.trunc(requested)
      : fallback;

  return Math.min(
    MAX_ANALYSIS_LEASE_SECONDS,
    Math.max(MIN_ANALYSIS_LEASE_SECONDS, numeric),
  );
}

export function isLeaseExpired(
  leaseExpiresAt: string,
  nowMs = Date.now(),
): boolean {
  const expiresAtMs = Date.parse(leaseExpiresAt);
  if (!Number.isFinite(expiresAtMs)) {
    return true;
  }

  return expiresAtMs <= nowMs;
}

export function shouldRenewLease(
  leaseExpiresAt: string,
  nowMs = Date.now(),
  renewThresholdMs = DEFAULT_ANALYSIS_RENEW_THRESHOLD_MS,
): boolean {
  const expiresAtMs = Date.parse(leaseExpiresAt);
  if (!Number.isFinite(expiresAtMs)) {
    return true;
  }

  return expiresAtMs - nowMs <= renewThresholdMs;
}

export function sanitizeFailureMessageForDatabase(rawMessage: string): string {
  const redactedFields = rawMessage
    .replace(/\bsk-[A-Za-z0-9_-]{10,}\b/g, "[REDACTED_API_KEY]")
    .replace(/\bsb(?:p|_secret)_[A-Za-z0-9_-]{10,}\b/g, "[REDACTED_SECRET]")
    .replace(
      /"(?:rawText|sourceText|authorization|apiKey|password)"\s*:\s*"[^"]*"/gi,
      '"redacted":"[REDACTED]"',
    )
    .replace(/[\r\n\t]+/g, " ");
  const sanitized = sanitizeErrorMessage(redactedFields).trim();
  const safeFallback = "Analysis run failed during execution.";
  const resolved = sanitized.length > 0 ? sanitized : safeFallback;

  if (resolved.length <= MAX_STORED_ERROR_MESSAGE_LENGTH) {
    return resolved;
  }

  return `${resolved.slice(0, MAX_STORED_ERROR_MESSAGE_LENGTH - 3)}...`;
}

/**
 * Validates canonical normalized analysis sources before calling `claim_analysis_run()`,
 * rejecting count/aggregate limits and case-colliding `(sourceType, sourceLabel)` pairs.
 */
export function validateCanonicalAnalysisSources(
  sources: readonly ClaimAnalysisRunSourceRpcItem[],
): void {
  if (sources.length < 1 || sources.length > MAX_ANALYSIS_SOURCES) {
    throw new ValidationAppError(
      `Analysis runs require between 1 and ${MAX_ANALYSIS_SOURCES} sources.`,
    );
  }

  let aggregateLength = 0;
  const seenTempKeys = new Set<string>();
  const seenTypeLabels = new Set<string>();

  for (const source of sources) {
    const tempKey = source.sourceTempKey.trim();
    if (tempKey.length < 1 || tempKey.length > 60) {
      throw new ValidationAppError(
        "Each analysis source must define a sourceTempKey between 1 and 60 characters.",
      );
    }

    if (seenTempKeys.has(tempKey)) {
      throw new ValidationAppError(
        `Duplicate sourceTempKey "${tempKey}". Each source must have a unique sourceTempKey.`,
      );
    }
    seenTempKeys.add(tempKey);

    const normalizedLabel = normalizeSourceLabel(source.sourceLabel);
    if (normalizedLabel.length < 1 || normalizedLabel.length > 140) {
      throw new ValidationAppError(
        `Source "${tempKey}" must define a sourceLabel between 1 and 140 characters.`,
      );
    }

    const typeLabelKey = `${source.sourceType}::${normalizedLabel.toLowerCase()}`;
    if (seenTypeLabels.has(typeLabelKey)) {
      throw new ValidationAppError(
        `Selected sources contain case-colliding sourceLabel "${normalizedLabel}" for sourceType "${source.sourceType}".`,
      );
    }
    seenTypeLabels.add(typeLabelKey);

    const normalizedText = normalizeSourceText(source.sourceText);
    if (
      normalizedText.length < MIN_SOURCE_TEXT_LENGTH ||
      normalizedText.length > MAX_SOURCE_TEXT_LENGTH
    ) {
      throw new ValidationAppError(
        `Source "${tempKey}" sourceText must be between ${MIN_SOURCE_TEXT_LENGTH} and ${MAX_SOURCE_TEXT_LENGTH} trimmed characters.`,
      );
    }

    aggregateLength += normalizedText.length;
    if (aggregateLength > MAX_AGGREGATE_SOURCE_TEXT_LENGTH) {
      throw new ValidationAppError(
        `Aggregate source character count (${aggregateLength}) exceeds the ${MAX_AGGREGATE_SOURCE_TEXT_LENGTH} character limit.`,
      );
    }
  }
}

/**
 * Computes a deterministic SHA-256 hash over the canonical normalized analysis request
 * representation so whitespace differences or body key ordering never cause false conflicts.
 */
export function computeAnalysisRequestHash(input: {
  projectId: string;
  reanalysisMode: ReanalysisMode;
  sources: readonly ClaimAnalysisRunSourceRpcItem[];
}): string {
  const canonical = {
    projectId: input.projectId,
    reanalysisMode: input.reanalysisMode,
    sources: input.sources.map((src, orderIndex) => ({
      orderIndex,
      sourceTempKey: src.sourceTempKey.trim(),
      sourceType: src.sourceType,
      sourceLabel: normalizeSourceLabel(src.sourceLabel),
      sourceText: normalizeSourceText(src.sourceText),
    })),
  };

  return createHash("sha256")
    .update(JSON.stringify(canonical), "utf8")
    .digest("hex");
}

function toJsonSourcesArray(
  sources: readonly ClaimAnalysisRunSourceRpcItem[],
): Json[] {
  return sources.map((source) => ({
    sourceTempKey: source.sourceTempKey,
    sourceType: source.sourceType,
    sourceLabel: source.sourceLabel,
    sourceText: source.sourceText,
  }));
}

function toJsonPromptVersions(
  versions: Readonly<Record<string, string>>,
): Json {
  const out: Record<string, Json> = {};
  for (const key of Object.keys(versions).sort()) {
    const val = versions[key];
    if (typeof val === "string" && val.trim().length > 0) {
      out[key] = val.trim();
    }
  }
  return out;
}

function buildUnexpectedRpcResponseError(
  operation: string,
  rpcName: string,
  requestId?: string,
): AppError {
  console.error("[BriefReady RPC Error]", {
    requestId,
    operation,
    message: `Unexpected response shape returned by ${rpcName}.`,
  });

  return new AppError({
    code: "INTERNAL_ERROR",
    message: `Failed to process ${operation} response.`,
    status: 500,
    exposeMessage: false,
    exposeDetails: false,
  });
}

function extractDatabaseErrorMessage(error: unknown): string {
  if (
    error &&
    typeof error === "object" &&
    "message" in error &&
    typeof (error as { message?: unknown }).message === "string"
  ) {
    return (error as { message: string }).message.trim();
  }

  return "";
}

export class SupabaseAnalysisRunService
  extends SupabaseDomainService
  implements AnalysisRunService
{
  constructor(dependencies?: SupabaseServiceDependencies) {
    super(dependencies);
  }

  private async resolveCanonicalSources(
    ctx: ServiceContext,
    payload: RunAnalysisPayload,
  ): Promise<ClaimAnalysisRunSourceRpcItem[]> {
    const { userId, supabase, requestId } = this.getAuthenticatedContext(ctx);

    if ("sourceText" in payload) {
      const normalized = [
        serializeSourceForClaimAnalysisRun({
          sourceTempKey: "src-1",
          sourceType: payload.sourceType,
          sourceLabel: payload.sourceLabel,
          sourceText: payload.sourceText,
        }),
      ];
      validateCanonicalAnalysisSources(normalized);
      return normalized;
    }

    if ("sources" in payload) {
      const normalized = payload.sources.map((src) =>
        serializeSourceForClaimAnalysisRun({
          sourceTempKey: src.sourceTempKey,
          sourceType: src.sourceType,
          sourceLabel: src.sourceLabel,
          sourceText: src.sourceText,
        }),
      );
      validateCanonicalAnalysisSources(normalized);
      return normalized;
    }

    const { data: projectRow, error: projectError } = await supabase
      .from("projects")
      .select("id, owner_id")
      .eq("id", payload.projectId)
      .eq("owner_id", userId)
      .maybeSingle();

    const ownedProject = this.unwrapNullableResult(
      { data: projectRow, error: projectError },
      "verify project ownership for analysis sources",
      requestId,
    );

    if (!ownedProject) {
      throw new NotFoundAppError("Requested project was not found.");
    }

    this.assertOwnership(ownedProject.owner_id, ctx);

    const { data: sourceRows, error: sourcesError } = await supabase
      .from("project_sources")
      .select(
        "id, project_id, owner_id, source_type, source_label, raw_text, char_count",
      )
      .in("id", payload.sourceIds)
      .eq("project_id", payload.projectId)
      .eq("owner_id", userId);

    const rows = this.unwrapListResult(
      { data: sourceRows, error: sourcesError },
      "resolve selected project sources",
      requestId,
    );

    if (rows.length !== payload.sourceIds.length) {
      throw new NotFoundAppError(
        "One or more selected project sources were not found.",
      );
    }

    const rowsById = new Map(rows.map((row) => [row.id, row]));
    const orderedSources: ClaimAnalysisRunSourceRpcItem[] = [];

    payload.sourceIds.forEach((sourceId, index) => {
      const row = rowsById.get(sourceId);
      if (!row || row.project_id !== payload.projectId) {
        throw new NotFoundAppError(
          "One or more selected project sources were not found.",
        );
      }

      this.assertOwnership(row.owner_id, ctx);
      orderedSources.push(
        serializeSourceForClaimAnalysisRun({
          sourceTempKey: `src-${index + 1}`,
          sourceType: row.source_type,
          sourceLabel: row.source_label,
          sourceText: row.raw_text,
        }),
      );
    });

    validateCanonicalAnalysisSources(orderedSources);
    return orderedSources;
  }

  private async resolveExistingActiveRun(
    ctx: ServiceContext,
    runId: string,
    projectId: string,
    expectedRequestHash: string,
  ): Promise<ClaimAnalysisRunResult> {
    const { userId, supabase, requestId } = this.getAuthenticatedContext(ctx);

    const [runResult, projectResult, sourcesResult] = await Promise.all([
      supabase
        .from("analysis_runs")
        .select(
          "id, project_id, owner_id, request_hash, reanalysis_mode, status, attempt_number, lease_expires_at, project_summary_used, prompt_versions, model_name, analysis_summary, result_summary, completed_at",
        )
        .eq("id", runId)
        .eq("project_id", projectId)
        .eq("owner_id", userId)
        .maybeSingle(),
      supabase
        .from("projects")
        .select("id, owner_id, name, summary")
        .eq("id", projectId)
        .eq("owner_id", userId)
        .maybeSingle(),
      supabase
        .from("analysis_run_sources")
        .select(
          "id, analysis_run_id, project_source_id, project_id, owner_id, source_temp_key, source_label, source_type, source_text, character_count, order_index, created_at",
        )
        .eq("analysis_run_id", runId)
        .eq("project_id", projectId)
        .eq("owner_id", userId)
        .order("order_index", { ascending: true }),
    ]);

    const runRow = this.unwrapNullableResult(
      { data: runResult.data, error: runResult.error },
      "fetch active analysis run",
      requestId,
    );
    const projectRow = this.unwrapNullableResult(
      { data: projectResult.data, error: projectResult.error },
      "fetch project for active analysis run",
      requestId,
    );

    if (!runRow || !projectRow) {
      throw new NotFoundAppError("Analysis run was not found.");
    }

    this.assertOwnership(runRow.owner_id, ctx);
    this.assertOwnership(projectRow.owner_id, ctx);

    if (runRow.request_hash !== expectedRequestHash) {
      throw new ConflictAppError(
        "Idempotency-Key cannot be reused with a different request payload.",
      );
    }

    const sourceRows = this.unwrapListResult(
      { data: sourcesResult.data, error: sourcesResult.error },
      "fetch analysis run sources",
      requestId,
    );

    const mappedSources = sourceRows.map(mapAnalysisRunSourceRow);
    const projectSummary = runRow.project_summary_used ?? projectRow.summary;

    if (runRow.status === "completed") {
      const parsedSummary = runRow.result_summary
        ? analysisRunResultSummaryRpcSchema.safeParse(runRow.result_summary)
        : null;

      const promptVersions = normalizePromptVersionRecord(
        runRow.prompt_versions,
      );

      return {
        outcome: "completed",
        replayed: true,
        run: {
          runId: runRow.id,
          projectId: runRow.project_id,
          status: "completed",
          reanalysisMode: runRow.reanalysis_mode,
          attemptNumber: runRow.attempt_number,
          leaseExpiresAt: null,
          projectName: projectRow.name,
          projectSummary,
          sources: mappedSources,
          analysisSummary: runRow.analysis_summary,
          resultSummary:
            parsedSummary && parsedSummary.success
              ? { ...parsedSummary.data, replayed: true }
              : null,
          completedAt: runRow.completed_at,
          modelName: runRow.model_name,
          promptVersions,
        },
      };
    }

    if (runRow.status === "running") {
      return {
        outcome: "already_running",
        replayed: true,
        run: {
          runId: runRow.id,
          projectId: runRow.project_id,
          status: "running",
          reanalysisMode: runRow.reanalysis_mode,
          attemptNumber: runRow.attempt_number,
          leaseExpiresAt: runRow.lease_expires_at,
          projectName: projectRow.name,
          projectSummary,
          sources: mappedSources,
        },
      };
    }

    throw new ConflictAppError(
      "Analysis run state changed concurrently; retry to claim a fresh attempt.",
    );
  }

  async claimRun(
    ctx: ServiceContext,
    input: ClaimAnalysisRunInput,
  ): Promise<ClaimAnalysisRunResult> {
    const parsedIdempotencyKey = idempotencyKeySchema.parse(input.idempotencyKey);
    const parsedPayload = runAnalysisPayloadSchema.parse(input.payload);
    const { supabase, requestId } = this.getAuthenticatedContext(ctx);

    const sourcesForRpc = await this.resolveCanonicalSources(ctx, parsedPayload);
    const requestHash = computeAnalysisRequestHash({
      projectId: parsedPayload.projectId,
      reanalysisMode: parsedPayload.reanalysisMode,
      sources: sourcesForRpc,
    });

    const leaseSeconds = clampLeaseSeconds(
      input.leaseSeconds,
      DEFAULT_ANALYSIS_INITIAL_LEASE_SECONDS,
    );
    const hardExecutionLimitMs =
      input.hardExecutionLimitMs ?? DEFAULT_ANALYSIS_HARD_EXECUTION_LIMIT_MS;
    const renewThresholdMs =
      input.renewThresholdMs ?? DEFAULT_ANALYSIS_RENEW_THRESHOLD_MS;
    const nowMs = input.nowMs ?? Date.now();
    const modelName = input.modelName?.trim() || getServerEnv().geminiModel;
    const promptVersions = toJsonPromptVersions(
      input.promptVersions ?? DEFAULT_ANALYSIS_PROMPT_VERSIONS,
    );

    const { data, error } = await supabase.rpc("claim_analysis_run", {
      p_project_id: parsedPayload.projectId,
      p_idempotency_key: parsedIdempotencyKey,
      p_request_hash: requestHash,
      p_reanalysis_mode: parsedPayload.reanalysisMode,
      p_model_name: modelName,
      p_prompt_versions: promptVersions,
      p_sources: toJsonSourcesArray(sourcesForRpc),
      p_lease_seconds: leaseSeconds,
    });

    if (error) {
      const rawMessage = extractDatabaseErrorMessage(error);
      const activeLeaseMatch = ACTIVE_LEASE_CONFLICT_PATTERN.exec(rawMessage);
      if (activeLeaseMatch?.[1]) {
        return this.resolveExistingActiveRun(
          ctx,
          activeLeaseMatch[1],
          parsedPayload.projectId,
          requestHash,
        );
      }

      this.handleDatabaseError(error, "claim analysis run", requestId);
    }

    const parsedRpc = claimAnalysisRunRpcResponseSchema.safeParse(data);
    if (
      !parsedRpc.success ||
      parsedRpc.data.projectId !== parsedPayload.projectId
    ) {
      throw buildUnexpectedRpcResponseError(
        "claim analysis run",
        "claim_analysis_run",
        requestId,
      );
    }

    if (parsedRpc.data.replayed) {
      const summary = parsedRpc.data.resultSummary
        ? { ...parsedRpc.data.resultSummary, replayed: true }
        : null;

      return {
        outcome: "completed",
        replayed: true,
        run: {
          runId: parsedRpc.data.runId,
          projectId: parsedRpc.data.projectId,
          status: "completed",
          reanalysisMode: parsedRpc.data.reanalysisMode,
          attemptNumber: parsedRpc.data.attemptNumber,
          leaseExpiresAt: null,
          projectName: parsedRpc.data.projectName,
          projectSummary: parsedRpc.data.projectSummary,
          sources: parsedRpc.data.sources,
          analysisSummary: parsedRpc.data.analysisSummary,
          resultSummary: summary,
        },
      };
    }

    return {
      outcome: "claimed",
      replayed: false,
      run: {
        runId: parsedRpc.data.runId,
        projectId: parsedRpc.data.projectId,
        status: "running",
        reanalysisMode: parsedRpc.data.reanalysisMode,
        attemptNumber: parsedRpc.data.attemptNumber,
        claimToken: parsedRpc.data.claimToken,
        leaseExpiresAt: parsedRpc.data.leaseExpiresAt,
        projectName: parsedRpc.data.projectName,
        projectSummary: parsedRpc.data.projectSummary,
        sources: parsedRpc.data.sources,
        startedAtMs: nowMs,
        hardExecutionLimitMs,
        renewThresholdMs,
      },
    };
  }

  async renewLease(
    ctx: ServiceContext,
    target: AnalysisLeaseTarget,
    options?: RenewAnalysisLeaseOptions,
  ): Promise<string> {
    const runId = uuidSchema.parse(target.runId);
    const claimToken = uuidSchema.parse(target.claimToken);
    const attemptNumber = z.number().int().min(1).parse(target.attemptNumber);
    const extendSeconds = clampLeaseSeconds(
      options?.extendSeconds,
      DEFAULT_ANALYSIS_LEASE_EXTEND_SECONDS,
    );
    const { supabase, requestId } = this.getAuthenticatedContext(ctx);

    const { data, error } = await supabase.rpc("renew_analysis_run_lease", {
      p_run_id: runId,
      p_claim_token: claimToken,
      p_attempt_number: attemptNumber,
      p_extend_seconds: extendSeconds,
    });

    if (error) {
      this.handleDatabaseError(error, "renew analysis run lease", requestId);
    }

    if (typeof data !== "string" || !data.trim() || Number.isNaN(Date.parse(data))) {
      throw buildUnexpectedRpcResponseError(
        "renew analysis run lease",
        "renew_analysis_run_lease",
        requestId,
      );
    }

    return data;
  }

  async ensureLeaseActiveAndRenewIfNeeded(
    ctx: ServiceContext,
    handle: ClaimedAnalysisRunHandle,
    options?: EnsureLeaseOptions,
  ): Promise<ClaimedAnalysisRunHandle> {
    const nowMs =
      typeof options?.nowMs === "function"
        ? options.nowMs()
        : (options?.nowMs ?? Date.now());

    if (nowMs - handle.startedAtMs >= handle.hardExecutionLimitMs) {
      throw new AppError({
        code: "GATEWAY_TIMEOUT",
        message: "Analysis run exceeded the configured hard execution time limit.",
        status: 504,
        exposeMessage: true,
      });
    }

    if (isLeaseExpired(handle.leaseExpiresAt, nowMs)) {
      throw new ConflictAppError(
        "Analysis run lease has expired; claim must be re-acquired before continuing.",
      );
    }

    if (
      options?.forceRenew ||
      shouldRenewLease(handle.leaseExpiresAt, nowMs, handle.renewThresholdMs)
    ) {
      const nextLeaseExpiresAt = await this.renewLease(
        ctx,
        {
          runId: handle.runId,
          claimToken: handle.claimToken,
          attemptNumber: handle.attemptNumber,
        },
        { extendSeconds: options?.extendSeconds },
      );

      return {
        ...handle,
        leaseExpiresAt: nextLeaseExpiresAt,
      };
    }

    return handle;
  }

  createProcessingHeartbeat(
    ctx: ServiceContext,
    initialHandle: ClaimedAnalysisRunHandle,
    options?: Omit<EnsureLeaseOptions, "forceRenew">,
  ): () => Promise<ClaimedAnalysisRunHandle> {
    let activeHandle = initialHandle;

    return async () => {
      activeHandle = await this.ensureLeaseActiveAndRenewIfNeeded(
        ctx,
        activeHandle,
        options,
      );
      return activeHandle;
    };
  }

  async completeRun(
    ctx: ServiceContext,
    input: CompleteAnalysisRunInput,
  ): Promise<CompleteAnalysisRunResult> {
    const runId = uuidSchema.parse(input.runId);
    const claimToken = uuidSchema.parse(input.claimToken);
    const attemptNumber = z.number().int().min(1).parse(input.attemptNumber);
    const analysisSummary = z
      .string()
      .trim()
      .min(1, "analysisSummary is required.")
      .parse(input.analysisSummary);
    const nowMs = input.nowMs ?? Date.now();

    if (
      typeof input.startedAtMs === "number" &&
      typeof input.hardExecutionLimitMs === "number" &&
      nowMs - input.startedAtMs >= input.hardExecutionLimitMs
    ) {
      throw new AppError({
        code: "GATEWAY_TIMEOUT",
        message: "Analysis run exceeded the configured hard execution time limit.",
        status: 504,
        exposeMessage: true,
      });
    }

    if (input.leaseExpiresAt && isLeaseExpired(input.leaseExpiresAt, nowMs)) {
      throw new ConflictAppError(
        "Analysis run lease has expired; cannot complete stale attempt.",
      );
    }

    const requirementsJson = z
      .array(jsonValueSchema)
      .parse(input.requirements ?? []);
    const missingDecisionsJson = z
      .array(jsonValueSchema)
      .parse(input.missingDecisions ?? []);
    const clarificationQuestionsJson = z
      .array(jsonValueSchema)
      .parse(input.clarificationQuestions ?? []);

    const { supabase, requestId } = this.getAuthenticatedContext(ctx);

    const { data, error } = await supabase.rpc(
      "complete_analysis_run_persistence",
      {
        p_run_id: runId,
        p_claim_token: claimToken,
        p_attempt_number: attemptNumber,
        p_analysis_summary: analysisSummary,
        p_requirements: requirementsJson,
        p_missing_decisions: missingDecisionsJson,
        p_clarification_questions: clarificationQuestionsJson,
      },
    );

    if (error) {
      this.handleDatabaseError(error, "complete analysis run", requestId);
    }

    const parsed = completeAnalysisRunRpcResponseSchema.safeParse(data);
    if (!parsed.success || parsed.data.analysisRun.id !== runId) {
      throw buildUnexpectedRpcResponseError(
        "complete analysis run",
        "complete_analysis_run_persistence",
        requestId,
      );
    }

    const summary: AnalysisRunResultSummary = {
      ...parsed.data.analysisRun.resultSummary,
      replayed: false,
    };

    return {
      analysisRun: {
        ...parsed.data.analysisRun,
        resultSummary: summary,
      },
      persisted: parsed.data.persisted,
      tempKeyMap: parsed.data.tempKeyMap,
    };
  }

  async failRun(
    ctx: ServiceContext,
    input: FailAnalysisRunInput,
  ): Promise<FailAnalysisRunResult> {
    const runId = uuidSchema.parse(input.runId);
    const claimToken = uuidSchema.parse(input.claimToken);
    const attemptNumber = z.number().int().min(1).parse(input.attemptNumber);
    const safeErrorCode =
      input.errorCode.trim().slice(0, 60) || "INTERNAL_ERROR";
    const safeErrorMessage = sanitizeFailureMessageForDatabase(
      input.errorMessage,
    );
    const { supabase, requestId } = this.getAuthenticatedContext(ctx);

    const { data, error } = await supabase.rpc("fail_analysis_run", {
      p_run_id: runId,
      p_claim_token: claimToken,
      p_attempt_number: attemptNumber,
      p_error_code: safeErrorCode,
      p_error_message: safeErrorMessage,
    });

    if (error) {
      this.handleDatabaseError(error, "fail analysis run", requestId);
    }

    if (typeof data !== "boolean") {
      throw buildUnexpectedRpcResponseError(
        "fail analysis run",
        "fail_analysis_run",
        requestId,
      );
    }

    return {
      runId,
      markedFailed: data,
    };
  }

  async loadClaimedRunSourceSnapshots(
    ctx: ServiceContext,
    handle: Pick<ClaimedAnalysisRunHandle, "runId" | "projectId" | "sources">,
  ): Promise<AnalysisRunSourceSnapshot[]> {
    const runId = uuidSchema.parse(handle.runId);
    const projectId = uuidSchema.parse(handle.projectId);
    const { userId, supabase, requestId } = this.getAuthenticatedContext(ctx);

    const { data, error } = await supabase
      .from("analysis_run_sources")
      .select(
        "id, analysis_run_id, project_source_id, project_id, owner_id, source_temp_key, source_label, source_type, source_text, character_count, order_index, created_at",
      )
      .eq("analysis_run_id", runId)
      .eq("project_id", projectId)
      .eq("owner_id", userId)
      .order("order_index", { ascending: true });

    const rows = this.unwrapListResult(
      { data: (data as AnalysisRunSourceRow[] | null) ?? null, error },
      "load claimed analysis run source snapshots",
      requestId,
    );

    if (rows.length === 0 || rows.length !== handle.sources.length) {
      throw new DomainInvariantError(
        `Claimed analysis run ${runId} source snapshot count (${rows.length}) does not match expected sources (${handle.sources.length}).`,
      );
    }

    const expectedSources = [...handle.sources].sort(
      (a, b) => a.orderIndex - b.orderIndex,
    );
    const seenTempKeys = new Set<string>();
    const snapshots: AnalysisRunSourceSnapshot[] = [];

    for (let index = 0; index < rows.length; index += 1) {
      const row = rows[index]!;
      const expected = expectedSources[index]!;

      this.assertOwnership(row.owner_id, ctx);

      if (
        row.id !== expected.id ||
        row.analysis_run_id !== runId ||
        row.project_id !== projectId ||
        row.project_source_id !== expected.projectSourceId ||
        row.source_temp_key !== expected.sourceTempKey ||
        row.source_type !== expected.sourceType ||
        row.source_label !== expected.sourceLabel ||
        row.order_index !== expected.orderIndex ||
        row.character_count !== expected.characterCount
      ) {
        throw new DomainInvariantError(
          `Claimed analysis run ${runId} source snapshot at index ${index} failed provenance verification.`,
        );
      }

      if (seenTempKeys.has(row.source_temp_key)) {
        throw new DomainInvariantError(
          `Duplicate sourceTempKey "${row.source_temp_key}" in claimed source snapshot for run ${runId}.`,
        );
      }
      seenTempKeys.add(row.source_temp_key);

      const normalizedText = normalizeSourceText(row.source_text);
      if (
        row.source_text.length !== row.character_count ||
        normalizedText.length < MIN_SOURCE_TEXT_LENGTH ||
        normalizedText.length > MAX_SOURCE_TEXT_LENGTH
      ) {
        throw new DomainInvariantError(
          `Claimed source snapshot "${row.source_temp_key}" text failed integrity and length checks.`,
        );
      }

      snapshots.push({
        id: row.id,
        analysisRunId: row.analysis_run_id,
        projectSourceId: row.project_source_id,
        projectId: row.project_id,
        ownerId: row.owner_id,
        sourceTempKey: row.source_temp_key,
        sourceLabel: row.source_label,
        sourceType: row.source_type,
        sourceText: row.source_text,
        characterCount: row.character_count,
        orderIndex: row.order_index,
        createdAt: row.created_at,
      });
    }

    return snapshots;
  }

  async hydrateCompletedRunResult(
    ctx: ServiceContext,
    run: Pick<
      PublicAnalysisRunState,
      | "runId"
      | "projectId"
      | "reanalysisMode"
      | "attemptNumber"
      | "projectName"
      | "projectSummary"
      | "sources"
    > & {
      analysisSummary?: string | null;
      resultSummary?: AnalysisRunResultSummary | null;
      completedAt?: string | null;
      modelName?: string;
      promptVersions?: Record<string, string>;
      supersededRequirementIds?: string[];
    },
    options?: { replayed?: boolean },
  ): Promise<CompletedAnalysisRunResponseData> {
    const runId = uuidSchema.parse(run.runId);
    const projectId = uuidSchema.parse(run.projectId);
    const replayed = Boolean(options?.replayed);
    const { userId, supabase, requestId } = this.getAuthenticatedContext(ctx);

    const [
      runResult,
      requirementResult,
      supersededResult,
      missingInfoResult,
      questionResult,
    ] = await Promise.all([
      supabase
        .from("analysis_runs")
        .select(
          "id, project_id, owner_id, reanalysis_mode, status, attempt_number, project_summary_used, prompt_versions, model_name, analysis_summary, result_summary, completed_at",
        )
        .eq("id", runId)
        .eq("project_id", projectId)
        .eq("owner_id", userId)
        .maybeSingle(),
      supabase
        .from("requirements")
        .select(
          "id, project_id, owner_id, code, title, description, category, classification, approval_status, scope_impact, time_cost_impact, dependency_impact, urgency, weighted_importance_score, priority_band, importance_rationale, factor_rationales, reviewer_notes, approved_by, approved_at, analysis_run_id, ambiguity_notes, superseded_by_run_id, superseded_at, conflicts_with_requirement_id, conflict_kind, conflict_note, created_at, updated_at",
        )
        .eq("analysis_run_id", runId)
        .eq("project_id", projectId)
        .eq("owner_id", userId)
        .order("code", { ascending: true })
        .order("created_at", { ascending: true }),
      run.supersededRequirementIds
        ? Promise.resolve({
            data: run.supersededRequirementIds.map((id) => ({ id })),
            error: null,
          })
        : supabase
            .from("requirements")
            .select("id")
            .eq("superseded_by_run_id", runId)
            .eq("project_id", projectId)
            .eq("owner_id", userId)
            .order("created_at", { ascending: true })
            .order("id", { ascending: true }),
      supabase
        .from("missing_information")
        .select(
          "id, project_id, owner_id, title, description, impact_summary, severity, status, related_requirement_ids, analysis_run_id, suggested_question, resolution_note, resolved_at, created_at, updated_at",
        )
        .eq("analysis_run_id", runId)
        .eq("project_id", projectId)
        .eq("owner_id", userId)
        .order("created_at", { ascending: true })
        .order("id", { ascending: true }),
      supabase
        .from("clarification_questions")
        .select(
          "id, project_id, owner_id, missing_info_id, requirement_id, associated_requirement_ids, analysis_run_id, question, context, recipient_role, status, created_at, updated_at",
        )
        .eq("analysis_run_id", runId)
        .eq("project_id", projectId)
        .eq("owner_id", userId)
        .order("created_at", { ascending: true })
        .order("id", { ascending: true }),
    ]);

    type RunSummaryRow = Pick<
      Database["public"]["Tables"]["analysis_runs"]["Row"],
      | "id"
      | "project_id"
      | "owner_id"
      | "reanalysis_mode"
      | "status"
      | "attempt_number"
      | "project_summary_used"
      | "prompt_versions"
      | "model_name"
      | "analysis_summary"
      | "result_summary"
      | "completed_at"
    >;
    type RequirementRow = Database["public"]["Tables"]["requirements"]["Row"];
    type MissingInfoRow =
      Database["public"]["Tables"]["missing_information"]["Row"];
    type QuestionRow =
      Database["public"]["Tables"]["clarification_questions"]["Row"];
    type EvidenceRow =
      Database["public"]["Tables"]["requirement_evidence"]["Row"];
    type ResponseRow =
      Database["public"]["Tables"]["clarification_responses"]["Row"];

    const runRow = this.unwrapNullableResult(
      {
        data: (runResult.data as RunSummaryRow | null) ?? null,
        error: runResult.error,
      },
      "hydrate completed analysis run",
      requestId,
    );
    if (runRow) {
      this.assertOwnership(runRow.owner_id, ctx);
    }

    const requirementRows = this.unwrapListResult(
      {
        data: (requirementResult.data as RequirementRow[] | null) ?? null,
        error: requirementResult.error,
      },
      "hydrate persisted requirements",
      requestId,
    );
    for (const row of requirementRows) {
      this.assertOwnership(row.owner_id, ctx);
    }

    const supersededRows = this.unwrapListResult(
      {
        data: (supersededResult.data as Array<{ id: string }> | null) ?? null,
        error: supersededResult.error,
      },
      "hydrate superseded requirement IDs",
      requestId,
    );

    const missingInfoRows = this.unwrapListResult(
      {
        data: (missingInfoResult.data as MissingInfoRow[] | null) ?? null,
        error: missingInfoResult.error,
      },
      "hydrate persisted missing information",
      requestId,
    );
    for (const row of missingInfoRows) {
      this.assertOwnership(row.owner_id, ctx);
    }

    const questionRows = this.unwrapListResult(
      {
        data: (questionResult.data as QuestionRow[] | null) ?? null,
        error: questionResult.error,
      },
      "hydrate persisted clarification questions",
      requestId,
    );
    for (const row of questionRows) {
      this.assertOwnership(row.owner_id, ctx);
    }

    const requirementIds = requirementRows.map((row) => row.id);
    const questionIds = questionRows.map((row) => row.id);

    const [evidenceResult, responseResult] = await Promise.all([
      requirementIds.length > 0
        ? supabase
            .from("requirement_evidence")
            .select(
              "id, requirement_id, project_id, owner_id, source_type, source_label, excerpt, location_hint, confidence_note, analysis_run_id, analysis_run_source_id, source_temp_key, project_source_id, clarification_response_id, start_offset, end_offset, created_at",
            )
            .in("requirement_id", requirementIds)
            .eq("project_id", projectId)
            .eq("owner_id", userId)
            .order("created_at", { ascending: true })
            .order("id", { ascending: true })
        : Promise.resolve({ data: [] as EvidenceRow[], error: null }),
      questionIds.length > 0
        ? supabase
            .from("clarification_responses")
            .select(
              "id, question_id, project_id, owner_id, responder_name, response_text, submitted_at, review_status, reviewed_by, reviewed_at, review_notes, evidence_target_requirement_ids",
            )
            .in("question_id", questionIds)
            .eq("project_id", projectId)
            .eq("owner_id", userId)
            .order("submitted_at", { ascending: true })
        : Promise.resolve({ data: [] as ResponseRow[], error: null }),
    ]);

    const evidenceRows = this.unwrapListResult(
      {
        data: (evidenceResult.data as EvidenceRow[] | null) ?? null,
        error: evidenceResult.error,
      },
      "hydrate requirement evidence",
      requestId,
    );
    for (const row of evidenceRows) {
      this.assertOwnership(row.owner_id, ctx);
    }

    const responseRows = this.unwrapListResult(
      {
        data: (responseResult.data as ResponseRow[] | null) ?? null,
        error: responseResult.error,
      },
      "hydrate clarification responses",
      requestId,
    );
    for (const row of responseRows) {
      this.assertOwnership(row.owner_id, ctx);
    }

    const entities = hydrateCompletedAnalysisEntities({
      requirementRows,
      evidenceRows,
      missingInfoRows,
      questionRows,
      responseRows,
    });

    const supersededRequirementIds = supersededRows.map((row) => row.id);
    const parsedSummaryFromDb = runRow?.result_summary
      ? analysisRunResultSummaryRpcSchema.safeParse(runRow.result_summary)
      : null;

    const baseSummary: AnalysisRunResultSummary =
      parsedSummaryFromDb && parsedSummaryFromDb.success
        ? { ...parsedSummaryFromDb.data, replayed }
        : run.resultSummary
          ? { ...run.resultSummary, replayed }
          : {
              runId,
              projectId,
              reanalysisMode: runRow?.reanalysis_mode ?? run.reanalysisMode,
              status: "completed",
              replayed,
              confirmedCount: entities.requirements.filter(
                (r) => r.classification === "confirmed",
              ).length,
              unclearCount: entities.requirements.filter(
                (r) => r.classification === "unclear",
              ).length,
              missingInfoCount: entities.missingInformation.length,
              clarificationQuestionCount:
                entities.clarificationQuestions.length,
              supersededCount: supersededRequirementIds.length,
              duplicateCandidateCount: entities.requirements.filter(
                (r) => Boolean(r.conflictsWithRequirementId),
              ).length,
            };

    const resolvedAnalysisSummary =
      runRow?.analysis_summary?.trim() || run.analysisSummary?.trim() || "";
    const resolvedCompletedAt =
      runRow?.completed_at ?? run.completedAt ?? null;
    const resolvedModelName =
      runRow?.model_name?.trim() ||
      run.modelName?.trim() ||
      getServerEnv().geminiModel;
    const resolvedPromptVersions = normalizePromptVersionRecord(
      runRow?.prompt_versions ?? run.promptVersions ?? {},
    );
    const finalPromptVersions =
      Object.keys(resolvedPromptVersions).length > 0
        ? resolvedPromptVersions
        : { ...DEFAULT_ANALYSIS_PROMPT_VERSIONS };

    const publicRun: PublicAnalysisRunState = {
      runId,
      projectId,
      status: "completed",
      reanalysisMode: runRow?.reanalysis_mode ?? run.reanalysisMode,
      attemptNumber: runRow?.attempt_number ?? run.attemptNumber,
      leaseExpiresAt: null,
      projectName: run.projectName,
      projectSummary: runRow?.project_summary_used ?? run.projectSummary,
      sources: run.sources,
      analysisSummary: resolvedAnalysisSummary,
      resultSummary: baseSummary,
      completedAt: resolvedCompletedAt,
      modelName: resolvedModelName,
      promptVersions: finalPromptVersions,
    };

    return {
      outcome: "completed",
      run: publicRun,
      analysisSummary: resolvedAnalysisSummary,
      resultSummary: baseSummary,
      persisted: {
        requirementIds,
        missingInfoIds: entities.missingInformation.map((m) => m.id),
        clarificationQuestionIds: entities.clarificationQuestions.map(
          (q) => q.id,
        ),
        supersededRequirementIds,
      },
      requirements: entities.requirements,
      missingInformation: entities.missingInformation,
      clarificationQuestions: entities.clarificationQuestions,
      modelMetadata: {
        model: resolvedModelName,
        promptVersions: finalPromptVersions,
      },
    };
  }

  toPublicRunResponse(
    result: ClaimAnalysisRunResult,
  ): AnalysisRunLifecycleResponseData {
    if (result.outcome === "claimed") {
      const publicRun: PublicAnalysisRunState = {
        runId: result.run.runId,
        projectId: result.run.projectId,
        status: result.run.status,
        reanalysisMode: result.run.reanalysisMode,
        attemptNumber: result.run.attemptNumber,
        leaseExpiresAt: result.run.leaseExpiresAt,
        projectName: result.run.projectName,
        projectSummary: result.run.projectSummary,
        sources: result.run.sources,
      };
      return {
        outcome: "claimed",
        run: publicRun,
      };
    }

    if (result.outcome === "already_running") {
      return {
        outcome: "already_running",
        run: result.run,
      };
    }

    return {
      outcome: "completed",
      run: result.run,
    };
  }
}

export const analysisRunService: AnalysisRunService =
  new SupabaseAnalysisRunService();
