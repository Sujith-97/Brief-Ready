import "server-only";

import { NotFoundError } from "@/backend/errors";
import {
  checklistRepository,
  clarificationRepository,
  missingInfoRepository,
  projectRepository,
  readinessRepository,
  requirementRepository,
  type ChecklistRepository,
  type ClarificationRepository,
  type MissingInfoRepository,
  type PaginatedResult,
  type PaginationInput,
  type ProjectRepository,
  type ReadinessRepository,
  type ReadinessSnapshotRecord,
  type RequirementRepository,
} from "@/backend/repositories";
import { evaluateStarterReadiness } from "@/lib/scoring/readiness";
import type { ReadinessAssessment, ReadinessMetrics } from "@/types";
import type { ReadinessService, ServiceContext } from "./types";

export class SupabaseReadinessService implements ReadinessService {
  constructor(
    private readonly readinessRepo: ReadinessRepository = readinessRepository,
    private readonly projRepo: ProjectRepository = projectRepository,
    private readonly reqRepo: RequirementRepository = requirementRepository,
    private readonly missingRepo: MissingInfoRepository = missingInfoRepository,
    private readonly clarRepo: ClarificationRepository = clarificationRepository,
    private readonly checkRepo: ChecklistRepository = checklistRepository,
  ) {}

  private async computeAssessment(
    ctx: ServiceContext,
    projectId: string,
  ): Promise<ReadinessAssessment> {
    const project = await this.projRepo.getById(
      { userId: ctx.userId },
      projectId,
    );
    if (!project) {
      throw new NotFoundError("Project not found.");
    }

    const [
      requirements,
      missingInfo,
      pendingClarificationReviewCount,
      tasks,
    ] = await Promise.all([
      this.reqRepo.listAllByProject({ userId: ctx.userId }, projectId),
      this.missingRepo.listAllByProject({ userId: ctx.userId }, projectId),
      this.clarRepo.countPendingReviewByProject(
        { userId: ctx.userId },
        projectId,
      ),
      this.checkRepo.listAllByProject({ userId: ctx.userId }, projectId),
    ]);

    const metrics: ReadinessMetrics = {
      totalRequirements: requirements.length,
      confirmedRequirements: requirements.filter(
        (r) => r.classification === "confirmed",
      ).length,
      unclearRequirements: requirements.filter(
        (r) => r.classification === "unclear",
      ).length,
      approvedRequirements: requirements.filter(
        (r) => r.approvalStatus === "approved",
      ).length,
      openMissingInfoCount: missingInfo.filter(
        (m) => m.status === "open" || m.status === "clarification_requested",
      ).length,
      pendingClarificationReviewCount,
      checklistTaskCount: tasks.length,
    };

    return evaluateStarterReadiness({
      projectId,
      metrics,
    });
  }

  async evaluateReadOnly(
    ctx: ServiceContext,
    projectId: string,
  ): Promise<ReadinessAssessment> {
    return this.computeAssessment(ctx, projectId);
  }

  async assessProject(
    ctx: ServiceContext,
    projectId: string,
  ): Promise<ReadinessAssessment> {
    const assessment = await this.computeAssessment(ctx, projectId);

    await Promise.all([
      this.readinessRepo.createSnapshot({ userId: ctx.userId }, assessment),
      this.projRepo.update({ userId: ctx.userId }, projectId, {
        readinessScore: assessment.score,
      }),
    ]);

    return assessment;
  }

  async listHistory(
    ctx: ServiceContext,
    projectId: string,
    pagination?: PaginationInput,
  ): Promise<PaginatedResult<ReadinessSnapshotRecord>> {
    const project = await this.projRepo.getById(
      { userId: ctx.userId },
      projectId,
    );
    if (!project) {
      throw new NotFoundError("Project not found.");
    }

    return this.readinessRepo.listByProject(
      { userId: ctx.userId },
      projectId,
      pagination,
    );
  }
}

export const readinessService: ReadinessService =
  new SupabaseReadinessService();
