import "server-only";

import {
  AppError,
  ConflictAppError,
  NotFoundAppError,
} from "@/lib/api/errors";
import { canCreateChecklistTaskFromRequirement } from "@/lib/domain-guards";
import {
  createChecklistTaskInputSchema,
  updateChecklistTaskInputSchema,
  uuidSchema,
  type CreateChecklistTaskInput,
  type UpdateChecklistTaskInput,
} from "@/lib/validation";
import type { Database } from "@/types/database";
import type {
  ChecklistTask,
  DeveloperApprovalStatus,
  Requirement,
} from "@/types";
import {
  SupabaseDomainService,
  type SupabaseServiceDependencies,
} from "./supabase-service";
import {
  DomainInvariantError,
  type ChecklistGenerationResult,
  type ChecklistService,
  type ServiceContext,
} from "./types";

export function assertChecklistRequirementEligible(
  requirement: Pick<Requirement, "id" | "approvalStatus">,
): void {
  if (!canCreateChecklistTaskFromRequirement(requirement)) {
    throw new DomainInvariantError(
      `Requirement ${requirement.id} has approvalStatus "${requirement.approvalStatus}". Only developer-approved requirements can create checklist tasks.`,
    );
  }
}

type ProjectAccessRow = Pick<
  Database["public"]["Tables"]["projects"]["Row"],
  "id" | "owner_id" | "status"
>;
type ChecklistTaskRow =
  Database["public"]["Tables"]["checklist_tasks"]["Row"];
type RequirementMetaRow = Pick<
  Database["public"]["Tables"]["requirements"]["Row"],
  | "id"
  | "project_id"
  | "owner_id"
  | "code"
  | "title"
  | "approval_status"
  | "priority_band"
  | "weighted_importance_score"
>;

const CHECKLIST_TASK_COLUMNS =
  "id, project_id, requirement_id, owner_id, title, description, status, priority, importance_score, assignee_name, due_date, creation_mode, created_at, updated_at" as const;

function buildUnexpectedChecklistRpcError(
  operation: string,
  detail: string,
): AppError {
  return new AppError({
    code: "INTERNAL_ERROR",
    message: `${operation} returned an unexpected database payload: ${detail}`,
    status: 500,
    exposeMessage: false,
    exposeDetails: false,
  });
}

function mapChecklistTaskRow(
  row: ChecklistTaskRow,
  requirementMeta?: Pick<
    RequirementMetaRow,
    "code" | "title" | "approval_status"
  > | null,
): ChecklistTask {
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
    creationMode: row.creation_mode,
    ...(requirementMeta
      ? {
          requirementCode: requirementMeta.code,
          requirementTitle: requirementMeta.title,
          requirementApprovalStatus:
            requirementMeta.approval_status as DeveloperApprovalStatus,
        }
      : {}),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function parseGenerationRpcResult(raw: unknown): {
  eligibleApprovedCount: number;
  createdCount: number;
  skippedExistingCount: number;
  createdTaskIds: string[];
} {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    throw buildUnexpectedChecklistRpcError(
      "generate_checklist_tasks_from_approved",
      "missing JSON object payload",
    );
  }

  const record = raw as Record<string, unknown>;
  if (
    typeof record.eligibleApprovedCount !== "number" ||
    typeof record.createdCount !== "number" ||
    typeof record.skippedExistingCount !== "number"
  ) {
    throw buildUnexpectedChecklistRpcError(
      "generate_checklist_tasks_from_approved",
      "missing numeric counts",
    );
  }

  const createdTaskIds = Array.isArray(record.createdTaskIds)
    ? record.createdTaskIds.filter((id): id is string => typeof id === "string")
    : [];

  return {
    eligibleApprovedCount: record.eligibleApprovedCount,
    createdCount: record.createdCount,
    skippedExistingCount: record.skippedExistingCount,
    createdTaskIds,
  };
}

