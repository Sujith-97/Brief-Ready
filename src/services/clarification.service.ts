import "server-only";

import {
  canAttachClarificationEvidence,
  resolveClarificationEvidenceTargets,
} from "@/lib/domain-guards";
import {
  clarificationSourceEvidenceSchema,
  type CreateClarificationQuestionInput,
  type ReviewClarificationResponseInput,
  type SubmitClarificationResponseInput,
} from "@/lib/validation";
import type {
  ClarificationQuestion,
  ClarificationResponse,
  SourceEvidence,
} from "@/types";
import {
  SupabaseDomainService,
  type SupabaseServiceDependencies,
} from "./supabase-service";
import {
  DomainInvariantError,
  NotImplementedServiceError,
  type ClarificationService,
  type ServiceContext,
} from "./types";

/**
 * Enforces that only an explicitly developer-approved clarification response can
 * become requirement source evidence.
 */
export function assertClarificationResponseApprovedForEvidence(
  response: Pick<ClarificationResponse, "id" | "reviewStatus">,
): void {
  if (!canAttachClarificationEvidence(response)) {
    throw new DomainInvariantError(
      `Clarification response ${response.id} has reviewStatus "${response.reviewStatus}". Only developer-approved clarification responses can become requirement evidence.`,
    );
  }
}

export interface BuildClarificationEvidenceDraftInput {
  response: Pick<
    ClarificationResponse,
    "id" | "questionId" | "responderName" | "responseText" | "reviewStatus"
  >;
  evidenceTargetRequirementIds: readonly string[];
  sourceLabel?: string;
  confidenceNote?: string | null;
  generateEvidenceId?: () => string;
}

/**
 * Builds strict clarification-response evidence and returns ONLY the explicitly
 * developer-selected target requirement IDs. Never reads question associations
 * and never alters Requirement.approvalStatus.
 */
export function buildClarificationEvidenceDraft(
  input: BuildClarificationEvidenceDraftInput,
): { targetRequirementIds: string[]; evidence: SourceEvidence } {
  assertClarificationResponseApprovedForEvidence(input.response);

  const targetRequirementIds = resolveClarificationEvidenceTargets({
    reviewStatus: input.response.reviewStatus,
    evidenceTargetRequirementIds: input.evidenceTargetRequirementIds,
  });

  if (targetRequirementIds.length === 0) {
    throw new DomainInvariantError(
      `Clarification response ${input.response.id} has no explicitly selected target requirements for evidence attachment.`,
    );
  }

  const trimmedExcerpt = input.response.responseText.trim();
  if (!trimmedExcerpt) {
    throw new DomainInvariantError(
      `Clarification response ${input.response.id} cannot become evidence without non-empty response text.`,
    );
  }

  const fallbackLabel = input.response.responderName?.trim()
    ? `Clarification from ${input.response.responderName.trim()}`
    : "Developer-Approved Clarification Response";

  const evidenceDraft: SourceEvidence = {
    id: input.generateEvidenceId?.() ?? crypto.randomUUID(),
    sourceType: "clarification",
    sourceLabel: (input.sourceLabel?.trim() || fallbackLabel).slice(0, 160),
    excerpt: trimmedExcerpt.slice(0, 2000),
    locationHint: null,
    confidenceNote:
      input.confidenceNote ?? "Developer-approved stakeholder clarification response",
    clarificationResponseId: input.response.id,
    analysisRunId: null,
    analysisRunSourceId: null,
    sourceTempKey: null,
    projectSourceId: null,
  };

  return {
    targetRequirementIds,
    evidence: clarificationSourceEvidenceSchema.parse(evidenceDraft),
  };
}

export class SupabaseClarificationService
  extends SupabaseDomainService
  implements ClarificationService
{
  constructor(dependencies?: SupabaseServiceDependencies) {
    super(dependencies);
  }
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
