"use client";

import * as React from "react";
import {
  AlertCircle,
  ArrowRight,
  CheckCircle2,
  CheckSquare,
  ListChecks,
  Loader2,
  MessageCircleQuestion,
  RefreshCw,
  ShieldCheck,
  Sparkles,
  X,
} from "lucide-react";
import { ReadinessPanel } from "@/components/checklist/ReadinessPanel";
import { getClarificationStage } from "@/components/clarifications/clarification-status-badge";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { CircularProgress, ProgressBar } from "@/components/ui/progress";
import { cn } from "@/lib/utils";
import type {
  ChecklistTask,
  ClarificationQuestion,
  MissingInformation,
  ReadinessAssessment,
  ReadinessStatus,
  Requirement,
} from "@/types";

export interface ReadinessWorkspaceProps {
  projectId: string;
  projectName: string;
  initialAssessment: ReadinessAssessment | null;
  requirements: Requirement[];
  missingInformation: MissingInformation[];
  clarifications: ClarificationQuestion[];
  checklistTasks: ChecklistTask[];
  requirementsServiceAvailable: boolean;
  clarificationsServiceAvailable: boolean;
  checklistServiceAvailable: boolean;
  onDataChange?: () => void;
  onNavigateRequirements?: (
    filter?: "all" | "confirmed" | "unclear" | "missing",
  ) => void;
  onNavigateClarifications?: (
    filter?: "all" | "pending" | "answered" | "resolved",
  ) => void;
  onNavigateTab?: (tab: "overview" | "brief" | "checklist") => void;
}

const READINESS_STATUS_DISPLAY: Record<
  ReadinessStatus,
  {
    label: string;
    variant: "success" | "info" | "warning" | "destructive";
    ringColor: string;
  }
> = {
  ready: { label: "Ready", variant: "success", ringColor: "text-emerald-500" },
  partially_ready: {
    label: "Almost Ready",
    variant: "info",
    ringColor: "text-indigo-600",
  },
  needs_clarification: {
    label: "Needs Attention",
    variant: "warning",
    ringColor: "text-amber-500",
  },
  not_ready: {
    label: "Not Ready",
    variant: "destructive",
    ringColor: "text-red-500",
  },
};

