import "server-only";

import { NotFoundError } from "@/backend/errors";
import {
  clarificationRepository,
  missingInfoRepository,
  projectRepository,
  requirementRepository,
  type ClarificationListFilters,
  type ClarificationRepository,
  type MissingInfoRepository,
  type PaginatedResult,
  type PaginationInput,
  type ProjectRepository,
  type RequirementRepository,
} from "@/backend/repositories";
import type {
  CreateClarificationQuestionInput,
  ReviewClarificationResponseInput,
  SubmitClarificationResponseInput,
} from "@/lib/validation";
import type { ClarificationQuestion, ClarificationResponse } from "@/types";
import type { ClarificationService, ServiceContext } from "./types";

export class SupabaseClarificationService implements ClarificationService {
  constructor(
    private readonly clarRepo: ClarificationRepository = clarificationRepository,
    private readonly missingRepo: MissingInfoRepository = missingInfoRepository,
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
    filters?: ClarificationListFilters,
    pagination?: PaginationInput,
  ): Promise<ClarificationQuestion[]> {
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
    filters?: ClarificationListFilters,
    pagination?: PaginationInput,
  ): Promise<PaginatedResult<ClarificationQuestion>> {
    await this.ensureProjectExists(ctx, projectId);
    return this.clarRepo.listByProject(
      { userId: ctx.userId },
      projectId,
      filters,
      pagination,
    );
  }

  async createQuestion(
    ctx: ServiceContext,
    input: CreateClarificationQuestionInput,
  ): Promise<ClarificationQuestion> {
    const created = await this.clarRepo.createQuestions(
      { userId: ctx.userId },
      input.projectId,
      [
        {
          missingInfoId: input.missingInfoId ?? null,
          requirementId: input.requirementId ?? null,
          question: input.question,
          context: input.context,
          recipientRole: input.recipientRole ?? null,
          status: "sent",
        },
      ],
    );

    const question = created[0];
    if (!question) {
      throw new NotFoundError("Clarification question could not be created.");
    }

    if (input.missingInfoId) {
      const missingItem = await this.missingRepo.getById(
        { userId: ctx.userId },
        input.missingInfoId,
      );
      if (
        missingItem &&
        missingItem.status !== "resolved" &&
        missingItem.status !== "dismissed"
      ) {
        await this.missingRepo.updateStatus(
          { userId: ctx.userId },
          missingItem.id,
          "clarification_requested",
        );
      }
    }

    return question;
  }

  async submitResponse(
    ctx: ServiceContext,
    input: SubmitClarificationResponseInput,
  ): Promise<ClarificationResponse> {
    return this.clarRepo.submitResponse(
      { userId: ctx.userId },
      {
        questionId: input.questionId,
        responderName: input.responderName ?? null,
        responseText: input.responseText,
      },
    );
  }

  async reviewResponse(
    ctx: ServiceContext,
    input: ReviewClarificationResponseInput,
  ): Promise<ClarificationResponse> {
    const reviewed = await this.clarRepo.reviewResponse(
      { userId: ctx.userId },
      {
        responseId: input.responseId,
        reviewStatus: input.reviewStatus,
        reviewNotes: input.reviewNotes ?? null,
      },
    );

    const questionContext = await this.clarRepo.getQuestionContext(
      { userId: ctx.userId },
      reviewed.questionId,
    );

    if (!questionContext) {
      return reviewed.response;
    }

    if (input.reviewStatus === "approved") {
      await this.clarRepo.updateQuestionStatus(
        { userId: ctx.userId },
        questionContext.id,
        "accepted",
      );

      if (questionContext.missingInfoId) {
        const resolutionSummary =
          input.reviewNotes?.trim() ||
          `Resolved via accepted clarification response: ${reviewed.response.responseText.slice(0, 300)}`;
        await this.missingRepo.updateStatus(
          { userId: ctx.userId },
          questionContext.missingInfoId,
          "resolved",
          resolutionSummary,
        );
      }

      if (questionContext.requirementId) {
        await this.reqRepo.addEvidence(
          { userId: ctx.userId },
          questionContext.projectId,
          questionContext.requirementId,
          [
            {
              sourceType: "clarification",
              sourceLabel: `Clarification: ${questionContext.question.slice(0, 100)}`,
              excerpt: reviewed.response.responseText.slice(0, 2000),
              locationHint: reviewed.response.responderName
                ? `Responder: ${reviewed.response.responderName}`
                : null,
              confidenceNote:
                input.reviewNotes ??
                "Accepted by developer clarification review (requirement approval remains explicit).",
            },
          ],
        );
      }
    } else if (input.reviewStatus === "rejected") {
      await this.clarRepo.updateQuestionStatus(
        { userId: ctx.userId },
        questionContext.id,
        "rejected",
      );
    } else {
      await this.clarRepo.updateQuestionStatus(
        { userId: ctx.userId },
        questionContext.id,
        "sent",
      );
    }

    return reviewed.response;
  }
}

export const clarificationService: ClarificationService =
  new SupabaseClarificationService();
