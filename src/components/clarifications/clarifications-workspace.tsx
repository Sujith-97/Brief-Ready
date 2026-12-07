"use client";

import * as React from "react";
import Link from "next/link";
import {
  AlertCircle,
  ArrowLeft,
  ArrowRight,
  CheckCircle2,
  Clock,
  FolderKanban,
  Layers,
  Loader2,
  MessageCircleQuestion,
  MessageSquare,
  Plus,
  Quote,
  RefreshCw,
  Search,
  Send,
  UserCheck,
  X,
  XCircle,
} from "lucide-react";
import {
  ClarificationReviewBadge,
  ClarificationStatusBadge,
  getClarificationStage,
  type ClarificationStage,
} from "@/components/clarifications/clarification-status-badge";
import { EmptyState } from "@/components/layout/empty-state";
import { RequirementStatusBadge } from "@/components/requirements/RequirementStatusBadge";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { cn } from "@/lib/utils";
import {
  IMPORTANCE_BANDS,
  REQUIREMENT_CATEGORIES,
  type ClarificationQuestion,
  type ClarificationReviewStatus,
  type ImportanceBand,
  type MissingInformation,
  type Project,
  type Requirement,
  type RequirementCategory,
} from "@/types";

export interface ClarificationsWorkspaceProps {
  mode: "project" | "global";
  projectId?: string;
  projectName?: string;
  projects?: Project[];
  initialClarifications: ClarificationQuestion[];
  requirements: Requirement[];
  missingInformation: MissingInformation[];
  serviceAvailable: boolean;
  initialStatusFilter?: "all" | "pending" | "answered" | "resolved";
  onDataChange?: () => void;
  onNavigateToRequirement?: (requirementId: string) => void;
}

type StatusFilter = "all" | ClarificationStage;
type CategoryFilter = "all" | RequirementCategory;
type PriorityFilter = "all" | ImportanceBand;
type GroupByOption = "none" | "status" | "requirement" | "category" | "priority";

const CATEGORY_LABELS: Record<RequirementCategory, string> = {
  functional: "Functional",
  non_functional: "Non-Functional",
  technical: "Technical",
  constraint: "Constraint",
  ux: "UX & Design",
};

const PRIORITY_LABELS: Record<ImportanceBand, string> = {
  critical: "Critical",
  high: "High",
  medium: "Medium",
  low: "Low",
};

const STAGE_LABELS: Record<ClarificationStage, string> = {
  pending: "Pending Response",
  answered: "Answered · Needs Review",
  resolved: "Resolved",
};

function formatDateTime(isoDate: string | null): string {
  if (!isoDate) return "—";
  const date = new Date(isoDate);
  if (Number.isNaN(date.getTime())) return "—";
  return new Intl.DateTimeFormat("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
    hour: "numeric",
    minute: "2-digit",
  }).format(date);
}

function formatShortDate(isoDate: string): string {
  const date = new Date(isoDate);
  if (Number.isNaN(date.getTime())) return "—";
  return new Intl.DateTimeFormat("en-US", {
    month: "short",
    day: "numeric",
  }).format(date);
}

