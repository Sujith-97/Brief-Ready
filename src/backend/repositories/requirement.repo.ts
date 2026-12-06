import "server-only";

import { NotFoundError } from "@/backend/errors";
import {
  calculateImportancePercentage,
  getImportanceBand,
} from "@/lib/scoring/importance";
import type {
  Database,
  DeveloperApprovalStatus,
  Json,
  Requirement,
  RequirementCategory,
  RequirementClassification,
  SourceEvidence,
  SourceType,
} from "@/types";
import { resolveServerDbClient } from "./db-client";
import { mapPostgresError } from "./db-errors";
import {
  buildPaginatedResult,
  normalizePagination,
  requireExactCount,
} from "./pagination";
import type {
  PaginatedResult,
  PaginationInput,
  RepositoryContext,
  ServerDatabaseClient,
} from "./types";

type RequirementRow = Database["public"]["Tables"]["requirements"]["Row"];
type EvidenceRow = Database["public"]["Tables"]["requirement_evidence"]["Row"];

const REQUIREMENT_COLUMNS =
  "id, project_id, owner_id, code, title, description, category, classification, approval_status, scope_impact, time_cost_impact, dependency_impact, urgency, weighted_importance_score, importance_rationale, reviewer_notes, approved_by, approved_at, created_at, updated_at";

const EVIDENCE_COLUMNS =
  "id, requirement_id, project_id, owner_id, source_type, source_label, excerpt, location_hint, confidence_note, created_at";

export interface RequirementListFilters {
  approvalStatus?: DeveloperApprovalStatus;
  classification?: RequirementClassification;
}

export interface CreateRequirementRecordInput {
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
  importanceRationale?: string | null;
}

export interface CreateEvidenceRecordInput {
  sourceType: SourceType;
  sourceLabel: string;
  excerpt: string;
  locationHint?: string | null;
  confidenceNote?: string | null;
}

export interface UpdateRequirementDetailsInput {
  title?: string;
  description?: string;
  category?: RequirementCategory;
  classification?: RequirementClassification;
  scopeImpact?: number;
  timeCostImpact?: number;
  dependencyImpact?: number;
  urgency?: number;
  weightedImportanceScore?: number;
  importanceRationale?: string | null;
}

export interface UpdateRequirementApprovalRecordInput {
  approvalStatus: DeveloperApprovalStatus;
  reviewerNotes?: string | null;
  approvedBy?: string | null;
  approvedAt?: string | null;
}

export interface CreateRequirementWithEvidenceInput
  extends CreateRequirementRecordInput {
  evidence: CreateEvidenceRecordInput[];
}

export interface RequirementRepository {
  listByProject(
    ctx: RepositoryContext,
    projectId: string,
    filters?: RequirementListFilters,
    pagination?: PaginationInput,
  ): Promise<PaginatedResult<Requirement>>;

  listAllByProject(
    ctx: RepositoryContext,
    projectId: string,
  ): Promise<Requirement[]>;

  getById(
    ctx: RepositoryContext,
    requirementId: string,
  ): Promise<Requirement | null>;

  createManyWithEvidence(
    ctx: RepositoryContext,
    projectId: string,
    items: CreateRequirementWithEvidenceInput[],
  ): Promise<Requirement[]>;

  addEvidence(
    ctx: RepositoryContext,
    projectId: string,
    requirementId: string,
    evidence: CreateEvidenceRecordInput[],
  ): Promise<SourceEvidence[]>;

  updateDetails(
    ctx: RepositoryContext,
    requirementId: string,
    patch: UpdateRequirementDetailsInput,
  ): Promise<Requirement>;

  updateApproval(
    ctx: RepositoryContext,
    requirementId: string,
    input: UpdateRequirementApprovalRecordInput,
  ): Promise<Requirement>;
}

function mapEvidenceRow(row: EvidenceRow): SourceEvidence {
  return {
    id: row.id,
    sourceType: row.source_type,
    sourceLabel: row.source_label,
    excerpt: row.excerpt,
    locationHint: row.location_hint,
    confidenceNote: row.confidence_note,
  };
}

