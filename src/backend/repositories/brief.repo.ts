import "server-only";

import { NotFoundError, UnprocessableEntityError } from "@/backend/errors";
import type {
  BriefSectionData,
  BriefStatus,
  Database,
  RequirementBrief,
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
  ServerDatabaseClient,
} from "./types";

type BriefRow = Database["public"]["Tables"]["requirement_briefs"]["Row"];
type BriefUpdate = Database["public"]["Tables"]["requirement_briefs"]["Update"];

const BRIEF_COLUMNS =
  "id, project_id, owner_id, version, status, title, summary, sections, approved_requirement_ids, unresolved_missing_info_ids, generated_at, updated_at";

export interface CreateBriefVersionInput {
  title: string;
  summary: string;
  sections: BriefSectionData[];
  approvedRequirementIds: string[];
  unresolvedMissingInfoIds: string[];
  status?: BriefStatus;
}

export interface BriefRepository {
  getLatestByProject(
    ctx: RepositoryContext,
    projectId: string,
  ): Promise<RequirementBrief | null>;

  listByProject(
    ctx: RepositoryContext,
    projectId: string,
    pagination?: PaginationInput,
  ): Promise<PaginatedResult<RequirementBrief>>;

  getById(
    ctx: RepositoryContext,
    briefId: string,
  ): Promise<RequirementBrief | null>;

  getByVersion?(
    ctx: RepositoryContext,
    projectId: string,
    version: number,
  ): Promise<RequirementBrief | null>;

  createVersion(
    ctx: RepositoryContext,
    projectId: string,
    input: CreateBriefVersionInput,
  ): Promise<RequirementBrief>;

  updateSections(
    ctx: RepositoryContext,
    briefId: string,
    sections: BriefSectionData[],
    options?: { status?: BriefStatus; title?: string; summary?: string },
  ): Promise<RequirementBrief>;
}

function mapBriefRow(row: BriefRow): RequirementBrief {
  return {
    id: row.id,
    projectId: row.project_id,
    version: row.version,
    status: row.status,
    title: row.title,
    summary: row.summary,
    sections: Array.isArray(row.sections) ? row.sections : [],
    approvedRequirementIds: row.approved_requirement_ids ?? [],
    unresolvedMissingInfoIds: row.unresolved_missing_info_ids ?? [],
    generatedAt: row.generated_at,
    updatedAt: row.updated_at,
  };
}

async function assertBriefReferencesValid(
  client: ServerDatabaseClient,
  userId: string,
  projectId: string,
  approvedRequirementIds: string[],
  unresolvedMissingInfoIds: string[],
): Promise<void> {
  const uniqueReqIds = Array.from(new Set(approvedRequirementIds));
  if (uniqueReqIds.length > 0) {
    const { data, error } = await client
      .from("requirements")
      .select("id, approval_status")
      .eq("project_id", projectId)
      .eq("owner_id", userId)
      .in("id", uniqueReqIds);

    if (error) {
      throw mapPostgresError(error, {
        operation: "select_many",
        resource: "requirement",
      });
    }

    const rows = data ?? [];
    if (rows.length !== uniqueReqIds.length) {
      throw new UnprocessableEntityError(
        "One or more brief requirements do not belong to this project.",
      );
    }

    const unapproved = rows.find((row) => row.approval_status !== "approved");
    if (unapproved) {
      throw new UnprocessableEntityError(
        "Requirement brief may only include developer-approved requirements.",
      );
    }
  }

  const uniqueGapIds = Array.from(new Set(unresolvedMissingInfoIds));
  if (uniqueGapIds.length > 0) {
    const { data, error } = await client
      .from("missing_information")
      .select("id")
      .eq("project_id", projectId)
      .eq("owner_id", userId)
      .in("id", uniqueGapIds);

    if (error) {
      throw mapPostgresError(error, {
        operation: "select_many",
        resource: "missing_information",
      });
    }

    if ((data ?? []).length !== uniqueGapIds.length) {
      throw new UnprocessableEntityError(
        "One or more missing-information items do not belong to this project.",
      );
    }
  }
}

export class SupabaseBriefRepository implements BriefRepository {
  async getLatestByProject(
    ctx: RepositoryContext,
    projectId: string,
  ): Promise<RequirementBrief | null> {
    const client = await resolveServerDbClient(ctx.client);

    const { data, error } = await client
      .from("requirement_briefs")
      .select(BRIEF_COLUMNS)
      .eq("project_id", projectId)
      .eq("owner_id", ctx.userId)
      .order("version", { ascending: false })
      .order("generated_at", { ascending: false })
      .limit(1)
      .maybeSingle();

    if (error) {
      throw mapPostgresError(error, {
        operation: "select_single",
        resource: "requirement_brief",
      });
    }

    return data ? mapBriefRow(data) : null;
  }

