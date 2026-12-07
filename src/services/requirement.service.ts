import "server-only";

import {
  AppError,
  ConflictAppError,
  NotFoundAppError,
} from "@/lib/api/errors";
import { buildImportanceAssessment } from "@/lib/scoring/importance";
import {
  aiPersistedSourceEvidenceSchema,
  requirementApprovalActionSchema,
  updateRequirementDetailsInputSchema,
  uuidSchema,
  type RequirementApprovalActionInput,
  type UpdateRequirementDetailsInput,
} from "@/lib/validation";
import type {
  AiExtractedRequirement,
  AiSourceEvidence,
  AnalysisRunSource,
  Database,
  MissingInformation,
  Requirement,
  SourceEvidence,
} from "@/types";
import { hydrateCompletedAnalysisEntities } from "./analysis-persistence";
import {
  SupabaseDomainService,
  type SupabaseServiceDependencies,
} from "./supabase-service";
import {
  DomainInvariantError,
  type RequirementService,
  type ServiceContext,
} from "./types";

export type AnalysisRunSourceRef = Pick<
  AnalysisRunSource,
  | "id"
  | "analysisRunId"
  | "projectSourceId"
  | "sourceTempKey"
  | "sourceType"
  | "sourceLabel"
>;

export interface MapAiRequirementProvenanceOptions {
  analysisRunId: string;
  runSources: readonly AnalysisRunSourceRef[];
  generateEvidenceId?: () => string;
}

/**
 * Deterministically resolves an AI-extracted evidence item to its originating
 * `AnalysisRunSource` row so persistence never drops or guesses source-slot lineage.
 */
export function resolveAnalysisRunSourceForAiEvidence<
  TSource extends AnalysisRunSourceRef,
>(
  item: AiSourceEvidence,
  analysisRunId: string,
  runSources: readonly TSource[],
): TSource {
  if (runSources.length === 0) {
    throw new DomainInvariantError(
      `Cannot map AI evidence for analysis run ${analysisRunId} without registered AnalysisRunSource records.`,
    );
  }

  const seenTempKeys = new Set<string>();
  const seenTypeLabels = new Set<string>();

  for (const source of runSources) {
    if (source.analysisRunId !== analysisRunId) {
      throw new DomainInvariantError(
        `AnalysisRunSource ${source.id} belongs to run ${source.analysisRunId}, expected ${analysisRunId}.`,
      );
    }

    const tempKey = source.sourceTempKey.trim();
    if (!tempKey || seenTempKeys.has(tempKey)) {
      throw new DomainInvariantError(
        `AnalysisRunSource entries for run ${analysisRunId} must have unique non-empty sourceTempKey values.`,
      );
    }
    seenTempKeys.add(tempKey);

    const typeLabelKey = `${source.sourceType}::${source.sourceLabel.trim().toLowerCase()}`;
    if (seenTypeLabels.has(typeLabelKey)) {
      throw new DomainInvariantError(
        `AnalysisRunSource entries for run ${analysisRunId} contain duplicate (sourceType, sourceLabel) key "${typeLabelKey}".`,
      );
    }
    seenTypeLabels.add(typeLabelKey);
  }

  const normalizedEvidenceLabel = item.sourceLabel.trim().toLowerCase();

  if (item.sourceTempKey?.trim()) {
    const requestedKey = item.sourceTempKey.trim();
    const matchedByKey = runSources.find(
      (source) => source.sourceTempKey.trim() === requestedKey,
    );
    if (!matchedByKey) {
      throw new DomainInvariantError(
        `AI evidence cites unknown sourceTempKey "${requestedKey}" for analysis run ${analysisRunId}.`,
      );
    }

    if (
      matchedByKey.sourceType !== item.sourceType ||
      matchedByKey.sourceLabel.trim().toLowerCase() !== normalizedEvidenceLabel
    ) {
      throw new DomainInvariantError(
        `AI evidence sourceTempKey "${requestedKey}" conflicts with cited source "${item.sourceLabel}" (${item.sourceType}).`,
      );
    }

    return matchedByKey;
  }

  const matches = runSources.filter(
    (source) =>
      source.sourceType === item.sourceType &&
      source.sourceLabel.trim().toLowerCase() === normalizedEvidenceLabel,
  );

  if (matches.length !== 1) {
    throw new DomainInvariantError(
      `Unable to resolve AI evidence "${item.sourceLabel}" (${item.sourceType}) unambiguously to an AnalysisRunSource for run ${analysisRunId}.`,
    );
  }

  return matches[0]!;
}

