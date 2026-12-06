import "server-only";

import { NotFoundError, UnprocessableEntityError } from "@/backend/errors";
import type {
  Database,
  MissingInformation,
  MissingInfoSeverity,
  MissingInfoStatus,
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

type MissingInfoRow = Database["public"]["Tables"]["missing_information"]["Row"];
type MissingInfoInsert =
  Database["public"]["Tables"]["missing_information"]["Insert"];

const MISSING_INFO_COLUMNS =
  "id, project_id, owner_id, title, description, impact_summary, severity, status, related_requirement_ids, resolution_note, created_at, updated_at";

export interface MissingInfoListFilters {
  status?: MissingInfoStatus;
  severity?: MissingInfoSeverity;
}

export interface CreateMissingInfoRecordInput {
  title: string;
  description: string;
  impactSummary: string;
  severity: MissingInfoSeverity;
  status?: MissingInfoStatus;
  relatedRequirementIds?: string[];
}

export interface MissingInfoRepository {
  listByProject(
    ctx: RepositoryContext,
    projectId: string,
    filters?: MissingInfoListFilters,
    pagination?: PaginationInput,
  ): Promise<PaginatedResult<MissingInformation>>;

  listAllByProject(
    ctx: RepositoryContext,
    projectId: string,
  ): Promise<MissingInformation[]>;

  getById(
    ctx: RepositoryContext,
    missingInfoId: string,
  ): Promise<MissingInformation | null>;

  createMany(
    ctx: RepositoryContext,
    projectId: string,
    items: CreateMissingInfoRecordInput[],
  ): Promise<MissingInformation[]>;

  updateStatus(
    ctx: RepositoryContext,
    missingInfoId: string,
    status: MissingInfoStatus,
    resolutionNote?: string | null,
  ): Promise<MissingInformation>;

  updateRelatedRequirements(
    ctx: RepositoryContext,
    missingInfoId: string,
    relatedRequirementIds: string[],
  ): Promise<MissingInformation>;
}

function mapMissingInfoRow(
  row: MissingInfoRow,
  clarificationQuestionId: string | null,
): MissingInformation {
  return {
    id: row.id,
    projectId: row.project_id,
    title: row.title,
    description: row.description,
    impactSummary: row.impact_summary,
    severity: row.severity,
    status: row.status,
    relatedRequirementIds: row.related_requirement_ids ?? [],
    clarificationQuestionId,
    resolutionNote: row.resolution_note ?? null,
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

async function assertRelatedRequirementsBelongToProject(
  client: ServerDatabaseClient,
  userId: string,
  projectId: string,
  requirementIds: string[],
): Promise<void> {
  const uniqueIds = Array.from(new Set(requirementIds));
  if (uniqueIds.length === 0) {
    return;
  }

  const { data, error } = await client
    .from("requirements")
    .select("id")
    .eq("project_id", projectId)
    .eq("owner_id", userId)
    .in("id", uniqueIds);

  if (error) {
    throw mapPostgresError(error, {
      operation: "select_many",
      resource: "requirement",
    });
  }

  const foundIds = new Set((data ?? []).map((row) => row.id));
  if (foundIds.size !== uniqueIds.length) {
    throw new UnprocessableEntityError(
      "One or more related requirements do not belong to this project.",
    );
  }
}

/**
 * Compatibility lookup for the singular `MissingInformation.clarificationQuestionId` domain field.
 * Preserves all `clarification_questions` rows in PostgreSQL and deterministically picks the
 * latest linked question (`created_at DESC, id DESC`).
 */
async function fetchLatestClarificationQuestionIds(
  client: ServerDatabaseClient,
  userId: string,
  projectId: string,
  missingInfoIds: string[],
): Promise<Map<string, string>> {
  const latestByMissingInfo = new Map<string, string>();
  if (missingInfoIds.length === 0) {
    return latestByMissingInfo;
  }

  const { data, error } = await client
    .from("clarification_questions")
    .select("id, missing_info_id, created_at")
    .eq("project_id", projectId)
    .eq("owner_id", userId)
    .in("missing_info_id", missingInfoIds)
    .order("created_at", { ascending: false })
    .order("id", { ascending: false });

  if (error) {
    throw mapPostgresError(error, {
      operation: "select_many",
      resource: "clarification_question",
    });
  }

  for (const row of data ?? []) {
    if (row.missing_info_id && !latestByMissingInfo.has(row.missing_info_id)) {
      latestByMissingInfo.set(row.missing_info_id, row.id);
    }
  }

  return latestByMissingInfo;
}

export class SupabaseMissingInfoRepository implements MissingInfoRepository {
  async listByProject(
    ctx: RepositoryContext,
    projectId: string,
    filters?: MissingInfoListFilters,
    pagination?: PaginationInput,
  ): Promise<PaginatedResult<MissingInformation>> {
    const client = await resolveServerDbClient(ctx.client);
    const { page, limit, from, to } = normalizePagination(pagination);

    let query = client
      .from("missing_information")
      .select(MISSING_INFO_COLUMNS, { count: "exact" })
      .eq("project_id", projectId)
      .eq("owner_id", ctx.userId);

    if (filters?.status) {
      query = query.eq("status", filters.status);
    }
    if (filters?.severity) {
      query = query.eq("severity", filters.severity);
    }

    const { data, count, error } = await query
      .order("created_at", { ascending: false })
      .order("id", { ascending: false })
      .range(from, to);

    if (error) {
      throw mapPostgresError(error, {
        operation: "select_many",
        resource: "missing_information",
      });
    }

    const rows = data ?? [];
    const latestByMissingInfo = await fetchLatestClarificationQuestionIds(
      client,
      ctx.userId,
      projectId,
      rows.map((row) => row.id),
    );

    const items = rows.map((row) =>
      mapMissingInfoRow(row, latestByMissingInfo.get(row.id) ?? null),
    );

    return buildPaginatedResult(
      items,
      page,
      limit,
      requireExactCount(count, "missing_information"),
    );
  }

  async listAllByProject(
    ctx: RepositoryContext,
    projectId: string,
  ): Promise<MissingInformation[]> {
    const client = await resolveServerDbClient(ctx.client);

    const { data, error } = await client
      .from("missing_information")
      .select(MISSING_INFO_COLUMNS)
      .eq("project_id", projectId)
      .eq("owner_id", ctx.userId)
      .order("created_at", { ascending: false })
      .order("id", { ascending: false });

    if (error) {
      throw mapPostgresError(error, {
        operation: "select_many",
        resource: "missing_information",
      });
    }

    const rows = data ?? [];
    const latestByMissingInfo = await fetchLatestClarificationQuestionIds(
      client,
      ctx.userId,
      projectId,
      rows.map((row) => row.id),
    );

    return rows.map((row) =>
      mapMissingInfoRow(row, latestByMissingInfo.get(row.id) ?? null),
    );
  }

  async getById(
    ctx: RepositoryContext,
    missingInfoId: string,
  ): Promise<MissingInformation | null> {
    const client = await resolveServerDbClient(ctx.client);

    const { data, error } = await client
      .from("missing_information")
      .select(MISSING_INFO_COLUMNS)
      .eq("id", missingInfoId)
      .eq("owner_id", ctx.userId)
      .maybeSingle();

    if (error) {
      throw mapPostgresError(error, {
        operation: "select_single",
        resource: "missing_information",
        notFoundMessage: "Missing information item not found.",
      });
    }

    if (!data) {
      return null;
    }

    const latestByMissingInfo = await fetchLatestClarificationQuestionIds(
      client,
      ctx.userId,
      data.project_id,
      [data.id],
    );

    return mapMissingInfoRow(data, latestByMissingInfo.get(data.id) ?? null);
  }

  async createMany(
    ctx: RepositoryContext,
    projectId: string,
    items: CreateMissingInfoRecordInput[],
  ): Promise<MissingInformation[]> {
    const client = await resolveServerDbClient(ctx.client);
    await assertProjectOwned(client, ctx.userId, projectId);

    if (items.length === 0) {
      return [];
    }

    const allRelatedReqIds = items.flatMap(
      (item) => item.relatedRequirementIds ?? [],
    );
    await assertRelatedRequirementsBelongToProject(
      client,
      ctx.userId,
      projectId,
      allRelatedReqIds,
    );

    const rowsToInsert: MissingInfoInsert[] = items.map((item) => ({
      project_id: projectId,
      owner_id: ctx.userId,
      title: item.title,
      description: item.description,
      impact_summary: item.impactSummary,
      severity: item.severity,
      status: item.status ?? "open",
      related_requirement_ids: Array.from(
        new Set(item.relatedRequirementIds ?? []),
      ),
    }));

    const { data, error } = await client
      .from("missing_information")
      .insert(rowsToInsert)
      .select(MISSING_INFO_COLUMNS);

    if (error) {
      throw mapPostgresError(error, {
        operation: "insert",
        resource: "missing_information",
        missingReferenceAsNotFound: true,
        notFoundMessage: "Project not found.",
      });
    }

    return (data ?? []).map((row) => mapMissingInfoRow(row, null));
  }

  async updateStatus(
    ctx: RepositoryContext,
    missingInfoId: string,
    status: MissingInfoStatus,
    resolutionNote?: string | null,
  ): Promise<MissingInformation> {
    const client = await resolveServerDbClient(ctx.client);
    const updatePayload: { status: MissingInfoStatus; resolution_note?: string | null } = {
      status,
    };
    if (status === "open" || status === "clarification_requested") {
      updatePayload.resolution_note = null;
    } else if (resolutionNote !== undefined) {
      updatePayload.resolution_note = resolutionNote;
    }

    const { data, error } = await client
      .from("missing_information")
      .update(updatePayload)
      .eq("id", missingInfoId)
      .eq("owner_id", ctx.userId)
      .select(MISSING_INFO_COLUMNS)
      .maybeSingle();

    if (error) {
      throw mapPostgresError(error, {
        operation: "update",
        resource: "missing_information",
        notFoundMessage: "Missing information item not found.",
      });
    }

    if (!data) {
      throw new NotFoundError("Missing information item not found.");
    }

    const latestByMissingInfo = await fetchLatestClarificationQuestionIds(
      client,
      ctx.userId,
      data.project_id,
      [data.id],
    );

    return mapMissingInfoRow(data, latestByMissingInfo.get(data.id) ?? null);
  }

  async updateRelatedRequirements(
    ctx: RepositoryContext,
    missingInfoId: string,
    relatedRequirementIds: string[],
  ): Promise<MissingInformation> {
    const client = await resolveServerDbClient(ctx.client);

    const { data: existingRow, error: existingError } = await client
      .from("missing_information")
      .select("id, project_id")
      .eq("id", missingInfoId)
      .eq("owner_id", ctx.userId)
      .maybeSingle();

    if (existingError) {
      throw mapPostgresError(existingError, {
        operation: "select_single",
        resource: "missing_information",
        notFoundMessage: "Missing information item not found.",
      });
    }

    if (!existingRow) {
      throw new NotFoundError("Missing information item not found.");
    }

    const deduplicated = Array.from(new Set(relatedRequirementIds));
    await assertRelatedRequirementsBelongToProject(
      client,
      ctx.userId,
      existingRow.project_id,
      deduplicated,
    );

    const { data, error } = await client
      .from("missing_information")
      .update({ related_requirement_ids: deduplicated })
      .eq("id", missingInfoId)
      .eq("owner_id", ctx.userId)
      .select(MISSING_INFO_COLUMNS)
      .maybeSingle();

    if (error) {
      throw mapPostgresError(error, {
        operation: "update",
        resource: "missing_information",
        notFoundMessage: "Missing information item not found.",
      });
    }

    if (!data) {
      throw new NotFoundError("Missing information item not found.");
    }

    const latestByMissingInfo = await fetchLatestClarificationQuestionIds(
      client,
      ctx.userId,
      data.project_id,
      [data.id],
    );

    return mapMissingInfoRow(data, latestByMissingInfo.get(data.id) ?? null);
  }
}

export const missingInfoRepository: MissingInfoRepository =
  new SupabaseMissingInfoRepository();