  async listByProject(
    ctx: RepositoryContext,
    projectId: string,
    pagination?: PaginationInput,
  ): Promise<PaginatedResult<RequirementBrief>> {
    const client = await resolveServerDbClient(ctx.client);
    const { page, limit, from, to } = normalizePagination(pagination);

    const { data, count, error } = await client
      .from("requirement_briefs")
      .select(BRIEF_COLUMNS, { count: "exact" })
      .eq("project_id", projectId)
      .eq("owner_id", ctx.userId)
      .order("version", { ascending: false })
      .range(from, to);

    if (error) {
      throw mapPostgresError(error, {
        operation: "select_many",
        resource: "requirement_brief",
      });
    }

    const items = (data ?? []).map(mapBriefRow);
    return buildPaginatedResult(
      items,
      page,
      limit,
      requireExactCount(count, "requirement_brief"),
    );
  }

  async getById(
    ctx: RepositoryContext,
    briefId: string,
  ): Promise<RequirementBrief | null> {
    const client = await resolveServerDbClient(ctx.client);

    const { data, error } = await client
      .from("requirement_briefs")
      .select(BRIEF_COLUMNS)
      .eq("id", briefId)
      .eq("owner_id", ctx.userId)
      .maybeSingle();

    if (error) {
      throw mapPostgresError(error, {
        operation: "select_single",
        resource: "requirement_brief",
        notFoundMessage: "Requirement brief not found.",
      });
    }

    return data ? mapBriefRow(data) : null;
  }

  async getByVersion(
    ctx: RepositoryContext,
    projectId: string,
    version: number,
  ): Promise<RequirementBrief | null> {
    const client = await resolveServerDbClient(ctx.client);

    const { data, error } = await client
      .from("requirement_briefs")
      .select(BRIEF_COLUMNS)
      .eq("project_id", projectId)
      .eq("version", version)
      .eq("owner_id", ctx.userId)
      .maybeSingle();

    if (error) {
      throw mapPostgresError(error, {
        operation: "select_single",
        resource: "requirement_brief",
        notFoundMessage: "Requirement brief version not found.",
      });
    }

    return data ? mapBriefRow(data) : null;
  }

  async createVersion(
    ctx: RepositoryContext,
    projectId: string,
    input: CreateBriefVersionInput,
  ): Promise<RequirementBrief> {
    const client = await resolveServerDbClient(ctx.client);
    await assertProjectOwned(client, ctx.userId, projectId);

    const approvedIds = Array.from(new Set(input.approvedRequirementIds));
    const unresolvedIds = Array.from(new Set(input.unresolvedMissingInfoIds));

    await assertBriefReferencesValid(
      client,
      ctx.userId,
      projectId,
      approvedIds,
      unresolvedIds,
    );

    const serializedSections = input.sections.map((section) => ({
      id: section.id,
      key: section.key,
      title: section.title,
      content: section.content,
      order: section.order,
      sourceRequirementIds: section.sourceRequirementIds,
    }));

    const { data, error } = await client
      .rpc("create_requirement_brief_version", {
        p_project_id: projectId,
        p_status: input.status ?? "draft",
        p_title: input.title,
        p_summary: input.summary,
        p_sections: serializedSections,
        p_approved_requirement_ids: approvedIds,
        p_unresolved_missing_info_ids: unresolvedIds,
      })
      .select(BRIEF_COLUMNS)
      .single();

    if (error) {
      throw mapPostgresError(error, {
        operation: "insert",
        resource: "requirement_brief",
        conflictMessage: "A brief version conflict occurred. Please retry.",
        missingReferenceAsNotFound: true,
        notFoundMessage: "Project not found.",
      });
    }

    return mapBriefRow(data);
  }

  async updateSections(
    ctx: RepositoryContext,
    briefId: string,
    sections: BriefSectionData[],
    options?: { status?: BriefStatus; title?: string; summary?: string },
  ): Promise<RequirementBrief> {
    const client = await resolveServerDbClient(ctx.client);

    const updatePayload: BriefUpdate = { sections };
    if (options?.status !== undefined) {
      updatePayload.status = options.status;
    }
    if (options?.title !== undefined) {
      updatePayload.title = options.title;
    }
    if (options?.summary !== undefined) {
      updatePayload.summary = options.summary;
    }

    const { data, error } = await client
      .from("requirement_briefs")
      .update(updatePayload)
      .eq("id", briefId)
      .eq("owner_id", ctx.userId)
      .select(BRIEF_COLUMNS)
      .maybeSingle();

    if (error) {
      throw mapPostgresError(error, {
        operation: "update",
        resource: "requirement_brief",
        notFoundMessage: "Requirement brief not found.",
      });
    }

    if (!data) {
      throw new NotFoundError("Requirement brief not found.");
    }

    return mapBriefRow(data);
  }
}

export const briefRepository: BriefRepository = new SupabaseBriefRepository();