/**
 * Maps an AI evidence candidate to a validated persistence-ready `SourceEvidence`
 * carrying the complete `(analysisRunId, analysisRunSourceId, sourceTempKey)` tuple.
 */
export function mapAiEvidenceToPersistedDraft(
  item: AiSourceEvidence,
  options: MapAiRequirementProvenanceOptions,
): SourceEvidence {
  const matched = resolveAnalysisRunSourceForAiEvidence(
    item,
    options.analysisRunId,
    options.runSources,
  );

  const evidenceDraft: SourceEvidence = {
    id: options.generateEvidenceId?.() ?? crypto.randomUUID(),
    sourceType: matched.sourceType,
    sourceLabel: matched.sourceLabel,
    excerpt: item.excerpt,
    locationHint: item.locationHint,
    confidenceNote: item.confidenceNote,
    analysisRunId: matched.analysisRunId,
    analysisRunSourceId: matched.id,
    sourceTempKey: matched.sourceTempKey,
    projectSourceId: matched.projectSourceId,
    clarificationResponseId: null,
  };

  return aiPersistedSourceEvidenceSchema.parse(evidenceDraft);
}

/**
 * Shared helper that converts AI extraction candidates into application-layer Requirement
 * records while enforcing core invariants:
 * 1) AI "confirmed" never bypasses developer approval (always starts "pending").
 * 2) Weighted importance score is calculated in the application layer.
 * 3) When run provenance is supplied, AI evidence must resolve unambiguously to `AnalysisRunSource`.
 */
export function mapAiRequirementToDraft(
  projectId: string,
  code: string,
  candidate: AiExtractedRequirement,
  provenance?: MapAiRequirementProvenanceOptions,
): Omit<Requirement, "id" | "createdAt" | "updatedAt"> {
  if (provenance && candidate.evidence.length === 0) {
    throw new DomainInvariantError(
      `AI requirement draft ${code} must include at least one grounded evidence item before persistence.`,
    );
  }

  const evidence: SourceEvidence[] = provenance
    ? candidate.evidence.map((item) =>
        mapAiEvidenceToPersistedDraft(item, provenance),
      )
    : candidate.evidence.map((item, idx) => ({
        id: `${code}-ev-${idx + 1}`,
        ...item,
      }));

  return {
    projectId,
    code,
    title: candidate.title,
    description: candidate.description,
    category: candidate.category,
    classification: candidate.classification,
    approvalStatus: "pending",
    importance: buildImportanceAssessment(
      candidate.importanceFactors,
      candidate.ambiguityNotes,
    ),
    evidence,
    clarificationIds: [],
    reviewerNotes: null,
    approvedBy: null,
    approvedAt: null,
    ...(provenance
      ? {
          analysisRunId: provenance.analysisRunId,
          ambiguityNotes: candidate.ambiguityNotes,
        }
      : {}),
  };
}

type RequirementRow = Database["public"]["Tables"]["requirements"]["Row"];
type RequirementEvidenceRow =
  Database["public"]["Tables"]["requirement_evidence"]["Row"];
type MissingInfoRow =
  Database["public"]["Tables"]["missing_information"]["Row"];
type MissingInfoLinkRow =
  Database["public"]["Tables"]["missing_information_requirements"]["Row"];
type ClarificationQuestionRow =
  Database["public"]["Tables"]["clarification_questions"]["Row"];

const REQUIREMENT_COLUMNS =
  "id, project_id, owner_id, code, title, description, category, classification, approval_status, scope_impact, time_cost_impact, dependency_impact, urgency, weighted_importance_score, priority_band, importance_rationale, factor_rationales, reviewer_notes, approved_by, approved_at, analysis_run_id, ambiguity_notes, superseded_by_run_id, superseded_at, conflicts_with_requirement_id, conflict_kind, conflict_note, created_at, updated_at" as const;

const REQUIREMENT_EVIDENCE_COLUMNS =
  "id, requirement_id, project_id, owner_id, source_type, source_label, excerpt, location_hint, confidence_note, analysis_run_id, analysis_run_source_id, source_temp_key, project_source_id, clarification_response_id, start_offset, end_offset, created_at" as const;

const MISSING_INFO_COLUMNS =
  "id, project_id, owner_id, title, description, impact_summary, severity, status, related_requirement_ids, analysis_run_id, suggested_question, resolution_note, resolved_at, created_at, updated_at" as const;

