import "server-only";

import {
  ConflictAppError,
  NotFoundAppError,
} from "@/lib/api/errors";
import {
  evaluateExplainableReadiness,
  normalizeReadinessMetrics,
} from "@/lib/scoring/readiness";
import { uuidSchema } from "@/lib/validation";
import type { Database, Json } from "@/types/database";
import type {
  ExplainableReadinessAssessment,
  ProjectStatus,
  ReadinessMetrics,
  ReadinessReportResult,
  ReadinessSnapshotFreshness,
} from "@/types";
import {
  SupabaseDomainService,
  type SupabaseServiceDependencies,
} from "./supabase-service";
import type { ReadinessService, ServiceContext } from "./types";

type ProjectReadinessRow = Pick<
  Database["public"]["Tables"]["projects"]["Row"],
  "id" | "owner_id" | "status" | "readiness_score"
>;

type ReadinessAssessmentRow =
  Database["public"]["Tables"]["readiness_assessments"]["Row"];

type RequirementReadinessRow = Pick<
  Database["public"]["Tables"]["requirements"]["Row"],
  | "id"
  | "owner_id"
  | "code"
  | "title"
  | "classification"
  | "approval_status"
  | "approved_at"
  | "updated_at"
>;

type MissingInfoReadinessRow = Pick<
  Database["public"]["Tables"]["missing_information"]["Row"],
  | "id"
  | "owner_id"
  | "title"
  | "severity"
  | "status"
  | "related_requirement_ids"
  | "updated_at"
>;

type ClarificationQuestionReadinessRow = Pick<
  Database["public"]["Tables"]["clarification_questions"]["Row"],
  "id" | "owner_id" | "status" | "updated_at"
>;

type ClarificationResponseReadinessRow = Pick<
  Database["public"]["Tables"]["clarification_responses"]["Row"],
  "id" | "owner_id" | "review_status" | "submitted_at" | "reviewed_at"
>;

type ChecklistTaskReadinessRow = Pick<
  Database["public"]["Tables"]["checklist_tasks"]["Row"],
  "id" | "owner_id" | "requirement_id" | "status" | "updated_at"
>;

type RequirementBriefReadinessRow = Pick<
  Database["public"]["Tables"]["requirement_briefs"]["Row"],
  | "id"
  | "owner_id"
  | "version"
  | "status"
  | "approved_requirement_ids"
  | "unresolved_missing_info_ids"
  | "generated_at"
  | "updated_at"
>;

type ProjectSourceTimestampRow = Pick<
  Database["public"]["Tables"]["project_sources"]["Row"],
  "id" | "owner_id" | "updated_at"
>;

function parseNumericScore(value: number | string | null): number | null {
  if (typeof value === "number" && Number.isFinite(value)) {
    return value;
  }
  if (typeof value === "string" && value.trim().length > 0) {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : null;
  }
  return null;
}

function getLatestIsoTimestamp(
  timestamps: ReadonlyArray<string | null | undefined>,
): string | null {
  let bestIso: string | null = null;
  let bestMs = -Infinity;

  for (const ts of timestamps) {
    if (!ts) continue;
    const ms = Date.parse(ts);
    if (Number.isFinite(ms)) {
      if (ms > bestMs) {
        bestMs = ms;
        bestIso = ts;
      }
    } else if (!bestIso || ts > bestIso) {
      bestIso = ts;
    }
  }

  return bestIso;
}

function isTimestampStrictlyAfter(
  candidate: string | null,
  baseline: string | null,
): boolean {
  if (!candidate || !baseline) return false;
  const candidateMs = Date.parse(candidate);
  const baselineMs = Date.parse(baseline);
  if (Number.isFinite(candidateMs) && Number.isFinite(baselineMs)) {
    return candidateMs > baselineMs;
  }
  return candidate > baseline;
}