export function ReadinessWorkspace({
  projectId,
  projectName,
  initialAssessment,
  requirements,
  missingInformation,
  clarifications,
  checklistTasks,
  requirementsServiceAvailable,
  clarificationsServiceAvailable,
  checklistServiceAvailable,
  onDataChange,
  onNavigateRequirements,
  onNavigateClarifications,
  onNavigateTab,
}: ReadinessWorkspaceProps) {
  const [assessment, setAssessment] =
    React.useState<ReadinessAssessment | null>(initialAssessment);
  const [assessing, setAssessing] = React.useState(false);
  const [feedback, setFeedback] = React.useState<{
    type: "error" | "success";
    message: string;
  } | null>(null);

  React.useEffect(() => {
    setAssessment(initialAssessment);
  }, [initialAssessment]);

  const handleRecalculate = async () => {
    if (assessing) return;
    setFeedback(null);
    setAssessing(true);

    try {
      const response = await fetch("/api/readiness", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ projectId }),
      });
      const payload = (await response.json()) as {
        ok: boolean;
        data?: { assessment?: ReadinessAssessment };
        error?: { message?: string };
      };

      if (!response.ok || !payload.ok || !payload.data?.assessment) {
        setFeedback({
          type: "error",
          message:
            payload.error?.message ??
            "Unable to evaluate project readiness right now.",
        });
        return;
      }

      setAssessment(payload.data.assessment);
      setFeedback({
        type: "success",
        message: "Readiness assessment updated.",
      });
      onDataChange?.();
    } catch {
      setFeedback({
        type: "error",
        message: "Network error while evaluating readiness.",
      });
    } finally {
      setAssessing(false);
    }
  };

  // Real counts from loaded data
  const confirmedCount = requirements.filter(
    (r) => r.classification === "confirmed",
  ).length;
  const unclearCount = requirements.filter(
    (r) => r.classification === "unclear",
  ).length;
  const approvedCount = requirements.filter(
    (r) => r.approvalStatus === "approved",
  ).length;
  const unapprovedCount = requirements.length - approvedCount;
  const openMissingInfo = missingInformation.filter(
    (m) => m.status === "open" || m.status === "clarification_requested",
  );

  let pendingClarifications = 0;
  let answeredClarifications = 0;
  let resolvedClarifications = 0;
  for (const q of clarifications) {
    const stage = getClarificationStage(q);
    if (stage === "pending") pendingClarifications += 1;
    else if (stage === "answered") answeredClarifications += 1;
    else resolvedClarifications += 1;
  }

  const completedTasks = checklistTasks.filter(
    (t) => t.status === "done",
  ).length;
  const outstandingTasks = checklistTasks.filter((t) => t.status !== "done");
  const checklistPct =
    checklistTasks.length > 0
      ? Math.round((completedTasks / checklistTasks.length) * 100)
      : 0;

  const reqById = new Map(requirements.map((r) => [r.id, r]));

  // Actionable recommendations strictly derived from actual project state
  const recommendations: {
    id: string;
    priority: "warning" | "info" | "success";
    title: string;
    detail: string;
    actionLabel: string;
    onAction?: () => void;
  }[] = [];

  if (requirements.length === 0 && !assessment) {
    recommendations.push({
      id: "run-analysis",
      priority: "info",
      title: "Analyze project instructions",
      detail:
        "No extracted requirements are available yet. Run requirement analysis from Overview to evaluate readiness.",
      actionLabel: "Go to Overview",
      onAction: () => onNavigateTab?.("overview"),
    });
  }

  if (answeredClarifications > 0) {
    recommendations.push({
      id: "review-answered-clarifications",
      priority: "warning",
      title: `Review ${answeredClarifications} answered clarification${answeredClarifications === 1 ? "" : "s"}`,
      detail:
        "Client responses have been recorded and require explicit developer sign-off before resolution.",
      actionLabel: "Review Clarifications",
      onAction: () => onNavigateClarifications?.("answered"),
    });
  }

  if (pendingClarifications > 0) {
    recommendations.push({
      id: "resolve-pending-clarifications",
      priority: "warning",
      title: `Collect ${pendingClarifications} pending client response${pendingClarifications === 1 ? "" : "s"}`,
      detail:
        "Open clarification questions are still awaiting stakeholder answers.",
      actionLabel: "View Pending",
      onAction: () => onNavigateClarifications?.("pending"),
    });
  }

  if (openMissingInfo.length > 0) {
    recommendations.push({
      id: "resolve-missing-info",
      priority: "warning",
      title: `Address ${openMissingInfo.length} missing information gap${openMissingInfo.length === 1 ? "" : "s"}`,
      detail:
        "Critical project decisions remain unresolved and may impact implementation scope.",
      actionLabel: "Inspect Gaps",
      onAction: () => onNavigateRequirements?.("missing"),
    });
  }

  if (unclearCount > 0) {
    recommendations.push({
      id: "clarify-unclear-reqs",
      priority: "warning",
      title: `Clarify ${unclearCount} unclear requirement${unclearCount === 1 ? "" : "s"}`,
      detail:
        "Some requirements lack unambiguous acceptance criteria in client instructions.",
      actionLabel: "Filter Unclear",
      onAction: () => onNavigateRequirements?.("unclear"),
    });
  }

  if (unapprovedCount > 0) {
    recommendations.push({
      id: "approve-reqs",
      priority: "info",
      title: `Review ${unapprovedCount} pending requirement${unapprovedCount === 1 ? "" : "s"}`,
      detail:
        "Only developer-approved requirements can generate implementation checklist tasks.",
      actionLabel: "Review Requirements",
      onAction: () => onNavigateRequirements?.("all"),
    });
  }

  if (outstandingTasks.length > 0) {
    recommendations.push({
      id: "complete-tasks",
      priority: "info",
      title: `Complete ${outstandingTasks.length} preparation checklist task${outstandingTasks.length === 1 ? "" : "s"}`,
      detail: `${completedTasks} of ${checklistTasks.length} development preparation tasks are completed.`,
      actionLabel: "Open Checklist",
      onAction: () => onNavigateTab?.("checklist"),
    });
  }

  if (assessment?.isBriefReady && recommendations.length === 0) {
    recommendations.push({
      id: "ready-to-build",
      priority: "success",
      title: "Project is ready for development",
      detail:
        "All readiness checks passed. Finalize or export the Project Brief to share with the build team.",
      actionLabel: "Open Project Brief",
      onAction: () => onNavigateTab?.("brief"),
    });
  }

  const displayReqCount = (val: number) =>
    requirementsServiceAvailable || requirements.length > 0 || missingInformation.length > 0
      ? val
      : "—";

  const displayClarCount = (val: number) =>
    clarificationsServiceAvailable || clarifications.length > 0 ? val : "—";

  const statusMeta = assessment
    ? READINESS_STATUS_DISPLAY[assessment.status]
    : null;

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div className="space-y-1">
          <p className="text-xs font-medium uppercase tracking-wider text-muted-foreground">
            {projectName}
          </p>
          <h2 className="text-xl font-semibold tracking-tight text-foreground">
            Project Readiness
          </h2>
          <p className="text-sm text-muted-foreground">
            Evaluate requirement clarity, clarification resolution, and preparation completeness before development.
          </p>
        </div>

        <Button
          type="button"
          size="sm"
          disabled={assessing}
          onClick={() => void handleRecalculate()}
        >
          {assessing ? (
            <>
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
              <span>Evaluating...</span>
            </>
          ) : (
            <>
              <RefreshCw className="h-3.5 w-3.5" />
              <span>Evaluate Readiness</span>
            </>
          )}
        </Button>
      </div>

      {/* Feedback Banner */}
      {feedback ? (
        <div
          role="status"
          className={cn(
            "flex items-center justify-between gap-3 rounded-xl border px-4 py-3 text-xs",
            feedback.type === "error"
              ? "border-red-200 bg-red-50 text-red-800"
              : "border-emerald-200 bg-emerald-50 text-emerald-800",
          )}
        >
          <div className="flex items-center gap-2">
            {feedback.type === "error" ? (
              <AlertCircle className="h-4 w-4 shrink-0" />
            ) : (
              <CheckCircle2 className="h-4 w-4 shrink-0" />
            )}
            <span>{feedback.message}</span>
          </div>
          <button
            type="button"
            onClick={() => setFeedback(null)}
            aria-label="Dismiss notification"
            className="rounded p-0.5 hover:bg-black/5 cursor-pointer"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      ) : null}

      {/* Top Row: Overall Readiness Score + Panel */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12 items-start">
        <div className="lg:col-span-5 space-y-6">
          <Card>
            <CardHeader className="pb-3">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <ShieldCheck className="h-4 w-4 text-primary" />
                  <CardTitle className="text-base">Overall Readiness</CardTitle>
                </div>
                {statusMeta ? (
                  <Badge variant={statusMeta.variant}>{statusMeta.label}</Badge>
                ) : (
                  <Badge variant="secondary">Not Assessed</Badge>
                )}
              </div>
              <CardDescription>
                Determined by approved requirements, resolved gaps, and reviewed clarifications.
              </CardDescription>
            </CardHeader>
            <CardContent>
              <div className="flex items-center gap-5 rounded-lg border border-border/80 bg-slate-50/70 p-4">
                <CircularProgress
                  value={assessment?.score ?? 0}
                  size={92}
                  strokeWidth={8}
                  indicatorClassName={statusMeta?.ringColor ?? "text-slate-300"}
                  label="Project readiness percentage"
                />
                <div className="space-y-1 min-w-0">
                  <p className="text-sm font-semibold text-foreground">
                    {assessment
                      ? assessment.isBriefReady
                        ? "Ready for Development"
                        : `${statusMeta?.label ?? "In Verification"}`
                      : "Awaiting Evaluation"}
                  </p>
                  <p className="text-xs text-muted-foreground leading-relaxed">
                    {assessment
                      ? `${assessment.metrics.approvedRequirements} of ${assessment.metrics.totalRequirements} requirement(s) approved.`
                      : "Click Evaluate Readiness once project requirements are analyzed."}
                  </p>
                </div>
              </div>
            </CardContent>
          </Card>

          {/* Recommended Next Actions */}
          <Card>
            <CardHeader className="pb-3">
              <div className="flex items-center gap-2">
                <Sparkles className="h-4 w-4 text-primary" />
                <CardTitle className="text-base">
                  Recommended Next Actions
                </CardTitle>
              </div>
              <CardDescription>
                Prioritized steps based on your current project state.
              </CardDescription>
            </CardHeader>
            <CardContent>
              {recommendations.length === 0 ? (
                <p className="text-xs text-muted-foreground">
                  No pending readiness actions detected.
                </p>
              ) : (
                <ul className="space-y-2.5">
                  {recommendations.map((rec) => (
                    <li
                      key={rec.id}
                      className="rounded-lg border border-border p-3 space-y-2"
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="space-y-0.5">
                          <p className="text-sm font-medium text-foreground">
                            {rec.title}
                          </p>
                          <p className="text-xs text-muted-foreground leading-relaxed">
                            {rec.detail}
                          </p>
                        </div>
                      </div>
                      {rec.onAction ? (
                        <button
                          type="button"
                          onClick={rec.onAction}
                          className="inline-flex items-center gap-1 text-xs font-medium text-primary hover:underline cursor-pointer"
                        >
                          <span>{rec.actionLabel}</span>
                          <ArrowRight className="h-3 w-3" />
                        </button>
                      ) : null}
                    </li>
                  ))}
                </ul>
              )}
            </CardContent>
          </Card>
        </div>

        <div className="lg:col-span-7 space-y-6">
          {/* Explainable Readiness Breakdown (preserves "Readiness Not Assessed" when null) */}
          <ReadinessPanel assessment={assessment} />

          {/* Requirements & Clarifications Completion Summaries */}
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            {/* B. Requirements Summary */}
            <Card>
              <CardHeader className="pb-3">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <ListChecks className="h-4 w-4 text-primary" />
                    <CardTitle className="text-sm">
                      Requirements Summary
                    </CardTitle>
                  </div>
                  {onNavigateRequirements ? (
                    <button
                      type="button"
                      onClick={() => onNavigateRequirements("all")}
                      className="text-xs font-medium text-primary hover:underline cursor-pointer"
                    >
                      Open
                    </button>
                  ) : null}
                </div>
              </CardHeader>
              <CardContent className="space-y-2 text-xs">
                {[
                  {
                    label: "Total Requirements",
                    count: displayReqCount(requirements.length),
                    filter: "all" as const,
                    dot: "bg-indigo-500",
                  },
                  {
                    label: "Confirmed",
                    count: displayReqCount(confirmedCount),
                    filter: "confirmed" as const,
                    dot: "bg-emerald-500",
                  },
                  {
                    label: "Unclear",
                    count: displayReqCount(unclearCount),
                    filter: "unclear" as const,
                    dot: "bg-amber-500",
                  },
                  {
                    label: "Missing Information",
                    count: displayReqCount(missingInformation.length),
                    filter: "missing" as const,
                    dot: "bg-red-500",
                  },
                ].map((row) => (
                  <button
                    key={row.label}
                    type="button"
                    onClick={() => onNavigateRequirements?.(row.filter)}
                    className="flex w-full items-center justify-between rounded-md px-2.5 py-2 text-left transition-colors hover:bg-slate-50 cursor-pointer"
                  >
                    <span className="inline-flex items-center gap-2 text-slate-700">
                      <span
                        className={cn("h-2 w-2 rounded-full", row.dot)}
                      />
                      {row.label}
                    </span>
                    <span className="font-semibold tabular-nums text-foreground">
                      {row.count}
                    </span>
                  </button>
                ))}
              </CardContent>
            </Card>

            {/* C. Clarifications Summary */}
            <Card>
              <CardHeader className="pb-3">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <MessageCircleQuestion className="h-4 w-4 text-primary" />
                    <CardTitle className="text-sm">
                      Clarifications Summary
                    </CardTitle>
                  </div>
                  {onNavigateClarifications ? (
                    <button
                      type="button"
                      onClick={() => onNavigateClarifications("all")}
                      className="text-xs font-medium text-primary hover:underline cursor-pointer"
                    >
                      Open
                    </button>
                  ) : null}
                </div>
              </CardHeader>
              <CardContent className="space-y-2 text-xs">
                {[
                  {
                    label: "Total Clarifications",
                    count: displayClarCount(clarifications.length),
                    filter: "all" as const,
                    dot: "bg-indigo-500",
                  },
                  {
                    label: "Pending Response",
                    count: displayClarCount(pendingClarifications),
                    filter: "pending" as const,
                    dot: "bg-amber-500",
                  },
                  {
                    label: "Answered · Needs Review",
                    count: displayClarCount(answeredClarifications),
                    filter: "answered" as const,
                    dot: "bg-indigo-400",
                  },
                  {
                    label: "Resolved",
                    count: displayClarCount(resolvedClarifications),
                    filter: "resolved" as const,
                    dot: "bg-emerald-500",
                  },
                ].map((row) => (
                  <button
                    key={row.label}
                    type="button"
                    onClick={() => onNavigateClarifications?.(row.filter)}
                    className="flex w-full items-center justify-between rounded-md px-2.5 py-2 text-left transition-colors hover:bg-slate-50 cursor-pointer"
                  >
                    <span className="inline-flex items-center gap-2 text-slate-700">
                      <span
                        className={cn("h-2 w-2 rounded-full", row.dot)}
                      />
                      {row.label}
                    </span>
                    <span className="font-semibold tabular-nums text-foreground">
                      {row.count}
                    </span>
                  </button>
                ))}
              </CardContent>
            </Card>
          </div>

          {/* D & F. Missing Information & Outstanding Checklist Tasks */}
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <Card>
              <CardHeader className="pb-3">
                <CardTitle className="text-sm">
                  Open Missing Information
                </CardTitle>
                <CardDescription>
                  Unresolved gaps affecting scope clarity.
                </CardDescription>
              </CardHeader>
              <CardContent>
                {openMissingInfo.length === 0 ? (
                  <p className="text-xs text-muted-foreground">
                    {requirementsServiceAvailable
                      ? "No open missing information items."
                      : "No missing information data loaded yet."}
                  </p>
                ) : (
                  <ul className="space-y-2 text-xs">
                    {openMissingInfo.slice(0, 4).map((gap) => {
                      const relatedCodes = gap.relatedRequirementIds
                        .map((id) => reqById.get(id)?.code)
                        .filter((c): c is string => Boolean(c));
                      return (
                        <li
                          key={gap.id}
                          className="rounded-md border border-red-200/70 bg-red-50/40 p-2.5 space-y-1"
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span className="font-medium text-foreground truncate">
                              {gap.title}
                            </span>
                            <Badge
                              variant="destructive"
                              className="capitalize text-[10px]"
                            >
                              {gap.severity}
                            </Badge>
                          </div>
                          {relatedCodes.length > 0 ? (
                            <p className="text-[11px] text-muted-foreground font-mono">
                              Linked: {relatedCodes.join(", ")}
                            </p>
                          ) : null}
                        </li>
                      );
                    })}
                  </ul>
                )}
              </CardContent>
            </Card>

            <Card>
              <CardHeader className="pb-3">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <CheckSquare className="h-4 w-4 text-primary" />
                    <CardTitle className="text-sm">
                      Outstanding Tasks
                    </CardTitle>
                  </div>
                  {onNavigateTab ? (
                    <button
                      type="button"
                      onClick={() => onNavigateTab("checklist")}
                      className="text-xs font-medium text-primary hover:underline cursor-pointer"
                    >
                      Open
                    </button>
                  ) : null}
                </div>
                <CardDescription>
                  Development preparation checklist status.
                </CardDescription>
              </CardHeader>
              <CardContent className="space-y-3">
                <div className="flex items-center justify-between text-xs">
                  <span className="text-muted-foreground">
                    {checklistTasks.length > 0
                      ? `${completedTasks} of ${checklistTasks.length} completed`
                      : checklistServiceAvailable
                        ? "0 tasks created"
                        : "No tasks loaded yet"}
                  </span>
                  <span className="font-semibold tabular-nums text-foreground">
                    {checklistTasks.length > 0 ? `${checklistPct}%` : "—"}
                  </span>
                </div>
                <ProgressBar
                  value={checklistPct}
                  indicatorClassName={
                    checklistPct === 100 ? "bg-emerald-500" : "bg-indigo-600"
                  }
                  className="h-1.5"
                />
                {outstandingTasks.length > 0 ? (
                  <ul className="space-y-1.5 pt-1 text-xs">
                    {outstandingTasks.slice(0, 3).map((task) => (
                      <li
                        key={task.id}
                        className="flex items-center justify-between gap-2 text-slate-700"
                      >
                        <span className="truncate">{task.title}</span>
                        <Badge variant="outline" className="capitalize text-[10px]">
                          {task.status.replaceAll("_", " ")}
                        </Badge>
                      </li>
                    ))}
                  </ul>
                ) : null}
              </CardContent>
            </Card>
          </div>
        </div>
      </div>
    </div>
  );
}
