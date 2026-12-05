import type { ClarificationResponse, Requirement } from "@/types";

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

export function canCreateChecklistTaskFromRequirement(
  requirement: Pick<Requirement, "approvalStatus">,
): boolean {
  return isRequirementDeveloperApproved(requirement);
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