function mapRequirementRow(
  row: RequirementRow,
  evidence: SourceEvidence[],
  clarificationIds: string[],
): Requirement {
  const weightedScore = Number(row.weighted_importance_score);

  return {
    id: row.id,
    projectId: row.project_id,
    code: row.code,
    title: row.title,
    description: row.description,
    category: row.category,
    classification: row.classification,
    approvalStatus: row.approval_status,
    importance: {
      factors: {
        scopeImpact: Number(row.scope_impact),
        timeCostImpact: Number(row.time_cost_impact),
        dependencyImpact: Number(row.dependency_impact),
        urgency: Number(row.urgency),
      },
      weightedScore,
      importancePercentage: calculateImportancePercentage(weightedScore),
      priorityBand: getImportanceBand(weightedScore),
      rationale: row.importance_rationale,
    },
    evidence,
    clarificationIds,
    reviewerNotes: row.reviewer_notes,
    approvedBy: row.approved_by,
    approvedAt: row.approved_at,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

async function assertProjectOwned(
  client: ServerDatabaseClient,
  userId: string,
  projectId: string,
): Promise<void> {
  const { data, error } = await client
    .from("projects")
    .select("id")
    .eq("id", projectId)
    .eq("owner_id", userId)
    .maybeSingle();

  if (error) {
    throw mapPostgresError(error, {
      operation: "select_single",
      resource: "project",
      notFoundMessage: "Project not found.",
    });
  }

  if (!data) {
    throw new NotFoundError("Project not found.");
  }
}

async function fetchRelatedEvidenceAndClarifications(
  client: ServerDatabaseClient,
  userId: string,
  projectId: string,
  requirementIds: string[],
): Promise<{
  evidenceByReq: Map<string, SourceEvidence[]>;
  clarificationsByReq: Map<string, string[]>;
}> {
  const evidenceByReq = new Map<string, SourceEvidence[]>();
  const clarificationsByReq = new Map<string, string[]>();

  if (requirementIds.length === 0) {
    return { evidenceByReq, clarificationsByReq };
  }

  const [evidenceRes, clarificationsRes] = await Promise.all([
    client
      .from("requirement_evidence")
      .select(EVIDENCE_COLUMNS)
      .eq("project_id", projectId)
      .eq("owner_id", userId)
      .in("requirement_id", requirementIds)
      .order("created_at", { ascending: true })
      .order("id", { ascending: true }),
    client
      .from("clarification_questions")
      .select("id, requirement_id")
      .eq("project_id", projectId)
      .eq("owner_id", userId)
      .in("requirement_id", requirementIds)
      .order("created_at", { ascending: true })
      .order("id", { ascending: true }),
  ]);

  if (evidenceRes.error) {
    throw mapPostgresError(evidenceRes.error, {
      operation: "select_many",
      resource: "requirement_evidence",
    });
  }

  if (clarificationsRes.error) {
    throw mapPostgresError(clarificationsRes.error, {
      operation: "select_many",
      resource: "clarification_question",
    });
  }

  for (const row of evidenceRes.data ?? []) {
    const existing = evidenceByReq.get(row.requirement_id) ?? [];
    existing.push(mapEvidenceRow(row));
    evidenceByReq.set(row.requirement_id, existing);
  }

  for (const row of clarificationsRes.data ?? []) {
    if (!row.requirement_id) {
      continue;
    }
    const existing = clarificationsByReq.get(row.requirement_id) ?? [];
    existing.push(row.id);
    clarificationsByReq.set(row.requirement_id, existing);
  }

  return { evidenceByReq, clarificationsByReq };
}

export class SupabaseRequirementRepository implements RequirementRepository {
  async listByProject(
    ctx: RepositoryContext,
    projectId: string,
    filters?: RequirementListFilters,
    pagination?: PaginationInput,
  ): Promise<PaginatedResult<Requirement>> {
    const client = await resolveServerDbClient(ctx.client);
    const { page, limit, from, to } = normalizePagination(pagination);

    let query = client
      .from("requirements")
      .select(REQUIREMENT_COLUMNS, { count: "exact" })
      .eq("project_id", projectId)
      .eq("owner_id", ctx.userId);

    if (filters?.approvalStatus) {
      query = query.eq("approval_status", filters.approvalStatus);
    }
    if (filters?.classification) {
      query = query.eq("classification", filters.classification);
    }

    const { data, count, error } = await query
      .order("weighted_importance_score", { ascending: false })
      .order("code", { ascending: true })
      .order("id", { ascending: true })
      .range(from, to);

    if (error) {
      throw mapPostgresError(error, {
        operation: "select_many",
        resource: "requirement",
      });
    }

    const rows = data ?? [];
    const reqIds = rows.map((row) => row.id);
    const { evidenceByReq, clarificationsByReq } =
      await fetchRelatedEvidenceAndClarifications(
        client,
        ctx.userId,
        projectId,
        reqIds,
      );

    const items = rows.map((row) =>
      mapRequirementRow(
        row,
        evidenceByReq.get(row.id) ?? [],
        clarificationsByReq.get(row.id) ?? [],
      ),
    );

    return buildPaginatedResult(
      items,
      page,
      limit,
      requireExactCount(count, "requirement"),
    );
  }

  async listAllByProject(
    ctx: RepositoryContext,
    projectId: string,
  ): Promise<Requirement[]> {
    const client = await resolveServerDbClient(ctx.client);

    const { data, error } = await client
      .from("requirements")
      .select(REQUIREMENT_COLUMNS)
      .eq("project_id", projectId)
      .eq("owner_id", ctx.userId)
      .order("weighted_importance_score", { ascending: false })
      .order("code", { ascending: true })
      .order("id", { ascending: true });

    if (error) {
      throw mapPostgresError(error, {
        operation: "select_many",
        resource: "requirement",
      });
    }

    const rows = data ?? [];
    const reqIds = rows.map((row) => row.id);
    const { evidenceByReq, clarificationsByReq } =
      await fetchRelatedEvidenceAndClarifications(
        client,
        ctx.userId,
        projectId,
        reqIds,
      );

    return rows.map((row) =>
      mapRequirementRow(
        row,
        evidenceByReq.get(row.id) ?? [],
        clarificationsByReq.get(row.id) ?? [],
      ),
    );
  }

  async getById(
    ctx: RepositoryContext,
    requirementId: string,
  ): Promise<Requirement | null> {
    const client = await resolveServerDbClient(ctx.client);

    const { data, error } = await client
      .from("requirements")
      .select(REQUIREMENT_COLUMNS)
      .eq("id", requirementId)
      .eq("owner_id", ctx.userId)
      .maybeSingle();

    if (error) {
      throw mapPostgresError(error, {
        operation: "select_single",
        resource: "requirement",
        notFoundMessage: "Requirement not found.",
      });
    }

    if (!data) {
      return null;
    }

    const { evidenceByReq, clarificationsByReq } =
      await fetchRelatedEvidenceAndClarifications(
        client,
        ctx.userId,
        data.project_id,
        [data.id],
      );

    return mapRequirementRow(
      data,
      evidenceByReq.get(data.id) ?? [],
      clarificationsByReq.get(data.id) ?? [],
    );
  }

  async createManyWithEvidence(
    ctx: RepositoryContext,
    projectId: string,
    items: CreateRequirementWithEvidenceInput[],
  ): Promise<Requirement[]> {
    const client = await resolveServerDbClient(ctx.client);
    await assertProjectOwned(client, ctx.userId, projectId);

    if (items.length === 0) {
      return [];
    }

    const rpcItems: Json = items.map((item) => ({
      code: item.code,
      title: item.title,
      description: item.description,
      category: item.category,
      classification: item.classification,
      approval_status: item.approvalStatus ?? "pending",
      scope_impact: item.scopeImpact,
      time_cost_impact: item.timeCostImpact,
      dependency_impact: item.dependencyImpact,
      urgency: item.urgency,
      weighted_importance_score: item.weightedImportanceScore,
      importance_rationale: item.importanceRationale ?? null,
      evidence: item.evidence.map((ev) => ({
        source_type: ev.sourceType,
        source_label: ev.sourceLabel,
        excerpt: ev.excerpt,
        location_hint: ev.locationHint ?? null,
        confidence_note: ev.confidenceNote ?? null,
      })),
    }));

    const { data: rpcRows, error: rpcError } = await client.rpc(
      "create_requirements_with_evidence",
      {
        p_project_id: projectId,
        p_items: rpcItems,
      },
    );

    if (rpcError) {
      throw mapPostgresError(rpcError, {
        operation: "insert",
        resource: "requirement",
        conflictMessage:
          "A requirement with that code already exists in this project.",
        missingReferenceAsNotFound: true,
        notFoundMessage: "Project not found.",
      });
    }

    const createdIds = (rpcRows ?? []).map((row) => row.requirement_id);
    if (createdIds.length === 0) {
      return [];
    }

    const { data: reqRows, error: fetchError } = await client
      .from("requirements")
      .select(REQUIREMENT_COLUMNS)
      .eq("project_id", projectId)
      .eq("owner_id", ctx.userId)
      .in("id", createdIds)
      .order("code", { ascending: true });

    if (fetchError) {
      throw mapPostgresError(fetchError, {
        operation: "select_many",
        resource: "requirement",
      });
    }

    const rows = reqRows ?? [];
    const { evidenceByReq, clarificationsByReq } =
      await fetchRelatedEvidenceAndClarifications(
        client,
        ctx.userId,
        projectId,
        rows.map((r) => r.id),
      );

    return rows.map((row) =>
      mapRequirementRow(
        row,
        evidenceByReq.get(row.id) ?? [],
        clarificationsByReq.get(row.id) ?? [],
      ),
    );
  }

  async addEvidence(
    ctx: RepositoryContext,
    projectId: string,
    requirementId: string,
    evidence: CreateEvidenceRecordInput[],
  ): Promise<SourceEvidence[]> {
    const client = await resolveServerDbClient(ctx.client);

    const { data: reqRow, error: reqError } = await client
      .from("requirements")
      .select("id")
      .eq("id", requirementId)
      .eq("project_id", projectId)
      .eq("owner_id", ctx.userId)
      .maybeSingle();

    if (reqError) {
      throw mapPostgresError(reqError, {
        operation: "select_single",
        resource: "requirement",
        notFoundMessage: "Requirement not found.",
      });
    }

    if (!reqRow) {
      throw new NotFoundError("Requirement not found.");
    }

    if (evidence.length === 0) {
      return [];
    }

    const rpcItems: Json = evidence.map((item) => ({
      source_type: item.sourceType,
      source_label: item.sourceLabel,
      excerpt: item.excerpt,
      location_hint: item.locationHint ?? null,
      confidence_note: item.confidenceNote ?? null,
    }));

    const { data, error } = await client
      .rpc("add_requirement_evidence", {
        p_project_id: projectId,
        p_requirement_id: requirementId,
        p_items: rpcItems,
      })
      .select(EVIDENCE_COLUMNS);

    if (error) {
      throw mapPostgresError(error, {
        operation: "insert",
        resource: "requirement_evidence",
        missingReferenceAsNotFound: true,
        notFoundMessage: "Requirement not found.",
      });
    }

    return (data ?? []).map(mapEvidenceRow);
  }

  async updateDetails(
    ctx: RepositoryContext,
    requirementId: string,
    patch: UpdateRequirementDetailsInput,
  ): Promise<Requirement> {
    const client = await resolveServerDbClient(ctx.client);

    const rpcPatch: Record<string, Json> = {};
    if (patch.title !== undefined) rpcPatch.title = patch.title;
    if (patch.description !== undefined) {
      rpcPatch.description = patch.description;
    }
    if (patch.category !== undefined) rpcPatch.category = patch.category;
    if (patch.classification !== undefined) {
      rpcPatch.classification = patch.classification;
    }
    if (patch.scopeImpact !== undefined) {
      rpcPatch.scope_impact = patch.scopeImpact;
    }
    if (patch.timeCostImpact !== undefined) {
      rpcPatch.time_cost_impact = patch.timeCostImpact;
    }
    if (patch.dependencyImpact !== undefined) {
      rpcPatch.dependency_impact = patch.dependencyImpact;
    }
    if (patch.urgency !== undefined) rpcPatch.urgency = patch.urgency;
    if (patch.weightedImportanceScore !== undefined) {
      rpcPatch.weighted_importance_score = patch.weightedImportanceScore;
    }
    if (patch.importanceRationale !== undefined) {
      rpcPatch.importance_rationale = patch.importanceRationale;
    }

    if (Object.keys(rpcPatch).length === 0) {
      const existing = await this.getById(ctx, requirementId);
      if (!existing) {
        throw new NotFoundError("Requirement not found.");
      }
      return existing;
    }

    const { data, error } = await client
      .rpc("update_requirement_details", {
        p_requirement_id: requirementId,
        p_patch: rpcPatch,
      })
      .select(REQUIREMENT_COLUMNS)
      .maybeSingle();

    if (error) {
      throw mapPostgresError(error, {
        operation: "update",
        resource: "requirement",
        notFoundMessage: "Requirement not found.",
      });
    }

    if (!data) {
      throw new NotFoundError("Requirement not found.");
    }

    const { evidenceByReq, clarificationsByReq } =
      await fetchRelatedEvidenceAndClarifications(
        client,
        ctx.userId,
        data.project_id,
        [data.id],
      );

    return mapRequirementRow(
      data,
      evidenceByReq.get(data.id) ?? [],
      clarificationsByReq.get(data.id) ?? [],
    );
  }

  async updateApproval(
    ctx: RepositoryContext,
    requirementId: string,
    input: UpdateRequirementApprovalRecordInput,
  ): Promise<Requirement> {
    const client = await resolveServerDbClient(ctx.client);

    const { data, error } = await client
      .rpc("review_requirement_approval", {
        p_requirement_id: requirementId,
        p_approval_status: input.approvalStatus,
        p_reviewer_notes: input.reviewerNotes ?? null,
      })
      .select(REQUIREMENT_COLUMNS)
      .maybeSingle();

    if (error) {
      throw mapPostgresError(error, {
        operation: "update",
        resource: "requirement",
        notFoundMessage: "Requirement not found.",
      });
    }

    if (!data) {
      throw new NotFoundError("Requirement not found.");
    }

    const { evidenceByReq, clarificationsByReq } =
      await fetchRelatedEvidenceAndClarifications(
        client,
        ctx.userId,
        data.project_id,
        [data.id],
      );

    return mapRequirementRow(
      data,
      evidenceByReq.get(data.id) ?? [],
      clarificationsByReq.get(data.id) ?? [],
    );
  }
}

export const requirementRepository: RequirementRepository =
  new SupabaseRequirementRepository();
