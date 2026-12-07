"use client";

import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  AlertCircle,
  ArrowLeft,
  ArrowRight,
  Building2,
  CheckCircle2,
  CheckSquare,
  Clock,
  FileText,
  Layers,
  ListChecks,
  Loader2,
  MessageCircleQuestion,
  Pencil,
  ShieldCheck,
  Sparkles,
  X,
} from "lucide-react";
import { ProjectBriefWorkspace } from "@/components/brief/project-brief-workspace";
import { ChecklistWorkspace } from "@/components/checklist/checklist-workspace";
import { ReadinessWorkspace } from "@/components/checklist/readiness-workspace";
import { ClarificationsWorkspace } from "@/components/clarifications/clarifications-workspace";
import { ProjectStatusBadge } from "@/components/dashboard/project-status-badge";
import { RequirementsWorkspace } from "@/components/requirements/requirements-workspace";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { CircularProgress, ProgressBar } from "@/components/ui/progress";
import { Textarea } from "@/components/ui/textarea";
import type { ProjectOverviewData } from "@/lib/projects/load-project-overview";
import { cn } from "@/lib/utils";
import {
  runAnalysisRequestSchema,
  updateProjectInputSchema,
} from "@/lib/validation";

type WorkspaceTab =
  | "overview"
  | "requirements"
  | "clarifications"
  | "brief"
  | "checklist"
  | "readiness";

const TABS: {
  id: WorkspaceTab;
  label: string;
  description: string;
  icon: React.ComponentType<{ className?: string }>;
}[] = [
  {
    id: "overview",
    label: "Overview",
    description: "Project summary, metrics, and analysis input",
    icon: Layers,
  },
  {
    id: "requirements",
    label: "Requirements",
    description: "Extracted requirements and missing information",
    icon: ListChecks,
  },
  {
    id: "clarifications",
    label: "Clarifications",
    description: "Client questions and stakeholder responses",
    icon: MessageCircleQuestion,
  },
  {
    id: "brief",
    label: "Project Brief",
    description: "Structured brief compiled from approved scope",
    icon: FileText,
  },
  {
    id: "checklist",
    label: "Checklist",
    description: "Implementation tasks from approved requirements",
    icon: CheckSquare,
  },
  {
    id: "readiness",
    label: "Readiness",
    description: "Verification score and blocker breakdown",
    icon: ShieldCheck,
  },
];

export interface ProjectWorkspaceShellProps {
  projectId: string;
  overview: ProjectOverviewData;
  initialTab?: string;
  initialRequirementId?: string;
}

const VALID_TABS: WorkspaceTab[] = [
  "overview",
  "requirements",
  "clarifications",
  "brief",
  "checklist",
  "readiness",
];

function formatDate(isoDate: string): string {
  const date = new Date(isoDate);
  if (Number.isNaN(date.getTime())) return "—";
  return new Intl.DateTimeFormat("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
  }).format(date);
}

function computePercentage(part: number | null, total: number | null): number | null {
  if (part === null || total === null || total === 0) return null;
  return Math.round((part / total) * 100);
}

