import "server-only";

import type {
  Database,
  ReadinessAssessment,
  ReadinessReason,
  ReadinessStatus,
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

type ReadinessRow = Database["public"]["Tables"]["readiness_assessments"]["Row"];

const READINESS_COLUMNS =
  "id, project_id, owner_id, score, status, is_brief_ready, reasons, assessed_at";

export interface ReadinessSnapshotRecord {
  id: string;
  projectId: string;
  score: number;
  status: ReadinessStatus;
  isBriefReady: boolean;
  reasons: ReadinessReason[];
  assessedAt: string;
}

export interface ReadinessRepository {
  getLatestByProject(
    ctx: RepositoryContext,
    projectId: string,
  ): Promise<ReadinessSnapshotRecord | null>;

  listByProject(
    ctx: RepositoryContext,
    projectId: string,
    pagination?: PaginationInput,
  ): Promise<PaginatedResult<ReadinessSnapshotRecord>>;

  createSnapshot(
    ctx: RepositoryContext,
    assessment: ReadinessAssessment,
  ): Promise<ReadinessSnapshotRecord>;
}

function mapReadinessRow(row: ReadinessRow): ReadinessSnapshotRecord {
  return {
    id: row.id,
    projectId: row.project_id,
    score: Number(row.score),
    status: row.status as ReadinessStatus,
    isBriefReady: row.is_brief_ready,
    reasons: Array.isArray(row.reasons) ? row.reasons : [],
    assessedAt: row.assessed_at,
  };
}

export class SupabaseReadinessRepository implements ReadinessRepository {
  async getLatestByProject(
    ctx: RepositoryContext,
    projectId: string,
  ): Promise<ReadinessSnapshotRecord | null> {
    const client = await resolveServerDbClient(ctx.client);

    const { data, error } = await client
      .from("readiness_assessments")
      .select(READINESS_COLUMNS)
      .eq("project_id", projectId)
      .eq("owner_id", ctx.userId)
      .order("assessed_at", { ascending: false })
      .order("id", { ascending: false })
      .limit(1)
      .maybeSingle();

    if (error) {
      throw mapPostgresError(error, {
        operation: "select_single",
        resource: "readiness_assessment",
      });
    }

    return data ? mapReadinessRow(data) : null;
  }

  async listByProject(
    ctx: RepositoryContext,
    projectId: string,
    pagination?: PaginationInput,
  ): Promise<PaginatedResult<ReadinessSnapshotRecord>> {
    const client = await resolveServerDbClient(ctx.client);
    const { page, limit, from, to } = normalizePagination(pagination);

    const { data, count, error } = await client
      .from("readiness_assessments")
      .select(READINESS_COLUMNS, { count: "exact" })
      .eq("project_id", projectId)
      .eq("owner_id", ctx.userId)
      .order("assessed_at", { ascending: false })
      .order("id", { ascending: false })
      .range(from, to);

    if (error) {
      throw mapPostgresError(error, {
        operation: "select_many",
        resource: "readiness_assessment",
      });
    }

    const items = (data ?? []).map(mapReadinessRow);
    return buildPaginatedResult(
      items,
      page,
      limit,
      requireExactCount(count, "readiness_assessment"),
    );
  }

  async createSnapshot(
    ctx: RepositoryContext,
    assessment: ReadinessAssessment,
  ): Promise<ReadinessSnapshotRecord> {
    const client = await resolveServerDbClient(ctx.client);
    await assertProjectOwned(client, ctx.userId, assessment.projectId);

    const { data, error } = await client
      .from("readiness_assessments")
      .insert({
        project_id: assessment.projectId,
        owner_id: ctx.userId,
        score: assessment.score,
        status: assessment.status,
        is_brief_ready: assessment.isBriefReady,
        reasons: assessment.reasons,
        assessed_at: assessment.assessedAt,
      })
      .select(READINESS_COLUMNS)
      .single();

    if (error) {
      throw mapPostgresError(error, {
        operation: "insert",
        resource: "readiness_assessment",
        missingReferenceAsNotFound: true,
        notFoundMessage: "Project not found.",
      });
    }

    return mapReadinessRow(data);
  }
}

export const readinessRepository: ReadinessRepository =
  new SupabaseReadinessRepository();
