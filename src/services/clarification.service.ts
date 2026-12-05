import "server-only";

import type {
  CreateClarificationQuestionInput,
  ReviewClarificationResponseInput,
  SubmitClarificationResponseInput,
} from "@/lib/validation";
import type { ClarificationQuestion, ClarificationResponse } from "@/types";
import {
  NotImplementedServiceError,
  type ClarificationService,
  type ServiceContext,
} from "./types";

export class SupabaseClarificationService implements ClarificationService {
  async listByProject(
    ctx: ServiceContext,
    projectId: string,
  ): Promise<ClarificationQuestion[]> {
    void ctx;
    void projectId;
    throw new NotImplementedServiceError(
      "Clarification listing",
      "clarifications",
      "Query public.clarification_questions and public.clarification_responses.",
    );
  }

  async createQuestion(
    ctx: ServiceContext,
    input: CreateClarificationQuestionInput,
  ): Promise<ClarificationQuestion> {
    void ctx;
    void input;
    throw new NotImplementedServiceError(
      "Clarification question creation",
      "clarifications",
      "Insert clarification question linked to project and optional missing_info_id.",
    );
  }

  async submitResponse(
    ctx: ServiceContext,
    input: SubmitClarificationResponseInput,
  ): Promise<ClarificationResponse> {
    void ctx;
    void input;
    throw new NotImplementedServiceError(
      "Clarification response submission",
      "clarifications",
      "Insert clarification_responses row with review_status = 'pending_review'.",
    );
  }

  async reviewResponse(
    ctx: ServiceContext,
    input: ReviewClarificationResponseInput,
  ): Promise<ClarificationResponse> {
    void ctx;
    void input;
    throw new NotImplementedServiceError(
      "Clarification developer review",
      "clarifications",
      "Persist developer reviewStatus, reviewedBy, and reviewNotes before updating requirement/missing-info status.",
    );
  }
}

export const clarificationService: ClarificationService =
  new SupabaseClarificationService();
