"use client";

import * as React from "react";
import {
  AlertCircle,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  FileText,
  Loader2,
  Printer,
  RefreshCw,
  Sparkles,
  X,
} from "lucide-react";
import { BriefSection } from "@/components/brief/BriefSection";
import { ClarificationStatusBadge } from "@/components/clarifications/clarification-status-badge";
import { ProjectStatusBadge } from "@/components/dashboard/project-status-badge";
import { EmptyState } from "@/components/layout/empty-state";
import { RequirementStatusBadge } from "@/components/requirements/RequirementStatusBadge";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import type {
  BriefStatus,
  ClarificationQuestion,
  MissingInformation,
  Project,
  Requirement,
  RequirementBrief,
  RequirementCategory,
} from "@/types";

export interface ProjectBriefWorkspaceProps {
  projectId: string;
  project: Project | null;
  initialBrief: RequirementBrief | null;
  requirements: Requirement[];
  missingInformation: MissingInformation[];
  clarifications: ClarificationQuestion[];
  onDataChange?: () => void;
  onNavigateToSection?: (
    tab: "overview" | "requirements" | "clarifications",
  ) => void;
}

const BRIEF_STATUS_DISPLAY: Record<
  BriefStatus,
  { label: string; variant: "secondary" | "warning" | "success" }
> = {
  draft: { label: "Draft Brief", variant: "secondary" },
  ready_for_review: { label: "Ready for Review", variant: "warning" },
  finalized: { label: "Finalized", variant: "success" },
};

const CATEGORY_LABELS: Record<RequirementCategory, string> = {
  functional: "Functional",
  non_functional: "Non-Functional",
  technical: "Technical",
  constraint: "Constraint",
  ux: "UX & Design",
};

function formatDate(isoDate: string | null | undefined): string {
  if (!isoDate) return "—";
  const date = new Date(isoDate);
  if (Number.isNaN(date.getTime())) return "—";
  return new Intl.DateTimeFormat("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
  }).format(date);
}

