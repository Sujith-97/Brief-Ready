import "server-only";

import { NotFoundError } from "@/backend/errors";
import {
  checklistRepository,
  projectRepository,
  requirementRepository,
  type ChecklistRepository,
  type ChecklistTaskListFilters,
  type CreateChecklistTaskRecordInput,
  type PaginatedResult,
  type PaginationInput,
  type ProjectRepository,
  type RequirementRepository,
} from "@/backend/repositories";
import {
  canCreateChecklistTaskFromRequirement,
  isRequirementDeveloperApproved,
} from "@/lib/domain-guards";
import type {
  CreateChecklistTaskInput,
  UpdateChecklistTaskInput,
} from "@/lib/validation";
import type { ChecklistTask, Requirement } from "@/types";
import {
  DomainInvariantError,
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

export class SupabaseChecklistService implements ChecklistService {
  constructor(
    private readonly checkRepo: ChecklistRepository = checklistRepository,
    private readonly reqRepo: RequirementRepository = requirementRepository,
    private readonly projRepo: ProjectRepository = projectRepository,
  ) {}

  private async ensureProjectExists(
    ctx: ServiceContext,
    projectId: string,
  ): Promise<void> {
    const project = await this.projRepo.getById(
      { userId: ctx.userId },
      projectId,
    );
    if (!project) {
      throw new NotFoundError("Project not found.");
    }
  }

  async listByProject(
    ctx: ServiceContext,
    projectId: string,
    filters?: ChecklistTaskListFilters,
    pagination?: PaginationInput,
  ): Promise<ChecklistTask[]> {
    const page = await this.listPageByProject(
      ctx,
      projectId,
      filters,
      pagination,
    );
    return page.items;
  }

  async listPageByProject(
    ctx: ServiceContext,
    projectId: string,
    filters?: ChecklistTaskListFilters,
    pagination?: PaginationInput,
  ): Promise<PaginatedResult<ChecklistTask>> {
    await this.ensureProjectExists(ctx, projectId);
    return this.checkRepo.listByProject(
      { userId: ctx.userId },
      projectId,
      filters,
      pagination,
    );
  }

  async createTask(
    ctx: ServiceContext,
    input: CreateChecklistTaskInput,
  ): Promise<ChecklistTask> {
    const requirement = await this.reqRepo.getById(
      { userId: ctx.userId },
      input.requirementId,
    );
    if (!requirement || requirement.projectId !== input.projectId) {
      throw new NotFoundError("Target requirement not found in this project.");
    }

    assertChecklistRequirementEligible(requirement);

    return this.checkRepo.create({ userId: ctx.userId }, input.projectId, {
      requirementId: requirement.id,
      title: input.title,
      description: input.description,
      priority: input.priority ?? requirement.importance.priorityBand,
      importanceScore: requirement.importance.weightedScore,
      assigneeName: input.assigneeName ?? null,
      dueDate: input.dueDate ?? null,
    });
  }

  async generateFromApproved(
    ctx: ServiceContext,
    projectId: string,
  ): Promise<ChecklistTask[]> {
    await this.ensureProjectExists(ctx, projectId);

    const [requirements, existingTasks] = await Promise.all([
      this.reqRepo.listAllByProject({ userId: ctx.userId }, projectId),
      this.checkRepo.listAllByProject({ userId: ctx.userId }, projectId),
    ]);

    const approved = requirements.filter(isRequirementDeveloperApproved);
    if (approved.length === 0) {
      throw new DomainInvariantError(
        "At least one developer-approved requirement is required to generate checklist tasks.",
      );
    }

    const existingReqIds = new Set(existingTasks.map((t) => t.requirementId));
    const missingApproved = approved.filter(
      (req) => !existingReqIds.has(req.id),
    );

    if (missingApproved.length === 0) {
      return [];
    }

    const tasksToCreate: CreateChecklistTaskRecordInput[] = missingApproved.map(
      (req) => ({
        requirementId: req.id,
        title: `[${req.code}] Implement: ${req.title}`,
        description: req.description,
        priority: req.importance.priorityBand,
        importanceScore: req.importance.weightedScore,
      }),
    );

    return this.checkRepo.createMany(
      { userId: ctx.userId },
      projectId,
      tasksToCreate,
    );
  }

  async updateTask(
    ctx: ServiceContext,
    input: UpdateChecklistTaskInput,
  ): Promise<ChecklistTask> {
    return this.checkRepo.update({ userId: ctx.userId }, input.taskId, {
      status: input.status,
      title: input.title,
      description: input.description,
      priority: input.priority,
      assigneeName: input.assigneeName,
      dueDate: input.dueDate,
    });
  }

  async deleteTask(ctx: ServiceContext, taskId: string): Promise<void> {
    return this.checkRepo.delete({ userId: ctx.userId }, taskId);
  }
}

export const checklistService: ChecklistService =
  new SupabaseChecklistService();