function metricsDiffer(a: ReadinessMetrics, b: ReadinessMetrics): boolean {
  return (
    a.totalRequirements !== b.totalRequirements ||
    a.confirmedRequirements !== b.confirmedRequirements ||
    a.unclearRequirements !== b.unclearRequirements ||
    a.approvedRequirements !== b.approvedRequirements ||
    a.openMissingInfoCount !== b.openMissingInfoCount ||
    a.pendingClarificationReviewCount !== b.pendingClarificationReviewCount ||
    a.checklistTaskCount !== b.checklistTaskCount ||
    (a.rejectedRequirements ?? 0) !== (b.rejectedRequirements ?? 0) ||
    (a.supersededRequirements ?? 0) !== (b.supersededRequirements ?? 0)
  );
}

/**
 * Evaluates snapshot staleness deterministically by comparing timestamp markers
 * AND normalized metrics/status/score between the persisted snapshot and live state.
 */
export function buildReadinessSnapshotFreshness(input: {
  latestSnapshot: Pick<
    ReadinessAssessmentRow,
    "score" | "status" | "is_brief_ready" | "metrics" | "assessed_at"
  > | null;
  liveAssessment: Pick<
    ExplainableReadinessAssessment,
    "score" | "status" | "isBriefReady" | "metrics"
  >;
  latestDataChangeAt: string | null;
}): ReadinessSnapshotFreshness {
  const { latestSnapshot, liveAssessment, latestDataChangeAt } = input;
  if (!latestSnapshot) {
    return {
      hasPersistedAssessment: false,
      isStale: false,
      staleReasons: [],
      lastAssessedAt: null,
      lastRecordedStatus: null,
      lastRecordedScore: null,
      latestDataChangeAt,
    };
  }

  const lastRecordedScore = parseNumericScore(latestSnapshot.score);
  const recordedMetrics = normalizeReadinessMetrics(latestSnapshot.metrics);
  const staleReasons: string[] = [];

  if (
    isTimestampStrictlyAfter(latestDataChangeAt, latestSnapshot.assessed_at)
  ) {
    staleReasons.push(
      "Project requirements, clarifications, checklist tasks, or brief changed after the last saved assessment.",
    );
  }

  if (latestSnapshot.status !== liveAssessment.status) {
    staleReasons.push(
      `Current readiness status (${liveAssessment.status}) differs from the last saved snapshot (${latestSnapshot.status}).`,
    );
  }

  if (
    lastRecordedScore === null ||
    Math.round(lastRecordedScore) !== Math.round(liveAssessment.score)
  ) {
    staleReasons.push(
      `Current completeness score (${liveAssessment.score}%) differs from the last saved snapshot (${lastRecordedScore ?? "unknown"}%).`,
    );
  }

  if (Boolean(latestSnapshot.is_brief_ready) !== liveAssessment.isBriefReady) {
    staleReasons.push(
      "Brief-ready qualification changed since the last saved snapshot.",
    );
  }

  if (metricsDiffer(recordedMetrics, liveAssessment.metrics)) {
    staleReasons.push(
      "Underlying active requirement, missing decision, clarification review, or task counts changed since the last saved snapshot.",
    );
  }

  return {
    hasPersistedAssessment: true,
    isStale: staleReasons.length > 0,
    staleReasons,
    lastAssessedAt: latestSnapshot.assessed_at,
    lastRecordedStatus: latestSnapshot.status,
    lastRecordedScore,
    latestDataChangeAt,
  };
}

/**
 * Computes explainable readiness deterministically from live persisted PostgreSQL
 * tables under user RLS and persists snapshots exclusively via record_readiness_assessment().
 */