export function ProjectBriefWorkspace({
  projectId,
  project,
  initialBrief,
  requirements,
  missingInformation,
  clarifications,
  onDataChange,
  onNavigateToSection,
}: ProjectBriefWorkspaceProps) {
  const [brief, setBrief] = React.useState<RequirementBrief | null>(
    initialBrief,
  );
  const [generating, setGenerating] = React.useState(false);
  const [refreshing, setRefreshing] = React.useState(false);
  const [instructionsExpanded, setInstructionsExpanded] = React.useState(false);
  const [feedback, setFeedback] = React.useState<{
    type: "error" | "success";
    message: string;
  } | null>(null);

  React.useEffect(() => {
    setBrief(initialBrief);
  }, [initialBrief]);

  const functionalReqs = React.useMemo(
    () => requirements.filter((r) => r.category === "functional"),
    [requirements],
  );
  const nonFunctionalReqs = React.useMemo(
    () => requirements.filter((r) => r.category === "non_functional"),
    [requirements],
  );
  const confirmedReqs = React.useMemo(
    () => requirements.filter((r) => r.classification === "confirmed"),
    [requirements],
  );
  const unclearReqs = React.useMemo(
    () => requirements.filter((r) => r.classification === "unclear"),
    [requirements],
  );
  const constraintAndTechReqs = React.useMemo(
    () =>
      requirements.filter(
        (r) =>
          r.category === "constraint" ||
          r.category === "technical" ||
          r.category === "ux",
      ),
    [requirements],
  );

  const sortedBriefSections = React.useMemo(
    () => (brief ? [...brief.sections].sort((a, b) => a.order - b.order) : []),
    [brief],
  );

  const objectiveSections = React.useMemo(
    () =>
      sortedBriefSections.filter(
        (s) => s.key === "overview" || s.key === "scope",
      ),
    [sortedBriefSections],
  );

  const additionalBriefSections = React.useMemo(
    () =>
      sortedBriefSections.filter(
        (s) => s.key !== "overview" && s.key !== "scope",
      ),
    [sortedBriefSections],
  );

  const hasAnyDocumentContent =
    Boolean(project) ||
    Boolean(brief) ||
    requirements.length > 0 ||
    missingInformation.length > 0 ||
    clarifications.length > 0;

  const outlineItems = React.useMemo(() => {
    const list: { id: string; label: string; visible: boolean }[] = [
      { id: "brief-overview", label: "1. Project Overview", visible: Boolean(project || brief) },
      {
        id: "brief-objectives",
        label: "2. Project Objectives",
        visible: objectiveSections.length > 0 || Boolean(project?.summary),
      },
      {
        id: "brief-instructions",
        label: "3. Original Client Instructions",
        visible: Boolean(project?.rawInputText.trim()),
      },
      {
        id: "brief-functional",
        label: "4. Functional Requirements",
        visible: functionalReqs.length > 0,
      },
      {
        id: "brief-non-functional",
        label: "5. Non-Functional Requirements",
        visible: nonFunctionalReqs.length > 0,
      },
      {
        id: "brief-confirmed",
        label: "6. Confirmed Requirements",
        visible: confirmedReqs.length > 0,
      },
      {
        id: "brief-unclear",
        label: "7. Unclear Requirements",
        visible: unclearReqs.length > 0,
      },
      {
        id: "brief-missing",
        label: "8. Missing Information",
        visible: missingInformation.length > 0,
      },
      {
        id: "brief-clarifications",
        label: "9. Clarifications & Responses",
        visible: clarifications.length > 0,
      },
      {
        id: "brief-constraints",
        label: "10. Constraints & Notes",
        visible:
          constraintAndTechReqs.length > 0 ||
          additionalBriefSections.length > 0,
      },
    ];
    return list.filter((item) => item.visible);
  }, [
    project,
    brief,
    objectiveSections.length,
    functionalReqs.length,
    nonFunctionalReqs.length,
    confirmedReqs.length,
    unclearReqs.length,
    missingInformation.length,
    clarifications.length,
    constraintAndTechReqs.length,
    additionalBriefSections.length,
  ]);

  const handleGenerateBrief = async () => {
    if (generating) return;
    setFeedback(null);
    setGenerating(true);

    try {
      const response = await fetch("/api/brief", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          projectId,
          title: project ? `${project.name} — Project Brief` : undefined,
          includeUnresolvedBlockers: true,
        }),
      });

      const payload = (await response.json()) as {
        ok: boolean;
        data?: { brief?: RequirementBrief };
        error?: { message?: string };
      };

      if (!response.ok || !payload.ok || !payload.data?.brief) {
        setFeedback({
          type: "error",
          message:
            payload.error?.message ?? "Unable to generate project brief.",
        });
        return;
      }

      setBrief(payload.data.brief);
      setFeedback({
        type: "success",
        message: `Generated project brief v${payload.data.brief.version}.`,
      });
      onDataChange?.();
    } catch {
      setFeedback({
        type: "error",
        message: "Network error while generating project brief.",
      });
    } finally {
      setGenerating(false);
    }
  };

  const handleRefreshBrief = async () => {
    if (refreshing) return;
    setFeedback(null);
    setRefreshing(true);

    try {
      const response = await fetch(
        `/api/brief?projectId=${encodeURIComponent(projectId)}`,
      );
      const payload = (await response.json()) as {
        ok: boolean;
        data?: { brief?: RequirementBrief | null };
        error?: { message?: string };
      };

      if (!response.ok || !payload.ok) {
        setFeedback({
          type: "error",
          message: payload.error?.message ?? "Unable to load project brief.",
        });
        return;
      }

      setBrief(payload.data?.brief ?? null);
    } catch {
      setFeedback({
        type: "error",
        message: "Network error while refreshing project brief.",
      });
    } finally {
      setRefreshing(false);
    }
  };

  const handleSaveSection = async (sectionId: string, nextContent: string) => {
    if (!brief) return;
    setFeedback(null);

    try {
      const response = await fetch("/api/brief", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          briefId: brief.id,
          sectionId,
          content: nextContent,
        }),
      });

      const payload = (await response.json()) as {
        ok: boolean;
        data?: { brief?: RequirementBrief };
        error?: { message?: string };
      };

      if (!response.ok || !payload.ok || !payload.data?.brief) {
        setFeedback({
          type: "error",
          message:
            payload.error?.message ?? "Unable to save brief section changes.",
        });
        return;
      }

      setBrief(payload.data.brief);
      setFeedback({
        type: "success",
        message: "Brief section saved.",
      });
      onDataChange?.();
    } catch {
      setFeedback({
        type: "error",
        message: "Network error while saving brief section.",
      });
    }
  };

  const handlePrint = () => {
    if (typeof window !== "undefined") {
      window.print();
    }
  };

  return (
    <div className="space-y-6">
      {/* Header Toolbar */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between print:hidden">
        <div className="space-y-1">
          <p className="text-xs font-medium uppercase tracking-wider text-muted-foreground">
            {project?.name ?? "Project Workspace"}
          </p>
          <h2 className="text-xl font-semibold tracking-tight text-foreground">
            Project Brief
          </h2>
          <p className="text-sm text-muted-foreground">
            Consolidated requirements specification, open gaps, and stakeholder clarifications.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={refreshing}
            onClick={() => void handleRefreshBrief()}
          >
            {refreshing ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <RefreshCw className="h-3.5 w-3.5" />
            )}
            <span>Refresh</span>
          </Button>

          {hasAnyDocumentContent ? (
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={handlePrint}
            >
              <Printer className="h-3.5 w-3.5" />
              <span>Print / Save PDF</span>
            </Button>
          ) : null}

          <Button
            type="button"
            size="sm"
            disabled={generating}
            onClick={() => void handleGenerateBrief()}
          >
            {generating ? (
              <>
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
                <span>Generating...</span>
              </>
            ) : (
              <>
                <Sparkles className="h-3.5 w-3.5" />
                <span>{brief ? "Regenerate Brief" : "Generate Brief"}</span>
              </>
            )}
          </Button>
        </div>
      </div>

      {/* Feedback Banner */}
      {feedback ? (
        <div
          role="status"
          className={cn(
            "flex items-center justify-between gap-3 rounded-xl border px-4 py-3 text-xs print:hidden",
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

      {!hasAnyDocumentContent ? (
        <EmptyState
          icon={FileText}
          title="No project brief generated yet"
          description="Create or analyze project requirements first, or generate a structured project brief from approved scope."
          action={
            onNavigateToSection ? (
              <Button
                type="button"
                variant="outline"
                onClick={() => onNavigateToSection("overview")}
              >
                Go to Overview &amp; Analysis
              </Button>
            ) : undefined
          }
        />
      ) : (
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-12 items-start">
          {/* Document Outline Sidebar */}
          {outlineItems.length > 0 ? (
            <aside
              aria-label="Document outline"
              className="lg:col-span-3 lg:sticky lg:top-20 rounded-xl border border-border bg-card p-4 shadow-xs print:hidden"
            >
              <p className="mb-2.5 text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
                Document Outline
              </p>
              <nav>
                <ul className="space-y-1 text-xs">
                  {outlineItems.map((item) => (
                    <li key={item.id}>
                      <a
                        href={`#${item.id}`}
                        className="block rounded-md px-2.5 py-1.5 text-slate-600 transition-colors hover:bg-slate-100 hover:text-foreground"
                      >
                        {item.label}
                      </a>
                    </li>
                  ))}
                </ul>
              </nav>
            </aside>
          ) : null}

          {/* Main Document Surface */}
          <article
            className={cn(
              "rounded-xl border border-border bg-card shadow-xs divide-y divide-border print:border-none print:shadow-none",
              outlineItems.length > 0 ? "lg:col-span-9" : "lg:col-span-12",
            )}
          >
            {/* Document Masthead */}
            <header className="p-6 sm:p-8 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-2">
                  {brief ? (
                    <>
                      <Badge variant={BRIEF_STATUS_DISPLAY[brief.status].variant}>
                        {BRIEF_STATUS_DISPLAY[brief.status].label}
                      </Badge>
                      <Badge variant="outline" className="font-mono text-[11px]">
                        v{brief.version}
                      </Badge>
                    </>
                  ) : (
                    <Badge variant="secondary">Live Scope Compilation</Badge>
                  )}
                  {project ? <ProjectStatusBadge status={project.status} /> : null}
                </div>
                <span className="text-xs text-muted-foreground">
                  Updated {formatDate(brief?.updatedAt ?? project?.updatedAt)}
                </span>
              </div>

              <div className="space-y-1.5">
                <h3 className="text-2xl font-semibold tracking-tight text-foreground">
                  {brief?.title ?? project?.name ?? "Project Requirements Brief"}
                </h3>
                {project?.clientName ? (
                  <p className="text-sm text-muted-foreground">
                    Prepared for{" "}
                    <span className="font-medium text-foreground">
                      {project.clientName}
                    </span>
                  </p>
                ) : null}
              </div>
            </header>

            {/* 1. Project Overview */}
            {project || brief ? (
              <section id="brief-overview" className="p-6 sm:p-8 space-y-3">
                <h4 className="text-sm font-semibold uppercase tracking-wider text-indigo-700">
                  1. Project Overview
                </h4>
                <p className="text-sm leading-relaxed text-slate-700 whitespace-pre-wrap">
                  {brief?.summary ||
                    project?.summary ||
                    "No high-level project summary has been provided yet."}
                </p>
              </section>
            ) : null}

            {/* 2. Project Objectives */}
            {objectiveSections.length > 0 || project?.summary ? (
              <section id="brief-objectives" className="p-6 sm:p-8 space-y-4">
                <h4 className="text-sm font-semibold uppercase tracking-wider text-indigo-700">
                  2. Project Objectives
                </h4>
                {objectiveSections.length > 0 ? (
                  <div className="space-y-4">
                    {objectiveSections.map((section) => (
                      <BriefSection
                        key={section.id}
                        section={section}
                        onSave={handleSaveSection}
                      />
                    ))}
                  </div>
                ) : (
                  <p className="text-sm leading-relaxed text-slate-700">
                    {project?.summary}
                  </p>
                )}
              </section>
            ) : null}

            {/* 3. Original Client Instructions */}
            {project?.rawInputText.trim() ? (
              <section id="brief-instructions" className="p-6 sm:p-8 space-y-3">
                <button
                  type="button"
                  onClick={() => setInstructionsExpanded((prev) => !prev)}
                  aria-expanded={instructionsExpanded}
                  className="flex w-full items-center justify-between text-left cursor-pointer"
                >
                  <h4 className="text-sm font-semibold uppercase tracking-wider text-indigo-700">
                    3. Original Client Instructions
                  </h4>
                  <span className="inline-flex items-center gap-1 text-xs font-medium text-muted-foreground print:hidden">
                    {instructionsExpanded ? (
                      <>
                        <ChevronDown className="h-4 w-4" />
                        <span>Collapse</span>
                      </>
                    ) : (
                      <>
                        <ChevronRight className="h-4 w-4" />
                        <span>Expand source text</span>
                      </>
                    )}
                  </span>
                </button>
                {instructionsExpanded ? (
                  <blockquote className="rounded-lg border border-border bg-slate-50/70 p-4 text-sm leading-relaxed text-slate-700 whitespace-pre-wrap">
                    {project.rawInputText}
                  </blockquote>
                ) : (
                  <p className="text-xs text-muted-foreground line-clamp-2">
                    {project.rawInputText}
                  </p>
                )}
              </section>
            ) : null}

            {/* 4. Functional Requirements */}
            {functionalReqs.length > 0 ? (
              <section id="brief-functional" className="p-6 sm:p-8 space-y-4">
                <div className="flex items-center justify-between">
                  <h4 className="text-sm font-semibold uppercase tracking-wider text-indigo-700">
                    4. Functional Requirements ({functionalReqs.length})
                  </h4>
                  {onNavigateToSection ? (
                    <button
                      type="button"
                      onClick={() => onNavigateToSection("requirements")}
                      className="text-xs font-medium text-primary hover:underline cursor-pointer print:hidden"
                    >
                      Review in Requirements
                    </button>
                  ) : null}
                </div>
                <ul className="divide-y divide-border/80 rounded-lg border border-border">
                  {functionalReqs.map((req) => (
                    <li key={req.id} className="p-4 space-y-1.5">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex items-center gap-2">
                          <span className="font-mono text-xs font-semibold text-foreground bg-secondary px-1.5 py-0.5 rounded">
                            {req.code}
                          </span>
                          <span className="text-sm font-semibold text-foreground">
                            {req.title}
                          </span>
                        </div>
                        <RequirementStatusBadge
                          classification={req.classification}
                          approvalStatus={req.approvalStatus}
                          compact
                        />
                      </div>
                      <p className="text-sm text-slate-600 leading-relaxed">
                        {req.description}
                      </p>
                    </li>
                  ))}
                </ul>
              </section>
            ) : null}

            {/* 5. Non-Functional Requirements */}
            {nonFunctionalReqs.length > 0 ? (
              <section id="brief-non-functional" className="p-6 sm:p-8 space-y-4">
                <h4 className="text-sm font-semibold uppercase tracking-wider text-indigo-700">
                  5. Non-Functional Requirements ({nonFunctionalReqs.length})
                </h4>
                <ul className="divide-y divide-border/80 rounded-lg border border-border">
                  {nonFunctionalReqs.map((req) => (
                    <li key={req.id} className="p-4 space-y-1.5">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex items-center gap-2">
                          <span className="font-mono text-xs font-semibold text-foreground bg-secondary px-1.5 py-0.5 rounded">
                            {req.code}
                          </span>
                          <span className="text-sm font-semibold text-foreground">
                            {req.title}
                          </span>
                        </div>
                        <RequirementStatusBadge
                          classification={req.classification}
                          approvalStatus={req.approvalStatus}
                          compact
                        />
                      </div>
                      <p className="text-sm text-slate-600 leading-relaxed">
                        {req.description}
                      </p>
                    </li>
                  ))}
                </ul>
              </section>
            ) : null}

            {/* 6. Confirmed Requirements */}
            {confirmedReqs.length > 0 ? (
              <section id="brief-confirmed" className="p-6 sm:p-8 space-y-3">
                <h4 className="text-sm font-semibold uppercase tracking-wider text-emerald-700">
                  6. Confirmed Requirements ({confirmedReqs.length})
                </h4>
                <ul className="space-y-2">
                  {confirmedReqs.map((req) => (
                    <li
                      key={req.id}
                      className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-emerald-200/70 bg-emerald-50/30 px-4 py-2.5 text-sm"
                    >
                      <div className="flex items-center gap-2 min-w-0">
                        <span className="font-mono text-xs font-semibold">
                          {req.code}
                        </span>
                        <span className="font-medium text-foreground truncate">
                          {req.title}
                        </span>
                      </div>
                      <Badge variant="outline">
                        {CATEGORY_LABELS[req.category]}
                      </Badge>
                    </li>
                  ))}
                </ul>
              </section>
            ) : null}

            {/* 7. Unclear Requirements */}
            {unclearReqs.length > 0 ? (
              <section id="brief-unclear" className="p-6 sm:p-8 space-y-3">
                <h4 className="text-sm font-semibold uppercase tracking-wider text-amber-700">
                  7. Unclear Requirements ({unclearReqs.length})
                </h4>
                <ul className="space-y-2.5">
                  {unclearReqs.map((req) => (
                    <li
                      key={req.id}
                      className="rounded-lg border border-amber-200/80 bg-amber-50/30 p-3.5 space-y-1"
                    >
                      <div className="flex items-center gap-2">
                        <span className="font-mono text-xs font-semibold">
                          {req.code}
                        </span>
                        <span className="text-sm font-semibold text-foreground">
                          {req.title}
                        </span>
                      </div>
                      <p className="text-xs text-slate-700 leading-relaxed">
                        {req.importance.rationale || req.description}
                      </p>
                    </li>
                  ))}
                </ul>
              </section>
            ) : null}

            {/* 8. Missing Information */}
            {missingInformation.length > 0 ? (
              <section id="brief-missing" className="p-6 sm:p-8 space-y-3">
                <h4 className="text-sm font-semibold uppercase tracking-wider text-red-700">
                  8. Missing Information ({missingInformation.length})
                </h4>
                <ul className="space-y-2.5">
                  {missingInformation.map((gap) => (
                    <li
                      key={gap.id}
                      className="rounded-lg border border-red-200/80 bg-red-50/30 p-3.5 space-y-1"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="text-sm font-semibold text-foreground">
                          {gap.title}
                        </span>
                        <Badge variant="destructive" className="capitalize">
                          {gap.severity}
                        </Badge>
                      </div>
                      <p className="text-xs text-slate-700 leading-relaxed">
                        {gap.description}
                      </p>
                      <p className="text-xs text-red-900">
                        <strong>Impact:</strong> {gap.impactSummary}
                      </p>
                    </li>
                  ))}
                </ul>
              </section>
            ) : null}

            {/* 9. Clarifications & Recorded Responses */}
            {clarifications.length > 0 ? (
              <section id="brief-clarifications" className="p-6 sm:p-8 space-y-4">
                <div className="flex items-center justify-between">
                  <h4 className="text-sm font-semibold uppercase tracking-wider text-indigo-700">
                    9. Clarifications &amp; Recorded Responses ({clarifications.length})
                  </h4>
                  {onNavigateToSection ? (
                    <button
                      type="button"
                      onClick={() => onNavigateToSection("clarifications")}
                      className="text-xs font-medium text-primary hover:underline cursor-pointer print:hidden"
                    >
                      Manage Clarifications
                    </button>
                  ) : null}
                </div>
                <ul className="space-y-3">
                  {clarifications.map((q) => (
                    <li
                      key={q.id}
                      className="rounded-lg border border-border p-4 space-y-2.5"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="text-sm font-semibold text-foreground">
                          {q.question}
                        </span>
                        <ClarificationStatusBadge status={q.status} />
                      </div>
                      {q.responses.length > 0 ? (
                        <div className="space-y-1.5 border-l-2 border-indigo-200 pl-3">
                          {q.responses.map((res) => (
                            <p
                              key={res.id}
                              className="text-xs text-slate-700 leading-relaxed"
                            >
                              <strong className="text-foreground">
                                {res.responderName ?? "Client"}:
                              </strong>{" "}
                              {res.responseText}
                            </p>
                          ))}
                        </div>
                      ) : (
                        <p className="text-xs text-muted-foreground">
                          Awaiting client response.
                        </p>
                      )}
                    </li>
                  ))}
                </ul>
              </section>
            ) : null}

            {/* 10. Additional Project Constraints or Notes */}
            {constraintAndTechReqs.length > 0 ||
            additionalBriefSections.length > 0 ? (
              <section id="brief-constraints" className="p-6 sm:p-8 space-y-4">
                <h4 className="text-sm font-semibold uppercase tracking-wider text-indigo-700">
                  10. Constraints, Technical Specs &amp; Brief Sections
                </h4>

                {constraintAndTechReqs.length > 0 ? (
                  <ul className="divide-y divide-border/80 rounded-lg border border-border">
                    {constraintAndTechReqs.map((req) => (
                      <li key={req.id} className="p-3.5 space-y-1">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="flex items-center gap-2">
                            <span className="font-mono text-xs font-semibold">
                              {req.code}
                            </span>
                            <span className="text-sm font-medium text-foreground">
                              {req.title}
                            </span>
                          </div>
                          <Badge variant="outline">
                            {CATEGORY_LABELS[req.category]}
                          </Badge>
                        </div>
                        <p className="text-xs text-slate-600 leading-relaxed">
                          {req.description}
                        </p>
                      </li>
                    ))}
                  </ul>
                ) : null}

                {additionalBriefSections.length > 0 ? (
                  <div className="space-y-4">
                    {additionalBriefSections.map((section) => (
                      <BriefSection
                        key={section.id}
                        section={section}
                        onSave={handleSaveSection}
                      />
                    ))}
                  </div>
                ) : null}
              </section>
            ) : null}
          </article>
        </div>
      )}
    </div>
  );
}