export function ProjectWorkspaceShell({
  projectId,
  overview,
  initialTab,
  initialRequirementId,
}: ProjectWorkspaceShellProps) {
  const router = useRouter();
  const { project, metrics, readinessAssessment } = overview;

  const resolvedInitialTab: WorkspaceTab = VALID_TABS.includes(
    initialTab as WorkspaceTab,
  )
    ? (initialTab as WorkspaceTab)
    : "overview";

  const [activeTab, setActiveTab] =
    React.useState<WorkspaceTab>(resolvedInitialTab);
  const [focusedRequirementId, setFocusedRequirementId] = React.useState<
    string | null
  >(initialRequirementId ?? null);
  const [reqFilter, setReqFilter] = React.useState<
    "all" | "confirmed" | "unclear" | "missing"
  >("all");
  const [clarFilter, setClarFilter] = React.useState<
    "all" | "pending" | "answered" | "resolved"
  >("all");
  const [sourceText, setSourceText] = React.useState(
    project?.rawInputText ?? "",
  );
  const [submittingAnalysis, setSubmittingAnalysis] = React.useState(false);
  const [analysisFeedback, setAnalysisFeedback] = React.useState<{
    type: "error" | "info" | "success";
    message: string;
  } | null>(null);

  // Edit Project state (enabled when project data is loaded)
  const [isEditingProject, setIsEditingProject] = React.useState(false);
  const [editName, setEditName] = React.useState(project?.name ?? "");
  const [editClientName, setEditClientName] = React.useState(
    project?.clientName ?? "",
  );
  const [editSummary, setEditSummary] = React.useState(project?.summary ?? "");
  const [savingProject, setSavingProject] = React.useState(false);
  const [editFeedback, setEditFeedback] = React.useState<string | null>(null);

  const initializedSourceProjectIdRef = React.useRef<string | null>(
    project ? project.id : null,
  );

  React.useEffect(() => {
    if (project) {
      setEditName(project.name);
      setEditClientName(project.clientName ?? "");
      setEditSummary(project.summary);
      if (initializedSourceProjectIdRef.current !== project.id) {
        initializedSourceProjectIdRef.current = project.id;
        setSourceText(project.rawInputText);
      }
    }
  }, [project]);

  const handleSaveProject = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!project || savingProject) return;

    setEditFeedback(null);
    const parsed = updateProjectInputSchema.safeParse({
      name: editName,
      clientName: editClientName.trim() || null,
      summary: editSummary,
    });

    if (!parsed.success) {
      setEditFeedback(
        parsed.error.issues[0]?.message ?? "Please check the project fields.",
      );
      return;
    }

    setSavingProject(true);
    try {
      const response = await fetch(`/api/projects/${projectId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(parsed.data),
      });
      const payload = (await response.json()) as {
        ok: boolean;
        error?: { message?: string };
      };

      if (!response.ok || !payload.ok) {
        setEditFeedback(
          payload.error?.message ?? "Unable to update project details.",
        );
        return;
      }

      setIsEditingProject(false);
      router.refresh();
    } catch {
      setEditFeedback("Network error while saving project details.");
    } finally {
      setSavingProject(false);
    }
  };

  const handleRunAnalysis = async () => {
    if (submittingAnalysis) return;
    setAnalysisFeedback(null);

    const parsed = runAnalysisRequestSchema.safeParse({
      projectId,
      sourceText,
      sourceLabel: project?.name ?? "Workspace Input",
      sourceType: "document",
    });

    if (!parsed.success) {
      setAnalysisFeedback({
        type: "error",
        message:
          parsed.error.issues[0]?.message ??
          "Please enter project requirements to analyze.",
      });
      return;
    }

    setSubmittingAnalysis(true);
    try {
      const response = await fetch("/api/analysis", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(parsed.data),
      });
      const payload = (await response.json()) as {
        ok?: boolean;
        error?: {
          message?: string;
          details?: { issues?: Array<{ message?: string }> };
        };
      };

      if (!response.ok || !payload.ok) {
        const specificIssue = payload.error?.details?.issues?.[0]?.message;
        setAnalysisFeedback({
          type: response.status === 501 ? "info" : "error",
          message:
            specificIssue ??
            payload.error?.message ??
            "Unable to run requirement analysis right now.",
        });
        return;
      }

      setAnalysisFeedback({
        type: "success",
        message: "Analysis completed. Refreshing workspace metrics...",
      });
      router.refresh();
    } catch {
      setAnalysisFeedback({
        type: "error",
        message: "Unable to reach the analysis service. Please try again.",
      });
    } finally {
      setSubmittingAnalysis(false);
    }
  };

  const approvalPct = computePercentage(
    metrics.approvedRequirements,
    metrics.totalRequirements,
  );
  const clarificationPct = computePercentage(
    metrics.resolvedClarifications,
    metrics.totalClarifications,
  );
  const checklistPct = computePercentage(
    metrics.completedTasks,
    metrics.totalTasks,
  );
  const confirmedPct = computePercentage(
    metrics.confirmedRequirements,
    metrics.totalRequirements,
  );

  const statItems = [
    {
      label: "Total Requirements",
      value: metrics.totalRequirements,
      hint: "Extracted from inputs",
      icon: ListChecks,
      iconClass: "bg-indigo-50 text-indigo-600",
    },
    {
      label: "Approved Requirements",
      value: metrics.approvedRequirements,
      hint: "Developer verified",
      icon: CheckCircle2,
      iconClass: "bg-emerald-50 text-emerald-600",
    },
    {
      label: "Pending Approvals",
      value: metrics.pendingApprovals,
      hint: "Awaiting sign-off",
      icon: Clock,
      iconClass: "bg-amber-50 text-amber-600",
    },
    {
      label: "Pending Clarifications",
      value: metrics.pendingClarifications,
      hint: "Open client questions",
      icon: MessageCircleQuestion,
      iconClass: "bg-violet-50 text-violet-600",
    },
  ];

  const progressRows = [
    {
      label: "Requirements Analysed",
      value: confirmedPct,
      detail:
        metrics.totalRequirements !== null
          ? `${metrics.confirmedRequirements ?? 0} confirmed of ${metrics.totalRequirements}`
          : "Not analyzed yet",
      barColor: "bg-indigo-500",
    },
    {
      label: "Requirements Approved",
      value: approvalPct,
      detail:
        metrics.totalRequirements !== null
          ? `${metrics.approvedRequirements ?? 0} of ${metrics.totalRequirements} approved`
          : "Awaiting requirements",
      barColor: "bg-emerald-500",
    },
    {
      label: "Clarifications Resolved",
      value: clarificationPct,
      detail:
        metrics.totalClarifications !== null
          ? `${metrics.resolvedClarifications ?? 0} of ${metrics.totalClarifications} resolved`
          : "No clarifications tracked",
      barColor: "bg-violet-500",
    },
    {
      label: "Checklist Completion",
      value: checklistPct,
      detail:
        metrics.totalTasks !== null
          ? `${metrics.completedTasks ?? 0} of ${metrics.totalTasks} tasks done`
          : "No tasks created",
      barColor: "bg-sky-500",
    },
  ];

  const moduleCountLabel = (id: WorkspaceTab): string | null => {
    switch (id) {
      case "requirements":
        return metrics.totalRequirements !== null
          ? String(metrics.totalRequirements)
          : null;
      case "clarifications":
        return metrics.totalClarifications !== null
          ? String(metrics.totalClarifications)
          : null;
      case "checklist":
        return metrics.totalTasks !== null ? String(metrics.totalTasks) : null;
      case "readiness":
        return metrics.readinessScore !== null
          ? `${Math.round(metrics.readinessScore)}%`
          : null;
      default:
        return null;
    }
  };

  return (
    <div className="space-y-6">
      {/* Section 1: Project Header */}
      <header className="space-y-4 border-b border-border pb-5 print:hidden">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <Button asChild variant="ghost" size="sm" className="-ml-2">
            <Link href="/projects">
              <ArrowLeft className="h-4 w-4" />
              <span>All Projects</span>
            </Link>
          </Button>

          {project ? (
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => setIsEditingProject((prev) => !prev)}
            >
              {isEditingProject ? (
                <>
                  <X className="h-3.5 w-3.5" />
                  <span>Close Editor</span>
                </>
              ) : (
                <>
                  <Pencil className="h-3.5 w-3.5" />
                  <span>Edit Project</span>
                </>
              )}
            </Button>
          ) : null}
        </div>

        <div className="flex flex-col gap-3 lg:flex-row lg:items-start lg:justify-between">
          <div className="space-y-1.5 min-w-0">
            <div className="flex flex-wrap items-center gap-2.5">
              <h1 className="text-2xl font-semibold tracking-tight text-foreground">
                {project ? project.name : "Project Workspace"}
              </h1>
              {project ? <ProjectStatusBadge status={project.status} /> : null}
            </div>
            <p className="text-sm text-muted-foreground max-w-3xl">
              {project?.summary
                ? project.summary
                : "Central workspace for requirement analysis, clarifications, structured brief authoring, and readiness verification."}
            </p>
          </div>

          {project ? (
            <div className="flex flex-wrap items-center gap-4 text-xs text-muted-foreground shrink-0">
              {project.clientName ? (
                <span className="inline-flex items-center gap-1.5">
                  <Building2 className="h-3.5 w-3.5" />
                  <span>{project.clientName}</span>
                </span>
              ) : null}
              <span className="inline-flex items-center gap-1.5">
                <Clock className="h-3.5 w-3.5" />
                <span>Updated {formatDate(project.updatedAt)}</span>
              </span>
            </div>
          ) : null}
        </div>

        {isEditingProject && project ? (
          <Card className="bg-slate-50/60">
            <form onSubmit={(e) => void handleSaveProject(e)}>
              <CardHeader className="pb-3">
                <CardTitle className="text-sm">Edit Project Details</CardTitle>
              </CardHeader>
              <CardContent className="space-y-3">
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <div className="space-y-1.5">
                    <Label htmlFor="edit-project-name">Project Name</Label>
                    <Input
                      id="edit-project-name"
                      value={editName}
                      onChange={(e) => setEditName(e.target.value)}
                      placeholder="Project name"
                      required
                    />
                  </div>
                  <div className="space-y-1.5">
                    <Label htmlFor="edit-client-name">Client / Stakeholder</Label>
                    <Input
                      id="edit-client-name"
                      value={editClientName}
                      onChange={(e) => setEditClientName(e.target.value)}
                      placeholder="Client name"
                    />
                  </div>
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="edit-project-summary">Project Description</Label>
                  <Input
                    id="edit-project-summary"
                    value={editSummary}
                    onChange={(e) => setEditSummary(e.target.value)}
                    placeholder="Short project description"
                  />
                </div>
                {editFeedback ? (
                  <p className="text-xs text-red-600">{editFeedback}</p>
                ) : null}
              </CardContent>
              <CardFooter className="justify-end gap-2 pt-2">
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  onClick={() => setIsEditingProject(false)}
                >
                  Cancel
                </Button>
                <Button type="submit" size="sm" disabled={savingProject}>
                  {savingProject ? "Saving..." : "Save Changes"}
                </Button>
              </CardFooter>
            </form>
          </Card>
        ) : null}
      </header>

      {/* Section 4: Workspace Navigation */}
      <nav
        aria-label="Project workspace modules"
        className="flex items-center gap-1.5 overflow-x-auto border-b border-border pb-2 print:hidden"
      >
        {TABS.map((tab) => {
          const Icon = tab.icon;
          const isActive = activeTab === tab.id;
          const count = moduleCountLabel(tab.id);
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => setActiveTab(tab.id)}
              className={cn(
                "inline-flex shrink-0 items-center gap-2 rounded-lg px-3 py-2 text-sm font-medium transition-colors cursor-pointer",
                isActive
                  ? "bg-accent text-accent-foreground"
                  : "text-muted-foreground hover:bg-secondary hover:text-foreground",
              )}
            >
              <Icon className="h-4 w-4" />
              <span>{tab.label}</span>
              {count !== null ? (
                <span
                  className={cn(
                    "rounded-md px-1.5 py-0.5 text-[11px] tabular-nums",
                    isActive
                      ? "bg-white/80 text-indigo-700"
                      : "bg-slate-100 text-slate-600",
                  )}
                >
                  {count}
                </span>
              ) : null}
            </button>
          );
        })}
      </nav>

      {/* Overview Tab */}
      {activeTab === "overview" ? (
        <div className="space-y-6">
          {/* Section 2: Project Statistics */}
          <section aria-label="Project statistics">
            <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 rounded-xl border border-border bg-card shadow-xs divide-y sm:divide-y-0 sm:divide-x divide-border overflow-hidden">
              {statItems.map((item, idx) => {
                const Icon = item.icon;
                return (
                  <div
                    key={item.label}
                    className={cn(
                      "p-4 sm:p-5 space-y-2.5",
                      idx >= 2 && "sm:border-t xl:border-t-0 border-border",
                    )}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-medium text-muted-foreground">
                        {item.label}
                      </span>
                      <span
                        className={cn(
                          "inline-flex h-7 w-7 items-center justify-center rounded-md",
                          item.iconClass,
                        )}
                      >
                        <Icon className="h-3.5 w-3.5" />
                      </span>
                    </div>
                    <div className="flex items-baseline justify-between gap-2">
                      <span className="text-2xl font-semibold tabular-nums text-foreground">
                        {item.value !== null ? item.value : "—"}
                      </span>
                      <span className="text-xs text-muted-foreground">
                        {item.hint}
                      </span>
                    </div>
                  </div>
                );
              })}
            </div>
          </section>

          <div className="grid grid-cols-1 gap-6 lg:grid-cols-12 items-start">
            <div className="space-y-6 lg:col-span-7 min-w-0">
              {/* Section 3: Project Progress */}
              <Card>
                <CardHeader className="pb-4">
                  <CardTitle className="text-base">Project Progress</CardTitle>
                  <CardDescription>
                    Completion across requirement analysis, approvals, clarifications, and checklist tasks.
                  </CardDescription>
                </CardHeader>
                <CardContent className="space-y-4">
                  {progressRows.map((row) => (
                    <div key={row.label} className="space-y-1.5">
                      <div className="flex items-center justify-between gap-2 text-xs">
                        <span className="font-medium text-foreground">
                          {row.label}
                        </span>
                        <span className="text-muted-foreground tabular-nums">
                          {row.detail}
                        </span>
                      </div>
                      <ProgressBar
                        value={row.value ?? 0}
                        indicatorClassName={
                          row.value !== null ? row.barColor : "bg-slate-200"
                        }
                        className="h-1.5"
                        label={row.label}
                      />
                    </div>
                  ))}
                </CardContent>
              </Card>

              {/* Preserved Source Material / Requirement Analysis Workflow */}
              <Card>
                <CardHeader className="pb-4">
                  <div className="flex items-center gap-2.5">
                    <span className="inline-flex h-8 w-8 items-center justify-center rounded-lg bg-indigo-50 text-indigo-600">
                      <Sparkles className="h-4 w-4" />
                    </span>
                    <div>
                      <CardTitle className="text-base">
                        Requirement Analysis Input
                      </CardTitle>
                      <CardDescription>
                        Paste discovery notes or client specifications to extract requirements and identify gaps.
                      </CardDescription>
                    </div>
                  </div>
                </CardHeader>
                <CardContent className="space-y-4">
                  <Textarea
                    value={sourceText}
                    onChange={(e) => setSourceText(e.target.value)}
                    placeholder="Paste client notes, transcripts, or requirements..."
                    className="min-h-40 leading-relaxed"
                  />
                  {analysisFeedback ? (
                    <div
                      role="status"
                      className={cn(
                        "flex items-start gap-2 rounded-lg border px-3 py-2.5 text-xs",
                        analysisFeedback.type === "error"
                          ? "border-red-200 bg-red-50 text-red-800"
                          : analysisFeedback.type === "success"
                            ? "border-emerald-200 bg-emerald-50 text-emerald-800"
                            : "border-indigo-200 bg-indigo-50 text-indigo-800",
                      )}
                    >
                      <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" />
                      <span>{analysisFeedback.message}</span>
                    </div>
                  ) : null}
                  <Button
                    type="button"
                    disabled={submittingAnalysis}
                    onClick={() => void handleRunAnalysis()}
                  >
                    {submittingAnalysis ? (
                      <>
                        <Loader2 className="h-4 w-4 animate-spin" />
                        <span>Analyzing...</span>
                      </>
                    ) : (
                      <>
                        <Sparkles className="h-4 w-4" />
                        <span>Run Requirement Analysis</span>
                      </>
                    )}
                  </Button>
                </CardContent>
              </Card>
            </div>

            {/* Right Column: Readiness Summary + Workspace Modules */}
            <div className="space-y-6 lg:col-span-5 min-w-0">
              <Card>
                <CardHeader className="pb-3">
                  <div className="flex items-center justify-between gap-2">
                    <CardTitle className="text-base">Readiness Summary</CardTitle>
                    <button
                      type="button"
                      onClick={() => setActiveTab("readiness")}
                      className="text-xs font-medium text-primary hover:underline cursor-pointer"
                    >
                      View details
                    </button>
                  </div>
                  <CardDescription>
                    Pre-development brief verification score.
                  </CardDescription>
                </CardHeader>
                <CardContent>
                  <div className="flex items-center gap-4 rounded-lg border border-border/80 bg-slate-50/70 p-4">
                    <CircularProgress
                      value={metrics.readinessScore ?? 0}
                      size={78}
                      strokeWidth={7}
                      indicatorClassName={
                        metrics.readinessScore === null
                          ? "text-slate-300"
                          : metrics.readinessScore >= 85
                            ? "text-emerald-500"
                            : metrics.readinessScore >= 50
                              ? "text-indigo-600"
                              : "text-amber-500"
                      }
                      label="Project readiness score"
                    />
                    <div className="space-y-1 min-w-0">
                      <p className="text-sm font-semibold text-foreground">
                        {metrics.readinessScore !== null
                          ? readinessAssessment?.isBriefReady
                            ? "Brief Ready"
                            : "In Verification"
                          : "Not Assessed Yet"}
                      </p>
                      <p className="text-xs text-muted-foreground leading-relaxed">
                        {metrics.readinessScore !== null
                          ? `${readinessAssessment?.reasons.length ?? 0} readiness check(s) evaluated.`
                          : "Run requirement analysis and review items to compute readiness."}
                      </p>
                    </div>
                  </div>
                </CardContent>
              </Card>

              <Card>
                <CardHeader className="pb-3">
                  <CardTitle className="text-base">Workspace Modules</CardTitle>
                  <CardDescription>
                    Jump directly to any stage of the project workflow.
                  </CardDescription>
                </CardHeader>
                <CardContent className="p-0">
                  <ul className="divide-y divide-border">
                    {TABS.filter((tab) => tab.id !== "overview").map((tab) => {
                      const Icon = tab.icon;
                      const count = moduleCountLabel(tab.id);
                      return (
                        <li key={tab.id}>
                          <button
                            type="button"
                            onClick={() => setActiveTab(tab.id)}
                            className="group flex w-full items-center justify-between gap-3 px-5 py-3 text-left transition-colors hover:bg-slate-50/80 cursor-pointer"
                          >
                            <div className="flex items-center gap-3 min-w-0">
                              <span className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-md bg-slate-100 text-slate-600 group-hover:bg-indigo-50 group-hover:text-indigo-600 transition-colors">
                                <Icon className="h-4 w-4" />
                              </span>
                              <div className="min-w-0">
                                <p className="text-sm font-medium text-foreground truncate">
                                  {tab.label}
                                </p>
                                <p className="text-xs text-muted-foreground truncate">
                                  {tab.description}
                                </p>
                              </div>
                            </div>
                            <div className="flex items-center gap-2 shrink-0">
                              {count !== null ? (
                                <span className="text-xs font-medium tabular-nums text-muted-foreground">
                                  {count}
                                </span>
                              ) : null}
                              <ArrowRight className="h-4 w-4 text-muted-foreground group-hover:text-primary transition-colors" />
                            </div>
                          </button>
                        </li>
                      );
                    })}
                  </ul>
                </CardContent>
              </Card>
            </div>
          </div>
        </div>
      ) : null}

      {/* Phase 3: Requirements Management */}
      {activeTab === "requirements" ? (
        <RequirementsWorkspace
          projectId={projectId}
          projectName={project?.name ?? "Project Workspace"}
          initialRequirements={overview.requirements}
          initialMissingInfo={overview.missingInformation}
          serviceAvailable={overview.requirementsServiceAvailable}
          selectedRequirementId={focusedRequirementId}
          initialTypeFilter={reqFilter}
          onDataChange={() => router.refresh()}
          onGoToOverview={() => setActiveTab("overview")}
        />
      ) : null}

      {/* Phase 4: Clarifications Management */}
      {activeTab === "clarifications" ? (
        <ClarificationsWorkspace
          mode="project"
          projectId={projectId}
          projectName={project?.name ?? "Project Workspace"}
          initialClarifications={overview.clarifications}
          requirements={overview.requirements}
          missingInformation={overview.missingInformation}
          serviceAvailable={overview.clarificationsServiceAvailable}
          initialStatusFilter={clarFilter}
          onDataChange={() => router.refresh()}
          onNavigateToRequirement={(reqId) => {
            setFocusedRequirementId(reqId);
            setReqFilter("all");
            setActiveTab("requirements");
          }}
        />
      ) : null}

      {/* Phase 5: Project Brief */}
      {activeTab === "brief" ? (
        <ProjectBriefWorkspace
          projectId={projectId}
          project={project}
          initialBrief={overview.brief}
          requirements={overview.requirements}
          missingInformation={overview.missingInformation}
          clarifications={overview.clarifications}
          onDataChange={() => router.refresh()}
          onNavigateToSection={(tab) => setActiveTab(tab)}
        />
      ) : null}

      {/* Phase 5: Interactive Development Checklist */}
      {activeTab === "checklist" ? (
        <ChecklistWorkspace
          projectId={projectId}
          projectName={project?.name ?? "Project Workspace"}
          initialTasks={overview.checklistTasks}
          requirements={overview.requirements}
          serviceAvailable={overview.checklistServiceAvailable}
          onDataChange={() => router.refresh()}
          onGoToRequirements={() => {
            setReqFilter("all");
            setActiveTab("requirements");
          }}
        />
      ) : null}

      {/* Phase 5: Project Readiness */}
      {activeTab === "readiness" ? (
        <ReadinessWorkspace
          projectId={projectId}
          projectName={project?.name ?? "Project Workspace"}
          initialAssessment={readinessAssessment}
          requirements={overview.requirements}
          missingInformation={overview.missingInformation}
          clarifications={overview.clarifications}
          checklistTasks={overview.checklistTasks}
          requirementsServiceAvailable={overview.requirementsServiceAvailable}
          clarificationsServiceAvailable={overview.clarificationsServiceAvailable}
          checklistServiceAvailable={overview.checklistServiceAvailable}
          onDataChange={() => router.refresh()}
          onNavigateRequirements={(filter = "all") => {
            setReqFilter(filter);
            setActiveTab("requirements");
          }}
          onNavigateClarifications={(filter = "all") => {
            setClarFilter(filter);
            setActiveTab("clarifications");
          }}
          onNavigateTab={(tab) => setActiveTab(tab)}
        />
      ) : null}
    </div>
  );
}
