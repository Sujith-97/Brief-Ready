import "server-only";

import { NotFoundError } from "@/backend/errors";
import {
  missingInfoRepository,
  projectRepository,
  requirementRepository,
  type MissingInfoListFilters,
  type MissingInfoRepository,
  type PaginatedResult,
  type PaginationInput,
  type ProjectRepository,
  type RequirementListFilters,
  type RequirementRepository,
  type UpdateRequirementDetailsInput,
} from "@/backend/repositories";
import {
  buildImportanceAssessment,
  calculateImportanceScore,
} from "@/lib/scoring/importance";
import type {
  AddRequirementEvidenceActionInput,
  RequirementApprovalActionInput,
  UpdateMissingInfoStatusActionInput,
  UpdateRequirementDetailsActionInput,
} from "@/lib/validation";
import type {
  AiExtractedRequirement,
  MissingInformation,
  MissingInfoStatus,
  Requirement,
  SourceEvidence,
} from "@/types";
import {
  DomainInvariantError,
  type RequirementService,
  type ServiceContext,
} from "./types";

const ALLOWED_MISSING_INFO_TRANSITIONS: Record<
  MissingInfoStatus,
  readonly MissingInfoStatus[]
> = {
  open: ["open", "resolved", "dismissed"],
  clarification_requested: ["open", "resolved", "dismissed"],
  resolved: ["resolved", "open"],
  dismissed: ["dismissed", "open"],
};

/**
 * Shared helper that converts AI extraction candidates into application-layer Requirement
 * records while enforcing two core invariants:
 * 1) AI "confirmed" never bypasses developer approval (always starts "pending").
 * 2) Weighted importance score is calculated in the application layer.
 */
export function mapAiRequirementToDraft(
  projectId: string,
  code: string,
  candidate: AiExtractedRequirement,
): Omit<Requirement, "id" | "createdAt" | "updatedAt"> {
  return {
    projectId,
    code,
    title: candidate.title,
    description: candidate.description,
    category: candidate.category,
    classification: candidate.classification,
    approvalStatus: "pending",
    importance: buildImportanceAssessment(
      candidate.importanceFactors,
      candidate.ambiguityNotes,
    ),
    evidence: candidate.evidence.map((item, idx) => ({
      id: `${code}-ev-${idx + 1}`,
      ...item,
    })),
    clarificationIds: [],
    reviewerNotes: null,
    approvedBy: null,
    approvedAt: null,
  };
}

export class SupabaseRequirementService implements RequirementService {
  constructor(
    private readonly reqRepo: RequirementRepository = requirementRepository,
    private readonly missingRepo: MissingInfoRepository = missingInfoRepository,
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
    filters?: RequirementListFilters,
    pagination?: PaginationInput,
  ): Promise<Requirement[]> {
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
    filters?: RequirementListFilters,
    pagination?: PaginationInput,
  ): Promise<PaginatedResult<Requirement>> {
    await this.ensureProjectExists(ctx, projectId);
    return this.reqRepo.listByProject(
      { userId: ctx.userId },
      projectId,
      filters,
      pagination,
    );
  }

  async listMissingInfoByProject(
    ctx: ServiceContext,
    projectId: string,
    filters?: MissingInfoListFilters,
    pagination?: PaginationInput,
  ): Promise<MissingInformation[]> {
    const page = await this.listMissingInfoPageByProject(
      ctx,
      projectId,
      filters,
      pagination,
    );
    return page.items;
  }

  async listMissingInfoPageByProject(
    ctx: ServiceContext,
    projectId: string,
    filters?: MissingInfoListFilters,
    pagination?: PaginationInput,
  ): Promise<PaginatedResult<MissingInformation>> {
    await this.ensureProjectExists(ctx, projectId);
    return this.missingRepo.listByProject(
      { userId: ctx.userId },
      projectId,
      filters,
      pagination,
    );
  }

  async updateApprovalStatus(
    ctx: ServiceContext,
    input: RequirementApprovalActionInput,
  ): Promise<Requirement> {
    const isApproved = input.approvalStatus === "approved";

    return this.reqRepo.updateApproval(
      { userId: ctx.userId },
      input.requirementId,
      {
        approvalStatus: input.approvalStatus,
        reviewerNotes: input.reviewerNotes ?? null,
        approvedBy: isApproved ? ctx.userId : null,
        approvedAt: isApproved ? new Date().toISOString() : null,
      },
    );
  }

  async updateDetails(
    ctx: ServiceContext,
    input: UpdateRequirementDetailsActionInput,
  ): Promise<Requirement> {
    const existing = await this.reqRepo.getById(
      { userId: ctx.userId },
      input.requirementId,
    );
    if (!existing) {
      throw new NotFoundError("Requirement not found.");
    }

    const patch: UpdateRequirementDetailsInput = {};
    if (input.title !== undefined && input.title !== existing.title) {
      patch.title = input.title;
    }
    if (
      input.description !== undefined &&
      input.description !== existing.description
    ) {
      patch.description = input.description;
    }
    if (input.category !== undefined && input.category !== existing.category) {
      patch.category = input.category;
    }
    if (
      input.classification !== undefined &&
      input.classification !== existing.classification
    ) {
      patch.classification = input.classification;
    }
    if (input.importanceRationale !== undefined) {
      patch.importanceRationale = input.importanceRationale;
    }

    if (input.importanceFactors) {
      patch.scopeImpact = input.importanceFactors.scopeImpact;
      patch.timeCostImpact = input.importanceFactors.timeCostImpact;
      patch.dependencyImpact = input.importanceFactors.dependencyImpact;
      patch.urgency = input.importanceFactors.urgency;
      patch.weightedImportanceScore = calculateImportanceScore(
        input.importanceFactors,
      );
    }

    return this.reqRepo.updateDetails(
      { userId: ctx.userId },
      input.requirementId,
      patch,
    );
  }

  async addEvidence(
    ctx: ServiceContext,
    input: AddRequirementEvidenceActionInput,
  ): Promise<SourceEvidence[]> {
    return this.reqRepo.addEvidence(
      { userId: ctx.userId },
      input.projectId,
      input.requirementId,
      input.evidence,
    );
  }

  async updateMissingInfoStatus(
    ctx: ServiceContext,
    input: UpdateMissingInfoStatusActionInput,
  ): Promise<MissingInformation> {
    const existing = await this.missingRepo.getById(
      { userId: ctx.userId },
      input.missingInfoId,
    );
    if (!existing) {
      throw new NotFoundError("Missing information item not found.");
    }

    await this.ensureProjectExists(ctx, existing.projectId);

    const allowedTargets = ALLOWED_MISSING_INFO_TRANSITIONS[existing.status];
    if (!allowedTargets.includes(input.status)) {
      throw new DomainInvariantError(
        `Cannot transition missing information from "${existing.status}" to "${input.status}". Reopen to "open" first if re-evaluating.`,
      );
    }

    const trimmedNote = input.resolutionNote?.trim() || null;
    if (input.status === "resolved" && !trimmedNote) {
      throw new DomainInvariantError(
        "Resolving a missing-information item manually requires a resolutionNote explaining the decision or evidence.",
      );
    }

    return this.missingRepo.updateStatus(
      { userId: ctx.userId },
      existing.id,
      input.status,
      trimmedNote,
    );
  }
}

export const requirementService: RequirementService =
  new SupabaseRequirementService();
