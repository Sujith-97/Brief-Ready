import "server-only";

import {
  ConflictAppError,
  NotFoundAppError,
  UnprocessableAppError,
} from "@/lib/api/errors";
import {
  checkProjectSourceLimits,
  createProjectInputSchema,
  createProjectSourceInputSchema,
  projectQuerySchema,
  updateProjectInputSchema,
  updateProjectSourceInputSchema,
  type CreateProjectInput,
  type CreateProjectSourceInput,
  type ProjectQueryInput,
  type UpdateProjectInput,
  type UpdateProjectSourceInput,
} from "@/lib/validation";
import type {
  Database,
  Project,
  ProjectDetailResult,
  ProjectListResult,
  ProjectSource,
} from "@/types";
import {
  SupabaseDomainService,
  type SupabaseServiceDependencies,
} from "./supabase-service";
import {
  NotImplementedServiceError,
  type ProjectService,
  type ServiceContext,
} from "./types";

type ProjectRow = Database["public"]["Tables"]["projects"]["Row"];
type ProjectListRow = Omit<ProjectRow, "raw_input_text">;
type ProjectSourceRow = Database["public"]["Tables"]["project_sources"]["Row"];

/**
 * List projections omit `raw_input_text` so unrequested source/input text
 * is never exposed on `/api/projects` collection responses.
 */
const PROJECT_LIST_COLUMNS =
  "id, owner_id, name, client_name, summary, status, readiness_score, created_at, updated_at" as const;

const PROJECT_DETAIL_COLUMNS =
  "id, owner_id, name, client_name, summary, raw_input_text, status, readiness_score, created_at, updated_at" as const;

const PROJECT_SOURCE_COLUMNS =
  "id, project_id, owner_id, source_type, source_label, content_hash, raw_text, char_count, created_at, updated_at" as const;

