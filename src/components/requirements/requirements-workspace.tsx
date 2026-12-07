"use client";

import * as React from "react";
import {
  AlertCircle,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  HelpCircle,
  Layers,
  ListChecks,
  Loader2,
  RefreshCw,
  Search,
  Send,
  X,
} from "lucide-react";
import { EmptyState } from "@/components/layout/empty-state";
import { ApprovalActions } from "@/components/requirements/ApprovalActions";
import { MissingInformationCard } from "@/components/requirements/MissingInformationCard";
import { RequirementEvidence } from "@/components/requirements/RequirementEvidence";
import { RequirementStatusBadge } from "@/components/requirements/RequirementStatusBadge";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { cn } from "@/lib/utils";
import {
  DEVELOPER_APPROVAL_STATUSES,
  REQUIREMENT_CATEGORIES,
  type DeveloperApprovalStatus,
  type MissingInformation,
  type Requirement,
  type RequirementCategory,
} from "@/types";

export interface RequirementsWorkspaceProps {
  projectId: string;
  projectName: string;
  initialRequirements: Requirement[];
  initialMissingInfo: MissingInformation[];
  serviceAvailable: boolean;
  selectedRequirementId?: string | null;
  initialTypeFilter?: "all" | "confirmed" | "unclear" | "missing";
  onDataChange?: () => void;
  onGoToOverview?: () => void;
}

type TypeFilter = "all" | "confirmed" | "unclear" | "missing";
type CategoryFilter = "all" | RequirementCategory;
type ApprovalFilter = "all" | DeveloperApprovalStatus;

const CATEGORY_LABELS: Record<RequirementCategory, string> = {
  functional: "Functional",
  non_functional: "Non-Functional",
  technical: "Technical",
  constraint: "Constraint",
  ux: "UX & Design",
};

const APPROVAL_LABELS: Record<DeveloperApprovalStatus, string> = {
  pending: "Pending Review",
  approved: "Approved",
  needs_revision: "Needs Revision",
  rejected: "Rejected",
};

function formatDate(isoDate: string | null): string {
  if (!isoDate) return "";
  const date = new Date(isoDate);
  if (Number.isNaN(date.getTime())) return "";
  return new Intl.DateTimeFormat("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
  }).format(date);
}