const CLARIFICATION_QUESTION_LINK_COLUMNS =
  "id, project_id, owner_id, missing_info_id, requirement_id, associated_requirement_ids, analysis_run_id, question, context, recipient_role, status, created_at, updated_at" as const;

function buildUnexpectedRequirementRpcError(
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

function isRequirementRow(value: unknown): value is RequirementRow {
  return (
    Boolean(value) &&
    typeof value === "object" &&
    !Array.isArray(value) &&
    typeof (value as RequirementRow).id === "string" &&
    typeof (value as RequirementRow).project_id === "string" &&
    typeof (value as RequirementRow).owner_id === "string" &&
    typeof (value as RequirementRow).approval_status === "string"
  );
}

export class SupabaseRequirementService
  extends SupabaseDomainService
  implements RequirementService
{
  constructor(dependencies?: SupabaseServiceDependencies) {
    super(dependencies);
  }

  private async verifyOwnedProject(
    ctx: ServiceContext,
    projectId: string,
    operation: string,
  ): Promise<{ id: string; owner_id: string; status: string }> {
    const validProjectId = uuidSchema.parse(projectId);
    const { userId, supabase, requestId } = this.getAuthenticatedContext(ctx);

    const { data, error } = await supabase
      .from("projects")
      .select("id, owner_id, status")
      .eq("id", validProjectId)
      .eq("owner_id", userId)
      .maybeSingle();

    const row = this.unwrapNullableResult(
      {
        data: data as { id: string; owner_id: string; status: string } | null,
        error,
      },
      operation,
      requestId,
    );

    if (!row) {
      throw new NotFoundAppError("Project was not found.");
    }

    this.assertOwnership(row.owner_id, ctx);
    return row;
  }

  private async requireMutableOwnedRequirement(
    ctx: ServiceContext,
    requirementId: string,
    operation: string,
  ): Promise<{ id: string; project_id: string; owner_id: string; approval_status: string }> {
    const validReqId = uuidSchema.parse(requirementId);
    const { userId, supabase, requestId } = this.getAuthenticatedContext(ctx);

    const { data, error } = await supabase
      .from("requirements")
      .select("id, project_id, owner_id, approval_status")
      .eq("id", validReqId)
      .eq("owner_id", userId)
      .maybeSingle();

    const row = this.unwrapNullableResult(
      {
        data: data as {
          id: string;
          project_id: string;
          owner_id: string;
          approval_status: string;
        } | null,
        error,
      },
      operation,
      requestId,
    );

    if (!row) {
      throw new NotFoundAppError("Requirement was not found.");
    }

    this.assertOwnership(row.owner_id, ctx);

    const project = await this.verifyOwnedProject(
      ctx,
      row.project_id,
      "verify parent project for requirement action",
    );

    if (project.status === "archived") {
      throw new ConflictAppError(
        "Archived projects are read-only and requirements cannot be modified.",
      );
    }

    if (row.approval_status === "superseded") {
      throw new ConflictAppError(
        "Superseded requirements are historical records and cannot be modified.",
      );
    }

    return row;
  }

  private async hydrateSingleRequirement(
    ctx: ServiceContext,
    row: RequirementRow,
  ): Promise<Requirement> {
    const { userId, supabase, requestId } = this.getAuthenticatedContext(ctx);

    const [evidenceRes, questionsRes] = await Promise.all([
      supabase
        .from("requirement_evidence")
        .select(REQUIREMENT_EVIDENCE_COLUMNS)
        .eq("requirement_id", row.id)
        .eq("project_id", row.project_id)
        .eq("owner_id", userId)
        .order("created_at", { ascending: true })
        .order("id", { ascending: true }),
      supabase
        .from("clarification_questions")
        .select(CLARIFICATION_QUESTION_LINK_COLUMNS)
        .eq("project_id", row.project_id)
        .eq("owner_id", userId)
        .order("created_at", { ascending: true })
        .order("id", { ascending: true }),
    ]);

    const evidenceRows = this.unwrapListResult(
      {
        data: (evidenceRes.data as RequirementEvidenceRow[] | null) ?? null,
        error: evidenceRes.error,
      },
      "hydrate requirement evidence",
      requestId,
    );
    for (const ev of evidenceRows) {
      this.assertOwnership(ev.owner_id, ctx);
    }

    const questionRows = this.unwrapListResult(
      {
        data: (questionsRes.data as ClarificationQuestionRow[] | null) ?? null,
        error: questionsRes.error,
      },
      "hydrate requirement clarification links",
      requestId,
    );
    for (const q of questionRows) {
      this.assertOwnership(q.owner_id, ctx);
    }

    const hydrated = hydrateCompletedAnalysisEntities({
      requirementRows: [row],
      evidenceRows,
      missingInfoRows: [],
      questionRows,
      responseRows: [],
    });

    const requirement = hydrated.requirements[0];
    if (!requirement) {
      throw new NotFoundAppError("Requirement was not found.");
    }

    return requirement;
  }

  async listByProject(
    ctx: ServiceContext,
    projectId: string,
  ): Promise<Requirement[]> {
    const project = await this.verifyOwnedProject(
      ctx,
      projectId,
      "verify project ownership for requirement list",
    );
    const { userId, supabase, requestId } = this.getAuthenticatedContext(ctx);

    const [requirementsRes, evidenceRes, questionsRes] = await Promise.all([
      supabase
        .from("requirements")
        .select(REQUIREMENT_COLUMNS)
        .eq("project_id", project.id)
        .eq("owner_id", userId)
        .order("weighted_importance_score", { ascending: false })
        .order("code", { ascending: true })
        .order("created_at", { ascending: true }),
      supabase
        .from("requirement_evidence")
        .select(REQUIREMENT_EVIDENCE_COLUMNS)
        .eq("project_id", project.id)
        .eq("owner_id", userId)
        .order("created_at", { ascending: true })
        .order("id", { ascending: true }),
      supabase
        .from("clarification_questions")
        .select(CLARIFICATION_QUESTION_LINK_COLUMNS)
        .eq("project_id", project.id)
        .eq("owner_id", userId)
        .order("created_at", { ascending: true })
        .order("id", { ascending: true }),
    ]);

    const requirementRows = this.unwrapListResult(
      {
        data: (requirementsRes.data as RequirementRow[] | null) ?? null,
        error: requirementsRes.error,
      },
      "list project requirements",
      requestId,
    );
    for (const row of requirementRows) {
      this.assertOwnership(row.owner_id, ctx);
    }

    const evidenceRows = this.unwrapListResult(
      {
        data: (evidenceRes.data as RequirementEvidenceRow[] | null) ?? null,
        error: evidenceRes.error,
      },
      "list requirement evidence",
      requestId,
    );
    for (const row of evidenceRows) {
      this.assertOwnership(row.owner_id, ctx);
    }

    const questionRows = this.unwrapListResult(
      {
        data: (questionsRes.data as ClarificationQuestionRow[] | null) ?? null,
        error: questionsRes.error,
      },
      "list clarification questions for requirements",
      requestId,
    );
    for (const row of questionRows) {
      this.assertOwnership(row.owner_id, ctx);
    }

    return hydrateCompletedAnalysisEntities({
      requirementRows,
      evidenceRows,
      missingInfoRows: [],
      questionRows,
      responseRows: [],
    }).requirements;
  }

  async listMissingInfoByProject(
    ctx: ServiceContext,
    projectId: string,
  ): Promise<MissingInformation[]> {
    const project = await this.verifyOwnedProject(
      ctx,
      projectId,
      "verify project ownership for missing info list",
    );
    const { userId, supabase, requestId } = this.getAuthenticatedContext(ctx);

    const [missingRes, linkRes, questionsRes] = await Promise.all([
      supabase
        .from("missing_information")
        .select(MISSING_INFO_COLUMNS)
        .eq("project_id", project.id)
        .eq("owner_id", userId)
        .order("created_at", { ascending: true })
        .order("id", { ascending: true }),
      supabase
        .from("missing_information_requirements")
        .select("missing_info_id, requirement_id, project_id, owner_id, created_at")
        .eq("project_id", project.id)
        .eq("owner_id", userId),
      supabase
        .from("clarification_questions")
        .select(CLARIFICATION_QUESTION_LINK_COLUMNS)
        .eq("project_id", project.id)
        .eq("owner_id", userId)
        .order("created_at", { ascending: true })
        .order("id", { ascending: true }),
    ]);

    const missingInfoRows = this.unwrapListResult(
      {
        data: (missingRes.data as MissingInfoRow[] | null) ?? null,
        error: missingRes.error,
      },
      "list missing information",
      requestId,
    );
    for (const row of missingInfoRows) {
      this.assertOwnership(row.owner_id, ctx);
    }

    const linkRows = this.unwrapListResult(
      {
        data: (linkRes.data as MissingInfoLinkRow[] | null) ?? null,
        error: linkRes.error,
      },
      "list missing information requirement links",
      requestId,
    );
    const linkedRequirementMap = new Map<string, string[]>();
    for (const link of linkRows) {
      this.assertOwnership(link.owner_id, ctx);
      const list = linkedRequirementMap.get(link.missing_info_id);
      if (list) {
        if (!list.includes(link.requirement_id)) {
          list.push(link.requirement_id);
        }
      } else {
        linkedRequirementMap.set(link.missing_info_id, [link.requirement_id]);
      }
    }

    const enrichedMissingRows: MissingInfoRow[] = missingInfoRows.map((row) => ({
      ...row,
      related_requirement_ids: Array.from(
        new Set([
          ...(row.related_requirement_ids ?? []),
          ...(linkedRequirementMap.get(row.id) ?? []),
        ]),
      ),
    }));

    const questionRows = this.unwrapListResult(
      {
        data: (questionsRes.data as ClarificationQuestionRow[] | null) ?? null,
        error: questionsRes.error,
      },
      "list clarification questions for missing info",
      requestId,
    );
    for (const row of questionRows) {
      this.assertOwnership(row.owner_id, ctx);
    }

    return hydrateCompletedAnalysisEntities({
      requirementRows: [],
      evidenceRows: [],
      missingInfoRows: enrichedMissingRows,
      questionRows,
      responseRows: [],
    }).missingInformation;
  }

  async updateApprovalStatus(
    ctx: ServiceContext,
    input: RequirementApprovalActionInput,
  ): Promise<Requirement> {
    const parsed = requirementApprovalActionSchema.parse(input);
    const { supabase, requestId } = this.getAuthenticatedContext(ctx);

    await this.requireMutableOwnedRequirement(
      ctx,
      parsed.requirementId,
      "verify requirement before approval review",
    );

    const { data, error } = await supabase.rpc("review_requirement_approval", {
      p_requirement_id: parsed.requirementId,
      p_approval_status: parsed.approvalStatus,
      p_reviewer_notes: parsed.reviewerNotes ?? null,
      p_clear_notes: Boolean(parsed.clearNotes),
    });

    if (error) {
      this.handleDatabaseError(
        error,
        "review requirement approval",
        requestId,
      );
    }

    const rpcRow = Array.isArray(data) ? data[0] : data;
    if (!isRequirementRow(rpcRow) || rpcRow.id !== parsed.requirementId) {
      throw buildUnexpectedRequirementRpcError(
        "review requirement approval",
        "review_requirement_approval",
        requestId,
      );
    }

    this.assertOwnership(rpcRow.owner_id, ctx);
    return this.hydrateSingleRequirement(ctx, rpcRow);
  }

  async updateDetails(
    ctx: ServiceContext,
    input: UpdateRequirementDetailsInput,
  ): Promise<Requirement> {
    const parsed = updateRequirementDetailsInputSchema.parse(input);
    const { supabase, requestId } = this.getAuthenticatedContext(ctx);

    await this.requireMutableOwnedRequirement(
      ctx,
      parsed.requirementId,
      "verify requirement before detail update",
    );

    const rpcArgs: Database["public"]["Functions"]["update_requirement_details"]["Args"] = {
      p_requirement_id: parsed.requirementId,
      ...(parsed.title !== undefined ? { p_title: parsed.title } : {}),
      ...(parsed.description !== undefined
        ? { p_description: parsed.description }
        : {}),
      ...(parsed.category !== undefined ? { p_category: parsed.category } : {}),
      ...(parsed.classification !== undefined
        ? { p_classification: parsed.classification }
        : {}),
    };

    const { data, error } = await supabase.rpc(
      "update_requirement_details",
      rpcArgs,
    );

    if (error) {
      this.handleDatabaseError(
        error,
        "update requirement details",
        requestId,
      );
    }

    const rpcRow = Array.isArray(data) ? data[0] : data;
    if (!isRequirementRow(rpcRow) || rpcRow.id !== parsed.requirementId) {
      throw buildUnexpectedRequirementRpcError(
        "update requirement details",
        "update_requirement_details",
        requestId,
      );
    }

    this.assertOwnership(rpcRow.owner_id, ctx);
    return this.hydrateSingleRequirement(ctx, rpcRow);
  }
}

export const requirementService: RequirementService =
  new SupabaseRequirementService();
