import "server-only";

import { NotFoundError, UnprocessableEntityError } from "@/backend/errors";
import type {
  ChecklistTask,
  ChecklistTaskPriority,
  ChecklistTaskStatus,
  Database,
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

type TaskRow = Database["public"]["Tables"]["checklist_tasks"]["Row"];
type TaskInsert = Database["public"]["Tables"]["checklist_tasks"]["Insert"];
type TaskUpdate = Database["public"]["Tables"]["checklist_tasks"]["Update"];

const TASK_COLUMNS =
  "id, project_id, requirement_id, owner_id, title, description, status, priority, importance_score, assignee_name, due_date, created_at, updated_at";

export interface ChecklistTaskListFilters {
  status?: ChecklistTaskStatus;
  priority?: ChecklistTaskPriority;
  requirementId?: string;
}

export interface CreateChecklistTaskRecordInput {
  requirementId: string;
  title: string;
  description?: string;
  priority?: ChecklistTaskPriority;
  importanceScore: number;
  assigneeName?: string | null;
  dueDate?: string | null;
}

export interface UpdateChecklistTaskRecordInput {
  status?: ChecklistTaskStatus;
  title?: string;
  description?: string;
  priority?: ChecklistTaskPriority;
  assigneeName?: string | null;
  dueDate?: string | null;
}

export interface ChecklistRepository {
  listByProject(
    ctx: RepositoryContext,
    projectId: string,
    filters?: ChecklistTaskListFilters,
    pagination?: PaginationInput,
  ): Promise<PaginatedResult<ChecklistTask>>;

  listAllByProject(
    ctx: RepositoryContext,
    projectId: string,
  ): Promise<ChecklistTask[]>;

  getById(
    ctx: RepositoryContext,
    taskId: string,
  ): Promise<ChecklistTask | null>;

  create(
    ctx: RepositoryContext,
    projectId: string,
    input: CreateChecklistTaskRecordInput,
  ): Promise<ChecklistTask>;

  createMany(
    ctx: RepositoryContext,
    projectId: string,
    items: CreateChecklistTaskRecordInput[],
  ): Promise<ChecklistTask[]>;

  update(
    ctx: RepositoryContext,
    taskId: string,
    patch: UpdateChecklistTaskRecordInput,
  ): Promise<ChecklistTask>;

  delete(ctx: RepositoryContext, taskId: string): Promise<void>;
}

function mapTaskRow(row: TaskRow): ChecklistTask {
  return {
    id: row.id,
    projectId: row.project_id,
    requirementId: row.requirement_id,
    title: row.title,
    description: row.description,
    status: row.status,
    priority: row.priority,
    importanceScore: Number(row.importance_score),
    assigneeName: row.assignee_name,
    dueDate: row.due_date,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export class SupabaseChecklistRepository implements ChecklistRepository {
  async listByProject(
    ctx: RepositoryContext,
    projectId: string,
    filters?: ChecklistTaskListFilters,
    pagination?: PaginationInput,
  ): Promise<PaginatedResult<ChecklistTask>> {
    const client = await resolveServerDbClient(ctx.client);
    const { page, limit, from, to } = normalizePagination(pagination);

    let query = client
      .from("checklist_tasks")
      .select(TASK_COLUMNS, { count: "exact" })
      .eq("project_id", projectId)
      .eq("owner_id", ctx.userId);

    if (filters?.status) {
      query = query.eq("status", filters.status);
    }
    if (filters?.priority) {
      query = query.eq("priority", filters.priority);
    }
    if (filters?.requirementId) {
      query = query.eq("requirement_id", filters.requirementId);
    }

    const { data, count, error } = await query
      .order("importance_score", { ascending: false })
      .order("created_at", { ascending: true })
      .order("id", { ascending: true })
      .range(from, to);

    if (error) {
      throw mapPostgresError(error, {
        operation: "select_many",
        resource: "checklist_task",
      });
    }

    const items = (data ?? []).map(mapTaskRow);
    return buildPaginatedResult(
      items,
      page,
      limit,
      requireExactCount(count, "checklist_task"),
    );
  }

  async listAllByProject(
    ctx: RepositoryContext,
    projectId: string,
  ): Promise<ChecklistTask[]> {
    const client = await resolveServerDbClient(ctx.client);

    const { data, error } = await client
      .from("checklist_tasks")
      .select(TASK_COLUMNS)
      .eq("project_id", projectId)
      .eq("owner_id", ctx.userId)
      .order("importance_score", { ascending: false })
      .order("created_at", { ascending: true })
      .order("id", { ascending: true });

    if (error) {
      throw mapPostgresError(error, {
        operation: "select_many",
        resource: "checklist_task",
      });
    }

    return (data ?? []).map(mapTaskRow);
  }

  async getById(
    ctx: RepositoryContext,
    taskId: string,
  ): Promise<ChecklistTask | null> {
    const client = await resolveServerDbClient(ctx.client);

    const { data, error } = await client
      .from("checklist_tasks")
      .select(TASK_COLUMNS)
      .eq("id", taskId)
      .eq("owner_id", ctx.userId)
      .maybeSingle();

    if (error) {
      throw mapPostgresError(error, {
        operation: "select_single",
        resource: "checklist_task",
        notFoundMessage: "Checklist task not found.",
      });
    }

    return data ? mapTaskRow(data) : null;
  }

  async create(
    ctx: RepositoryContext,
    projectId: string,
    input: CreateChecklistTaskRecordInput,
  ): Promise<ChecklistTask> {
    const created = await this.createMany(ctx, projectId, [input]);
    const task = created[0];
    if (!task) {
      throw new NotFoundError("Checklist task could not be created.");
    }
    return task;
  }

  async createMany(
    ctx: RepositoryContext,
    projectId: string,
    items: CreateChecklistTaskRecordInput[],
  ): Promise<ChecklistTask[]> {
    const client = await resolveServerDbClient(ctx.client);
    await assertProjectOwned(client, ctx.userId, projectId);

    if (items.length === 0) {
      return [];
    }

    const reqIds = Array.from(new Set(items.map((item) => item.requirementId)));
    const { data: reqRows, error: reqError } = await client
      .from("requirements")
      .select("id, approval_status")
      .eq("project_id", projectId)
      .eq("owner_id", ctx.userId)
      .in("id", reqIds);

    if (reqError) {
      throw mapPostgresError(reqError, {
        operation: "select_many",
        resource: "requirement",
      });
    }

    const foundMap = new Map(
      (reqRows ?? []).map((row) => [row.id, row.approval_status]),
    );
    for (const reqId of reqIds) {
      const approvalStatus = foundMap.get(reqId);
      if (!approvalStatus) {
        throw new NotFoundError("Target requirement not found.");
      }
      if (approvalStatus !== "approved") {
        throw new UnprocessableEntityError(
          "Only developer-approved requirements can create checklist tasks.",
        );
      }
    }

    const rowsToInsert: TaskInsert[] = items.map((item) => ({
      project_id: projectId,
      requirement_id: item.requirementId,
      owner_id: ctx.userId,
      title: item.title,
      description: item.description ?? "",
      status: "todo",
      priority: item.priority ?? "medium",
      importance_score: item.importanceScore,
      assignee_name: item.assigneeName ?? null,
      due_date: item.dueDate ?? null,
    }));

    const { data, error } = await client
      .from("checklist_tasks")
      .insert(rowsToInsert)
      .select(TASK_COLUMNS);

    if (error) {
      throw mapPostgresError(error, {
        operation: "insert",
        resource: "checklist_task",
      });
    }

    return (data ?? []).map(mapTaskRow);
  }

  async update(
    ctx: RepositoryContext,
    taskId: string,
    patch: UpdateChecklistTaskRecordInput,
  ): Promise<ChecklistTask> {
    const client = await resolveServerDbClient(ctx.client);

    const updatePayload: TaskUpdate = {};
    if (patch.status !== undefined) updatePayload.status = patch.status;
    if (patch.title !== undefined) updatePayload.title = patch.title;
    if (patch.description !== undefined) {
      updatePayload.description = patch.description;
    }
    if (patch.priority !== undefined) updatePayload.priority = patch.priority;
    if (patch.assigneeName !== undefined) {
      updatePayload.assignee_name = patch.assigneeName;
    }
    if (patch.dueDate !== undefined) updatePayload.due_date = patch.dueDate;

    if (Object.keys(updatePayload).length === 0) {
      const existing = await this.getById(ctx, taskId);
      if (!existing) {
        throw new NotFoundError("Checklist task not found.");
      }
      return existing;
    }

    const { data, error } = await client
      .from("checklist_tasks")
      .update(updatePayload)
      .eq("id", taskId)
      .eq("owner_id", ctx.userId)
      .select(TASK_COLUMNS)
      .maybeSingle();

    if (error) {
      throw mapPostgresError(error, {
        operation: "update",
        resource: "checklist_task",
        notFoundMessage: "Checklist task not found.",
      });
    }

    if (!data) {
      throw new NotFoundError("Checklist task not found.");
    }

    return mapTaskRow(data);
  }

  async delete(ctx: RepositoryContext, taskId: string): Promise<void> {
    const client = await resolveServerDbClient(ctx.client);

    const { data, error } = await client
      .from("checklist_tasks")
      .delete()
      .eq("id", taskId)
      .eq("owner_id", ctx.userId)
      .select("id")
      .maybeSingle();

    if (error) {
      throw mapPostgresError(error, {
        operation: "delete",
        resource: "checklist_task",
        notFoundMessage: "Checklist task not found.",
      });
    }

    if (!data) {
      throw new NotFoundError("Checklist task not found.");
    }
  }
}

export const checklistRepository: ChecklistRepository =
  new SupabaseChecklistRepository();
