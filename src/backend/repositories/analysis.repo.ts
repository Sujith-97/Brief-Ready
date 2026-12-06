import "server-only";

import type {
  AnalysisRunRecord,
  Database,
  DeveloperApprovalStatus,
  Json,
  MissingInfoSeverity,
  MissingInfoStatus,
  ProjectStatus,
  RequirementCategory,
  RequirementClassification,
  SourceType,
} from "@/types";
import { resolveServerDbClient } from "./db-client";
import { mapPostgresError } from "./db-errors";
import { assertProjectOwned } from "./guards";
import {
  buildPaginatedResult,
  normalizePagination,
  requireExactCount,
} from "./pagination";
import type {
  PaginatedResult,
  PaginationInput,
  RepositoryContext,
} from "./types";

type AnalysisRunRow = Database["public"]["Tables"]["analysis_runs"]["Row"];

const ANALYSIS_RUN_COLUMNS =
  "id, project_id, owner_id, source_type, source_label, source_text, analysis_summary, verification_report, grounding_report, created_requirement_ids, created_at";

export interface RecordAnalysisRunInput {
  sourceType: SourceType;
  sourceLabel: string;
  sourceText: string;
  analysisSummary: string;
  verificationReport: Json;
  groundingReport: Json;
  createdRequirementIds: string[];
}

export interface PersistAnalysisRequirementItem {
  tempKey: string;
  code: string;
  title: string;
  description: string;
  category: RequirementCategory;
  classification: RequirementClassification;
  approvalStatus?: DeveloperApprovalStatus;
  scopeImpact: number;
  timeCostImpact: number;
  dependencyImpact: number;
  urgency: number;
  weightedImportanceScore: number;
  importanceRationale: string | null;
  evidence: Array<{
    sourceType: SourceType;
    sourceLabel: string;
    excerpt: string;
    locationHint: string | null;
    confidenceNote: string | null;
  }>;
}

export interface PersistAnalysisMissingInfoItem {
  tempKey: string;
  title: string;
  description: string;
  impactSummary: string;
  severity: MissingInfoSeverity;
  status?: MissingInfoStatus;
  relatedRequirementTempKeys: string[];
}

export interface PersistAnalysisClarificationItem {
  question: string;
  context: string;
  recipientRole: string | null;
  targetMissingDecisionTempKey: string | null;
  targetRequirementTempKey: string | null;
}

export interface PersistAnalysisBundleInput {
  requirements: PersistAnalysisRequirementItem[];
  missingInfo: PersistAnalysisMissingInfoItem[];
  clarifications: PersistAnalysisClarificationItem[];
  projectStatus: ProjectStatus;
  analysisSummary?: string | null;
}

export interface PersistAnalysisBundleResult {
  requirementIds: string[];
  missingInfoIds: string[];
  clarificationQuestionIds: string[];
}

export interface AnalysisRepository {
  persistBundle(
    ctx: RepositoryContext,
    projectId: string,
    input: PersistAnalysisBundleInput,
  ): Promise<PersistAnalysisBundleResult>;
  recordAnalysisRun?(
    ctx: RepositoryContext,
    projectId: string,
    input: RecordAnalysisRunInput,
  ): Promise<AnalysisRunRecord>;
  listAnalysisRuns?(
    ctx: RepositoryContext,
    projectId: string,
    pagination?: PaginationInput,
  ): Promise<PaginatedResult<AnalysisRunRecord>>;
}

function mapAnalysisRunRow(row: AnalysisRunRow): AnalysisRunRecord {
  const verificationReport =
    row.verification_report &&
    typeof row.verification_report === "object" &&
    !Array.isArray(row.verification_report)
      ? (row.verification_report as Record<string, unknown>)
      : {};
  const groundingReport =
    row.grounding_report &&
    typeof row.grounding_report === "object" &&
    !Array.isArray(row.grounding_report)
      ? (row.grounding_report as Record<string, unknown>)
      : {};

  return {
    id: row.id,
    projectId: row.project_id,
    sourceType: row.source_type,
    sourceLabel: row.source_label,
    sourceText: row.source_text,
    analysisSummary: row.analysis_summary,
    verificationReport,
    groundingReport,
    createdRequirementIds: row.created_requirement_ids ?? [],
    createdAt: row.created_at,
  };
}

