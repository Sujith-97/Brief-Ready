import {
  getApprovedScopeRequirements,
  isRequirementExcludedFromReadiness,
} from "@/lib/domain-guards";
import type { DeveloperApprovalStatus, Requirement } from "@/types";

export interface RequirementReviewSummary {
  total: number;
  activeTotal: number;
  pending: number;
  approved: number;
  needsRevision: number;
  rejected: number;
  superseded: number;
  confirmedCount: number;
  unclearCount: number;
  approvedScopeIds: string[];
}

export interface GroupedRequirements {
  pending: Requirement[];
  needsRevision: Requirement[];
  approved: Requirement[];
  rejected: Requirement[];
  superseded: Requirement[];
}

export type RequirementEditDraftValidation =
  | {
      ok: true;
      title: string;
      description: string;
      hasChanges: boolean;
    }
  | {
      ok: false;
      message: string;
    };

export function upsertReviewedRequirement(
  existing: readonly Requirement[],
  updated: Requirement,
): Requirement[] {
  const index = existing.findIndex((item) => item.id === updated.id);
  if (index === -1) {
    return [updated, ...existing];
  }

  return existing.map((item) => (item.id === updated.id ? updated : item));
}

export function groupRequirementsByReviewStatus(
  requirements: readonly Requirement[],
): GroupedRequirements {
  const groups: GroupedRequirements = {
    pending: [],
    needsRevision: [],
    approved: [],
    rejected: [],
    superseded: [],
  };

  for (const req of requirements) {
    switch (req.approvalStatus) {
      case "pending":
        groups.pending.push(req);
        break;
      case "needs_revision":
        groups.needsRevision.push(req);
        break;
      case "approved":
        groups.approved.push(req);
        break;
      case "rejected":
        groups.rejected.push(req);
        break;
      case "superseded":
        groups.superseded.push(req);
        break;
    }
  }

  return groups;
}

export function buildRequirementReviewSummary(
  requirements: readonly Requirement[],
): RequirementReviewSummary {
  const groups = groupRequirementsByReviewStatus(requirements);
  const approvedScope = getApprovedScopeRequirements(requirements);
  const activeRequirements = requirements.filter(
    (req) => !isRequirementExcludedFromReadiness(req) || req.approvalStatus === "rejected",
  );

  return {
    total: requirements.length,
    activeTotal: requirements.length - groups.superseded.length,
    pending: groups.pending.length,
    approved: groups.approved.length,
    needsRevision: groups.needsRevision.length,
    rejected: groups.rejected.length,
    superseded: groups.superseded.length,
    confirmedCount: activeRequirements.filter(
      (req) => req.approvalStatus !== "rejected" && req.classification === "confirmed",
    ).length,
    unclearCount: activeRequirements.filter(
      (req) => req.approvalStatus !== "rejected" && req.classification === "unclear",
    ).length,
    approvedScopeIds: approvedScope.map((req) => req.id),
  };
}

export function validateRequirementEditDraft(
  original: Pick<Requirement, "title" | "description">,
  draft: { title: string; description: string },
): RequirementEditDraftValidation {
  const trimmedTitle = draft.title.trim();
  const trimmedDescription = draft.description.trim();

  if (!trimmedTitle) {
    return {
      ok: false,
      message: "Requirement title cannot be empty.",
    };
  }

  if (trimmedTitle.length > 200) {
    return {
      ok: false,
      message: "Requirement title must be 200 characters or fewer.",
    };
  }

  if (!trimmedDescription) {
    return {
      ok: false,
      message: "Requirement description cannot be empty.",
    };
  }

  if (trimmedDescription.length > 4000) {
    return {
      ok: false,
      message: "Requirement description must be 4000 characters or fewer.",
    };
  }

  const hasChanges =
    trimmedTitle !== original.title ||
    trimmedDescription !== original.description;

  return {
    ok: true,
    title: trimmedTitle,
    description: trimmedDescription,
    hasChanges,
  };
}

export function formatRequirementReviewNotice(requirement: Requirement): string {
  switch (requirement.approvalStatus) {
    case "approved":
      return `${requirement.code} approved and added to approved project scope.`;
    case "needs_revision":
      return `${requirement.code} marked as Needs Revision (remains outside approved project scope until reviewed again).`;
    case "rejected":
      return `${requirement.code} rejected and excluded from approved project scope.`;
    case "pending":
      return `${requirement.code} returned to Pending Developer Review.`;
    case "superseded":
      return `${requirement.code} is superseded historical context.`;
  }
}

export function formatRequirementEditNotice(
  previousStatus: DeveloperApprovalStatus,
  updated: Requirement,
): string {
  if (previousStatus === "approved" && updated.approvalStatus === "pending") {
    return `Updated ${updated.code}. Because title or description changed, approval reset to Pending Developer Review for re-approval (evidence preserved).`;
  }

  return `Saved edits for ${updated.code}. Source evidence and provenance remain preserved.`;
}
