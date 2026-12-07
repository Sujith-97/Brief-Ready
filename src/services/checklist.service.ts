import "server-only";

import { canCreateChecklistTaskFromRequirement } from "@/lib/domain-guards";
import type {
  CreateChecklistTaskInput,
  UpdateChecklistTaskInput,
} from "@/lib/validation";
import type { ChecklistTask, Requirement } from "@/types";
import {
  SupabaseDomainService,
  type SupabaseServiceDependencies,
} from "./supabase-service";
import {
  DomainInvariantError,
  NotImplementedServiceError,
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

export class SupabaseChecklistService
  extends SupabaseDomainService
  implements ChecklistService
{
  constructor(dependencies?: SupabaseServiceDependencies) {
    super(dependencies);
  }
  async listByProject(
    ctx: ServiceContext,
    projectId: string,
  ): Promise<ChecklistTask[]> {
    void ctx;
    void projectId;
    throw new NotImplementedServiceError(
      "Checklist task listing",
      "checklist",
      "Query public.checklist_tasks ordered by importance_score DESC.",
    );
  }

  async createTask(
    ctx: ServiceContext,
    input: CreateChecklistTaskInput,
  ): Promise<ChecklistTask> {
    void ctx;
    void input;
    throw new NotImplementedServiceError(
      "Checklist task creation",
      "checklist",
      "Load target requirement, call assertChecklistRequirementEligible, and persist task.",
    );
  }

  async updateTask(
    ctx: ServiceContext,
    input: UpdateChecklistTaskInput,
  ): Promise<ChecklistTask> {
    void ctx;
    void input;
    throw new NotImplementedServiceError(
      "Checklist task update",
      "checklist",
      "Update status/assignee/priority on public.checklist_tasks after ownership check.",
    );
  }
}

export const checklistService: ChecklistService =
  new SupabaseChecklistService();
