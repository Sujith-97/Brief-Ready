import type {
  BriefFreshnessInfo,
  ClarificationReviewStatus,
  DeveloperApprovalStatus,
  MissingInfoStatus,
} from "@/types";

export interface BriefFreshnessSnapshotInput {
  generatedAt: string;
  approvedRequirementIds: readonly string[];
  unresolvedMissingInfoIds: readonly string[];
}

export interface ComputeBriefFreshnessInput {
  brief: BriefFreshnessSnapshotInput;
  requirements: ReadonlyArray<{
    id: string;
    approvalStatus: DeveloperApprovalStatus;
  }>;
  missingInformation: ReadonlyArray<{
    id: string;
    status: MissingInfoStatus;
  }>;
  clarificationResponses: ReadonlyArray<{
    reviewStatus: ClarificationReviewStatus;
    reviewedAt: string | null;
  }>;
}

function setsDiffer(a: readonly string[], b: readonly string[]): boolean {
  const setA = new Set(a);
  const setB = new Set(b);
  if (setA.size !== setB.size) return true;
  for (const item of setA) {
    if (!setB.has(item)) return true;
  }
  return false;
}

/**
 * Deterministically determines whether persisted approved scope, unresolved
 * missing decisions, or accepted clarifications changed after `brief.generatedAt`.
 */
export function computeBriefFreshness(
  input: ComputeBriefFreshnessInput,
): BriefFreshnessInfo {
  const { brief, requirements, missingInformation, clarificationResponses } =
    input;

  const currentApprovedIds = requirements
    .filter((requirement) => requirement.approvalStatus === "approved")
    .map((requirement) => requirement.id);

  const snapshotApprovedSet = new Set(brief.approvedRequirementIds);
  const currentApprovedSet = new Set(currentApprovedIds);

  const newlyApprovedCount = currentApprovedIds.filter(
    (id) => !snapshotApprovedSet.has(id),
  ).length;
  const removedFromApprovedCount = brief.approvedRequirementIds.filter(
    (id) => !currentApprovedSet.has(id),
  ).length;

  const briefGeneratedMs = Date.parse(brief.generatedAt);
  const acceptedClarificationsAfterBriefCount = clarificationResponses.filter(
    (response) => {
      if (response.reviewStatus !== "approved" || !response.reviewedAt) {
        return false;
      }
      const reviewedMs = Date.parse(response.reviewedAt);
      if (Number.isFinite(reviewedMs) && Number.isFinite(briefGeneratedMs)) {
        return reviewedMs > briefGeneratedMs;
      }
      return response.reviewedAt > brief.generatedAt;
    },
  ).length;

  const currentUnresolvedIds = missingInformation
    .filter(
      (item) =>
        item.status === "open" || item.status === "clarification_requested",
    )
    .map((item) => item.id);

  const unresolvedMissingInfoChanged = setsDiffer(
    currentUnresolvedIds,
    brief.unresolvedMissingInfoIds,
  );

  return {
    hasUpdatesSinceGenerated:
      newlyApprovedCount > 0 ||
      removedFromApprovedCount > 0 ||
      acceptedClarificationsAfterBriefCount > 0 ||
      unresolvedMissingInfoChanged,
    newlyApprovedCount,
    removedFromApprovedCount,
    acceptedClarificationsAfterBriefCount,
    unresolvedMissingInfoChanged,
  };
}