export function RequirementsWorkspace({
  projectId,
  projectName,
  initialRequirements,
  initialMissingInfo,
  serviceAvailable,
  selectedRequirementId = null,
  initialTypeFilter = "all",
  onDataChange,
  onGoToOverview,
}: RequirementsWorkspaceProps) {
  const [requirements, setRequirements] = React.useState<Requirement[]>(initialRequirements);
  const [missingInfo, setMissingInfo] = React.useState<MissingInformation[]>(initialMissingInfo);
  const [isRefreshing, setIsRefreshing] = React.useState(false);
  const [expandedId, setExpandedId] = React.useState<string | null>(
    selectedRequirementId ?? initialRequirements[0]?.id ?? null,
  );

  React.useEffect(() => {
    if (selectedRequirementId) {
      setExpandedId(selectedRequirementId);
      setSearchQuery("");
      setTypeFilter("all");
      setCategoryFilter("all");
      setApprovalFilter("all");
    }
  }, [selectedRequirementId]);
  const [updatingId, setUpdatingId] = React.useState<string | null>(null);
  const [feedback, setFeedback] = React.useState<{
    type: "error" | "success";
    message: string;
  } | null>(null);

  // Filters
  const [searchQuery, setSearchQuery] = React.useState("");
  const [typeFilter, setTypeFilter] = React.useState<TypeFilter>(initialTypeFilter);
  const [categoryFilter, setCategoryFilter] = React.useState<CategoryFilter>("all");
  const [approvalFilter, setApprovalFilter] = React.useState<ApprovalFilter>("all");

  React.useEffect(() => {
    setTypeFilter(initialTypeFilter);
  }, [initialTypeFilter]);

  // Optional clarification draft modal/inline composer for MissingInformation
  const [clarificationTarget, setClarificationTarget] =
    React.useState<MissingInformation | null>(null);
  const [clarificationQuestion, setClarificationQuestion] = React.useState("");
  const [clarificationRole, setClarificationRole] = React.useState("");
  const [submittingClarification, setSubmittingClarification] =
    React.useState(false);

  React.useEffect(() => {
    setRequirements(initialRequirements);
  }, [initialRequirements]);

  React.useEffect(() => {
    setMissingInfo(initialMissingInfo);
  }, [initialMissingInfo]);

  const confirmedCount = React.useMemo(
    () => requirements.filter((r) => r.classification === "confirmed").length,
    [requirements],
  );
  const unclearCount = React.useMemo(
    () => requirements.filter((r) => r.classification === "unclear").length,
    [requirements],
  );

  const codeByRequirementId = React.useMemo(() => {
    const map = new Map<string, string>();
    for (const req of requirements) {
      map.set(req.id, req.code);
    }
    return map;
  }, [requirements]);

  const normalizedQuery = searchQuery.trim().toLowerCase();

  const filteredRequirements = React.useMemo(() => {
    if (typeFilter === "missing") return [];

    return requirements.filter((req) => {
      if (typeFilter === "confirmed" && req.classification !== "confirmed") {
        return false;
      }
      if (typeFilter === "unclear" && req.classification !== "unclear") {
        return false;
      }
      if (categoryFilter !== "all" && req.category !== categoryFilter) {
        return false;
      }
      if (approvalFilter !== "all" && req.approvalStatus !== approvalFilter) {
        return false;
      }
      if (normalizedQuery) {
        const matches =
          req.title.toLowerCase().includes(normalizedQuery) ||
          req.description.toLowerCase().includes(normalizedQuery) ||
          req.code.toLowerCase().includes(normalizedQuery);
        if (!matches) return false;
      }
      return true;
    });
  }, [
    requirements,
    typeFilter,
    categoryFilter,
    approvalFilter,
    normalizedQuery,
  ]);

  const filteredMissingInfo = React.useMemo(() => {
    if (typeFilter === "confirmed" || typeFilter === "unclear") {
      return [];
    }
    if (categoryFilter !== "all" || approvalFilter !== "all") {
      if (typeFilter !== "missing") return [];
    }
    if (!normalizedQuery) return missingInfo;

    return missingInfo.filter(
      (item) =>
        item.title.toLowerCase().includes(normalizedQuery) ||
        item.description.toLowerCase().includes(normalizedQuery) ||
        item.impactSummary.toLowerCase().includes(normalizedQuery),
    );
  }, [
    missingInfo,
    typeFilter,
    categoryFilter,
    approvalFilter,
    normalizedQuery,
  ]);

  const hasActiveFilters =
    normalizedQuery.length > 0 ||
    typeFilter !== "all" ||
    categoryFilter !== "all" ||
    approvalFilter !== "all";

  const clearFilters = () => {
    setSearchQuery("");
    setTypeFilter("all");
    setCategoryFilter("all");
    setApprovalFilter("all");
  };

  const handleRefresh = async () => {
    if (isRefreshing) return;
    setFeedback(null);
    setIsRefreshing(true);

    try {
      const response = await fetch(
        `/api/requirements?projectId=${encodeURIComponent(projectId)}`,
      );
      const payload = (await response.json()) as {
        ok: boolean;
        data?: {
          requirements?: Requirement[];
          missingInformation?: MissingInformation[];
        };
        error?: { message?: string };
      };

      if (!response.ok || !payload.ok) {
        setFeedback({
          type: "error",
          message:
            payload.error?.message ?? "Unable to refresh requirements right now.",
        });
        return;
      }

      setRequirements(payload.data?.requirements ?? []);
      setMissingInfo(payload.data?.missingInformation ?? []);
    } catch {
      setFeedback({
        type: "error",
        message: "Network error while loading requirements.",
      });
    } finally {
      setIsRefreshing(false);
    }
  };

  const handleApprovalDecision = async (
    requirementId: string,
    approvalStatus: Exclude<DeveloperApprovalStatus, "pending">,
    reviewerNotes: string | null,
  ) => {
    if (updatingId) return;
    setFeedback(null);
    setUpdatingId(requirementId);

    try {
      const response = await fetch("/api/requirements", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          requirementId,
          approvalStatus,
          reviewerNotes,
        }),
      });
      const payload = (await response.json()) as {
        ok: boolean;
        data?: { requirement?: Requirement };
        error?: { message?: string };
      };

      if (!response.ok || !payload.ok || !payload.data?.requirement) {
        setFeedback({
          type: "error",
          message:
            payload.error?.message ??
            "Unable to update requirement review status.",
        });
        return;
      }

      const updated = payload.data.requirement;
      setRequirements((prev) =>
        prev.map((item) => (item.id === updated.id ? updated : item)),
      );
      setFeedback({
        type: "success",
        message: `Updated ${updated.code} review status to ${APPROVAL_LABELS[updated.approvalStatus]}.`,
      });
      onDataChange?.();
    } catch {
      setFeedback({
        type: "error",
        message: "Network error while saving requirement decision.",
      });
    } finally {
      setUpdatingId(null);
    }
  };

  const handleSubmitClarification = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!clarificationTarget || submittingClarification) return;
    const questionText = clarificationQuestion.trim();
    if (!questionText) return;

    setFeedback(null);
    setSubmittingClarification(true);
    try {
      const response = await fetch("/api/clarifications", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "create_question",
          projectId,
          missingInfoId: clarificationTarget.id,
          question: questionText,
          context: clarificationTarget.description,
          recipientRole: clarificationRole.trim() || null,
        }),
      });

      const payload = (await response.json()) as {
        ok: boolean;
        error?: { message?: string };
      };

      if (!response.ok || !payload.ok) {
        setFeedback({
          type: "error",
          message:
            payload.error?.message ??
            "Unable to create clarification question.",
        });
        return;
      }

      setClarificationTarget(null);
      setClarificationQuestion("");
      setClarificationRole("");
      setFeedback({
        type: "success",
        message: "Clarification question created.",
      });
      onDataChange?.();
    } catch {
      setFeedback({
        type: "error",
        message: "Network error while creating clarification question.",
      });
    } finally {
      setSubmittingClarification(false);
    }
  };

  const displayCount = (count: number) =>
    serviceAvailable || requirements.length > 0 || missingInfo.length > 0
      ? count
      : "—";

  const summaryItems: {
    id: TypeFilter;
    label: string;
    value: number | string;
    hint: string;
    icon: React.ComponentType<{ className?: string }>;
    badgeClass: string;
    activeRing: string;
  }[] = [
    {
      id: "all",
      label: "Total Requirements",
      value: displayCount(requirements.length),
      hint: "Extracted scope",
      icon: Layers,
      badgeClass: "bg-indigo-50 text-indigo-600",
      activeRing: "ring-2 ring-inset ring-indigo-500/40 bg-indigo-50/30",
    },
    {
      id: "confirmed",
      label: "Confirmed",
      value: displayCount(confirmedCount),
      hint: "Supported by brief",
      icon: CheckCircle2,
      badgeClass: "bg-emerald-50 text-emerald-600",
      activeRing: "ring-2 ring-inset ring-emerald-500/40 bg-emerald-50/30",
    },
    {
      id: "unclear",
      label: "Unclear",
      value: displayCount(unclearCount),
      hint: "Needs clarification",
      icon: HelpCircle,
      badgeClass: "bg-amber-50 text-amber-600",
      activeRing: "ring-2 ring-inset ring-amber-500/40 bg-amber-50/30",
    },
    {
      id: "missing",
      label: "Missing Information",
      value: displayCount(missingInfo.length),
      hint: "Unresolved gaps",
      icon: AlertCircle,
      badgeClass: "bg-red-50 text-red-600",
      activeRing: "ring-2 ring-inset ring-red-500/40 bg-red-50/30",
    },
  ];

  const hasAnyRecords = requirements.length > 0 || missingInfo.length > 0;

  return (
    <div className="space-y-6">
      {/* A. Requirements Header */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div className="space-y-1">
          <p className="text-xs font-medium uppercase tracking-wider text-muted-foreground">
            {projectName}
          </p>
          <h2 className="text-xl font-semibold tracking-tight text-foreground">
            Requirements
          </h2>
          <p className="text-sm text-muted-foreground">
            Inspect extracted requirements, client evidence, missing decisions, and developer sign-off status.
          </p>
        </div>

        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={isRefreshing}
          onClick={() => void handleRefresh()}
        >
          {isRefreshing ? (
            <Loader2 className="h-3.5 w-3.5 animate-spin" />
          ) : (
            <RefreshCw className="h-3.5 w-3.5" />
          )}
          <span>{isRefreshing ? "Refreshing..." : "Refresh"}</span>
        </Button>
      </div>

      {/* B. Requirements Summary Strip */}
      <section aria-label="Requirements summary">
        <div className="grid grid-cols-2 lg:grid-cols-4 rounded-xl border border-border bg-card shadow-xs divide-y lg:divide-y-0 sm:divide-x divide-border overflow-hidden">
          {summaryItems.map((item, idx) => {
            const Icon = item.icon;
            const isSelected = typeFilter === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setTypeFilter(item.id)}
                aria-pressed={isSelected}
                className={cn(
                  "flex flex-col justify-between p-4 text-left transition-colors hover:bg-slate-50/80 cursor-pointer",
                  idx >= 2 && "sm:border-t lg:border-t-0 border-border",
                  isSelected && item.activeRing,
                )}
              >
                <div className="flex items-center justify-between gap-2 w-full">
                  <span className="text-xs font-medium text-muted-foreground">
                    {item.label}
                  </span>
                  <span
                    className={cn(
                      "inline-flex h-7 w-7 items-center justify-center rounded-md",
                      item.badgeClass,
                    )}
                  >
                    <Icon className="h-3.5 w-3.5" />
                  </span>
                </div>
                <div className="mt-2.5 flex items-baseline justify-between gap-2 w-full">
                  <span className="text-2xl font-semibold tabular-nums text-foreground">
                    {item.value}
                  </span>
                  <span className="text-[11px] text-muted-foreground truncate">
                    {item.hint}
                  </span>
                </div>
              </button>
            );
          })}
        </div>
      </section>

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
            aria-label="Dismiss message"
            className="rounded p-0.5 hover:bg-black/5 cursor-pointer"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      ) : null}

      {/* F. Search & Filtering Toolbar */}
      <div className="space-y-3 rounded-xl border border-border bg-card p-3.5 shadow-xs">
        <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-12">
          <div className="relative lg:col-span-5">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search requirements..."
              aria-label="Search requirements by title or description"
              className="h-9 w-full rounded-md border border-input bg-card pl-9 pr-8 text-sm text-foreground shadow-xs transition-colors placeholder:text-muted-foreground focus-visible:border-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/20"
            />
            {searchQuery ? (
              <button
                type="button"
                onClick={() => setSearchQuery("")}
                aria-label="Clear requirement search"
                className="absolute right-2.5 top-1/2 -translate-y-1/2 rounded p-0.5 text-muted-foreground hover:text-foreground cursor-pointer"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            ) : null}
          </div>

          <div className="lg:col-span-2">
            <Select
              aria-label="Filter by classification"
              value={typeFilter}
              onChange={(e) => setTypeFilter(e.target.value as TypeFilter)}
            >
              <option value="all">All statuses</option>
              <option value="confirmed">Confirmed</option>
              <option value="unclear">Unclear</option>
              <option value="missing">Missing Info</option>
            </Select>
          </div>

          <div className="lg:col-span-3">
            <Select
              aria-label="Filter by category"
              value={categoryFilter}
              onChange={(e) =>
                setCategoryFilter(e.target.value as CategoryFilter)
              }
            >
              <option value="all">All categories</option>
              {REQUIREMENT_CATEGORIES.map((category) => (
                <option key={category} value={category}>
                  {CATEGORY_LABELS[category]}
                </option>
              ))}
            </Select>
          </div>

          <div className="lg:col-span-2">
            <Select
              aria-label="Filter by approval state"
              value={approvalFilter}
              onChange={(e) =>
                setApprovalFilter(e.target.value as ApprovalFilter)
              }
            >
              <option value="all">All reviews</option>
              {DEVELOPER_APPROVAL_STATUSES.map((status) => (
                <option key={status} value={status}>
                  {APPROVAL_LABELS[status]}
                </option>
              ))}
            </Select>
          </div>
        </div>

        {/* Active filter indicators */}
        {hasActiveFilters ? (
          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border/80 pt-2.5 text-xs">
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="text-muted-foreground">Active filters:</span>
              {normalizedQuery ? (
                <Badge variant="secondary">Search: &ldquo;{searchQuery.trim()}&rdquo;</Badge>
              ) : null}
              {typeFilter !== "all" ? (
                <Badge variant="secondary" className="capitalize">
                  Status: {typeFilter}
                </Badge>
              ) : null}
              {categoryFilter !== "all" ? (
                <Badge variant="secondary">
                  Category: {CATEGORY_LABELS[categoryFilter]}
                </Badge>
              ) : null}
              {approvalFilter !== "all" ? (
                <Badge variant="secondary">
                  Review: {APPROVAL_LABELS[approvalFilter]}
                </Badge>
              ) : null}
            </div>
            <button
              type="button"
              onClick={clearFilters}
              className="font-medium text-primary hover:underline cursor-pointer"
            >
              Clear filters
            </button>
          </div>
        ) : null}
      </div>

      {/* Loading State during manual refresh */}
      {isRefreshing ? (
        <div className="space-y-3" aria-busy="true" aria-label="Loading requirements">
          {[1, 2, 3].map((n) => (
            <div
              key={n}
              className="h-16 rounded-xl border border-border bg-card/60 animate-pulse"
            />
          ))}
        </div>
      ) : !hasAnyRecords ? (
        /* Empty State — No requirements extracted yet */
        <EmptyState
          icon={ListChecks}
          title="No requirements extracted for this project"
          description="Run requirement analysis from the project Overview to extract confirmed requirements, unclear items, and missing information from your client brief."
          action={
            onGoToOverview ? (
              <Button type="button" variant="outline" onClick={onGoToOverview}>
                Go to Analysis Input
              </Button>
            ) : undefined
          }
        />
      ) : filteredRequirements.length === 0 && filteredMissingInfo.length === 0 ? (
        /* Empty State — No matching search/filter results */
        <EmptyState
          icon={Search}
          title="No matching requirements"
          description="No requirements or missing information items match your current search and filter criteria."
          action={
            <Button type="button" variant="outline" onClick={clearFilters}>
              Clear Filters
            </Button>
          }
        />
      ) : (
        <div className="space-y-6">
          {/* C. Compact Expandable Requirements Listing */}
          {filteredRequirements.length > 0 ? (
            <section aria-label="Extracted requirements list" className="space-y-2.5">
              <div className="flex items-center justify-between text-xs text-muted-foreground px-1">
                <span>
                  Showing{" "}
                  <strong className="font-medium text-foreground">
                    {filteredRequirements.length}
                  </strong>{" "}
                  requirement{filteredRequirements.length === 1 ? "" : "s"}
                </span>
                <span>Click a requirement to inspect evidence &amp; review</span>
              </div>

              <div className="rounded-xl border border-border bg-card shadow-xs divide-y divide-border overflow-hidden">
                {filteredRequirements.map((req) => {
                  const isExpanded = expandedId === req.id;
                  const linkedMissing = missingInfo.filter((m) =>
                    m.relatedRequirementIds.includes(req.id),
                  );

                  return (
                    <div key={req.id} className="bg-card">
                      {/* Compact scannable row */}
                      <button
                        type="button"
                        aria-expanded={isExpanded}
                        onClick={() =>
                          setExpandedId((prev) =>
                            prev === req.id ? null : req.id,
                          )
                        }
                        className={cn(
                          "flex w-full flex-col gap-2.5 px-4 py-3.5 text-left transition-colors hover:bg-slate-50/80 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring sm:flex-row sm:items-center sm:justify-between cursor-pointer",
                          isExpanded && "bg-slate-50/70",
                        )}
                      >
                        <div className="flex items-start gap-3 min-w-0 flex-1">
                          <span className="mt-0.5 text-muted-foreground shrink-0">
                            {isExpanded ? (
                              <ChevronDown className="h-4 w-4" />
                            ) : (
                              <ChevronRight className="h-4 w-4" />
                            )}
                          </span>

                          <div className="min-w-0 flex-1 space-y-1">
                            <div className="flex flex-wrap items-center gap-2">
                              <span className="rounded bg-secondary px-1.5 py-0.5 font-mono text-[11px] font-semibold text-foreground">
                                {req.code}
                              </span>
                              <span className="text-sm font-medium text-foreground">
                                {req.title}
                              </span>
                            </div>
                            <p className="text-xs text-muted-foreground line-clamp-1">
                              {req.description}
                            </p>
                          </div>
                        </div>

                        <div className="flex flex-wrap items-center gap-2 pl-7 sm:pl-0 shrink-0">
                          <Badge variant="outline">
                            {CATEGORY_LABELS[req.category]}
                          </Badge>

                          <RequirementStatusBadge
                            classification={req.classification}
                            approvalStatus={req.approvalStatus}
                            compact
                          />

                          <Badge
                            variant="secondary"
                            className="font-mono text-[11px] capitalize"
                            title="Weighted importance score (0–10)"
                          >
                            {req.importance.weightedScore.toFixed(1)}/10 ·{" "}
                            {req.importance.priorityBand}
                          </Badge>
                        </div>
                      </button>

                      {/* Expandable Structured Detail Panel */}
                      {isExpanded ? (
                        <div className="border-t border-border bg-slate-50/40 px-4 py-5 sm:px-6 space-y-5">
                          <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
                            {/* Left 7 columns: Requirement Details + Client Evidence */}
                            <div className="space-y-5 lg:col-span-7">
                              <section className="space-y-2.5">
                                <h3 className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
                                  Requirement Details
                                </h3>
                                <div className="rounded-lg border border-border bg-card p-4 space-y-3">
                                  <div className="flex flex-wrap items-center justify-between gap-2">
                                    <p className="text-sm font-semibold text-foreground">
                                      {req.title}
                                    </p>
                                    <RequirementStatusBadge
                                      classification={req.classification}
                                      approvalStatus={req.approvalStatus}
                                    />
                                  </div>

                                  <p className="text-sm leading-relaxed text-slate-700">
                                    {req.description}
                                  </p>

                                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 pt-2 border-t border-border/80 text-xs">
                                    <div>
                                      <p className="text-muted-foreground">
                                        Scope (40%)
                                      </p>
                                      <p className="font-mono font-semibold text-foreground">
                                        {req.importance.factors.scopeImpact}/10
                                      </p>
                                    </div>
                                    <div>
                                      <p className="text-muted-foreground">
                                        Time/Cost (25%)
                                      </p>
                                      <p className="font-mono font-semibold text-foreground">
                                        {req.importance.factors.timeCostImpact}/10
                                      </p>
                                    </div>
                                    <div>
                                      <p className="text-muted-foreground">
                                        Dependency (25%)
                                      </p>
                                      <p className="font-mono font-semibold text-foreground">
                                        {req.importance.factors.dependencyImpact}/10
                                      </p>
                                    </div>
                                    <div>
                                      <p className="text-muted-foreground">
                                        Urgency (10%)
                                      </p>
                                      <p className="font-mono font-semibold text-foreground">
                                        {req.importance.factors.urgency}/10
                                      </p>
                                    </div>
                                  </div>
                                </div>
                              </section>

                              <section className="space-y-2.5">
                                <h3 className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
                                  Client Evidence
                                </h3>
                                {req.evidence.length > 0 ? (
                                  <RequirementEvidence
                                    evidence={req.evidence}
                                    defaultExpanded
                                  />
                                ) : (
                                  <div className="rounded-lg border border-dashed border-border bg-card px-4 py-3 text-xs text-muted-foreground">
                                    No supporting client evidence has been provided for this requirement.
                                  </div>
                                )}
                              </section>
                            </div>

                            {/* Right 5 columns: AI Analysis + Missing Info + Developer Review */}
                            <div className="space-y-5 lg:col-span-5">
                              <section className="space-y-2.5">
                                <h3 className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
                                  AI Analysis
                                </h3>
                                <div className="rounded-lg border border-border bg-card p-4 space-y-2.5 text-xs">
                                  <p className="leading-relaxed text-slate-700">
                                    {req.classification === "confirmed"
                                      ? "Classified as Confirmed because the client instructions contain explicit supporting evidence."
                                      : "Classified as Unclear because the client instructions are ambiguous or omit key acceptance criteria."}
                                  </p>
                                  {req.importance.rationale ? (
                                    <div className="rounded-md bg-slate-50 border border-border/80 p-2.5 text-slate-700 leading-relaxed">
                                      {req.importance.rationale}
                                    </div>
                                  ) : (
                                    <p className="text-muted-foreground">
                                      No additional analysis notes recorded.
                                    </p>
                                  )}
                                </div>
                              </section>

                              {linkedMissing.length > 0 ? (
                                <section className="space-y-2.5">
                                  <h3 className="text-[11px] font-semibold uppercase tracking-wider text-red-700">
                                    Missing Information
                                  </h3>
                                  <div className="space-y-2">
                                    {linkedMissing.map((gap) => (
                                      <div
                                        key={gap.id}
                                        className="rounded-lg border border-red-200 bg-red-50/50 p-3 space-y-1.5 text-xs"
                                      >
                                        <div className="flex items-center justify-between gap-2">
                                          <span className="font-semibold text-foreground">
                                            {gap.title}
                                          </span>
                                          <Badge
                                            variant="destructive"
                                            className="capitalize text-[10px]"
                                          >
                                            {gap.severity}
                                          </Badge>
                                        </div>
                                        <p className="text-slate-700 leading-relaxed">
                                          {gap.description}
                                        </p>
                                        <p className="text-red-900/90 leading-relaxed">
                                          <strong>Why it matters:</strong>{" "}
                                          {gap.impactSummary}
                                        </p>
                                      </div>
                                    ))}
                                  </div>
                                </section>
                              ) : null}

                              <section className="space-y-2.5">
                                <h3 className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
                                  Developer Review
                                </h3>
                                <div className="rounded-lg border border-border bg-card p-4 space-y-3">
                                  <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                                    <span className="text-muted-foreground">
                                      Current status:{" "}
                                      <strong className="text-foreground">
                                        {APPROVAL_LABELS[req.approvalStatus]}
                                      </strong>
                                    </span>
                                    {req.approvedAt ? (
                                      <span className="text-muted-foreground">
                                        Reviewed {formatDate(req.approvedAt)}
                                      </span>
                                    ) : null}
                                  </div>

                                  {req.reviewerNotes ? (
                                    <div className="rounded-md border border-border bg-secondary/40 px-3 py-2 text-xs">
                                      <span className="font-medium text-foreground">
                                        Review note:{" "}
                                      </span>
                                      <span className="text-muted-foreground">
                                        {req.reviewerNotes}
                                      </span>
                                    </div>
                                  ) : null}

                                  <ApprovalActions
                                    requirementId={req.id}
                                    currentStatus={req.approvalStatus}
                                    disabled={updatingId === req.id}
                                    onDecision={handleApprovalDecision}
                                  />
                                </div>
                              </section>
                            </div>
                          </div>
                        </div>
                      ) : null}
                    </div>
                  );
                })}
              </div>
            </section>
          ) : null}

          {/* Separate Missing Information Section */}
          {filteredMissingInfo.length > 0 ? (
            <section aria-label="Missing project information" className="space-y-3">
              <div className="flex items-center justify-between px-1">
                <div>
                  <h3 className="text-sm font-semibold text-foreground">
                    Missing Information ({filteredMissingInfo.length})
                  </h3>
                  <p className="text-xs text-muted-foreground">
                    Decisions and details omitted from client instructions that require clarification.
                  </p>
                </div>
              </div>

              {clarificationTarget ? (
                <form
                  onSubmit={(e) => void handleSubmitClarification(e)}
                  className="rounded-xl border border-indigo-200 bg-indigo-50/40 p-4 space-y-3"
                >
                  <div className="flex items-center justify-between gap-2">
                    <p className="text-sm font-semibold text-foreground">
                      Draft Clarification for &ldquo;{clarificationTarget.title}&rdquo;
                    </p>
                    <button
                      type="button"
                      onClick={() => setClarificationTarget(null)}
                      aria-label="Close clarification form"
                      className="rounded p-1 text-muted-foreground hover:text-foreground cursor-pointer"
                    >
                      <X className="h-4 w-4" />
                    </button>
                  </div>
                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                    <div className="sm:col-span-2 space-y-1.5">
                      <Label htmlFor="clarification-question">Question</Label>
                      <Textarea
                        id="clarification-question"
                        value={clarificationQuestion}
                        onChange={(e) => setClarificationQuestion(e.target.value)}
                        placeholder="Ask the client to clarify the missing decision..."
                        className="min-h-20"
                        required
                      />
                    </div>
                    <div className="space-y-1.5">
                      <Label htmlFor="clarification-role">
                        Recipient Role (Optional)
                      </Label>
                      <Input
                        id="clarification-role"
                        value={clarificationRole}
                        onChange={(e) => setClarificationRole(e.target.value)}
                        placeholder="e.g., Product Lead"
                      />
                    </div>
                  </div>
                  <div className="flex justify-end gap-2">
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      onClick={() => setClarificationTarget(null)}
                    >
                      Cancel
                    </Button>
                    <Button
                      type="submit"
                      size="sm"
                      disabled={submittingClarification}
                    >
                      <Send className="h-3.5 w-3.5" />
                      <span>
                        {submittingClarification
                          ? "Creating..."
                          : "Create Clarification"}
                      </span>
                    </Button>
                  </div>
                </form>
              ) : null}

              <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
                {filteredMissingInfo.map((item) => {
                  const relatedCodes = item.relatedRequirementIds
                    .map((id) => codeByRequirementId.get(id))
                    .filter((code): code is string => Boolean(code));

                  return (
                    <MissingInformationCard
                      key={item.id}
                      item={item}
                      relatedCodes={relatedCodes}
                      onCreateClarification={() => {
                        setClarificationTarget(item);
                        setClarificationQuestion("");
                        setClarificationRole("");
                      }}
                    />
                  );
                })}
              </div>
            </section>
          ) : null}
        </div>
      )}
    </div>
  );
}
