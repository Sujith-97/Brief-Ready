"use client";

import {
  AlertCircle,
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  Clock,
  FileCheck2,
  ListChecks,
  MessageSquareWarning,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  XCircle,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import type {
  ExplainableReadinessAssessment,
  ProjectStatus,
  ReadinessAssessment,
  ReadinessReason,
  ReadinessReasonSeverity,
  ReadinessReportResult,
  ReadinessWorkspaceTab,
} from "@/types";
import {
  canTransitionProjectToReady,
  DIMENSION_HEALTH_META,
  formatReadinessTimestamp,
  getReadinessFreshnessBanner,
  READINESS_STATUS_META,
  WORKSPACE_TAB_LABEL,
} from "./readiness-helpers";

export interface ReadinessPanelProps {
  report?: ReadinessReportResult | null;
  assessment?: ReadinessAssessment | null;
  projectStatus?: ProjectStatus;
  compact?: boolean;
  loading?: boolean;
  recalculating?: boolean;
  transitioningProjectStatus?: boolean;
  error?: string | null;
  actionFeedback?: { type: "error" | "info"; message: string } | null;
  isArchived?: boolean;
  onRecalculate?: () => void | Promise<void>;
  onNavigateTab?: (tab: ReadinessWorkspaceTab) => void;
  onMarkProjectReady?: () => void | Promise<void>;
  onReopenProjectReview?: () => void | Promise<void>;
}

const REASON_ICON: Record<ReadinessReasonSeverity, typeof CheckCircle2> = {
  pass: CheckCircle2,
  warning: AlertCircle,
  blocker: XCircle,
};

const REASON_COLOR: Record<ReadinessReasonSeverity, string> = {
  pass: "text-emerald-600",
  warning: "text-amber-600",
  blocker: "text-red-600",
};

function isExplainableAssessment(
  assessment: ReadinessAssessment | ExplainableReadinessAssessment,
): assessment is ExplainableReadinessAssessment {
  return "dimensions" in assessment && "scoreBreakdown" in assessment;
}

function ReasonListSection({
  title,
  emptyText,
  reasons,
  tone,
  onNavigateTab,
}: {
  title: string;
  emptyText: string;
  reasons: readonly ReadinessReason[];
  tone: "blocker" | "warning" | "pass";
  onNavigateTab?: (tab: ReadinessWorkspaceTab) => void;
}) {
  const borderClass =
    tone === "blocker"
      ? "border-red-200 bg-red-50/40"
      : tone === "warning"
        ? "border-amber-200 bg-amber-50/40"
        : "border-emerald-200/70 bg-emerald-50/20";

  return (
    <div className="space-y-2">
      <div className="flex items-center justify-between">
        <h4 className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
          {title} ({reasons.length})
        </h4>
      </div>
      {reasons.length === 0 ? (
        <p className="rounded-md border border-dashed border-border px-3 py-2 text-xs text-muted-foreground">
          {emptyText}
        </p>
      ) : (
        <ul className="space-y-2">
          {reasons.map((reason) => {
            const Icon = REASON_ICON[reason.severity];
            return (
              <li
                key={reason.code}
                className={`flex flex-wrap items-start justify-between gap-3 rounded-md border p-3 text-xs ${borderClass}`}
              >
                <div className="flex items-start gap-2.5 min-w-0 flex-1">
                  <Icon
                    className={`h-4 w-4 shrink-0 mt-0.5 ${REASON_COLOR[reason.severity]}`}
                  />
                  <div className="space-y-1 min-w-0">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <p className="font-medium text-foreground">
                        {reason.title}
                      </p>
                      <Badge variant="outline" className="font-mono text-[10px]">
                        {reason.code}
                      </Badge>
                    </div>
                    <p className="text-muted-foreground leading-relaxed">
                      {reason.detail}
                    </p>
                    {reason.targetIds && reason.targetIds.length > 0 ? (
                      <p className="font-mono text-[10px] text-muted-foreground">
                        Affected records ({reason.targetIds.length}):{" "}
                        {reason.targetIds
                          .slice(0, 4)
                          .map((id) => id.slice(0, 8))
                          .join(", ")}
                        {reason.targetIds.length > 4
                          ? ` (+${reason.targetIds.length - 4} more)`
                          : ""}
                      </p>
                    ) : null}
                  </div>
                </div>
                {onNavigateTab && reason.targetTab ? (
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    className="h-7 px-2.5 text-[11px] shrink-0"
                    onClick={() => onNavigateTab(reason.targetTab!)}
                  >
                    <span>Open {WORKSPACE_TAB_LABEL[reason.targetTab]}</span>
                    <ArrowRight className="h-3 w-3" />
                  </Button>
                ) : null}
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}

export function ReadinessPanel({
  report,
  assessment: legacyAssessment,
  projectStatus,
  compact = false,
  loading = false,
  recalculating = false,
  transitioningProjectStatus = false,
  error = null,
  actionFeedback = null,
  isArchived = false,
  onRecalculate,
  onNavigateTab,
  onMarkProjectReady,
  onReopenProjectReview,
}: ReadinessPanelProps) {
  const activeAssessment = report?.assessment ?? legacyAssessment ?? null;
  const resolvedProjectStatus = projectStatus ?? report?.project.status;

  if (loading && !activeAssessment) {
    return (
      <Card>
        <CardHeader>
          <CardTitle>Brief Readiness Assessment</CardTitle>
          <CardDescription>
            Loading deterministic 5-dimension readiness evaluation...
          </CardDescription>
        </CardHeader>
      </Card>
    );
  }

  if (error && !activeAssessment) {
    return (
      <Card className="border-red-200 bg-red-50/40">
        <CardHeader className="space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <ShieldAlert className="h-4 w-4 text-red-600" />
              <CardTitle className="text-red-950">
                Unable to load readiness assessment
              </CardTitle>
            </div>
            {onRecalculate ? (
              <Button
                type="button"
                size="sm"
                variant="outline"
                disabled={isArchived || recalculating}
                onClick={() => void onRecalculate()}
              >
                <RefreshCw className="h-3.5 w-3.5" />
                <span>{recalculating ? "Retrying..." : "Retry Assessment"}</span>
              </Button>
            ) : null}
          </div>
          <CardDescription className="text-red-800">{error}</CardDescription>
        </CardHeader>
      </Card>
    );
  }

  if (!activeAssessment) {
    return (
      <Card className="border-dashed">
        <CardHeader className="space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <ShieldAlert className="h-4 w-4 text-muted-foreground" />
              <CardTitle>Readiness Not Assessed</CardTitle>
            </div>
            {onRecalculate ? (
              <Button
                type="button"
                size="sm"
                disabled={isArchived || recalculating}
                onClick={() => void onRecalculate()}
              >
                <RefreshCw className="h-3.5 w-3.5" />
                <span>
                  {recalculating ? "Recalculating..." : "Recalculate Assessment"}
                </span>
              </Button>
            ) : null}
          </div>
          <CardDescription>
            Submit source inputs and run requirement analysis to generate an
            explainable readiness evaluation across requirements, gaps,
            clarifications, checklist coverage, and brief status.
          </CardDescription>
          {onNavigateTab ? (
            <div className="pt-1">
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={() => onNavigateTab("overview")}
              >
                <span>Go to Overview & Input</span>
                <ArrowRight className="h-3.5 w-3.5" />
              </Button>
            </div>
          ) : null}
        </CardHeader>
      </Card>
    );
  }

  const statusMeta = READINESS_STATUS_META[activeAssessment.status];
  const snapshot = report?.snapshot ?? null;
  const freshnessBanner = report
    ? getReadinessFreshnessBanner(snapshot)
    : null;
  const explainable = isExplainableAssessment(activeAssessment)
    ? activeAssessment
    : null;

  const blockers = explainable
    ? explainable.blockers
    : activeAssessment.reasons.filter((r) => r.severity === "blocker");
  const warnings = explainable
    ? explainable.warnings
    : activeAssessment.reasons.filter((r) => r.severity === "warning");
  const passingChecks = explainable
    ? explainable.passingChecks
    : activeAssessment.reasons.filter((r) => r.severity === "pass");

  const showMarkProjectReady =
    Boolean(onMarkProjectReady) &&
    !isArchived &&
    canTransitionProjectToReady({
      projectStatus: resolvedProjectStatus,
      isBriefReady: activeAssessment.isBriefReady,
    });
  const showReopenReview =
    Boolean(onReopenProjectReview) &&
    !isArchived &&
    resolvedProjectStatus === "ready";

  return (
    <div className="space-y-4">
      <Card>
        <CardHeader className="space-y-3">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="space-y-1">
              <div className="flex flex-wrap items-center gap-2">
                <CardTitle>Brief Readiness Assessment</CardTitle>
                <Badge variant={statusMeta.variant}>{statusMeta.label}</Badge>
                {resolvedProjectStatus ? (
                  <Badge variant="outline" className="text-[11px]">
                    Project Status:{" "}
                    {resolvedProjectStatus.replaceAll("_", " ")}
                  </Badge>
                ) : null}
              </div>
              <CardDescription>{statusMeta.summary}</CardDescription>
              <p className="inline-flex items-center gap-1.5 text-[11px] text-muted-foreground font-mono pt-0.5">
                <Clock className="h-3 w-3" />
                <span>
                  Last saved snapshot:{" "}
                  {snapshot
                    ? snapshot.hasPersistedAssessment
                      ? formatReadinessTimestamp(snapshot.lastAssessedAt)
                      : "Not persisted yet"
                    : formatReadinessTimestamp(activeAssessment.assessedAt)}
                </span>
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {showMarkProjectReady ? (
                <Button
                  type="button"
                  size="sm"
                  disabled={transitioningProjectStatus || recalculating}
                  onClick={() => void onMarkProjectReady?.()}
                >
                  <ShieldCheck className="h-3.5 w-3.5" />
                  <span>
                    {transitioningProjectStatus
                      ? "Updating..."
                      : "Mark Project Brief Ready"}
                  </span>
                </Button>
              ) : null}
              {showReopenReview ? (
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  disabled={transitioningProjectStatus || recalculating}
                  onClick={() => void onReopenProjectReview?.()}
                >
                  <span>
                    {transitioningProjectStatus
                      ? "Updating..."
                      : "Return to In Review"}
                  </span>
                </Button>
              ) : null}
              {onRecalculate ? (
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  disabled={isArchived || recalculating}
                  onClick={() => void onRecalculate()}
                >
                  <RefreshCw
                    className={`h-3.5 w-3.5 ${recalculating ? "animate-spin" : ""}`}
                  />
                  <span>
                    {recalculating
                      ? "Recalculating..."
                      : "Recalculate Assessment"}
                  </span>
                </Button>
              ) : null}
            </div>
          </div>

          {freshnessBanner ? (
            <div
              role="status"
              className={`rounded-md border px-3 py-2 text-xs ${
                freshnessBanner.kind === "stale"
                  ? "border-amber-300 bg-amber-50 text-amber-950"
                  : freshnessBanner.kind === "unsaved"
                    ? "border-blue-200 bg-blue-50 text-blue-900"
                    : "border-emerald-200 bg-emerald-50/70 text-emerald-900"
              }`}
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="font-semibold flex items-center gap-1.5">
                  {freshnessBanner.kind === "stale" ? (
                    <AlertTriangle className="h-3.5 w-3.5 text-amber-700" />
                  ) : freshnessBanner.kind === "unsaved" ? (
                    <ShieldAlert className="h-3.5 w-3.5 text-blue-700" />
                  ) : (
                    <CheckCircle2 className="h-3.5 w-3.5 text-emerald-700" />
                  )}
                  <span>{freshnessBanner.title}</span>
                </p>
                {snapshot?.hasPersistedAssessment && snapshot.isStale ? (
                  <span className="font-mono text-[11px]">
                    Saved: {snapshot.lastRecordedStatus ?? "unknown"} (
                    {snapshot.lastRecordedScore ?? "—"}%)
                  </span>
                ) : null}
              </div>
              <p className="mt-1 leading-relaxed">{freshnessBanner.detail}</p>
            </div>
          ) : null}

          {error ? (
            <p
              role="status"
              className="rounded-md border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-800"
            >
              {error}
            </p>
          ) : null}

          {actionFeedback ? (
            <p
              role="status"
              className={`rounded-md border px-3 py-2 text-xs ${
                actionFeedback.type === "error"
                  ? "border-red-200 bg-red-50 text-red-800"
                  : "border-blue-200 bg-blue-50 text-blue-800"
              }`}
            >
              {actionFeedback.message}
            </p>
          ) : null}

          <div className="space-y-2 pt-1">
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
              <span className="font-medium text-foreground">
                Weighted Readiness Completeness
                {explainable?.scoreBreakdown.blockerCapApplied
                  ? ` (Capped at ${explainable.scoreBreakdown.blockerCeiling}% while blockers remain; uncapped sum ${explainable.scoreBreakdown.rawScore}%)`
                  : ""}
              </span>
              <span className="font-mono font-semibold">
                {activeAssessment.score}%
              </span>
            </div>
            <div className="h-2 w-full overflow-hidden rounded-full bg-secondary">
              <div
                className={`h-full transition-all ${
                  activeAssessment.status === "ready"
                    ? "bg-emerald-600"
                    : activeAssessment.status === "not_ready"
                      ? "bg-red-600"
                      : "bg-primary"
                }`}
                style={{
                  width: `${Math.max(0, Math.min(100, activeAssessment.score))}%`,
                }}
              />
            </div>

            {explainable && !compact ? (
              <div className="grid grid-cols-1 sm:grid-cols-5 gap-2 pt-1">
                {explainable.scoreBreakdown.components.map((component) => (
                  <div
                    key={component.key}
                    className="rounded border border-border bg-secondary/20 px-2.5 py-2 text-[11px]"
                  >
                    <div className="flex items-center justify-between gap-1 font-medium">
                      <span className="truncate">{component.label}</span>
                      <span className="font-mono">
                        {component.earned}/{component.max}
                      </span>
                    </div>
                    <p className="mt-0.5 text-[10px] text-muted-foreground leading-snug">
                      {component.detail}
                    </p>
                  </div>
                ))}
              </div>
            ) : null}
          </div>
        </CardHeader>

        <CardContent className="space-y-5">
          {compact ? (
            <div className="space-y-3 text-xs">
              <div className="grid grid-cols-2 gap-2 rounded-md border border-border bg-secondary/30 p-2.5">
                <div>
                  <p className="text-muted-foreground">Approved Reqs</p>
                  <p className="font-mono font-semibold">
                    {activeAssessment.metrics.approvedRequirements}/
                    {activeAssessment.metrics.totalRequirements}
                  </p>
                </div>
                <div>
                  <p className="text-muted-foreground">Open Blockers</p>
                  <p className="font-mono font-semibold text-red-700">
                    {blockers.length}
                  </p>
                </div>
                <div>
                  <p className="text-muted-foreground">Warnings</p>
                  <p className="font-mono font-semibold text-amber-700">
                    {warnings.length}
                  </p>
                </div>
                <div>
                  <p className="text-muted-foreground">Tasks</p>
                  <p className="font-mono font-semibold">
                    {activeAssessment.metrics.checklistTaskCount}
                  </p>
                </div>
              </div>
              {onNavigateTab ? (
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  className="w-full justify-between"
                  onClick={() => onNavigateTab("readiness")}
                >
                  <span>Inspect Full Readiness Breakdown</span>
                  <ArrowRight className="h-3.5 w-3.5" />
                </Button>
              ) : null}
            </div>
          ) : explainable ? (
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
              {/* A. Requirement Approval */}
              <div className="rounded-md border border-border p-3 space-y-2 text-xs">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-semibold flex items-center gap-1.5">
                    <ListChecks className="h-3.5 w-3.5 text-muted-foreground" />
                    <span>Requirement Approval</span>
                  </span>
                  <Badge
                    variant={
                      DIMENSION_HEALTH_META[
                        explainable.dimensions.requirementApproval.status
                      ].variant
                    }
                  >
                    {
                      DIMENSION_HEALTH_META[
                        explainable.dimensions.requirementApproval.status
                      ].label
                    }
                  </Badge>
                </div>
                <p className="font-mono text-sm font-semibold">
                  {explainable.dimensions.requirementApproval.approvedCount}/
                  {explainable.dimensions.requirementApproval.activeTotal} active
                  approved
                </p>
                <p className="text-[11px] text-muted-foreground leading-relaxed">
                  Pending:{" "}
                  {explainable.dimensions.requirementApproval.pendingCount} ·
                  Needs Revision:{" "}
                  {
                    explainable.dimensions.requirementApproval
                      .needsRevisionCount
                  }{" "}
                  · Excluded from denominator (Rejected:{" "}
                  {explainable.dimensions.requirementApproval.rejectedCount},
                  Superseded:{" "}
                  {explainable.dimensions.requirementApproval.supersededCount})
                </p>
                {onNavigateTab ? (
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    className="h-7 px-2 text-[11px]"
                    onClick={() => onNavigateTab("requirements")}
                  >
                    <span>Review Requirements</span>
                    <ArrowRight className="h-3 w-3" />
                  </Button>
                ) : null}
              </div>

              {/* B. Missing Information */}
              <div className="rounded-md border border-border p-3 space-y-2 text-xs">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-semibold flex items-center gap-1.5">
                    <ShieldAlert className="h-3.5 w-3.5 text-muted-foreground" />
                    <span>Missing Information</span>
                  </span>
                  <Badge
                    variant={
                      DIMENSION_HEALTH_META[
                        explainable.dimensions.missingInformation.status
                      ].variant
                    }
                  >
                    {
                      DIMENSION_HEALTH_META[
                        explainable.dimensions.missingInformation.status
                      ].label
                    }
                  </Badge>
                </div>
                <p className="font-mono text-sm font-semibold">
                  {explainable.dimensions.missingInformation.blockingCount}{" "}
                  blocking ·{" "}
                  {explainable.dimensions.missingInformation.informationalCount}{" "}
                  informational
                </p>
                <p className="text-[11px] text-muted-foreground leading-relaxed">
                  Open: {explainable.dimensions.missingInformation.openCount} ·
                  Clarification Requested:{" "}
                  {
                    explainable.dimensions.missingInformation
                      .clarificationRequestedCount
                  }{" "}
                  · Resolved:{" "}
                  {explainable.dimensions.missingInformation.resolvedCount} ·
                  Dismissed:{" "}
                  {explainable.dimensions.missingInformation.dismissedCount}
                </p>
                {onNavigateTab ? (
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    className="h-7 px-2 text-[11px]"
                    onClick={() => onNavigateTab("clarifications")}
                  >
                    <span>Inspect Gaps</span>
                    <ArrowRight className="h-3 w-3" />
                  </Button>
                ) : null}
              </div>

              {/* C. Clarification Review */}
              <div className="rounded-md border border-border p-3 space-y-2 text-xs">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-semibold flex items-center gap-1.5">
                    <MessageSquareWarning className="h-3.5 w-3.5 text-muted-foreground" />
                    <span>Clarification Review</span>
                  </span>
                  <Badge
                    variant={
                      DIMENSION_HEALTH_META[
                        explainable.dimensions.clarificationReview.status
                      ].variant
                    }
                  >
                    {
                      DIMENSION_HEALTH_META[
                        explainable.dimensions.clarificationReview.status
                      ].label
                    }
                  </Badge>
                </div>
                <p className="font-mono text-sm font-semibold">
                  {explainable.dimensions.clarificationReview
                    .pendingReviewResponsesCount +
                    explainable.dimensions.clarificationReview
                      .needsFollowupResponsesCount}{" "}
                  awaiting developer review
                </p>
                <p className="text-[11px] text-muted-foreground leading-relaxed">
                  Questions awaiting reply:{" "}
                  {
                    explainable.dimensions.clarificationReview
                      .awaitingResponseQuestionsCount
                  }{" "}
                  (draft:{" "}
                  {
                    explainable.dimensions.clarificationReview
                      .draftQuestionsCount
                  }
                  ) · Accepted:{" "}
                  {
                    explainable.dimensions.clarificationReview
                      .acceptedResponsesCount
                  }{" "}
                  · Rejected:{" "}
                  {
                    explainable.dimensions.clarificationReview
                      .rejectedResponsesCount
                  }
                </p>
                {onNavigateTab ? (
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    className="h-7 px-2 text-[11px]"
                    onClick={() => onNavigateTab("clarifications")}
                  >
                    <span>Review Clarifications</span>
                    <ArrowRight className="h-3 w-3" />
                  </Button>
                ) : null}
              </div>

              {/* D. Checklist Coverage */}
              <div className="rounded-md border border-border p-3 space-y-2 text-xs">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-semibold flex items-center gap-1.5">
                    <CheckCircle2 className="h-3.5 w-3.5 text-muted-foreground" />
                    <span>Checklist Coverage</span>
                  </span>
                  <Badge
                    variant={
                      DIMENSION_HEALTH_META[
                        explainable.dimensions.checklistCoverage.status
                      ].variant
                    }
                  >
                    {
                      DIMENSION_HEALTH_META[
                        explainable.dimensions.checklistCoverage.status
                      ].label
                    }
                  </Badge>
                </div>
                <p className="font-mono text-sm font-semibold">
                  {
                    explainable.dimensions.checklistCoverage
                      .coveredApprovedRequirementCount
                  }
                  /
                  {
                    explainable.dimensions.checklistCoverage
                      .approvedRequirementsCount
                  }{" "}
                  approved reqs covered
                </p>
                <p className="text-[11px] text-muted-foreground leading-relaxed">
                  Tasks ({explainable.dimensions.checklistCoverage.totalTasks}):
                  Todo{" "}
                  {explainable.dimensions.checklistCoverage.todoTasksCount} · In
                  Progress{" "}
                  {
                    explainable.dimensions.checklistCoverage
                      .inProgressTasksCount
                  }{" "}
                  · Blocked{" "}
                  {explainable.dimensions.checklistCoverage.blockedTasksCount} ·
                  Done{" "}
                  {explainable.dimensions.checklistCoverage.completedTasksCount}
                  {explainable.dimensions.checklistCoverage
                    .staleRequirementTaskCount > 0
                    ? ` · Non-approved origin: ${explainable.dimensions.checklistCoverage.staleRequirementTaskCount}`
                    : ""}
                </p>
                {onNavigateTab ? (
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    className="h-7 px-2 text-[11px]"
                    onClick={() => onNavigateTab("checklist")}
                  >
                    <span>Manage Checklist</span>
                    <ArrowRight className="h-3 w-3" />
                  </Button>
                ) : null}
              </div>

              {/* E. Project Brief */}
              <div className="rounded-md border border-border p-3 space-y-2 text-xs md:col-span-2 lg:col-span-2">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-semibold flex items-center gap-1.5">
                    <FileCheck2 className="h-3.5 w-3.5 text-muted-foreground" />
                    <span>Project Brief Status & Freshness</span>
                  </span>
                  <Badge
                    variant={
                      DIMENSION_HEALTH_META[
                        explainable.dimensions.projectBrief.status
                      ].variant
                    }
                  >
                    {
                      DIMENSION_HEALTH_META[
                        explainable.dimensions.projectBrief.status
                      ].label
                    }
                  </Badge>
                </div>
                <p className="font-mono text-sm font-semibold">
                  {explainable.dimensions.projectBrief.exists
                    ? `v${explainable.dimensions.projectBrief.version} — ${(explainable.dimensions.projectBrief.briefStatus ?? "draft").replaceAll("_", " ")} · ${
                        explainable.dimensions.projectBrief.isStale
                          ? "STALE (Regeneration Required)"
                          : "Current"
                      }`
                    : "No Brief Generated Yet"}
                </p>
                <p className="text-[11px] text-muted-foreground leading-relaxed">
                  {explainable.dimensions.projectBrief.exists
                    ? explainable.dimensions.projectBrief.isStale
                      ? "Approved requirements, accepted clarifications, or unresolved gaps changed after this brief was generated."
                      : explainable.dimensions.projectBrief.briefStatus ===
                          "draft"
                        ? "Brief matches current scope and awaits transition to ready_for_review or finalized."
                        : "Brief matches all approved scope and accepted clarifications."
                    : "Generate a project brief once requirements are approved so stakeholders can review finalized deliverables."}
                </p>
                {onNavigateTab ? (
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    className="h-7 px-2 text-[11px]"
                    onClick={() => onNavigateTab("brief")}
                  >
                    <span>Open Project Brief</span>
                    <ArrowRight className="h-3 w-3" />
                  </Button>
                ) : null}
              </div>
            </div>
          ) : (
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 rounded-md border border-border bg-secondary/30 p-3 text-xs">
              <div>
                <p className="text-muted-foreground">Approved Reqs</p>
                <p className="font-mono font-semibold">
                  {activeAssessment.metrics.approvedRequirements}/
                  {activeAssessment.metrics.totalRequirements}
                </p>
              </div>
              <div>
                <p className="text-muted-foreground">Open Gaps</p>
                <p className="font-mono font-semibold">
                  {activeAssessment.metrics.openMissingInfoCount}
                </p>
              </div>
              <div>
                <p className="text-muted-foreground">Pending Review</p>
                <p className="font-mono font-semibold">
                  {activeAssessment.metrics.pendingClarificationReviewCount}
                </p>
              </div>
              <div>
                <p className="text-muted-foreground">Checklist Tasks</p>
                <p className="font-mono font-semibold">
                  {activeAssessment.metrics.checklistTaskCount}
                </p>
              </div>
            </div>
          )}

          {!compact && explainable && explainable.nextSteps.length > 0 ? (
            <div className="space-y-2">
              <h4 className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                Recommended Next Actions ({explainable.nextSteps.length})
              </h4>
              <ol className="space-y-2">
                {explainable.nextSteps.map((step, index) => (
                  <li
                    key={step.id}
                    className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-border bg-secondary/20 px-3 py-2 text-xs"
                  >
                    <div className="space-y-0.5 min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="font-mono text-[11px] font-semibold">
                          #{index + 1}
                        </span>
                        <Badge
                          variant={
                            step.priority === "blocker"
                              ? "destructive"
                              : "warning"
                          }
                          className="text-[10px]"
                        >
                          {step.priority === "blocker"
                            ? "Blocker"
                            : "Recommended"}
                        </Badge>
                        <span className="font-medium text-foreground">
                          {step.title}
                        </span>
                      </div>
                      <p className="text-muted-foreground">{step.detail}</p>
                    </div>
                    {onNavigateTab ? (
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        className="h-7 px-2.5 text-[11px] shrink-0"
                        onClick={() => onNavigateTab(step.targetTab)}
                      >
                        <span>{WORKSPACE_TAB_LABEL[step.targetTab]}</span>
                        <ArrowRight className="h-3 w-3" />
                      </Button>
                    ) : null}
                  </li>
                ))}
              </ol>
            </div>
          ) : null}

          {!compact ? (
            <>
              <ReasonListSection
                title="Blocking Issues"
                emptyText="No hard readiness blockers active."
                reasons={blockers}
                tone="blocker"
                onNavigateTab={onNavigateTab}
              />

              <ReasonListSection
                title="Warnings & Execution Notes"
                emptyText="No warnings or pending execution notes."
                reasons={warnings}
                tone="warning"
                onNavigateTab={onNavigateTab}
              />

              <ReasonListSection
                title="Passing Readiness Checks"
                emptyText="No readiness dimensions passing yet."
                reasons={passingChecks}
                tone="pass"
                onNavigateTab={onNavigateTab}
              />
            </>
          ) : null}
        </CardContent>
      </Card>
    </div>
  );
}