export function ClarificationsWorkspace({
  mode,
  projectId,
  projectName,
  projects = [],
  initialClarifications,
  requirements,
  missingInformation,
  serviceAvailable,
  initialStatusFilter = "all",
  onDataChange,
  onNavigateToRequirement,
}: ClarificationsWorkspaceProps) {
  const [clarifications, setClarifications] =
    React.useState<ClarificationQuestion[]>(initialClarifications);
  const [selectedId, setSelectedId] = React.useState<string | null>(
    initialClarifications[0]?.id ?? null,
  );
  const [mobileShowingDetail, setMobileShowingDetail] = React.useState(false);

  // Filter & group states
  const [searchQuery, setSearchQuery] = React.useState("");
  const [statusFilter, setStatusFilter] =
    React.useState<StatusFilter>(initialStatusFilter);
  const [categoryFilter, setCategoryFilter] =
    React.useState<CategoryFilter>("all");
  const [priorityFilter, setPriorityFilter] =
    React.useState<PriorityFilter>("all");
  const [groupBy, setGroupBy] = React.useState<GroupByOption>("none");

  React.useEffect(() => {
    setStatusFilter(initialStatusFilter);
  }, [initialStatusFilter]);

  // Loading & feedback states
  const [isRefreshing, setIsRefreshing] = React.useState(false);
  const [feedback, setFeedback] = React.useState<{
    type: "error" | "success";
    message: string;
  } | null>(null);

  // Create question state
  const [isCreating, setIsCreating] = React.useState(false);
  const [newProjectId, setNewProjectId] = React.useState(
    projectId ?? projects[0]?.id ?? "",
  );
  const [newRequirementId, setNewRequirementId] = React.useState("");
  const [newMissingInfoId, setNewMissingInfoId] = React.useState("");
  const [newQuestion, setNewQuestion] = React.useState("");
  const [newContext, setNewContext] = React.useState("");
  const [newRecipientRole, setNewRecipientRole] = React.useState("");
  const [submittingQuestion, setSubmittingQuestion] = React.useState(false);

  // Record response state
  const [responderName, setResponderName] = React.useState("");
  const [responseText, setResponseText] = React.useState("");
  const [submittingResponse, setSubmittingResponse] = React.useState(false);

  // Review response state
  const [reviewNotes, setReviewNotes] = React.useState("");
  const [reviewingResponseId, setReviewingResponseId] = React.useState<
    string | null
  >(null);

  React.useEffect(() => {
    setClarifications(initialClarifications);
    setSelectedId((prev) =>
      prev && initialClarifications.some((q) => q.id === prev)
        ? prev
        : (initialClarifications[0]?.id ?? null),
    );
  }, [initialClarifications]);

  const requirementsById = React.useMemo(() => {
    const map = new Map<string, Requirement>();
    for (const req of requirements) {
      map.set(req.id, req);
    }
    return map;
  }, [requirements]);

  const missingInfoById = React.useMemo(() => {
    const map = new Map<string, MissingInformation>();
    for (const item of missingInformation) {
      map.set(item.id, item);
    }
    return map;
  }, [missingInformation]);

  const projectsById = React.useMemo(() => {
    const map = new Map<string, Project>();
    for (const project of projects) {
      map.set(project.id, project);
    }
    return map;
  }, [projects]);

  const resolveLinkedMeta = React.useCallback(
    (q: ClarificationQuestion) => {
      const req = q.requirementId
        ? (requirementsById.get(q.requirementId) ?? null)
        : null;
      const gap = q.missingInfoId
        ? (missingInfoById.get(q.missingInfoId) ?? null)
        : null;
      const category = req?.category ?? null;
      const priority: ImportanceBand | null =
        req?.importance.priorityBand ?? gap?.severity ?? null;
      const linkedProject = projectsById.get(q.projectId) ?? null;
      return { req, gap, category, priority, linkedProject };
    },
    [requirementsById, missingInfoById, projectsById],
  );

  // Summary counts computed from actual loaded records
  const summary = React.useMemo(() => {
    let pending = 0;
    let answered = 0;
    let resolved = 0;

    for (const q of clarifications) {
      const stage = getClarificationStage(q);
      if (stage === "pending") pending += 1;
      else if (stage === "answered") answered += 1;
      else resolved += 1;
    }

    return {
      total: clarifications.length,
      pending,
      answered,
      resolved,
    };
  }, [clarifications]);

  const normalizedQuery = searchQuery.trim().toLowerCase();

  const filteredClarifications = React.useMemo(() => {
    return clarifications.filter((q) => {
      const stage = getClarificationStage(q);
      if (statusFilter !== "all" && stage !== statusFilter) {
        return false;
      }

      const { req, gap, category, priority } = resolveLinkedMeta(q);
      if (categoryFilter !== "all" && category !== categoryFilter) {
        return false;
      }
      if (priorityFilter !== "all" && priority !== priorityFilter) {
        return false;
      }

      if (normalizedQuery) {
        const matchesQuestion = q.question.toLowerCase().includes(normalizedQuery);
        const matchesContext = q.context.toLowerCase().includes(normalizedQuery);
        const matchesRequirement =
          req !== null &&
          (req.title.toLowerCase().includes(normalizedQuery) ||
            req.code.toLowerCase().includes(normalizedQuery));
        const matchesGap =
          gap !== null && gap.title.toLowerCase().includes(normalizedQuery);
        const matchesResponse = q.responses.some((r) =>
          r.responseText.toLowerCase().includes(normalizedQuery),
        );

        if (
          !matchesQuestion &&
          !matchesContext &&
          !matchesRequirement &&
          !matchesGap &&
          !matchesResponse
        ) {
          return false;
        }
      }

      return true;
    });
  }, [
    clarifications,
    statusFilter,
    categoryFilter,
    priorityFilter,
    normalizedQuery,
    resolveLinkedMeta,
  ]);

  const groupedClarifications = React.useMemo(() => {
    if (groupBy === "none") {
      return [{ label: null, items: filteredClarifications }];
    }

    const groups = new Map<string, ClarificationQuestion[]>();

    for (const q of filteredClarifications) {
      const { req, category, priority } = resolveLinkedMeta(q);
      let key = "General";

      if (groupBy === "status") {
        key = STAGE_LABELS[getClarificationStage(q)];
      } else if (groupBy === "requirement") {
        key = req ? `${req.code} · ${req.title}` : "Unlinked Questions";
      } else if (groupBy === "category") {
        key = category ? CATEGORY_LABELS[category] : "Uncategorized";
      } else if (groupBy === "priority") {
        key = priority ? `${PRIORITY_LABELS[priority]} Priority` : "Unassigned";
      }

      const existing = groups.get(key) ?? [];
      existing.push(q);
      groups.set(key, existing);
    }

    return Array.from(groups.entries()).map(([label, items]) => ({
      label,
      items,
    }));
  }, [filteredClarifications, groupBy, resolveLinkedMeta]);

  const selectedClarification = React.useMemo(() => {
    if (!selectedId) return filteredClarifications[0] ?? null;
    return (
      filteredClarifications.find((q) => q.id === selectedId) ??
      filteredClarifications[0] ??
      null
    );
  }, [filteredClarifications, selectedId]);

  const activeCreateProjectId = projectId ?? newProjectId;

  const projectScopedRequirements = React.useMemo(() => {
    if (!activeCreateProjectId) return requirements;
    return requirements.filter((r) => r.projectId === activeCreateProjectId);
  }, [requirements, activeCreateProjectId]);

  const projectScopedMissingInfo = React.useMemo(() => {
    if (!activeCreateProjectId) return missingInformation;
    return missingInformation.filter((m) => m.projectId === activeCreateProjectId);
  }, [missingInformation, activeCreateProjectId]);

  React.useEffect(() => {
    setReviewNotes("");
    setResponderName("");
    setResponseText("");
  }, [selectedClarification?.id]);

  const hasActiveFilters =
    normalizedQuery.length > 0 ||
    statusFilter !== "all" ||
    categoryFilter !== "all" ||
    priorityFilter !== "all";

  const clearFilters = () => {
    setSearchQuery("");
    setStatusFilter("all");
    setCategoryFilter("all");
    setPriorityFilter("all");
  };

  const handleRefresh = async () => {
    if (!projectId || isRefreshing) return;
    setFeedback(null);
    setIsRefreshing(true);

    try {
      const response = await fetch(
        `/api/clarifications?projectId=${encodeURIComponent(projectId)}`,
      );
      const payload = (await response.json()) as {
        ok: boolean;
        data?: { clarifications?: ClarificationQuestion[] };
        error?: { message?: string };
      };

      if (!response.ok || !payload.ok) {
        setFeedback({
          type: "error",
          message:
            payload.error?.message ?? "Unable to refresh clarifications.",
        });
        return;
      }

      setClarifications(payload.data?.clarifications ?? []);
    } catch {
      setFeedback({
        type: "error",
        message: "Network error while refreshing clarifications.",
      });
    } finally {
      setIsRefreshing(false);
    }
  };

  const handleCreateQuestion = async (event: React.FormEvent) => {
    event.preventDefault();
    if (submittingQuestion) return;

    const targetProjectId = projectId ?? newProjectId;
    const questionText = newQuestion.trim();

    if (!targetProjectId) {
      setFeedback({
        type: "error",
        message: "Please select a project for this clarification question.",
      });
      return;
    }

    if (!questionText) {
      setFeedback({
        type: "error",
        message: "Please enter a clarification question.",
      });
      return;
    }

    setFeedback(null);
    setSubmittingQuestion(true);
    try {
      const response = await fetch("/api/clarifications", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "create_question",
          projectId: targetProjectId,
          requirementId: newRequirementId || null,
          missingInfoId: newMissingInfoId || null,
          question: questionText,
          context: newContext.trim(),
          recipientRole: newRecipientRole.trim() || null,
        }),
      });

      const payload = (await response.json()) as {
        ok: boolean;
        data?: { question?: ClarificationQuestion };
        error?: { message?: string };
      };

      if (!response.ok || !payload.ok || !payload.data?.question) {
        setFeedback({
          type: "error",
          message:
            payload.error?.message ?? "Unable to create clarification question.",
        });
        return;
      }

      const created = payload.data.question;
      setClarifications((prev) => [created, ...prev]);
      setSelectedId(created.id);
      setIsCreating(false);
      setNewQuestion("");
      setNewContext("");
      setNewRecipientRole("");
      setNewRequirementId("");
      setNewMissingInfoId("");
      setFeedback({
        type: "success",
        message: "Clarification question added.",
      });
      onDataChange?.();
    } catch {
      setFeedback({
        type: "error",
        message: "Network error while creating clarification question.",
      });
    } finally {
      setSubmittingQuestion(false);
    }
  };

  const handleSubmitResponse = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!selectedClarification || submittingResponse) return;
    const text = responseText.trim();
    if (!text) {
      setFeedback({
        type: "error",
        message: "Please enter the stakeholder response before submitting.",
      });
      return;
    }

    setFeedback(null);
    setSubmittingResponse(true);
    try {
      const response = await fetch("/api/clarifications", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "submit_response",
          questionId: selectedClarification.id,
          responderName: responderName.trim() || null,
          responseText: text,
        }),
      });

      const payload = (await response.json()) as {
        ok: boolean;
        data?: { response?: ClarificationQuestion["responses"][number] };
        error?: { message?: string };
      };

      if (!response.ok || !payload.ok || !payload.data?.response) {
        setFeedback({
          type: "error",
          message:
            payload.error?.message ??
            "Unable to record stakeholder response.",
        });
        return;
      }

      const recorded = payload.data.response;
      setClarifications((prev) =>
        prev.map((item) =>
          item.id === selectedClarification.id
            ? {
                ...item,
                status: "answered_pending_review",
                responses: [...item.responses, recorded],
                updatedAt: recorded.submittedAt,
              }
            : item,
        ),
      );
      setResponderName("");
      setResponseText("");
      setFeedback({
        type: "success",
        message: "Response recorded and queued for developer review.",
      });
      onDataChange?.();
    } catch {
      setFeedback({
        type: "error",
        message: "Network error while recording stakeholder response.",
      });
    } finally {
      setSubmittingResponse(false);
    }
  };

  const handleReviewResponse = async (
    responseId: string,
    reviewStatus: Exclude<ClarificationReviewStatus, "pending_review">,
  ) => {
    if (!selectedClarification || reviewingResponseId) return;
    setFeedback(null);
    setReviewingResponseId(responseId);

    try {
      const response = await fetch("/api/clarifications", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          responseId,
          reviewStatus,
          reviewNotes: reviewNotes.trim() || null,
        }),
      });

      const payload = (await response.json()) as {
        ok: boolean;
        data?: { response?: ClarificationQuestion["responses"][number] };
        error?: { message?: string };
      };

      if (!response.ok || !payload.ok || !payload.data?.response) {
        setFeedback({
          type: "error",
          message:
            payload.error?.message ?? "Unable to submit clarification review.",
        });
        return;
      }

      const updatedResp = payload.data.response;
      setClarifications((prev) =>
        prev.map((item) => {
          if (item.id !== selectedClarification.id) return item;
          const nextStatus =
            reviewStatus === "approved"
              ? "accepted"
              : reviewStatus === "rejected"
                ? "rejected"
                : "answered_pending_review";
          return {
            ...item,
            status: nextStatus,
            responses: item.responses.map((r) =>
              r.id === updatedResp.id ? updatedResp : r,
            ),
            updatedAt: updatedResp.reviewedAt ?? item.updatedAt,
          };
        }),
      );
      setReviewNotes("");
      setFeedback({
        type: "success",
        message:
          reviewStatus === "approved"
            ? "Clarification marked as resolved."
            : reviewStatus === "rejected"
              ? "Clarification response rejected."
              : "Clarification marked as needing follow-up.",
      });
      onDataChange?.();
    } catch {
      setFeedback({
        type: "error",
        message: "Network error while reviewing clarification response.",
      });
    } finally {
      setReviewingResponseId(null);
    }
  };

  const displayCount = (value: number) =>
    serviceAvailable || clarifications.length > 0 ? value : "—";

  const summaryTiles: {
    id: StatusFilter;
    label: string;
    value: number | string;
    hint: string;
    icon: React.ComponentType<{ className?: string }>;
    badgeClass: string;
    activeClass: string;
  }[] = [
    {
      id: "all",
      label: "Total Clarifications",
      value: displayCount(summary.total),
      hint: "Tracked questions",
      icon: Layers,
      badgeClass: "bg-indigo-50 text-indigo-600",
      activeClass: "ring-2 ring-inset ring-indigo-500/40 bg-indigo-50/30",
    },
    {
      id: "pending",
      label: "Pending Responses",
      value: displayCount(summary.pending),
      hint: "Awaiting client input",
      icon: Clock,
      badgeClass: "bg-amber-50 text-amber-600",
      activeClass: "ring-2 ring-inset ring-amber-500/40 bg-amber-50/30",
    },
    {
      id: "answered",
      label: "Answered · Review",
      value: displayCount(summary.answered),
      hint: "Requires verification",
      icon: MessageSquare,
      badgeClass: "bg-indigo-50 text-indigo-600",
      activeClass: "ring-2 ring-inset ring-indigo-500/40 bg-indigo-50/30",
    },
    {
      id: "resolved",
      label: "Resolved",
      value: displayCount(summary.resolved),
      hint: "Developer reviewed",
      icon: CheckCircle2,
      badgeClass: "bg-emerald-50 text-emerald-600",
      activeClass: "ring-2 ring-inset ring-emerald-500/40 bg-emerald-50/30",
    },
  ];

  const canCreate = Boolean(projectId || projects.length > 0);
  const selectedMeta = selectedClarification
    ? resolveLinkedMeta(selectedClarification)
    : null;

  return (
    <div className="space-y-6">
      {/* A. Header */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div className="space-y-1">
          {mode === "project" && projectName ? (
            <p className="text-xs font-medium uppercase tracking-wider text-muted-foreground">
              {projectName}
            </p>
          ) : null}
          {mode === "project" ? (
            <h2 className="text-xl font-semibold tracking-tight text-foreground">
              Clarifications
            </h2>
          ) : (
            <h1 className="text-2xl font-semibold tracking-tight text-foreground">
              Clarifications
            </h1>
          )}
          <p className="text-sm text-muted-foreground">
            Track requirement questions, record client responses, and verify resolutions before building.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          {projectId ? (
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
          ) : null}

          {canCreate ? (
            <Button
              type="button"
              size="sm"
              onClick={() => setIsCreating((prev) => !prev)}
            >
              {isCreating ? (
                <>
                  <X className="h-3.5 w-3.5" />
                  <span>Close</span>
                </>
              ) : (
                <>
                  <Plus className="h-3.5 w-3.5" />
                  <span>New Clarification</span>
                </>
              )}
            </Button>
          ) : null}
        </div>
      </div>

      {/* B. Summary Section */}
      <section aria-label="Clarifications summary">
        <div className="grid grid-cols-2 lg:grid-cols-4 rounded-xl border border-border bg-card shadow-xs divide-y lg:divide-y-0 sm:divide-x divide-border overflow-hidden">
          {summaryTiles.map((tile, idx) => {
            const Icon = tile.icon;
            const isSelected = statusFilter === tile.id;
            return (
              <button
                key={tile.id}
                type="button"
                aria-pressed={isSelected}
                onClick={() => setStatusFilter(tile.id)}
                className={cn(
                  "flex flex-col justify-between p-4 text-left transition-colors hover:bg-slate-50/80 cursor-pointer",
                  idx >= 2 && "sm:border-t lg:border-t-0 border-border",
                  isSelected && tile.activeClass,
                )}
              >
                <div className="flex items-center justify-between gap-2 w-full">
                  <span className="text-xs font-medium text-muted-foreground">
                    {tile.label}
                  </span>
                  <span
                    className={cn(
                      "inline-flex h-7 w-7 items-center justify-center rounded-md",
                      tile.badgeClass,
                    )}
                  >
                    <Icon className="h-3.5 w-3.5" />
                  </span>
                </div>
                <div className="mt-2.5 flex items-baseline justify-between gap-2 w-full">
                  <span className="text-2xl font-semibold tabular-nums text-foreground">
                    {tile.value}
                  </span>
                  <span className="text-[11px] text-muted-foreground truncate">
                    {tile.hint}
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
            aria-label="Dismiss notification"
            className="rounded p-0.5 hover:bg-black/5 cursor-pointer"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      ) : null}

      {/* Inline Create Question Panel */}
      {isCreating ? (
        <form
          onSubmit={(e) => void handleCreateQuestion(e)}
          className="rounded-xl border border-indigo-200 bg-card p-5 shadow-xs space-y-4"
        >
          <div className="flex items-center justify-between gap-2">
            <div>
              <h3 className="text-sm font-semibold text-foreground">
                Create Clarification Question
              </h3>
              <p className="text-xs text-muted-foreground">
                Link a question to an unclear requirement or missing project decision.
              </p>
            </div>
            <button
              type="button"
              onClick={() => setIsCreating(false)}
              aria-label="Close form"
              className="rounded p-1 text-muted-foreground hover:text-foreground cursor-pointer"
            >
              <X className="h-4 w-4" />
            </button>
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            {mode === "global" && projects.length > 0 ? (
              <div className="space-y-1.5">
                <Label htmlFor="clar-project">Project</Label>
                <Select
                  id="clar-project"
                  value={newProjectId}
                  onChange={(e) => {
                    setNewProjectId(e.target.value);
                    setNewRequirementId("");
                    setNewMissingInfoId("");
                  }}
                >
                  {projects.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name}
                    </option>
                  ))}
                </Select>
              </div>
            ) : null}

            <div className="space-y-1.5">
              <Label htmlFor="clar-req">Related Requirement (Optional)</Label>
              <Select
                id="clar-req"
                value={newRequirementId}
                onChange={(e) => setNewRequirementId(e.target.value)}
              >
                <option value="">None</option>
                {projectScopedRequirements.map((req) => (
                  <option key={req.id} value={req.id}>
                    {req.code} · {req.title}
                  </option>
                ))}
              </Select>
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="clar-gap">Missing Decision (Optional)</Label>
              <Select
                id="clar-gap"
                value={newMissingInfoId}
                onChange={(e) => setNewMissingInfoId(e.target.value)}
              >
                <option value="">None</option>
                {projectScopedMissingInfo.map((gap) => (
                  <option key={gap.id} value={gap.id}>
                    {gap.title}
                  </option>
                ))}
              </Select>
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="clar-role">Recipient Role (Optional)</Label>
              <Input
                id="clar-role"
                value={newRecipientRole}
                onChange={(e) => setNewRecipientRole(e.target.value)}
                placeholder="e.g., Product Lead"
              />
            </div>
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="clar-question">Clarification Question</Label>
            <Textarea
              id="clar-question"
              value={newQuestion}
              onChange={(e) => setNewQuestion(e.target.value)}
              placeholder="Write the question for the client..."
              className="min-h-20"
              required
            />
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="clar-context">Reason / Context (Optional)</Label>
            <Input
              id="clar-context"
              value={newContext}
              onChange={(e) => setNewContext(e.target.value)}
              placeholder="Why this decision affects scope or implementation"
            />
          </div>

          <div className="flex justify-end gap-2">
            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={() => setIsCreating(false)}
            >
              Cancel
            </Button>
            <Button type="submit" size="sm" disabled={submittingQuestion}>
              <Send className="h-3.5 w-3.5" />
              <span>
                {submittingQuestion ? "Creating..." : "Create Question"}
              </span>
            </Button>
          </div>
        </form>
      ) : null}

      {/* C. Search, Filter & Grouping Toolbar */}
      <div className="space-y-3 rounded-xl border border-border bg-card p-3.5 shadow-xs">
        <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-12">
          <div className="relative lg:col-span-4">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search clarifications..."
              aria-label="Search clarification questions"
              className="h-9 w-full rounded-md border border-input bg-card pl-9 pr-8 text-sm text-foreground shadow-xs transition-colors placeholder:text-muted-foreground focus-visible:border-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/20"
            />
            {searchQuery ? (
              <button
                type="button"
                onClick={() => setSearchQuery("")}
                aria-label="Clear clarification search"
                className="absolute right-2.5 top-1/2 -translate-y-1/2 rounded p-0.5 text-muted-foreground hover:text-foreground cursor-pointer"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            ) : null}
          </div>

          <div className="lg:col-span-2">
            <Select
              aria-label="Filter by clarification status"
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value as StatusFilter)}
            >
              <option value="all">All statuses</option>
              <option value="pending">Pending</option>
              <option value="answered">Answered</option>
              <option value="resolved">Resolved</option>
            </Select>
          </div>

          <div className="lg:col-span-2">
            <Select
              aria-label="Filter by requirement category"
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
              aria-label="Filter by priority"
              value={priorityFilter}
              onChange={(e) =>
                setPriorityFilter(e.target.value as PriorityFilter)
              }
            >
              <option value="all">All priorities</option>
              {IMPORTANCE_BANDS.map((band) => (
                <option key={band} value={band}>
                  {PRIORITY_LABELS[band]}
                </option>
              ))}
            </Select>
          </div>

          <div className="lg:col-span-2">
            <Select
              aria-label="Group clarification questions"
              value={groupBy}
              onChange={(e) => setGroupBy(e.target.value as GroupByOption)}
            >
              <option value="none">No grouping</option>
              <option value="status">Group: Status</option>
              <option value="requirement">Group: Requirement</option>
              <option value="category">Group: Category</option>
              <option value="priority">Group: Priority</option>
            </Select>
          </div>
        </div>

        {hasActiveFilters ? (
          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border/80 pt-2.5 text-xs">
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="text-muted-foreground">Active filters:</span>
              {normalizedQuery ? (
                <Badge variant="secondary">
                  Search: &ldquo;{searchQuery.trim()}&rdquo;
                </Badge>
              ) : null}
              {statusFilter !== "all" ? (
                <Badge variant="secondary">
                  Status: {STAGE_LABELS[statusFilter]}
                </Badge>
              ) : null}
              {categoryFilter !== "all" ? (
                <Badge variant="secondary">
                  Category: {CATEGORY_LABELS[categoryFilter]}
                </Badge>
              ) : null}
              {priorityFilter !== "all" ? (
                <Badge variant="secondary">
                  Priority: {PRIORITY_LABELS[priorityFilter]}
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

      {/* Main Content: Loading, Empty, or Two-Panel Workspace */}
      {isRefreshing ? (
        <div
          className="grid grid-cols-1 gap-5 lg:grid-cols-12"
          aria-busy="true"
          aria-label="Loading clarifications"
        >
          <div className="lg:col-span-5 space-y-2.5">
            {[1, 2, 3].map((n) => (
              <div
                key={n}
                className="h-24 rounded-xl border border-border bg-card/60 animate-pulse"
              />
            ))}
          </div>
          <div className="lg:col-span-7 h-80 rounded-xl border border-border bg-card/60 animate-pulse" />
        </div>
      ) : clarifications.length === 0 ? (
        <EmptyState
          icon={MessageCircleQuestion}
          title={
            mode === "project"
              ? "No clarification questions yet"
              : "No clarification threads yet"
          }
          description={
            mode === "project"
              ? "Clarification questions generated from unclear requirements or missing decisions will appear here."
              : "Questions linked to unclear requirements and missing decisions across your projects will appear here for review."
          }
          action={
            mode === "global" ? (
              <Button asChild variant="outline">
                <Link href="/projects">Browse Projects</Link>
              </Button>
            ) : canCreate ? (
              <Button
                type="button"
                variant="outline"
                onClick={() => setIsCreating(true)}
              >
                <Plus className="h-4 w-4" />
                <span>Create Clarification Question</span>
              </Button>
            ) : undefined
          }
        />
      ) : filteredClarifications.length === 0 ? (
        <EmptyState
          icon={Search}
          title="No matching clarifications"
          description="No clarification questions match your current search query or filter criteria."
          action={
            <Button type="button" variant="outline" onClick={clearFilters}>
              Clear Filters
            </Button>
          }
        />
      ) : (
        <div className="grid grid-cols-1 gap-5 lg:grid-cols-12 items-start">
          {/* Left Panel: Question List */}
          <section
            aria-label="Clarification questions list"
            className={cn(
              "lg:col-span-5 space-y-4 min-w-0",
              mobileShowingDetail && "hidden lg:block",
            )}
          >
            {groupedClarifications.map((group) => (
              <div key={group.label ?? "all"} className="space-y-2">
                {group.label ? (
                  <div className="flex items-center justify-between px-1 text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                    <span>{group.label}</span>
                    <span className="tabular-nums">{group.items.length}</span>
                  </div>
                ) : null}

                <div className="rounded-xl border border-border bg-card shadow-xs divide-y divide-border overflow-hidden">
                  {group.items.map((q) => {
                    const isSelected = selectedClarification?.id === q.id;
                    const meta = resolveLinkedMeta(q);

                    return (
                      <button
                        key={q.id}
                        type="button"
                        aria-current={isSelected ? "true" : undefined}
                        onClick={() => {
                          setSelectedId(q.id);
                          setMobileShowingDetail(true);
                        }}
                        className={cn(
                          "flex w-full flex-col gap-2 p-4 text-left transition-colors hover:bg-slate-50/80 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring cursor-pointer",
                          isSelected &&
                            "bg-indigo-50/50 border-l-2 border-l-primary",
                        )}
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <ClarificationStatusBadge status={q.status} />
                          <span className="text-[11px] text-muted-foreground tabular-nums">
                            {formatShortDate(q.updatedAt)}
                          </span>
                        </div>

                        <p className="text-sm font-medium text-foreground line-clamp-2 leading-snug">
                          {q.question}
                        </p>

                        <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                          <div className="flex flex-wrap items-center gap-1.5 min-w-0">
                            {meta.req ? (
                              <span className="rounded bg-secondary px-1.5 py-0.5 font-mono text-[11px] font-medium text-foreground">
                                {meta.req.code}
                              </span>
                            ) : null}
                            {meta.category ? (
                              <Badge variant="outline" className="text-[11px]">
                                {CATEGORY_LABELS[meta.category]}
                              </Badge>
                            ) : null}
                            {meta.priority ? (
                              <Badge
                                variant="secondary"
                                className="text-[11px] capitalize"
                              >
                                {meta.priority}
                              </Badge>
                            ) : null}
                            {mode === "global" && meta.linkedProject ? (
                              <span className="inline-flex items-center gap-1 text-[11px] text-muted-foreground truncate max-w-36">
                                <FolderKanban className="h-3 w-3 shrink-0" />
                                <span className="truncate">
                                  {meta.linkedProject.name}
                                </span>
                              </span>
                            ) : null}
                          </div>

                          <span className="text-[11px] text-muted-foreground shrink-0">
                            {q.responses.length === 0
                              ? "No response"
                              : `${q.responses.length} response${q.responses.length === 1 ? "" : "s"}`}
                          </span>
                        </div>
                      </button>
                    );
                  })}
                </div>
              </div>
            ))}
          </section>

          {/* Right Panel: Selected Clarification Details & Traceability */}
          <section
            aria-label="Clarification details"
            className={cn(
              "lg:col-span-7 min-w-0",
              !mobileShowingDetail && "hidden lg:block",
            )}
          >
            {selectedClarification && selectedMeta ? (
              <div className="rounded-xl border border-border bg-card shadow-xs overflow-hidden">
                {/* Mobile Back Trigger */}
                <div className="border-b border-border px-4 py-2.5 lg:hidden">
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    onClick={() => setMobileShowingDetail(false)}
                    className="-ml-2"
                  >
                    <ArrowLeft className="h-4 w-4" />
                    <span>Back to questions</span>
                  </Button>
                </div>

                <div className="p-5 sm:p-6 space-y-6">
                  {/* Question Header */}
                  <div className="space-y-3 border-b border-border pb-5">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-2">
                        <ClarificationStatusBadge
                          status={selectedClarification.status}
                        />
                        {selectedClarification.recipientRole ? (
                          <Badge variant="outline">
                            Recipient: {selectedClarification.recipientRole}
                          </Badge>
                        ) : null}
                        {selectedMeta.priority ? (
                          <Badge variant="secondary" className="capitalize">
                            {selectedMeta.priority} priority
                          </Badge>
                        ) : null}
                      </div>

                      <span className="text-xs text-muted-foreground">
                        Updated {formatDateTime(selectedClarification.updatedAt)}
                      </span>
                    </div>

                    <h3 className="text-lg font-semibold text-foreground leading-snug">
                      {selectedClarification.question}
                    </h3>

                    {selectedClarification.context ? (
                      <div className="rounded-lg border border-border/80 bg-slate-50/70 p-3.5 text-xs space-y-1">
                        <p className="font-semibold uppercase tracking-wider text-[11px] text-muted-foreground">
                          Why This Question Was Generated
                        </p>
                        <p className="text-slate-700 leading-relaxed">
                          {selectedClarification.context}
                        </p>
                      </div>
                    ) : null}
                  </div>

                  {/* Requirement & Evidence Traceability */}
                  <div className="space-y-2.5">
                    <h4 className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
                      Requirement Traceability
                    </h4>

                    {selectedMeta.req || selectedMeta.gap ? (
                      <div className="rounded-lg border border-border bg-slate-50/50 p-4 space-y-3">
                        {selectedMeta.req ? (
                          <div className="flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between">
                            <div className="space-y-1.5 min-w-0">
                              <div className="flex flex-wrap items-center gap-2">
                                <span className="rounded bg-card border border-border px-1.5 py-0.5 font-mono text-[11px] font-semibold text-foreground">
                                  {selectedMeta.req.code}
                                </span>
                                <span className="text-sm font-medium text-foreground">
                                  {selectedMeta.req.title}
                                </span>
                              </div>
                              <div className="flex flex-wrap items-center gap-2">
                                <Badge variant="outline">
                                  {CATEGORY_LABELS[selectedMeta.req.category]}
                                </Badge>
                                <RequirementStatusBadge
                                  classification={selectedMeta.req.classification}
                                  approvalStatus={selectedMeta.req.approvalStatus}
                                  compact
                                />
                              </div>
                            </div>

                            {onNavigateToRequirement ? (
                              <Button
                                type="button"
                                variant="outline"
                                size="sm"
                                className="shrink-0"
                                onClick={() =>
                                  onNavigateToRequirement(selectedMeta.req!.id)
                                }
                              >
                                <span>Inspect Requirement</span>
                                <ArrowRight className="h-3.5 w-3.5" />
                              </Button>
                            ) : (
                              <Button
                                asChild
                                variant="outline"
                                size="sm"
                                className="shrink-0"
                              >
                                <Link
                                  href={`/projects/${selectedClarification.projectId}?tab=requirements&req=${selectedMeta.req.id}`}
                                >
                                  <span>Inspect Requirement</span>
                                  <ArrowRight className="h-3.5 w-3.5" />
                                </Link>
                              </Button>
                            )}
                          </div>
                        ) : null}

                        {selectedMeta.req?.evidence[0] ? (
                          <div className="rounded-md border border-border bg-card p-3 space-y-1 text-xs">
                            <p className="inline-flex items-center gap-1.5 font-medium text-muted-foreground">
                              <Quote className="h-3.5 w-3.5" />
                              <span>
                                Original Client Statement (
                                {selectedMeta.req.evidence[0].sourceLabel})
                              </span>
                            </p>
                            <blockquote className="border-l-2 border-indigo-200 pl-2.5 italic text-slate-700 leading-relaxed">
                              &ldquo;{selectedMeta.req.evidence[0].excerpt}&rdquo;
                            </blockquote>
                          </div>
                        ) : selectedMeta.req ? (
                          <p className="text-xs text-muted-foreground">
                            No original client statement excerpt attached to this requirement.
                          </p>
                        ) : null}

                        {selectedMeta.gap ? (
                          <div className="rounded-md border border-red-200/80 bg-red-50/40 p-3 text-xs space-y-1">
                            <p className="font-semibold text-red-900">
                              Missing Information: {selectedMeta.gap.title}
                            </p>
                            <p className="text-slate-700 leading-relaxed">
                              {selectedMeta.gap.impactSummary}
                            </p>
                          </div>
                        ) : null}
                      </div>
                    ) : (
                      <div className="rounded-lg border border-dashed border-border px-4 py-3 text-xs text-muted-foreground">
                        This clarification question is not linked to a specific requirement record.
                      </div>
                    )}
                  </div>

                  {/* Conversation-Style History */}
                  <div className="space-y-3">
                    <h4 className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
                      Clarification Thread
                    </h4>

                    <div className="space-y-3">
                      {/* Question Bubble */}
                      <div className="rounded-lg border border-indigo-200/80 bg-indigo-50/40 p-3.5 space-y-1.5">
                        <div className="flex items-center justify-between gap-2 text-[11px]">
                          <span className="font-semibold uppercase tracking-wider text-indigo-700">
                            BriefReady Question
                          </span>
                          <span className="text-muted-foreground">
                            {formatDateTime(selectedClarification.createdAt)}
                          </span>
                        </div>
                        <p className="text-sm text-foreground leading-relaxed">
                          {selectedClarification.question}
                        </p>
                      </div>

                      {/* Chronological Client Responses & Developer Reviews */}
                      {selectedClarification.responses.length === 0 ? (
                        <div className="rounded-lg border border-dashed border-border bg-slate-50/50 px-4 py-4 text-xs text-muted-foreground">
                          No client response has been recorded yet.
                        </div>
                      ) : (
                        selectedClarification.responses.map((response) => {
                          const canReview =
                            response.reviewStatus === "pending_review" ||
                            response.reviewStatus === "needs_followup";

                          return (
                            <div
                              key={response.id}
                              className="rounded-lg border border-border bg-card p-4 space-y-3"
                            >
                              <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                                <div className="flex items-center gap-2">
                                  <span className="font-semibold uppercase tracking-wider text-[11px] text-slate-600">
                                    Client Response
                                  </span>
                                  {response.responderName ? (
                                    <span className="text-muted-foreground">
                                      · {response.responderName}
                                    </span>
                                  ) : null}
                                </div>
                                <div className="flex items-center gap-2">
                                  <ClarificationReviewBadge
                                    reviewStatus={response.reviewStatus}
                                  />
                                  <span className="text-[11px] text-muted-foreground">
                                    {formatDateTime(response.submittedAt)}
                                  </span>
                                </div>
                              </div>

                              <p className="text-sm text-slate-800 leading-relaxed whitespace-pre-wrap">
                                {response.responseText}
                              </p>

                              {response.reviewNotes || response.reviewedAt ? (
                                <div className="rounded-md border border-border/80 bg-slate-50/70 px-3 py-2 text-xs space-y-1">
                                  <div className="flex items-center justify-between text-[11px] text-muted-foreground">
                                    <span className="font-semibold uppercase tracking-wider text-foreground">
                                      Developer Review
                                    </span>
                                    {response.reviewedAt ? (
                                      <span>
                                        {formatDateTime(response.reviewedAt)}
                                      </span>
                                    ) : null}
                                  </div>
                                  {response.reviewNotes ? (
                                    <p className="text-slate-700">
                                      {response.reviewNotes}
                                    </p>
                                  ) : null}
                                </div>
                              ) : null}

                              {canReview ? (
                                <div className="border-t border-border/80 pt-3 space-y-2.5">
                                  <Input
                                    value={reviewNotes}
                                    onChange={(e) =>
                                      setReviewNotes(e.target.value)
                                    }
                                    placeholder="Optional developer review note..."
                                    aria-label="Developer review note"
                                    className="text-xs h-8"
                                  />
                                  <div className="flex flex-wrap items-center gap-2">
                                    <Button
                                      type="button"
                                      size="sm"
                                      disabled={
                                        reviewingResponseId === response.id
                                      }
                                      onClick={() =>
                                        void handleReviewResponse(
                                          response.id,
                                          "approved",
                                        )
                                      }
                                    >
                                      <CheckCircle2 className="h-3.5 w-3.5" />
                                      <span>Approve &amp; Resolve</span>
                                    </Button>
                                    <Button
                                      type="button"
                                      size="sm"
                                      variant="outline"
                                      disabled={
                                        reviewingResponseId === response.id
                                      }
                                      onClick={() =>
                                        void handleReviewResponse(
                                          response.id,
                                          "needs_followup",
                                        )
                                      }
                                    >
                                      <UserCheck className="h-3.5 w-3.5" />
                                      <span>Needs Follow-up</span>
                                    </Button>
                                    <Button
                                      type="button"
                                      size="sm"
                                      variant="destructive"
                                      disabled={
                                        reviewingResponseId === response.id
                                      }
                                      onClick={() =>
                                        void handleReviewResponse(
                                          response.id,
                                          "rejected",
                                        )
                                      }
                                    >
                                      <XCircle className="h-3.5 w-3.5" />
                                      <span>Reject</span>
                                    </Button>
                                  </div>
                                </div>
                              ) : null}
                            </div>
                          );
                        })
                      )}
                    </div>
                  </div>

                  {/* Client Response Recording Form */}
                  <form
                    onSubmit={(e) => void handleSubmitResponse(e)}
                    className="border-t border-border pt-5 space-y-3"
                  >
                    <h4 className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
                      Record Client Response
                    </h4>
                    <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                      <div className="space-y-1.5">
                        <Label htmlFor="responder-name" className="text-xs">
                          Responder Name (Optional)
                        </Label>
                        <Input
                          id="responder-name"
                          value={responderName}
                          onChange={(e) => setResponderName(e.target.value)}
                          placeholder="e.g., Client Lead"
                          className="h-8 text-xs"
                        />
                      </div>
                    </div>
                    <div className="space-y-1.5">
                      <Label htmlFor="response-text" className="text-xs">
                        Response Details
                      </Label>
                      <Textarea
                        id="response-text"
                        value={responseText}
                        onChange={(e) => setResponseText(e.target.value)}
                        placeholder="Record the client or stakeholder response..."
                        className="min-h-20 text-sm"
                        required
                      />
                    </div>
                    <div className="flex items-center justify-between gap-3">
                      <p className="text-xs text-muted-foreground">
                        Recorded responses require developer review before resolving.
                      </p>
                      <Button
                        type="submit"
                        size="sm"
                        disabled={submittingResponse}
                      >
                        <Send className="h-3.5 w-3.5" />
                        <span>
                          {submittingResponse
                            ? "Submitting..."
                            : "Submit Response"}
                        </span>
                      </Button>
                    </div>
                  </form>
                </div>
              </div>
            ) : null}
          </section>
        </div>
      )}
    </div>
  );
}