export class SupabaseReadinessService
  extends SupabaseDomainService
  implements ReadinessService
{
  constructor(dependencies?: SupabaseServiceDependencies) {
    super(dependencies);
  }

  private async verifyOwnedProject(
    ctx: ServiceContext,
    projectId: string,
  ): Promise<ProjectReadinessRow> {
    const validProjectId = uuidSchema.parse(projectId);
    const { userId, supabase, requestId } = this.getAuthenticatedContext(ctx);

    const { data, error } = await supabase
      .from("projects")
      .select("id, owner_id, status, readiness_score")
      .eq("id", validProjectId)
      .eq("owner_id", userId)
      .maybeSingle();

    const project = this.unwrapNullableResult(
      { data: (data as ProjectReadinessRow | null) ?? null, error },
      "verify readiness project ownership",
      requestId,
    );
    if (!project) {
      throw new NotFoundAppError("Project was not found.");
    }

    this.assertOwnership(project.owner_id, ctx);
    return project;
  }

  private async loadLiveEvaluation(
    ctx: ServiceContext,
    project: ProjectReadinessRow,
    assessedAtOverride?: string,
  ): Promise<{
    assessment: ExplainableReadinessAssessment;
    latestSnapshot: ReadinessAssessmentRow | null;
    latestDataChangeAt: string | null;
  }> {
    const { userId, supabase, requestId } = this.getAuthenticatedContext(ctx);

    const [
      metricsRpcRes,
      latestSnapRes,
      reqRes,
      missingRes,
      questionsRes,
      responsesRes,
      tasksRes,
      briefRes,
      sourcesRes,
    ] = await Promise.all([
      supabase.rpc("compute_project_readiness_metrics", {
        p_project_id: project.id,
      }),
      supabase
        .from("readiness_assessments")
        .select(
          "id, project_id, owner_id, score, status, is_brief_ready, metrics, reasons, assessed_at",
        )
        .eq("project_id", project.id)
        .eq("owner_id", userId)
        .order("assessed_at", { ascending: false })
        .limit(1)
        .maybeSingle(),
      supabase
        .from("requirements")
        .select(
          "id, owner_id, code, title, classification, approval_status, approved_at, updated_at",
        )
        .eq("project_id", project.id)
        .eq("owner_id", userId),
      supabase
        .from("missing_information")
        .select(
          "id, owner_id, title, severity, status, related_requirement_ids, updated_at",
        )
        .eq("project_id", project.id)
        .eq("owner_id", userId),
      supabase
        .from("clarification_questions")
        .select("id, owner_id, status, updated_at")
        .eq("project_id", project.id)
        .eq("owner_id", userId),
      supabase
        .from("clarification_responses")
        .select("id, owner_id, review_status, submitted_at, reviewed_at")
        .eq("project_id", project.id)
        .eq("owner_id", userId),
      supabase
        .from("checklist_tasks")
        .select("id, owner_id, requirement_id, status, updated_at")
        .eq("project_id", project.id)
        .eq("owner_id", userId),
      supabase
        .from("requirement_briefs")
        .select(
          "id, owner_id, version, status, approved_requirement_ids, unresolved_missing_info_ids, generated_at, updated_at",
        )
        .eq("project_id", project.id)
        .eq("owner_id", userId)
        .order("version", { ascending: false })
        .limit(1)
        .maybeSingle(),
      supabase
        .from("project_sources")
        .select("id, owner_id, updated_at")
        .eq("project_id", project.id)
        .eq("owner_id", userId),
    ]);

    if (metricsRpcRes.error) {
      this.handleDatabaseError(
        metricsRpcRes.error,
        "compute project readiness metrics",
        requestId,
      );
    }

    const latestSnapshot = this.unwrapNullableResult(
      {
        data: (latestSnapRes.data as ReadinessAssessmentRow | null) ?? null,
        error: latestSnapRes.error,
      },
      "load latest readiness snapshot",
      requestId,
    );
    if (latestSnapshot) {
      this.assertOwnership(latestSnapshot.owner_id, ctx);
    }

    const reqRows = this.unwrapListResult(
      {
        data: (reqRes.data as RequirementReadinessRow[] | null) ?? null,
        error: reqRes.error,
      },
      "load requirements for readiness",
      requestId,
    );
    for (const row of reqRows) this.assertOwnership(row.owner_id, ctx);

    const missingRows = this.unwrapListResult(
      {
        data: (missingRes.data as MissingInfoReadinessRow[] | null) ?? null,
        error: missingRes.error,
      },
      "load missing information for readiness",
      requestId,
    );
    for (const row of missingRows) this.assertOwnership(row.owner_id, ctx);

    const questionRows = this.unwrapListResult(
      {
        data:
          (questionsRes.data as ClarificationQuestionReadinessRow[] | null) ??
          null,
        error: questionsRes.error,
      },
      "load clarification questions for readiness",
      requestId,
    );
    for (const row of questionRows) this.assertOwnership(row.owner_id, ctx);

    const responseRows = this.unwrapListResult(
      {
        data:
          (responsesRes.data as ClarificationResponseReadinessRow[] | null) ??
          null,
        error: responsesRes.error,
      },
      "load clarification responses for readiness",
      requestId,
    );
    for (const row of responseRows) this.assertOwnership(row.owner_id, ctx);

    const taskRows = this.unwrapListResult(
      {
        data: (tasksRes.data as ChecklistTaskReadinessRow[] | null) ?? null,
        error: tasksRes.error,
      },
      "load checklist tasks for readiness",
      requestId,
    );
    for (const row of taskRows) this.assertOwnership(row.owner_id, ctx);

    const briefRow = this.unwrapNullableResult(
      {
        data:
          (briefRes.data as RequirementBriefReadinessRow | null) ?? null,
        error: briefRes.error,
      },
      "load latest brief for readiness",
      requestId,
    );
    if (briefRow) {
      this.assertOwnership(briefRow.owner_id, ctx);
    }

    const sourceRows = this.unwrapListResult(
      {
        data: (sourcesRes.data as ProjectSourceTimestampRow[] | null) ?? null,
        error: sourcesRes.error,
      },
      "load source timestamps for readiness",
      requestId,
    );
    for (const row of sourceRows) this.assertOwnership(row.owner_id, ctx);

    const evaluation = evaluateExplainableReadiness({
      projectId: project.id,
      requirements: reqRows.map((row) => ({
        id: row.id,
        code: row.code,
        title: row.title,
        classification: row.classification,
        approvalStatus: row.approval_status,
      })),
      missingInformation: missingRows.map((row) => ({
        id: row.id,
        title: row.title,
        severity: row.severity,
        status: row.status,
        relatedRequirementIds: row.related_requirement_ids ?? [],
      })),
      clarificationQuestions: questionRows.map((row) => ({
        id: row.id,
        status: row.status,
      })),
      clarificationResponses: responseRows.map((row) => ({
        id: row.id,
        reviewStatus: row.review_status,
        reviewedAt: row.reviewed_at,
      })),
      checklistTasks: taskRows.map((row) => ({
        id: row.id,
        requirementId: row.requirement_id,
        status: row.status,
      })),
      brief: briefRow
        ? {
            id: briefRow.id,
            version: briefRow.version,
            status: briefRow.status,
            generatedAt: briefRow.generated_at,
            approvedRequirementIds: briefRow.approved_requirement_ids ?? [],
            unresolvedMissingInfoIds:
              briefRow.unresolved_missing_info_ids ?? [],
          }
        : null,
      assessedAt: assessedAtOverride ?? new Date().toISOString(),
    });

    // Align count snapshot strictly with canonical SQL RPC where returned
    if (metricsRpcRes.data && typeof metricsRpcRes.data === "object") {
      const rpcMetrics = normalizeReadinessMetrics(metricsRpcRes.data);
      evaluation.metrics = {
        ...evaluation.metrics,
        ...rpcMetrics,
      };
    }

    const latestDataChangeAt = getLatestIsoTimestamp([
      ...reqRows.flatMap((r) => [r.updated_at, r.approved_at]),
      ...missingRows.map((m) => m.updated_at),
      ...questionRows.map((q) => q.updated_at),
      ...responseRows.flatMap((r) => [r.submitted_at, r.reviewed_at]),
      ...taskRows.map((t) => t.updated_at),
      briefRow?.updated_at,
      briefRow?.generated_at,
      ...sourceRows.map((s) => s.updated_at),
    ]);

    return {
      assessment: evaluation,
      latestSnapshot,
      latestDataChangeAt,
    };
  }

  /**
   * Non-mutating read of current explainable readiness state together with
   * persisted snapshot freshness metadata. Works cleanly for archived projects too.
   */
  async getReadiness(
    ctx: ServiceContext,
    projectId: string,
  ): Promise<ReadinessReportResult> {
    const project = await this.verifyOwnedProject(ctx, projectId);
    const { assessment, latestSnapshot, latestDataChangeAt } =
      await this.loadLiveEvaluation(ctx, project);

    const snapshot = buildReadinessSnapshotFreshness({
      latestSnapshot,
      liveAssessment: assessment,
      latestDataChangeAt,
    });

    if (latestSnapshot && !snapshot.isStale) {
      assessment.assessedAt = latestSnapshot.assessed_at;
    }

    return {
      project: {
        id: project.id,
        status: project.status,
        readinessScore: parseNumericScore(project.readiness_score),
      },
      assessment,
      snapshot,
    };
  }

  /**
   * Recalculates deterministic 5-dimension readiness from live persisted state
   * and records an immutable snapshot via record_readiness_assessment().
   * Rejects archived projects (`409`) and never auto-promotes project status to `ready`.
   */
  async assessProject(
    ctx: ServiceContext,
    projectId: string,
  ): Promise<ReadinessReportResult> {
    const project = await this.verifyOwnedProject(ctx, projectId);
    if (project.status === "archived") {
      throw new ConflictAppError(
        "Cannot recalculate or record readiness assessments for an archived project.",
      );
    }

    const { userId, supabase, requestId } = this.getAuthenticatedContext(ctx);
    const assessedAt = new Date().toISOString();
    const { assessment, latestDataChangeAt } = await this.loadLiveEvaluation(
      ctx,
      project,
      assessedAt,
    );

    const { data: rpcData, error: rpcError } = await supabase.rpc(
      "record_readiness_assessment",
      {
        p_project_id: project.id,
        p_score: assessment.score,
        p_status: assessment.status,
        p_is_brief_ready: assessment.isBriefReady,
        p_metrics: assessment.metrics as unknown as Json,
        p_reasons: assessment.reasons as unknown as Json,
        p_assessed_at: assessedAt,
      },
    );

    const recorded = this.unwrapSingleResult(
      {
        data: (rpcData as ReadinessAssessmentRow | null) ?? null,
        error: rpcError,
      },
      "record readiness assessment",
      requestId,
    );
    this.assertOwnership(recorded.owner_id, ctx);

    // Preserve readiness vs lifecycle separation: never auto-promote to 'ready',
    // and demote a previously 'ready' project back to 'in_review' if readiness regressed.
    let nextProjectStatus: ProjectStatus = project.status;
    if (project.status === "ready" && !assessment.isBriefReady) {
      const { data: updatedProj, error: updateProjErr } = await supabase
        .from("projects")
        .update({ status: "in_review" })
        .eq("id", project.id)
        .eq("owner_id", userId)
        .select("id, owner_id, status, readiness_score")
        .single();

      const updatedRow = this.unwrapSingleResult(
        {
          data: (updatedProj as ProjectReadinessRow | null) ?? null,
          error: updateProjErr,
        },
        "demote regressed ready project status",
        requestId,
      );
      this.assertOwnership(updatedRow.owner_id, ctx);
      nextProjectStatus = updatedRow.status;
    }

    assessment.assessedAt = recorded.assessed_at;

    const snapshot = buildReadinessSnapshotFreshness({
      latestSnapshot: recorded,
      liveAssessment: assessment,
      latestDataChangeAt,
    });

    return {
      project: {
        id: project.id,
        status: nextProjectStatus,
        readinessScore: parseNumericScore(recorded.score) ?? assessment.score,
      },
      assessment,
      snapshot,
    };
  }
}

export const readinessService: ReadinessService =
  new SupabaseReadinessService();