export class SupabaseAnalysisRepository implements AnalysisRepository {
  async persistBundle(
    ctx: RepositoryContext,
    projectId: string,
    input: PersistAnalysisBundleInput,
  ): Promise<PersistAnalysisBundleResult> {
    const client = await resolveServerDbClient(ctx.client);
    await assertProjectOwned(client, ctx.userId, projectId);

    const pRequirements: Json = input.requirements.map((item) => ({
      temp_key: item.tempKey,
      code: item.code,
      title: item.title,
      description: item.description,
      category: item.category,
      classification: item.classification,
      scope_impact: item.scopeImpact,
      time_cost_impact: item.timeCostImpact,
      dependency_impact: item.dependencyImpact,
      urgency: item.urgency,
      weighted_importance_score: item.weightedImportanceScore,
      importance_rationale: item.importanceRationale,
      evidence: item.evidence.map((ev) => ({
        source_type: ev.sourceType,
        source_label: ev.sourceLabel,
        excerpt: ev.excerpt,
        location_hint: ev.locationHint,
        confidence_note: ev.confidenceNote,
      })),
    }));

    const pMissingInfo: Json = input.missingInfo.map((gap) => ({
      temp_key: gap.tempKey,
      title: gap.title,
      description: gap.description,
      impact_summary: gap.impactSummary,
      severity: gap.severity,
      status: gap.status ?? "open",
      related_requirement_temp_keys: gap.relatedRequirementTempKeys,
    }));

    const pClarifications: Json = input.clarifications.map((q) => ({
      question: q.question,
      context: q.context,
      recipient_role: q.recipientRole,
      target_missing_decision_temp_key: q.targetMissingDecisionTempKey,
      target_requirement_temp_key: q.targetRequirementTempKey,
    }));

    const { data, error } = await client.rpc("persist_project_analysis", {
      p_project_id: projectId,
      p_requirements: pRequirements,
      p_missing_info: pMissingInfo,
      p_clarifications: pClarifications,
      p_project_status: input.projectStatus,
      p_analysis_summary: input.analysisSummary ?? null,
    });

    if (error) {
      throw mapPostgresError(error, {
        operation: "insert",
        resource: "project_analysis",
        conflictMessage:
          "One or more generated requirement codes already exist in this project.",
        missingReferenceAsNotFound: true,
        notFoundMessage: "Project not found.",
      });
    }

    const parsed =
      data && typeof data === "object" && !Array.isArray(data)
        ? (data as Record<string, unknown>)
        : {};

    return {
      requirementIds: Array.isArray(parsed.requirementIds)
        ? parsed.requirementIds.filter((v): v is string => typeof v === "string")
        : [],
      missingInfoIds: Array.isArray(parsed.missingInfoIds)
        ? parsed.missingInfoIds.filter((v): v is string => typeof v === "string")
        : [],
      clarificationQuestionIds: Array.isArray(parsed.clarificationQuestionIds)
        ? parsed.clarificationQuestionIds.filter(
            (v): v is string => typeof v === "string",
          )
        : [],
    };
  }

  async recordAnalysisRun(
    ctx: RepositoryContext,
    projectId: string,
    input: RecordAnalysisRunInput,
  ): Promise<AnalysisRunRecord> {
    const client = await resolveServerDbClient(ctx.client);
    await assertProjectOwned(client, ctx.userId, projectId);

    const { data, error } = await client
      .from("analysis_runs")
      .insert({
        project_id: projectId,
        owner_id: ctx.userId,
        source_type: input.sourceType,
        source_label: input.sourceLabel,
        source_text: input.sourceText,
        analysis_summary: input.analysisSummary,
        verification_report: input.verificationReport,
        grounding_report: input.groundingReport,
        created_requirement_ids: input.createdRequirementIds,
      })
      .select(ANALYSIS_RUN_COLUMNS)
      .single();

    if (error) {
      throw mapPostgresError(error, {
        operation: "insert",
        resource: "analysis_run",
        missingReferenceAsNotFound: true,
        notFoundMessage: "Project not found.",
      });
    }

    return mapAnalysisRunRow(data);
  }

  async listAnalysisRuns(
    ctx: RepositoryContext,
    projectId: string,
    pagination?: PaginationInput,
  ): Promise<PaginatedResult<AnalysisRunRecord>> {
    const client = await resolveServerDbClient(ctx.client);
    const { page, limit, from, to } = normalizePagination(pagination);

    const { data, count, error } = await client
      .from("analysis_runs")
      .select(ANALYSIS_RUN_COLUMNS, { count: "exact" })
      .eq("project_id", projectId)
      .eq("owner_id", ctx.userId)
      .order("created_at", { ascending: false })
      .order("id", { ascending: false })
      .range(from, to);

    if (error) {
      throw mapPostgresError(error, {
        operation: "select_many",
        resource: "analysis_run",
      });
    }

    return buildPaginatedResult(
      (data ?? []).map(mapAnalysisRunRow),
      page,
      limit,
      requireExactCount(count, "analysis_run"),
    );
  }
}

export const analysisRepository: AnalysisRepository =
  new SupabaseAnalysisRepository();
