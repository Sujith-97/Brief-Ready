import type {
  AnalysisRunStatus,
  ClarificationResponse,
  ClarificationReviewStatus,
  Requirement,
} from "@/types";

/**
 * Valid transitions for Milestone 1.2 leased synchronous analysis_runs.
 */
export function isValidAnalysisRunTransition(
  fromStatus: AnalysisRunStatus,
  toStatus: AnalysisRunStatus,
): boolean {
  switch (fromStatus) {
    case "running":
      return (
        toStatus === "running" ||
        toStatus === "completed" ||
        toStatus === "failed"
      );
    case "failed":
      return toStatus === "running";
    case "completed":
      return false;
  }
}

/**
 * Business rule:
 * AI "confirmed" classification indicates clarity in source inputs, NOT human sign-off.
 * Only developer-approved requirements may be converted into checklist tasks or finalized brief items.
 */
export function isRequirementDeveloperApproved(
  requirement: Pick<Requirement, "approvalStatus">,
): boolean {
  return requirement.approvalStatus === "approved";
}

export function isRequirementSuperseded(
  requirement: Pick<Requirement, "approvalStatus">,
): boolean {
  return requirement.approvalStatus === "superseded";
}

export function isRequirementExcludedFromReadiness(
  requirement: Pick<Requirement, "approvalStatus">,
): boolean {
  return (
    requirement.approvalStatus === "rejected" ||
    requirement.approvalStatus === "superseded"
  );
}

export function canDeveloperReviewRequirement(
  requirement: Pick<Requirement, "approvalStatus">,
): boolean {
  return !isRequirementSuperseded(requirement);
}

export function canCreateChecklistTaskFromRequirement(
  requirement: Pick<Requirement, "approvalStatus">,
): boolean {
  return isRequirementDeveloperApproved(requirement);
}

/**
 * Only requirements explicitly approved by a developer belong to active
 * approved project scope. Unclear/pending/needs_revision/rejected/superseded
 * requirements are always excluded.
 */
export function isRequirementIncludedInApprovedScope(
  requirement: Pick<Requirement, "approvalStatus">,
): boolean {
  return isRequirementDeveloperApproved(requirement);
}

export function getApprovedScopeRequirements<
  T extends Pick<Requirement, "approvalStatus">,
>(requirements: readonly T[]): T[] {
  return requirements.filter((requirement) =>
    isRequirementIncludedInApprovedScope(requirement),
  );
}

/**
 * Business rule:
 * Incoming clarification responses remain unapplied until explicitly reviewed by a developer.
 */
export function requiresDeveloperClarificationReview(
  response: Pick<ClarificationResponse, "reviewStatus">,
): boolean {
  return (
    response.reviewStatus === "pending_review" ||
    response.reviewStatus === "needs_followup"
  );
}

/**
 * Clarification answers only become "clarification" source evidence for explicitly
 * selected requirements after a developer approves the response, and never auto-approve them.
 */
export function canAttachClarificationEvidence(
  response: Pick<ClarificationResponse, "reviewStatus">,
): boolean {
  return response.reviewStatus === "approved";
}

/**
 * Returns ONLY the deduplicated requirement IDs explicitly selected by the developer
 * when approving a clarification response. Question-level associations (`requirementId`
 * and `associatedRequirementIds`) never trigger automatic evidence attachment or approval.
 */
export function resolveClarificationEvidenceTargets(input: {
  reviewStatus: ClarificationReviewStatus;
  evidenceTargetRequirementIds?: readonly string[];
}): string[] {
  if (input.reviewStatus !== "approved") {
    return [];
  }

  return Array.from(new Set(input.evidenceTargetRequirementIds ?? []));
}