export class SupabaseChecklistService
  extends SupabaseDomainService
  implements ChecklistService
{
  constructor(dependencies?: SupabaseServiceDependencies) {
    super(dependencies);
  }

  private async verifyOwnedProject(
    ctx: ServiceContext,
    projectId: string,
  ): Promise<ProjectAccessRow> {
    const validProjectId = uuidSchema.parse(projectId);
    const { userId, supabase, requestId } = this.getAuthenticatedContext(ctx);

    const { data, error } = await supabase
      .from("projects")
      .select("id, owner_id, status")
      .eq("id", validProjectId)
      .eq("owner_id", userId)
      .maybeSingle();

    const project = this.unwrapNullableResult(
      { data: (data as ProjectAccessRow | null) ?? null, error },
      "verify checklist project ownership",
      requestId,
    );
    if (!project) {
      throw new NotFoundAppError("Project was not found.");
    }

    this.assertOwnership(project.owner_id, ctx);
    return project;
  }

  private async requireWritableProject(
    ctx: ServiceContext,
    projectId: string,
  ): Promise<ProjectAccessRow> {
    const project = await this.verifyOwnedProject(ctx, projectId);
    if (project.status === "archived") {
      throw new ConflictAppError(
        "Cannot modify checklist tasks for an archived project.",
      );
    }

    return project;
  }

  private async requireOwnedTask(
    ctx: ServiceContext,
    taskId: string,
  ): Promise<ChecklistTaskRow> {
    const validTaskId = uuidSchema.parse(taskId);
    const { userId, supabase, requestId } = this.getAuthenticatedContext(ctx);

    const { data, error } = await supabase
      .from("checklist_tasks")
      .select(CHECKLIST_TASK_COLUMNS)
      .eq("id", validTaskId)
      .eq("owner_id", userId)
      .maybeSingle();

    const task = this.unwrapNullableResult(
      { data: (data as ChecklistTaskRow | null) ?? null, error },
      "load checklist task",
      requestId,
    );
    if (!task) {
      throw new NotFoundAppError("Checklist task was not found.");
    }

    this.assertOwnership(task.owner_id, ctx);
    return task;
  }

  private async hydrateTasks(
    ctx: ServiceContext,
    projectId: string,
    rows: readonly ChecklistTaskRow[],
  ): Promise<ChecklistTask[]> {
    if (rows.length === 0) {
      return [];
    }

    const reqIds = Array.from(new Set(rows.map((row) => row.requirement_id)));
    const { userId, supabase, requestId } = this.getAuthenticatedContext(ctx);

    const { data, error } = await supabase
      .from("requirements")
      .select("id, project_id, owner_id, code, title, approval_status")
      .eq("project_id", projectId)
      .eq("owner_id", userId)
      .in("id", reqIds);

    const metaRows = this.unwrapListResult(
      {
        data:
          (data as Array<
            Pick<
              RequirementMetaRow,
              "id" | "project_id" | "owner_id" | "code" | "title" | "approval_status"
            >
          > | null) ?? null,
        error,
      },
      "hydrate checklist requirement references",
      requestId,
    );

    const metaMap = new Map<
      string,
      Pick<RequirementMetaRow, "code" | "title" | "approval_status">
    >();
    for (const meta of metaRows) {
      this.assertOwnership(meta.owner_id, ctx);
      metaMap.set(meta.id, meta);
    }

    return rows.map((row) =>
      mapChecklistTaskRow(row, metaMap.get(row.requirement_id) ?? null),
    );
  }

  /**
   * Lists all checklist tasks for an owned project ordered by descending
   * importance_score, hydrated with originating requirement metadata.
   */
  async listByProject(
    ctx: ServiceContext,
    projectId: string,
  ): Promise<ChecklistTask[]> {
    const project = await this.verifyOwnedProject(ctx, projectId);
    const { userId, supabase, requestId } = this.getAuthenticatedContext(ctx);

    const { data, error } = await supabase
      .from("checklist_tasks")
      .select(CHECKLIST_TASK_COLUMNS)
      .eq("project_id", project.id)
      .eq("owner_id", userId)
      .order("importance_score", { ascending: false })
      .order("created_at", { ascending: true })
      .order("id", { ascending: true });

    const rows = this.unwrapListResult(
      { data: (data as ChecklistTaskRow[] | null) ?? null, error },
      "list checklist tasks",
      requestId,
    );
    for (const row of rows) {
      this.assertOwnership(row.owner_id, ctx);
    }

    return this.hydrateTasks(ctx, project.id, rows);
  }

  /**
   * Creates a single manual developer-authored task linked to a verified
   * developer-approved requirement in the same owned project.
   */
  async createTask(
    ctx: ServiceContext,
    input: CreateChecklistTaskInput,
  ): Promise<ChecklistTask> {
    const parsed = createChecklistTaskInputSchema.parse(input);
    const project = await this.requireWritableProject(ctx, parsed.projectId);
    const { userId, supabase, requestId } = this.getAuthenticatedContext(ctx);

    const { data: reqData, error: reqError } = await supabase
      .from("requirements")
      .select(
        "id, project_id, owner_id, code, title, approval_status, priority_band, weighted_importance_score",
      )
      .eq("id", parsed.requirementId)
      .eq("project_id", project.id)
      .eq("owner_id", userId)
      .maybeSingle();

    const requirement = this.unwrapNullableResult(
      { data: (reqData as RequirementMetaRow | null) ?? null, error: reqError },
      "verify target requirement for checklist task",
      requestId,
    );
    if (!requirement) {
      throw new NotFoundAppError(
        "Referenced requirement was not found in this project.",
      );
    }
    this.assertOwnership(requirement.owner_id, ctx);

    assertChecklistRequirementEligible({
      id: requirement.id,
      approvalStatus: requirement.approval_status as DeveloperApprovalStatus,
    });

    const derivedScore = Number(
      (
        parsed.importanceScore ?? Number(requirement.weighted_importance_score)
      ).toFixed(2),
    );
    const derivedPriority = parsed.priority ?? requirement.priority_band;

    const { data, error } = await supabase
      .from("checklist_tasks")
      .insert({
        project_id: project.id,
        requirement_id: requirement.id,
        owner_id: userId,
        title: parsed.title,
        description: parsed.description,
        status: "todo",
        priority: derivedPriority,
        importance_score: derivedScore,
        assignee_name: parsed.assigneeName?.trim() || null,
        due_date: parsed.dueDate ?? null,
        creation_mode: "manual",
      })
      .select(CHECKLIST_TASK_COLUMNS)
      .single();

    const created = this.unwrapSingleResult(
      { data: (data as ChecklistTaskRow | null) ?? null, error },
      "create checklist task",
      requestId,
    );
    this.assertOwnership(created.owner_id, ctx);

    return mapChecklistTaskRow(created, requirement);
  }

  /**
   * Deterministically generates one checklist task per developer-approved
   * requirement via atomic generate_checklist_tasks_from_approved() RPC.
   */
  async generateFromApproved(
    ctx: ServiceContext,
    projectId: string,
  ): Promise<ChecklistGenerationResult> {
    const validProjectId = uuidSchema.parse(projectId);
    const { supabase, requestId } = this.getAuthenticatedContext(ctx);

    const { data, error } = await supabase.rpc(
      "generate_checklist_tasks_from_approved",
      { p_project_id: validProjectId },
    );

    if (error) {
      this.handleDatabaseError(
        error,
        "generate checklist tasks from approved requirements",
        requestId,
      );
    }

    const summary = parseGenerationRpcResult(data);
    const tasks = await this.listByProject(ctx, validProjectId);

    return {
      ...summary,
      tasks,
    };
  }

  /**
   * Updates editable checklist task properties (status, title, description,
   * priority, importanceScore, assigneeName, dueDate). Never alters originating
   * requirement assignment or requirement approval status.
   */
  async updateTask(
    ctx: ServiceContext,
    input: UpdateChecklistTaskInput,
  ): Promise<ChecklistTask> {
    const parsed = updateChecklistTaskInputSchema.parse(input);
    const existing = await this.requireOwnedTask(ctx, parsed.taskId);
    await this.requireWritableProject(ctx, existing.project_id);
    const { userId, supabase, requestId } = this.getAuthenticatedContext(ctx);

    const updateFields: Database["public"]["Tables"]["checklist_tasks"]["Update"] =
      {};

    if (parsed.status !== undefined) updateFields.status = parsed.status;
    if (parsed.title !== undefined) updateFields.title = parsed.title;
    if (parsed.description !== undefined) {
      updateFields.description = parsed.description;
    }
    if (parsed.priority !== undefined) updateFields.priority = parsed.priority;
    if (parsed.importanceScore !== undefined) {
      updateFields.importance_score = Number(parsed.importanceScore.toFixed(2));
    }
    if (parsed.assigneeName !== undefined) {
      updateFields.assignee_name = parsed.assigneeName?.trim() || null;
    }
    if (parsed.dueDate !== undefined) updateFields.due_date = parsed.dueDate;

    const { data, error } = await supabase
      .from("checklist_tasks")
      .update(updateFields)
      .eq("id", existing.id)
      .eq("project_id", existing.project_id)
      .eq("owner_id", userId)
      .select(CHECKLIST_TASK_COLUMNS)
      .single();

    const updated = this.unwrapSingleResult(
      { data: (data as ChecklistTaskRow | null) ?? null, error },
      "update checklist task",
      requestId,
    );
    this.assertOwnership(updated.owner_id, ctx);

    const hydrated = await this.hydrateTasks(ctx, existing.project_id, [updated]);
    return hydrated[0]!;
  }

  /**
   * Deletes an owned checklist task inside a writable (non-archived) project
   * without affecting its originating requirement.
   */
  async deleteTask(
    ctx: ServiceContext,
    taskId: string,
  ): Promise<{ deletedTaskId: string; projectId: string }> {
    const existing = await this.requireOwnedTask(ctx, taskId);
    await this.requireWritableProject(ctx, existing.project_id);
    const { userId, supabase, requestId } = this.getAuthenticatedContext(ctx);

    const { data, error } = await supabase
      .from("checklist_tasks")
      .delete()
      .eq("id", existing.id)
      .eq("project_id", existing.project_id)
      .eq("owner_id", userId)
      .select("id")
      .maybeSingle();

    const deleted = this.unwrapNullableResult(
      { data: (data as { id: string } | null) ?? null, error },
      "delete checklist task",
      requestId,
    );
    if (!deleted) {
      throw new NotFoundAppError("Checklist task was not found.");
    }

    return {
      deletedTaskId: existing.id,
      projectId: existing.project_id,
    };
  }
}

export const checklistService: ChecklistService =
  new SupabaseChecklistService();