function normalizeNumericScore(value: number | string | null): number | null {
  if (value === null || value === undefined) {
    return null;
  }
  const parsed = typeof value === "number" ? value : Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

function mapProjectRow(row: ProjectListRow, rawInputText: string): Project {
  return {
    id: row.id,
    ownerId: row.owner_id,
    name: row.name,
    clientName: row.client_name,
    summary: row.summary,
    rawInputText,
    status: row.status,
    readinessScore: normalizeNumericScore(row.readiness_score),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function mapProjectSourceRow(row: ProjectSourceRow): ProjectSource {
  return {
    id: row.id,
    projectId: row.project_id,
    sourceType: row.source_type,
    sourceLabel: row.source_label,
    contentHash: row.content_hash,
    rawText: row.raw_text,
    charCount: row.char_count,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export class SupabaseProjectService
  extends SupabaseDomainService
  implements ProjectService
{
  constructor(dependencies?: SupabaseServiceDependencies) {
    super(dependencies);
  }

  async listProjects(
    ctx: ServiceContext,
    query?: ProjectQueryInput,
  ): Promise<Project[]> {
    const normalizedQuery = projectQuerySchema.parse(query ?? {});
    const result = await this.listProjectsPaginated(ctx, normalizedQuery);
    return result.projects;
  }

  async listProjectsPaginated(
    ctx: ServiceContext,
    query: ProjectQueryInput,
  ): Promise<ProjectListResult> {
    const parsedQuery = projectQuerySchema.parse(query);
    const { userId, supabase, requestId } = this.getAuthenticatedContext(ctx);

    let builder = supabase
      .from("projects")
      .select(PROJECT_LIST_COLUMNS, { count: "exact" })
      .eq("owner_id", userId);

    if (parsedQuery.projectId) {
      builder = builder.eq("id", parsedQuery.projectId);
    }

    if (parsedQuery.status) {
      builder = builder.eq("status", parsedQuery.status);
    }

    const from = (parsedQuery.page - 1) * parsedQuery.pageSize;
    const to = from + parsedQuery.pageSize - 1;

    const { data, error, count } = await builder
      .order("updated_at", { ascending: false })
      .order("created_at", { ascending: false })
      .order("id", { ascending: false })
      .range(from, to);

    if (error) {
      this.handleDatabaseError(error, "list projects", requestId);
    }

    const rows = (data ?? []) as ProjectListRow[];
    const totalItems = typeof count === "number" ? count : rows.length;
    const totalPages =
      totalItems === 0 ? 0 : Math.ceil(totalItems / parsedQuery.pageSize);

    return {
      projects: rows.map((row) => mapProjectRow(row, "")),
      pagination: {
        page: parsedQuery.page,
        pageSize: parsedQuery.pageSize,
        totalItems,
        totalPages,
        hasMore: parsedQuery.page < totalPages,
      },
    };
  }

  async getProjectById(
    ctx: ServiceContext,
    projectId: string,
  ): Promise<Project | null> {
    const { userId, supabase, requestId } = this.getAuthenticatedContext(ctx);

    const { data, error } = await supabase
      .from("projects")
      .select(PROJECT_DETAIL_COLUMNS)
      .eq("id", projectId)
      .eq("owner_id", userId)
      .maybeSingle();

    const row = this.unwrapNullableResult(
      { data: data as ProjectRow | null, error },
      "get project",
      requestId,
    );

    if (!row) {
      return null;
    }

    this.assertOwnership(row.owner_id, ctx);
    return mapProjectRow(row, row.raw_input_text);
  }

  async getProjectDetail(
    ctx: ServiceContext,
    projectId: string,
  ): Promise<ProjectDetailResult | null> {
    const { userId, supabase, requestId } = this.getAuthenticatedContext(ctx);

    const [projectResult, sourcesResult] = await Promise.all([
      supabase
        .from("projects")
        .select(PROJECT_DETAIL_COLUMNS)
        .eq("id", projectId)
        .eq("owner_id", userId)
        .maybeSingle(),
      supabase
        .from("project_sources")
        .select(PROJECT_SOURCE_COLUMNS)
        .eq("project_id", projectId)
        .eq("owner_id", userId)
        .order("created_at", { ascending: false })
        .order("id", { ascending: false }),
    ]);

    const projectRow = this.unwrapNullableResult(
      { data: projectResult.data as ProjectRow | null, error: projectResult.error },
      "get project detail",
      requestId,
    );

    if (!projectRow) {
      return null;
    }

    this.assertOwnership(projectRow.owner_id, ctx);

    const sourceRows = this.unwrapListResult(
      {
        data: (sourcesResult.data as ProjectSourceRow[] | null) ?? null,
        error: sourcesResult.error,
      },
      "list project sources",
      requestId,
    );

    return {
      project: mapProjectRow(projectRow, projectRow.raw_input_text),
      sources: sourceRows.map(mapProjectSourceRow),
    };
  }

  async listProjectSources(
    ctx: ServiceContext,
    projectId: string,
  ): Promise<ProjectSource[]> {
    const { userId, supabase, requestId } = this.getAuthenticatedContext(ctx);

    const project = await this.getProjectById(ctx, projectId);
    if (!project) {
      throw new NotFoundAppError("Project not found.");
    }

    const { data, error } = await supabase
      .from("project_sources")
      .select(PROJECT_SOURCE_COLUMNS)
      .eq("project_id", projectId)
      .eq("owner_id", userId)
      .order("created_at", { ascending: false })
      .order("id", { ascending: false });

    const rows = this.unwrapListResult(
      { data: (data as ProjectSourceRow[] | null) ?? null, error },
      "list project sources",
      requestId,
    );

    return rows.map(mapProjectSourceRow);
  }

  async createProject(
    ctx: ServiceContext,
    input: CreateProjectInput,
  ): Promise<Project> {
    const parsed = createProjectInputSchema.parse(input);
    const { userId, supabase, requestId } = this.getAuthenticatedContext(ctx);

    const insertPayload: Database["public"]["Tables"]["projects"]["Insert"] = {
      owner_id: userId,
      name: parsed.name,
      client_name: parsed.clientName ?? null,
      summary: parsed.summary,
      raw_input_text: parsed.rawInputText,
      status: "draft",
    };

    const { data, error } = await supabase
      .from("projects")
      .insert(insertPayload)
      .select(PROJECT_DETAIL_COLUMNS)
      .single();

    const row = this.unwrapSingleResult(
      { data: data as ProjectRow | null, error },
      "create project",
      requestId,
    );

    this.assertOwnership(row.owner_id, ctx);
    return mapProjectRow(row, row.raw_input_text);
  }

  async updateProject(
    ctx: ServiceContext,
    projectId: string,
    input: UpdateProjectInput,
  ): Promise<Project> {
    const parsed = updateProjectInputSchema.parse(input);
    const { userId, supabase, requestId } = this.getAuthenticatedContext(ctx);

    const existing = await this.getProjectById(ctx, projectId);
    if (!existing) {
      throw new NotFoundAppError("Project not found.");
    }

    if (existing.status === "archived") {
      throw new ConflictAppError(
        "Archived projects cannot be modified or returned to active workflows.",
      );
    }

    if (parsed.status !== undefined && parsed.status !== existing.status) {
      if (parsed.status !== "archived") {
        throw new UnprocessableAppError(
          `Project status cannot be updated directly from "${existing.status}" to "${parsed.status}".`,
        );
      }

      if (existing.status === "analyzing") {
        throw new ConflictAppError(
          "Cannot archive a project while an analysis run is actively executing.",
        );
      }
    }

    const updateFields: Database["public"]["Tables"]["projects"]["Update"] = {};
    if (parsed.name !== undefined) {
      updateFields.name = parsed.name;
    }
    if (parsed.clientName !== undefined) {
      updateFields.client_name = parsed.clientName;
    }
    if (parsed.summary !== undefined) {
      updateFields.summary = parsed.summary;
    }
    if (parsed.rawInputText !== undefined) {
      updateFields.raw_input_text = parsed.rawInputText;
    }
    if (parsed.status !== undefined) {
      updateFields.status = parsed.status;
    }

    const { data, error } = await supabase
      .from("projects")
      .update(updateFields)
      .eq("id", projectId)
      .eq("owner_id", userId)
      .select(PROJECT_DETAIL_COLUMNS)
      .maybeSingle();

    const updatedRow = this.unwrapSingleResult(
      { data: data as ProjectRow | null, error },
      "update project",
      requestId,
    );

    this.assertOwnership(updatedRow.owner_id, ctx);
    return mapProjectRow(updatedRow, updatedRow.raw_input_text);
  }

  async createProjectSource(
    ctx: ServiceContext,
    input: CreateProjectSourceInput,
  ): Promise<ProjectSource> {
    const parsed = createProjectSourceInputSchema.parse(input);
    const project = await this.getProjectById(ctx, parsed.projectId);
    if (!project) {
      throw new NotFoundAppError("Project not found.");
    }

    if (project.status === "archived") {
      throw new ConflictAppError(
        "Archived projects cannot add new client instruction sources.",
      );
    }

    const existingSources = await this.listProjectSources(ctx, parsed.projectId);
    const limitCheck = checkProjectSourceLimits(existingSources, parsed.rawText);
    if (!limitCheck.ok) {
      throw new UnprocessableAppError(limitCheck.reason);
    }

    throw new NotImplementedServiceError(
      "Standalone client instruction source creation",
      "project_sources",
      "Add reviewed SECURITY DEFINER RPC (migration 000009) for create_project_source; public.project_sources currently grants SELECT only to authenticated and writes only via claim_analysis_run().",
    );
  }

  async updateProjectSource(
    ctx: ServiceContext,
    input: UpdateProjectSourceInput,
  ): Promise<ProjectSource> {
    const parsed = updateProjectSourceInputSchema.parse(input);
    const project = await this.getProjectById(ctx, parsed.projectId);
    if (!project) {
      throw new NotFoundAppError("Project not found.");
    }

    if (project.status === "archived") {
      throw new ConflictAppError(
        "Archived projects cannot modify client instruction sources.",
      );
    }

    const existingSources = await this.listProjectSources(ctx, parsed.projectId);
    const targetSource = existingSources.find(
      (source) => source.id === parsed.sourceId,
    );
    if (!targetSource) {
      throw new NotFoundAppError("Project source not found.");
    }

    const nextText = parsed.rawText ?? targetSource.rawText;
    const limitCheck = checkProjectSourceLimits(
      existingSources,
      nextText,
      targetSource.id,
    );
    if (!limitCheck.ok) {
      throw new UnprocessableAppError(limitCheck.reason);
    }

    throw new NotImplementedServiceError(
      "Standalone client instruction source update",
      "project_sources",
      "Add reviewed SECURITY DEFINER RPC (migration 000009) for update_project_source (blocking edits once referenced by analysis_run_sources or requirement_evidence).",
    );
  }
}

export const projectService: ProjectService = new SupabaseProjectService();
