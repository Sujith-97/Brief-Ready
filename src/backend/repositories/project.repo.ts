import "server-only";

import { NotFoundError } from "@/backend/errors";
import type { CreateProjectInput, UpdateProjectInput } from "@/lib/validation";
import type { Database, Project, ProjectStatus } from "@/types";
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
} from "./types";

type ProjectRow = Database["public"]["Tables"]["projects"]["Row"];
type ProjectUpdate = Database["public"]["Tables"]["projects"]["Update"];

const PROJECT_COLUMNS =
  "id, owner_id, name, client_name, summary, raw_input_text, status, readiness_score, created_at, updated_at";

export interface ProjectListFilters {
  projectId?: string;
  status?: ProjectStatus;
}

export interface UpdateProjectRecordInput extends UpdateProjectInput {
  readinessScore?: number | null;
}

export interface ProjectRepository {
  list(
    ctx: RepositoryContext,
    filters?: ProjectListFilters,
    pagination?: PaginationInput,
  ): Promise<PaginatedResult<Project>>;

  getById(ctx: RepositoryContext, projectId: string): Promise<Project | null>;

  create(ctx: RepositoryContext, input: CreateProjectInput): Promise<Project>;

  update(
    ctx: RepositoryContext,
    projectId: string,
    input: UpdateProjectRecordInput,
  ): Promise<Project>;

  updateStatusIfMatches?(
    ctx: RepositoryContext,
    projectId: string,
    expectedStatus: ProjectStatus,
    nextStatus: ProjectStatus,
  ): Promise<boolean>;

  delete(ctx: RepositoryContext, projectId: string): Promise<void>;
}

function mapProjectRow(row: ProjectRow): Project {
  return {
    id: row.id,
    ownerId: row.owner_id,
    name: row.name,
    clientName: row.client_name,
    summary: row.summary,
    rawInputText: row.raw_input_text,
    status: row.status,
    readinessScore:
      row.readiness_score === null ? null : Number(row.readiness_score),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export class SupabaseProjectRepository implements ProjectRepository {
  async list(
    ctx: RepositoryContext,
    filters?: ProjectListFilters,
    pagination?: PaginationInput,
  ): Promise<PaginatedResult<Project>> {
    const client = await resolveServerDbClient(ctx.client);
    const { page, limit, from, to } = normalizePagination(pagination);

    let query = client
      .from("projects")
      .select(PROJECT_COLUMNS, { count: "exact" })
      .eq("owner_id", ctx.userId);

    if (filters?.projectId) {
      query = query.eq("id", filters.projectId);
    }
    if (filters?.status) {
      query = query.eq("status", filters.status);
    }

    const { data, count, error } = await query
      .order("updated_at", { ascending: false })
      .order("id", { ascending: false })
      .range(from, to);

    if (error) {
      throw mapPostgresError(error, {
        operation: "select_many",
        resource: "project",
      });
    }

    const items = (data ?? []).map(mapProjectRow);
    return buildPaginatedResult(
      items,
      page,
      limit,
      requireExactCount(count, "project"),
    );
  }

  async getById(
    ctx: RepositoryContext,
    projectId: string,
  ): Promise<Project | null> {
    const client = await resolveServerDbClient(ctx.client);

    const { data, error } = await client
      .from("projects")
      .select(PROJECT_COLUMNS)
      .eq("id", projectId)
      .eq("owner_id", ctx.userId)
      .maybeSingle();

    if (error) {
      throw mapPostgresError(error, {
        operation: "select_single",
        resource: "project",
        notFoundMessage: "Project not found.",
      });
    }

    return data ? mapProjectRow(data) : null;
  }

  async create(
    ctx: RepositoryContext,
    input: CreateProjectInput,
  ): Promise<Project> {
    const client = await resolveServerDbClient(ctx.client);

    const { data, error } = await client
      .from("projects")
      .insert({
        owner_id: ctx.userId,
        name: input.name,
        client_name: input.clientName ?? null,
        summary: input.summary ?? "",
        raw_input_text: input.rawInputText ?? "",
        status: "draft",
      })
      .select(PROJECT_COLUMNS)
      .single();

    if (error) {
      throw mapPostgresError(error, {
        operation: "insert",
        resource: "project",
      });
    }

    return mapProjectRow(data);
  }

  async update(
    ctx: RepositoryContext,
    projectId: string,
    input: UpdateProjectRecordInput,
  ): Promise<Project> {
    const client = await resolveServerDbClient(ctx.client);

    const updatePayload: ProjectUpdate = {};
    if (input.name !== undefined) {
      updatePayload.name = input.name;
    }
    if (input.clientName !== undefined) {
      updatePayload.client_name = input.clientName;
    }
    if (input.summary !== undefined) {
      updatePayload.summary = input.summary;
    }
    if (input.rawInputText !== undefined) {
      updatePayload.raw_input_text = input.rawInputText;
    }
    if (input.status !== undefined) {
      updatePayload.status = input.status;
    }
    if (input.readinessScore !== undefined) {
      updatePayload.readiness_score = input.readinessScore;
    }

    if (Object.keys(updatePayload).length === 0) {
      const existing = await this.getById(ctx, projectId);
      if (!existing) {
        throw new NotFoundError("Project not found.");
      }
      return existing;
    }

    const { data, error } = await client
      .from("projects")
      .update(updatePayload)
      .eq("id", projectId)
      .eq("owner_id", ctx.userId)
      .select(PROJECT_COLUMNS)
      .maybeSingle();

    if (error) {
      throw mapPostgresError(error, {
        operation: "update",
        resource: "project",
        notFoundMessage: "Project not found.",
      });
    }

    if (!data) {
      throw new NotFoundError("Project not found.");
    }

    return mapProjectRow(data);
  }

  async updateStatusIfMatches(
    ctx: RepositoryContext,
    projectId: string,
    expectedStatus: ProjectStatus,
    nextStatus: ProjectStatus,
  ): Promise<boolean> {
    const client = await resolveServerDbClient(ctx.client);

    const { data, error } = await client
      .from("projects")
      .update({ status: nextStatus })
      .eq("id", projectId)
      .eq("owner_id", ctx.userId)
      .eq("status", expectedStatus)
      .select("id")
      .maybeSingle();

    if (error) {
      throw mapPostgresError(error, {
        operation: "update",
        resource: "project",
        notFoundMessage: "Project not found.",
      });
    }

    return data !== null;
  }

  async delete(ctx: RepositoryContext, projectId: string): Promise<void> {
    const client = await resolveServerDbClient(ctx.client);

    const { data, error } = await client
      .from("projects")
      .delete()
      .eq("id", projectId)
      .eq("owner_id", ctx.userId)
      .select("id")
      .maybeSingle();

    if (error) {
      throw mapPostgresError(error, {
        operation: "delete",
        resource: "project",
        notFoundMessage: "Project not found.",
      });
    }

    if (!data) {
      throw new NotFoundError("Project not found.");
    }
  }
}

export const projectRepository: ProjectRepository =
  new SupabaseProjectRepository();
