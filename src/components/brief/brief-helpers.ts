import type { BriefStatus, RequirementBrief } from "@/types";
import type { BriefFreshnessInfo } from "@/services/types";

export const BRIEF_STATUS_BADGE: Record<
  BriefStatus,
  { label: string; variant: "secondary" | "warning" | "success" }
> = {
  draft: { label: "Draft", variant: "secondary" },
  ready_for_review: { label: "Ready for Review", variant: "warning" },
  finalized: { label: "Finalized (Locked)", variant: "success" },
};

export function canEditBrief(
  brief: Pick<RequirementBrief, "status"> | null | undefined,
  isArchived: boolean,
): boolean {
  if (!brief || isArchived) return false;
  return brief.status !== "finalized";
}

export function formatBriefFreshnessNotice(
  freshness: BriefFreshnessInfo | null | undefined,
): string | null {
  if (!freshness || !freshness.hasUpdatesSinceGenerated) return null;

  const details: string[] = [];
  if (freshness.newlyApprovedCount > 0) {
    details.push(`${freshness.newlyApprovedCount} newly approved requirement(s)`);
  }
  if (freshness.removedFromApprovedCount > 0) {
    details.push(
      `${freshness.removedFromApprovedCount} requirement(s) modified or removed from approved scope`,
    );
  }
  if (freshness.acceptedClarificationsAfterBriefCount > 0) {
    details.push(
      `${freshness.acceptedClarificationsAfterBriefCount} newly accepted clarification(s)`,
    );
  }
  if (freshness.unresolvedMissingInfoChanged) {
    details.push("updated missing decision statuses");
  }

  return `Project records changed after this brief was generated (${details.join(", ")}). Your saved edits are preserved automatically; regenerate only when ready to create a new version.`;
}

export function formatBriefTimestamp(iso: string): string {
  const parsed = new Date(iso);
  if (Number.isNaN(parsed.getTime())) {
    return iso;
  }
  return parsed.toISOString().replace("T", " ").slice(0, 16) + " UTC";
}
