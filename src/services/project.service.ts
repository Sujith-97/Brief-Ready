import "server-only";

import { z } from "zod";
import {
  AppError,
  ConflictAppError,
  NotFoundAppError,
  UnprocessableAppError,
} from "@/lib/api/errors";
import {
  createProjectInputSchema,
  createProjectSourceInputSchema,
  normalizeSourceLabel,
  normalizeSourceText,
  normalizeStandaloneProjectSourceInput,
  projectQuerySchema,
  updateProjectInputSchema,
  updateProjectSourceInputSchema,
  uuidSchema,
  type CreateProjectInput,
  type CreateProjectSourceInput,
  type ProjectQueryInput,
  type UpdateProjectInput,
  type UpdateProjectSourceInput,
} from "@/lib/validation";
import {
  SOURCE_TYPES,
  type CreateProjectSourceResult,
  type Database,
  type Project,
  type ProjectDetailResult,
  type ProjectListResult,
  type ProjectSource,
} from "@/types";
import {
  SupabaseDomainService,
  type SupabaseServiceDependencies,
} from "./supabase-service";
import { readinessService } from "./readiness.service";
import type { ProjectService, ServiceContext } from "./types";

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

const projectSourceRpcPayloadSchema = z.object({
  id: uuidSchema,
  projectId: uuidSchema,
  sourceType: z.enum(SOURCE_TYPES),
  sourceLabel: z.string(),
  contentHash: z.string().min(1),
  rawText: z.string(),
  charCount: z.number().int().nonnegative(),
  createdAt: z.string().min(1),
  updatedAt: z.string().min(1),
});

const createProjectSourceRpcResponseSchema = z.object({
  replayed: z.boolean(),
  source: projectSourceRpcPayloadSchema,
});

const projectSourceRowSchema = z.object({
  id: uuidSchema,
  project_id: uuidSchema,
  owner_id: uuidSchema,
  source_type: z.enum(SOURCE_TYPES),
  source_label: z.string(),
  content_hash: z.string().min(1),
  raw_text: z.string(),
  char_count: z.number().int().nonnegative(),
  created_at: z.string().min(1),
  updated_at: z.string().min(1),
});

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
      if (parsed.status === "archived") {
        if (existing.status === "analyzing") {
          throw new ConflictAppError(
            "Cannot archive a project while an analysis run is actively executing.",
          );
        }
      } else if (parsed.status === "ready") {
        if (existing.status === "analyzing") {
          throw new ConflictAppError(
            "Cannot mark a project ready while an analysis run is actively executing.",
          );
        }
        if (existing.status === "draft") {
          throw new UnprocessableAppError(
            'Project status cannot be updated directly from "draft" to "ready". Run requirement analysis and complete readiness checks first.',
          );
        }

        const liveReadiness = await readinessService.getReadiness(ctx, projectId);
        if (
          !liveReadiness.assessment.isBriefReady ||
          liveReadiness.assessment.status !== "ready"
        ) {
          const gatingReasons = [
            ...liveReadiness.assessment.blockers,
            ...liveReadiness.assessment.warnings.filter(
              (warning) => warning.code !== "CHECKLIST_TASKS_IN_PROGRESS",
            ),
          ]
            .map((reason) => reason.title)
            .slice(0, 3)
            .join("; ");
          throw new UnprocessableAppError(
            gatingReasons
              ? `Project cannot transition to "ready" until readiness checks pass: ${gatingReasons}.`
              : `Project readiness is currently "${liveReadiness.assessment.status}" and cannot transition to "ready" yet.`,
          );
        }

        if (
          !liveReadiness.snapshot.hasPersistedAssessment ||
          liveReadiness.snapshot.isStale
        ) {
          await readinessService.assessProject(ctx, projectId);
        }
      } else if (parsed.status === "in_review" && existing.status === "ready") {
        // Explicit developer transition reopening a ready project for further review
      } else {
        throw new UnprocessableAppError(
          `Project status cannot be updated directly from "${existing.status}" to "${parsed.status}".`,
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
  ): Promise<CreateProjectSourceResult> {
    const parsed = createProjectSourceInputSchema.parse(input);
    const normalized = normalizeStandaloneProjectSourceInput({
      projectId: parsed.projectId,
      sourceType: parsed.sourceType,
      sourceLabel: parsed.sourceLabel,
      rawText: parsed.rawText,
    });
    const { supabase, requestId } = this.getAuthenticatedContext(ctx);

    const { data, error } = await supabase.rpc("create_project_source", {
      p_project_id: normalized.projectId,
      p_source_type: normalized.sourceType,
      p_source_label: normalized.sourceLabel,
      p_raw_text: normalized.rawText,
    });

    if (error) {
      this.handleDatabaseError(error, "create project source", requestId);
    }

    const parsedRpc = createProjectSourceRpcResponseSchema.safeParse(data);
    if (
      !parsedRpc.success ||
      parsedRpc.data.source.projectId !== normalized.projectId
    ) {
      throw buildUnexpectedRpcResponseError(
        "create project source",
        "create_project_source",
        requestId,
      );
    }

    return {
      replayed: parsedRpc.data.replayed,
      source: parsedRpc.data.source,
    };
  }

  async updateProjectSource(
    ctx: ServiceContext,
    input: UpdateProjectSourceInput,
  ): Promise<ProjectSource> {
    const parsed = updateProjectSourceInputSchema.parse(input);
    const { userId, supabase, requestId } = this.getAuthenticatedContext(ctx);

    const { data: existingSource, error: lookupError } = await supabase
      .from("project_sources")
      .select("id, project_id, owner_id")
      .eq("id", parsed.sourceId)
      .eq("project_id", parsed.projectId)
      .eq("owner_id", userId)
      .maybeSingle();

    const scopedSource = this.unwrapNullableResult(
      {
        data: existingSource,
        error: lookupError,
      },
      "verify project source ownership",
      requestId,
    );

    if (!scopedSource) {
      throw new NotFoundAppError("Project source not found.");
    }

    this.assertOwnership(scopedSource.owner_id, ctx);
    if (scopedSource.project_id !== parsed.projectId) {
      throw new NotFoundAppError("Project source not found.");
    }

    const rpcArgs: Database["public"]["Functions"]["update_project_source"]["Args"] = {
      p_source_id: parsed.sourceId,
      ...(parsed.sourceType !== undefined
        ? { p_source_type: parsed.sourceType }
        : {}),
      ...(parsed.sourceLabel !== undefined
        ? { p_source_label: normalizeSourceLabel(parsed.sourceLabel) }
        : {}),
      ...(parsed.rawText !== undefined
        ? { p_raw_text: normalizeSourceText(parsed.rawText) }
        : {}),
    };

    const { data, error } = await supabase.rpc(
      "update_project_source",
      rpcArgs,
    );

    if (error) {
      this.handleDatabaseError(error, "update project source", requestId);
    }

    const parsedRow = projectSourceRowSchema.safeParse(data);
    if (!parsedRow.success || parsedRow.data.project_id !== parsed.projectId) {
      throw buildUnexpectedRpcResponseError(
        "update project source",
        "update_project_source",
        requestId,
      );
    }

    this.assertOwnership(parsedRow.data.owner_id, ctx);
    return mapProjectSourceRow(parsedRow.data);
  }
}

export const projectService: ProjectService = new SupabaseProjectService();
