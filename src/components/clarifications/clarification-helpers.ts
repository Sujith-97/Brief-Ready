import type {
  ClarificationQuestion,
  ClarificationStatus,
  MissingInformation,
  MissingInfoStatus,
  Requirement,
} from "@/types";

export interface ClarificationSummary {
  totalQuestions: number;
  draftCount: number;
  sentCount: number;
  answeredPendingReviewCount: number;
  acceptedCount: number;
  rejectedCount: number;
  totalMissingInfo: number;
  openMissingInfoCount: number;
  clarificationRequestedCount: number;
  resolvedMissingInfoCount: number;
  dismissedMissingInfoCount: number;
}

export interface GroupedClarifications {
  answeredPendingReview: ClarificationQuestion[];
  draft: ClarificationQuestion[];
  sent: ClarificationQuestion[];
  accepted: ClarificationQuestion[];
  rejected: ClarificationQuestion[];
}

export type QuestionEditValidationResult =
  | {
      ok: true;
      question: string;
      context: string;
      recipientRole: string | null;
      associatedRequirementIds: string[];
      hasChanges: boolean;
    }
  | {
      ok: false;
      message: string;
    };

export function groupClarificationsByStatus(
  questions: readonly ClarificationQuestion[],
): GroupedClarifications {
  const groups: GroupedClarifications = {
    answeredPendingReview: [],
    draft: [],
    sent: [],
    accepted: [],
    rejected: [],
  };

  for (const question of questions) {
    switch (question.status) {
      case "answered_pending_review":
        groups.answeredPendingReview.push(question);
        break;
      case "draft":
        groups.draft.push(question);
        break;
      case "sent":
        groups.sent.push(question);
        break;
      case "accepted":
        groups.accepted.push(question);
        break;
      case "rejected":
        groups.rejected.push(question);
        break;
    }
  }

  return groups;
}

export function buildClarificationSummary(
  questions: readonly ClarificationQuestion[],
  missingInformation: readonly MissingInformation[],
): ClarificationSummary {
  const grouped = groupClarificationsByStatus(questions);

  const countMissingByStatus = (status: MissingInfoStatus) =>
    missingInformation.filter((item) => item.status === status).length;

  return {
    totalQuestions: questions.length,
    draftCount: grouped.draft.length,
    sentCount: grouped.sent.length,
    answeredPendingReviewCount: grouped.answeredPendingReview.length,
    acceptedCount: grouped.accepted.length,
    rejectedCount: grouped.rejected.length,
    totalMissingInfo: missingInformation.length,
    openMissingInfoCount: countMissingByStatus("open"),
    clarificationRequestedCount: countMissingByStatus("clarification_requested"),
    resolvedMissingInfoCount: countMissingByStatus("resolved"),
    dismissedMissingInfoCount: countMissingByStatus("dismissed"),
  };
}

export function upsertClarificationQuestion(
  existing: readonly ClarificationQuestion[],
  updated: ClarificationQuestion,
): ClarificationQuestion[] {
  const index = existing.findIndex((item) => item.id === updated.id);
  if (index === -1) {
    return [...existing, updated];
  }

  return existing.map((item) => (item.id === updated.id ? updated : item));
}

export function upsertMissingInformationItem(
  existing: readonly MissingInformation[],
  updated: MissingInformation,
): MissingInformation[] {
  const index = existing.findIndex((item) => item.id === updated.id);
  if (index === -1) {
    return [...existing, updated];
  }

  return existing.map((item) => (item.id === updated.id ? updated : item));
}

/**
 * Clarification evidence may only be attached to active (non-rejected,
 * non-superseded) requirements explicitly chosen by the developer.
 */
export function resolveEligibleEvidenceTargetRequirements(
  requirements: readonly Requirement[],
): Requirement[] {
  return requirements.filter(
    (req) =>
      req.approvalStatus !== "rejected" && req.approvalStatus !== "superseded",
  );
}

export function toggleEvidenceTargetSelection(
  currentSelection: readonly string[],
  requirementId: string,
): string[] {
  if (currentSelection.includes(requirementId)) {
    return currentSelection.filter((id) => id !== requirementId);
  }
  return [...currentSelection, requirementId];
}

export function canEditOrSendClarificationQuestion(
  status: ClarificationStatus,
): boolean {
  return status === "draft" || status === "sent";
}

export function canRecordClarificationResponse(
  status: ClarificationStatus,
): boolean {
  return (
    status === "draft" ||
    status === "sent" ||
    status === "answered_pending_review"
  );
}

export function validateClarificationQuestionEditDraft(input: {
  question: string;
  context: string;
  recipientRole: string;
  associatedRequirementIds: readonly string[];
  current: Pick<
    ClarificationQuestion,
    "question" | "context" | "recipientRole" | "associatedRequirementIds"
  >;
}): QuestionEditValidationResult {
  const trimmedQuestion = input.question.trim();
  const trimmedContext = input.context.trim();
  const normalizedRole = input.recipientRole.trim() || null;
  const uniqueAssociations = Array.from(new Set(input.associatedRequirementIds));

  if (!trimmedQuestion) {
    return { ok: false, message: "Clarification question wording cannot be empty." };
  }
  if (trimmedQuestion.length > 1000) {
    return {
      ok: false,
      message: "Clarification question must be 1000 characters or fewer.",
    };
  }
  if (trimmedContext.length > 2000) {
    return {
      ok: false,
      message: "Clarification context must be 2000 characters or fewer.",
    };
  }
  if (normalizedRole && normalizedRole.length > 120) {
    return {
      ok: false,
      message: "Recipient role must be 120 characters or fewer.",
    };
  }

  const currentAssociations = Array.from(
    new Set(input.current.associatedRequirementIds ?? []),
  );
  const associationsChanged =
    uniqueAssociations.length !== currentAssociations.length ||
    uniqueAssociations.some((id) => !currentAssociations.includes(id));

  const hasChanges =
    trimmedQuestion !== input.current.question.trim() ||
    trimmedContext !== (input.current.context ?? "").trim() ||
    normalizedRole !== (input.current.recipientRole?.trim() || null) ||
    associationsChanged;

  return {
    ok: true,
    question: trimmedQuestion,
    context: trimmedContext,
    recipientRole: normalizedRole,
    associatedRequirementIds: uniqueAssociations,
    hasChanges,
  };
}

export function buildClarificationComposerDefaults(
  missingInfo?: MissingInformation | null,
): {
  missingInfoId: string | null;
  question: string;
  context: string;
  recipientRole: string;
  associatedRequirementIds: string[];
} {
  if (!missingInfo) {
    return {
      missingInfoId: null,
      question: "",
      context: "",
      recipientRole: "",
      associatedRequirementIds: [],
    };
  }

  const suggested = missingInfo.suggestedQuestion?.trim();
  const fallbackQuestion = `Please clarify: ${missingInfo.title}`;
  const contextParts = [
    missingInfo.description.trim(),
    missingInfo.impactSummary.trim()
      ? `Why needed: ${missingInfo.impactSummary.trim()}`
      : "",
  ].filter(Boolean);

  return {
    missingInfoId: missingInfo.id,
    question: suggested || fallbackQuestion,
    context: contextParts.join(" — ").slice(0, 2000),
    recipientRole: "Client / Product Owner",
    associatedRequirementIds: Array.from(
      new Set(missingInfo.relatedRequirementIds ?? []),
    ),
  };
}
