import type {
  ProjectStatus,
  ReadinessDimensionHealth,
  ReadinessReportResult,
  ReadinessSnapshotFreshness,
  ReadinessStatus,
  ReadinessWorkspaceTab,
} from "@/types";

export const READINESS_STATUS_META: Record<
  ReadinessStatus,
  {
    label: string;
    shortLabel: string;
    variant: "destructive" | "warning" | "info" | "success";
    summary: string;
  }
> = {
  not_ready: {
    label: "Not Ready",
    shortLabel: "Not Ready",
    variant: "destructive",
    summary:
      "No approved requirements exist yet. Complete analysis and approve core project scope first.",
  },
  needs_clarification: {
    label: "Needs Attention / Clarification",
    shortLabel: "Needs Clarification",
    variant: "warning",
    summary:
      "Unresolved blocking missing decisions or unreviewed clarification responses prevent readiness.",
  },
  partially_ready: {
    label: "Partially Ready",
    shortLabel: "Partially Ready",
    variant: "info",
    summary:
      "Core approved scope exists, but remaining reviews, checklist task coverage, or brief updates remain.",
  },
  ready: {
    label: "Brief Ready",
    shortLabel: "Ready",
    variant: "success",
    summary:
      "All active requirements are approved, blocking decisions settled, clarifications reviewed, approved scope covered by tasks, and project brief is current.",
  },
};

export const DIMENSION_HEALTH_META: Record<
  ReadinessDimensionHealth,
  { label: string; variant: "destructive" | "warning" | "success" }
> = {
  blocked: { label: "Blocked", variant: "destructive" },
  warning: { label: "Needs Review", variant: "warning" },
  pass: { label: "Pass", variant: "success" },
};

export const WORKSPACE_TAB_LABEL: Record<ReadinessWorkspaceTab, string> = {
  overview: "Overview & Input",
  requirements: "Requirements & Gaps",
  clarifications: "Clarifications",
  brief: "Brief",
  checklist: "Checklist",
  readiness: "Readiness",
};

export function formatReadinessTimestamp(iso: string | null | undefined): string {
  if (!iso) return "Never recorded";
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return `${date.toISOString().slice(0, 16).replace("T", " ")} UTC`;
}

export function getReadinessFreshnessBanner(
  snapshot: ReadinessSnapshotFreshness | null | undefined,
): {
  kind: "unsaved" | "stale" | "current";
  title: string;
  detail: string;
} {
  if (!snapshot || !snapshot.hasPersistedAssessment) {
    return {
      kind: "unsaved",
      title: "Live preview — no saved readiness snapshot yet",
      detail:
        "Recalculate Assessment to persist an auditable readiness snapshot to the project record.",
    };
  }

  if (snapshot.isStale) {
    return {
      kind: "stale",
      title: "Saved readiness assessment is stale",
      detail:
        snapshot.staleReasons.join(" ") ||
        "Project records changed after the last saved snapshot. Recalculate Assessment to update persisted state.",
    };
  }

  return {
    kind: "current",
    title: "Saved readiness assessment is up to date",
    detail: `Latest persisted assessment matches current database records (${formatReadinessTimestamp(snapshot.lastAssessedAt)}).`,
  };
}

export function buildReadinessTabBadgeLabel(
  report: ReadinessReportResult | null | undefined,
): string | null {
  if (!report) return null;
  if (report.snapshot.hasPersistedAssessment && report.snapshot.isStale) {
    return "Stale";
  }
  return READINESS_STATUS_META[report.assessment.status].shortLabel;
}

export function canTransitionProjectToReady(input: {
  projectStatus: ProjectStatus | undefined;
  isBriefReady: boolean;
}): boolean {
  if (!input.projectStatus || !input.isBriefReady) {
    return false;
  }
  return (
    input.projectStatus === "in_review" ||
    input.projectStatus === "awaiting_clarification"
  );
}
