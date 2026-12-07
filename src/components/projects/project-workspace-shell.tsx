"use client";

import * as React from "react";
import {
  Archive,
  CheckSquare,
  Eye,
  EyeOff,
  FileText,
  Layers,
  ListChecks,
  Lock,
  MessageCircleQuestion,
  Pencil,
  PlusCircle,
  RefreshCw,
  Save,
  ShieldCheck,
  X,
} from "lucide-react";
import { EmptyState } from "@/components/layout/empty-state";
import { ReadinessPanel } from "@/components/checklist/ReadinessPanel";
import { MissingInformationCard } from "@/components/requirements/MissingInformationCard";
import { RequirementCard } from "@/components/requirements/RequirementCard";
import {
  buildRequirementReviewSummary,
  formatRequirementEditNotice,
  formatRequirementReviewNotice,
  groupRequirementsByReviewStatus,
  upsertReviewedRequirement,
} from "@/components/requirements/review-helpers";
import { Badge } from "@/components/ui/badge";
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
import { Textarea } from "@/components/ui/textarea";
import {
  CLIENT_INSTRUCTION_SOURCE_TYPES,
  MAX_AGGREGATE_SOURCE_TEXT_LENGTH,
  MAX_ANALYSIS_SOURCES,
  MAX_SOURCE_TEXT_LENGTH,
  checkProjectSourceLimits,
  createProjectSourceInputSchema,
  normalizeSourceText,
  runAnalysisRequestSchema,
  updateProjectInputSchema,
  updateProjectSourceInputSchema,
} from "@/lib/validation";
import type {
  ClientInstructionSourceType,
  DeveloperApprovalStatus,
  DeveloperReviewDecisionStatus,
  MissingInformation,
  Project,
  ProjectDetailResult,
  ProjectSource,
  ProjectStatus,
  Requirement,
} from "@/types";
import {
  buildPartialSourceUpdatePayload,
  findMatchingExistingSource,
  formatProvenanceImmutabilityNotice,
  isProvenanceImmutabilityError,
  upsertProjectSource,
} from "./source-helpers";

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
  icon: React.ComponentType<{ className?: string }>;
}[] = [
  { id: "overview", label: "Overview & Input", icon: Layers },
  { id: "requirements", label: "Requirements & Gaps", icon: ListChecks },
  { id: "clarifications", label: "Clarifications", icon: MessageCircleQuestion },
  { id: "brief", label: "Brief", icon: FileText },
  { id: "checklist", label: "Checklist", icon: CheckSquare },
  { id: "readiness", label: "Readiness", icon: ShieldCheck },
];

const PROJECT_STATUS_BADGE: Record<
  ProjectStatus,
  { label: string; variant: "secondary" | "info" | "warning" | "success" | "outline" }
> = {
  draft: { label: "Draft", variant: "secondary" },
  analyzing: { label: "Analyzing", variant: "info" },
  awaiting_clarification: { label: "Awaiting Clarification", variant: "warning" },
  in_review: { label: "In Review", variant: "info" },
  ready: { label: "Brief Ready", variant: "success" },
  archived: { label: "Archived", variant: "outline" },
};

function createAnalysisIdempotencyKey(): string {
  if (
    typeof globalThis.crypto !== "undefined" &&
    typeof globalThis.crypto.randomUUID === "function"
  ) {
    return globalThis.crypto.randomUUID();
  }

  return `analysis-${Date.now()}-${Math.random().toString(36).slice(2, 12)}`;
}

interface ApiErrorEnvelope {
  message?: string;
  details?: {
    issues?: Array<{ message?: string }>;
  };
}

function extractApiErrorMessage(
  error: ApiErrorEnvelope | undefined,
  fallback: string,
): string {
  const specificIssue = error?.details?.issues?.[0]?.message;
  return specificIssue ?? error?.message ?? fallback;
}

export interface ProjectWorkspaceShellProps {
  projectId: string;
}

export function ProjectWorkspaceShell({
  projectId,
}: ProjectWorkspaceShellProps) {
  const [activeTab, setActiveTab] = React.useState<WorkspaceTab>("overview");
  const [project, setProject] = React.useState<Project | null>(null);
  const [sources, setSources] = React.useState<ProjectSource[]>([]);
  const [loadingProject, setLoadingProject] = React.useState(true);
  const [projectLoadFeedback, setProjectLoadFeedback] = React.useState<string | null>(
    null,
  );

  // Project details edit state
  const [editName, setEditName] = React.useState("");
  const [editClientName, setEditClientName] = React.useState("");
  const [editSummary, setEditSummary] = React.useState("");
  const [editRawInputText, setEditRawInputText] = React.useState("");
  const [savingDetails, setSavingDetails] = React.useState(false);
  const [archiving, setArchiving] = React.useState(false);
  const [detailsFeedback, setDetailsFeedback] = React.useState<{
    type: "error" | "info";
    message: string;
  } | null>(null);

  // Standalone source management state (persisted via Migration 000009 RPCs)
  const [newSourceType, setNewSourceType] =
    React.useState<ClientInstructionSourceType>("document");
  const [newSourceLabel, setNewSourceLabel] = React.useState("");
  const [newSourceText, setNewSourceText] = React.useState("");
  const [savingSource, setSavingSource] = React.useState(false);
  const [sourceFeedback, setSourceFeedback] = React.useState<{
    type: "error" | "info";
    message: string;
  } | null>(null);
  const [sourceListFeedback, setSourceListFeedback] = React.useState<{
    type: "error" | "info";
    message: string;
  } | null>(null);
  const [expandedSourceId, setExpandedSourceId] = React.useState<string | null>(
    null,
  );
  const [editingSourceId, setEditingSourceId] = React.useState<string | null>(
    null,
  );
  const [editSourceType, setEditSourceType] =
    React.useState<ClientInstructionSourceType>("document");
  const [editSourceLabel, setEditSourceLabel] = React.useState("");
  const [editSourceText, setEditSourceText] = React.useState("");
  const [updatingSource, setUpdatingSource] = React.useState(false);
  const [editSourceFeedback, setEditSourceFeedback] = React.useState<{
    type: "error" | "info";
    message: string;
  } | null>(null);
  const [lockedSourceIds, setLockedSourceIds] = React.useState<
    Record<string, true>
  >({});

  // Requirement review state
  const [requirements, setRequirements] = React.useState<Requirement[]>([]);
  const [missingInformation, setMissingInformation] = React.useState<
    MissingInformation[]
  >([]);
  const [loadingRequirements, setLoadingRequirements] = React.useState(true);
  const [requirementsLoadFeedback, setRequirementsLoadFeedback] = React.useState<
    string | null
  >(null);
  const [requirementActionFeedback, setRequirementActionFeedback] =
    React.useState<{
      type: "error" | "info";
      message: string;
    } | null>(null);
  const [requirementFilter, setRequirementFilter] = React.useState<
    "all_active" | DeveloperApprovalStatus
  >("all_active");
  const [showSupersededHistory, setShowSupersededHistory] =
    React.useState(false);
  const [busyRequirementActions, setBusyRequirementActions] = React.useState<
    Record<string, DeveloperReviewDecisionStatus | "edit_details">
  >({});
  const busyRequirementRef = React.useRef<Record<string, boolean>>({});

  // Starter analysis trigger state
  const [sourceText, setSourceText] = React.useState("");
  const [submitting, setSubmitting] = React.useState(false);
  const [analysisFeedback, setAnalysisFeedback] = React.useState<{
    type: "error" | "info";
    message: string;
  } | null>(null);
  const pendingSubmissionRef = React.useRef<{
    signature: string;
    idempotencyKey: string;
  } | null>(null);

  const loadRequirements = React.useCallback(async () => {
    setLoadingRequirements(true);
    setRequirementsLoadFeedback(null);
    try {
      const response = await fetch(
        `/api/requirements?projectId=${encodeURIComponent(projectId)}`,
        {
          cache: "no-store",
        },
      );
      const payload = (await response.json()) as {
        ok?: boolean;
        data?: {
          requirements?: Requirement[];
          missingInformation?: MissingInformation[];
        };
        error?: ApiErrorEnvelope;
      };

      if (!response.ok || !payload.ok || !payload.data) {
        setRequirements([]);
        setMissingInformation([]);
        if (
          response.status !== 401 &&
          response.status !== 404 &&
          response.status !== 503
        ) {
          setRequirementsLoadFeedback(
            extractApiErrorMessage(
              payload.error,
              `Requirements lookup returned HTTP ${response.status}.`,
            ),
          );
        }
        return;
      }

      setRequirements(payload.data.requirements ?? []);
      setMissingInformation(payload.data.missingInformation ?? []);
    } catch {
      setRequirementsLoadFeedback(
        "Unable to load requirements from /api/requirements.",
      );
    } finally {
      setLoadingRequirements(false);
    }
  }, [projectId]);

  const applyLoadedProject = React.useCallback((detail: ProjectDetailResult) => {
    setProject(detail.project);
    setSources(detail.sources);
    setEditName(detail.project.name);
    setEditClientName(detail.project.clientName ?? "");
    setEditSummary(detail.project.summary);
    setEditRawInputText(detail.project.rawInputText);
    setExpandedSourceId(null);
    setEditingSourceId(null);
    setEditSourceFeedback(null);
    setSourceFeedback(null);
    setSourceListFeedback(null);
    setLockedSourceIds({});
  }, []);

  React.useEffect(() => {
    let active = true;
    const loadDetail = async () => {
      setLoadingProject(true);
      setProjectLoadFeedback(null);
      try {
        const response = await fetch(`/api/projects/${projectId}`, {
          cache: "no-store",
        });
        const payload = (await response.json()) as {
          ok: boolean;
          data?: ProjectDetailResult;
          error?: { message?: string };
        };

        if (!active) return;

        if (!response.ok || !payload.ok || !payload.data) {
          setProject(null);
          setSources([]);
          if (response.status !== 401 && response.status !== 404 && response.status !== 503) {
            setProjectLoadFeedback(
              payload.error?.message ??
                `Project lookup returned HTTP ${response.status}.`,
            );
          }
          return;
        }

        applyLoadedProject(payload.data);
      } catch {
        if (active) {
          setProjectLoadFeedback("Unable to load project details from /api/projects.");
        }
      } finally {
        if (active) {
          setLoadingProject(false);
        }
      }
    };

    void loadDetail();
    void loadRequirements();
    return () => {
      active = false;
    };
  }, [applyLoadedProject, loadRequirements, projectId]);

  const isArchived = project?.status === "archived";
  const aggregateSourceChars = sources.reduce(
    (sum, src) => sum + Math.max(0, src.charCount),
    0,
  );

  const handleSaveProjectDetails = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!project || isArchived) return;
    setDetailsFeedback(null);

    const parsed = updateProjectInputSchema.safeParse({
      name: editName,
      clientName: editClientName.trim() || null,
      summary: editSummary,
      rawInputText: editRawInputText,
    });

    if (!parsed.success) {
      setDetailsFeedback({
        type: "error",
        message: parsed.error.issues[0]?.message ?? "Check project fields.",
      });
      return;
    }

    setSavingDetails(true);
    try {
      const response = await fetch(`/api/projects/${projectId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(parsed.data),
      });
      const payload = (await response.json()) as {
        ok: boolean;
        data?: { project?: Project };
        error?: {
          message?: string;
          details?: { issues?: Array<{ message?: string }> };
        };
      };

      if (!response.ok || !payload.ok || !payload.data?.project) {
        const specificIssue = payload.error?.details?.issues?.[0]?.message;
        setDetailsFeedback({
          type: "error",
          message:
            specificIssue ??
            payload.error?.message ??
            `Project update returned HTTP ${response.status}.`,
        });
        return;
      }

      const updated = payload.data.project;
      setProject(updated);
      setEditName(updated.name);
      setEditClientName(updated.clientName ?? "");
      setEditSummary(updated.summary);
      setEditRawInputText(updated.rawInputText);
      setDetailsFeedback({
        type: "info",
        message: "Project details saved.",
      });
    } catch {
      setDetailsFeedback({
        type: "error",
        message: "Failed to reach /api/projects.",
      });
    } finally {
      setSavingDetails(false);
    }
  };

  const handleArchiveProject = async () => {
    if (!project || isArchived) return;
    setDetailsFeedback(null);
    setArchiving(true);
    try {
      const response = await fetch(`/api/projects/${projectId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ status: "archived" }),
      });
      const payload = (await response.json()) as {
        ok: boolean;
        data?: { project?: Project };
        error?: { message?: string };
      };

      if (!response.ok || !payload.ok || !payload.data?.project) {
        setDetailsFeedback({
          type: "error",
          message:
            payload.error?.message ??
            `Archive request returned HTTP ${response.status}.`,
        });
        return;
      }

      setProject(payload.data.project);
      setDetailsFeedback({
        type: "info",
        message: "Project archived. Read-only mode active.",
      });
    } catch {
      setDetailsFeedback({
        type: "error",
        message: "Failed to reach /api/projects.",
      });
    } finally {
      setArchiving(false);
    }
  };

  const handleAddSource = async (event: React.FormEvent) => {
    event.preventDefault();
    if (isArchived) return;
    setSourceFeedback(null);

    const parsed = createProjectSourceInputSchema.safeParse({
      projectId,
      sourceType: newSourceType,
      sourceLabel: newSourceLabel,
      rawText: newSourceText,
    });

    if (!parsed.success) {
      setSourceFeedback({
        type: "error",
        message:
          parsed.error.issues[0]?.message ??
          "Provide valid source label, type, and at least 20 characters of text.",
      });
      return;
    }

    const matchingExisting = findMatchingExistingSource(sources, parsed.data);
    if (!matchingExisting) {
      const limitCheck = checkProjectSourceLimits(sources, parsed.data.rawText);
      if (!limitCheck.ok) {
        setSourceFeedback({
          type: "error",
          message: limitCheck.reason,
        });
        return;
      }
    }

    setSavingSource(true);
    try {
      const response = await fetch(`/api/projects/${projectId}/sources`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          sourceType: parsed.data.sourceType,
          sourceLabel: parsed.data.sourceLabel,
          rawText: parsed.data.rawText,
        }),
      });
      const payload = (await response.json()) as {
        ok: boolean;
        data?: { source?: ProjectSource };
        meta?: { replayed?: boolean };
        error?: ApiErrorEnvelope;
      };

      if (!response.ok || !payload.ok || !payload.data?.source) {
        setSourceFeedback({
          type: "error",
          message: extractApiErrorMessage(
            payload.error,
            `Source creation returned HTTP ${response.status}.`,
          ),
        });
        return;
      }

      const isReplayed =
        payload.meta?.replayed === true || response.status === 200;
      setSources((prev) => upsertProjectSource(prev, payload.data!.source!));
      setNewSourceLabel("");
      setNewSourceText("");
      setSourceFeedback({
        type: "info",
        message: isReplayed
          ? "Matching client instruction source already exists; existing saved source loaded without creating a duplicate."
          : "Client instruction source saved.",
      });
    } catch {
      setSourceFeedback({
        type: "error",
        message: "Failed to reach project sources endpoint.",
      });
    } finally {
      setSavingSource(false);
    }
  };

  const handleStartEditSource = (source: ProjectSource) => {
    if (
      isArchived ||
      source.sourceType === "clarification" ||
      lockedSourceIds[source.id]
    ) {
      return;
    }

    setEditingSourceId(source.id);
    setEditSourceType(source.sourceType);
    setEditSourceLabel(source.sourceLabel);
    setEditSourceText(source.rawText);
    setEditSourceFeedback(null);
    setSourceFeedback(null);
    setSourceListFeedback(null);
  };

  const handleCancelEditSource = () => {
    setEditingSourceId(null);
    setEditSourceFeedback(null);
  };

  const handleSaveSourceEdit = async (
    event: React.FormEvent,
    originalSource: ProjectSource,
  ) => {
    event.preventDefault();
    if (isArchived || lockedSourceIds[originalSource.id]) return;
    setEditSourceFeedback(null);
    setSourceFeedback(null);
    setSourceListFeedback(null);

    const partial = buildPartialSourceUpdatePayload(originalSource, {
      sourceType: editSourceType,
      sourceLabel: editSourceLabel,
      rawText: editSourceText,
    });

    if (!partial.hasChanges) {
      setEditSourceFeedback({
        type: "error",
        message: "Modify at least one source field before saving.",
      });
      return;
    }

    const parsed = updateProjectSourceInputSchema.safeParse({
      ...partial.payload,
      projectId,
    });

    if (!parsed.success) {
      setEditSourceFeedback({
        type: "error",
        message:
          parsed.error.issues[0]?.message ??
          "Check source type, label, and text fields before saving.",
      });
      return;
    }

    if (parsed.data.rawText !== undefined) {
      const limitCheck = checkProjectSourceLimits(
        sources,
        parsed.data.rawText,
        originalSource.id,
      );
      if (!limitCheck.ok) {
        setEditSourceFeedback({
          type: "error",
          message: limitCheck.reason,
        });
        return;
      }
    }

    setUpdatingSource(true);
    try {
      const response = await fetch(`/api/projects/${projectId}/sources`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(partial.payload),
      });
      const payload = (await response.json()) as {
        ok: boolean;
        data?: { source?: ProjectSource };
        error?: ApiErrorEnvelope;
      };

      if (!response.ok || !payload.ok || !payload.data?.source) {
        const message = extractApiErrorMessage(
          payload.error,
          `Source update returned HTTP ${response.status}.`,
        );

        if (isProvenanceImmutabilityError(response.status, message)) {
          setLockedSourceIds((prev) => ({
            ...prev,
            [originalSource.id]: true,
          }));
          setEditSourceFeedback({
            type: "error",
            message: formatProvenanceImmutabilityNotice(message),
          });
          return;
        }

        setEditSourceFeedback({
          type: "error",
          message,
        });
        return;
      }

      const updatedSource = payload.data.source;
      setSources((prev) => upsertProjectSource(prev, updatedSource));
      setEditingSourceId(null);
      setEditSourceFeedback(null);
      setSourceListFeedback({
        type: "info",
        message: `Updated "${updatedSource.sourceLabel}".`,
      });
    } catch {
      setEditSourceFeedback({
        type: "error",
        message: "Failed to reach project sources endpoint.",
      });
    } finally {
      setUpdatingSource(false);
    }
  };

  const handleRunAnalysis = async () => {
    if (isArchived) {
      setAnalysisFeedback({
        type: "error",
        message: "Archived projects cannot start new analysis runs.",
      });
      return;
    }

    setAnalysisFeedback(null);

    const parsed = runAnalysisRequestSchema.safeParse({
      projectId,
      sourceText,
      sourceLabel: "Workspace Input",
      sourceType: "document",
      reanalysisMode: "append",
    });

    if (!parsed.success) {
      setAnalysisFeedback({
        type: "error",
        message:
          parsed.error.issues[0]?.message ??
          "Provide a valid project ID and at least 20 characters of brief material.",
      });
      return;
    }

    const submissionSignature = JSON.stringify(parsed.data);
    if (
      !pendingSubmissionRef.current ||
      pendingSubmissionRef.current.signature !== submissionSignature
    ) {
      pendingSubmissionRef.current = {
        signature: submissionSignature,
        idempotencyKey: createAnalysisIdempotencyKey(),
      };
    }

    const idempotencyKey = pendingSubmissionRef.current.idempotencyKey;

    setSubmitting(true);
    try {
      const response = await fetch("/api/analysis", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Idempotency-Key": idempotencyKey,
        },
        body: JSON.stringify(parsed.data),
      });

      const payload = (await response.json()) as {
        ok?: boolean;
        data?: {
          outcome?: "claimed" | "already_running" | "completed";
          run?: {
            attemptNumber?: number;
          };
          resultSummary?: {
            confirmedCount?: number;
            unclearCount?: number;
            missingInfoCount?: number;
            clarificationQuestionCount?: number;
          };
        };
        meta?: { replayed?: boolean };
        error?: {
          message?: string;
          details?: { issues?: Array<{ message?: string }> };
        };
      };

      if (!response.ok || !payload.ok || !payload.data) {
        const specificIssue = payload.error?.details?.issues?.[0]?.message;
        setAnalysisFeedback({
          type: response.status === 501 ? "info" : "error",
          message:
            specificIssue ??
            payload.error?.message ??
            `Analysis endpoint returned HTTP ${response.status}.`,
        });
        return;
      }

      if (payload.data.outcome === "already_running") {
        const attempt = payload.data.run?.attemptNumber ?? 1;
        setAnalysisFeedback({
          type: "info",
          message: `Analysis run (attempt ${attempt}) is already executing. Retry shortly with the same submission to retrieve results.`,
        });
        return;
      }

      pendingSubmissionRef.current = null;
      const summary = payload.data.resultSummary;
      const countNotice = summary
        ? `${summary.confirmedCount ?? 0} confirmed, ${summary.unclearCount ?? 0} unclear requirements, ${summary.missingInfoCount ?? 0} missing decisions, ${summary.clarificationQuestionCount ?? 0} clarification questions.`
        : "Analysis run completed and persisted.";

      setAnalysisFeedback({
        type: "info",
        message: `${
          payload.meta?.replayed ? "Loaded existing analysis run: " : "Analysis completed: "
        }${countNotice}`,
      });

      const [refreshResponse] = await Promise.all([
        fetch(`/api/projects/${projectId}`, {
          cache: "no-store",
        }),
        loadRequirements(),
      ]);
      if (refreshResponse.ok) {
        const refreshPayload = (await refreshResponse.json()) as {
          ok?: boolean;
          data?: ProjectDetailResult;
        };
        if (refreshPayload.ok && refreshPayload.data) {
          applyLoadedProject(refreshPayload.data);
        }
      }
    } catch {
      setAnalysisFeedback({
        type: "error",
        message: "Failed to reach /api/analysis.",
      });
    } finally {
      setSubmitting(false);
    }
  };

  const handleRequirementDecision = async (
    requirementId: string,
    approvalStatus: DeveloperReviewDecisionStatus,
    reviewerNotes: string | null,
    clearNotes = false,
  ) => {
    if (!project || isArchived || busyRequirementRef.current[requirementId]) {
      return;
    }

    setRequirementActionFeedback(null);
    busyRequirementRef.current[requirementId] = true;
    setBusyRequirementActions((prev) => ({
      ...prev,
      [requirementId]: approvalStatus,
    }));

    try {
      const response = await fetch("/api/requirements", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "review",
          requirementId,
          approvalStatus,
          reviewerNotes,
          ...(clearNotes ? { clearNotes: true } : {}),
        }),
      });

      const payload = (await response.json()) as {
        ok?: boolean;
        data?: { requirement?: Requirement };
        error?: ApiErrorEnvelope;
      };

      if (!response.ok || !payload.ok || !payload.data?.requirement) {
        setRequirementActionFeedback({
          type: "error",
          message: extractApiErrorMessage(
            payload.error,
            `Requirement review returned HTTP ${response.status}.`,
          ),
        });
        return;
      }

      const updated = payload.data.requirement;
      setRequirements((prev) => upsertReviewedRequirement(prev, updated));
      setRequirementActionFeedback({
        type: "info",
        message: formatRequirementReviewNotice(updated),
      });
    } catch {
      setRequirementActionFeedback({
        type: "error",
        message: "Failed to reach /api/requirements.",
      });
    } finally {
      delete busyRequirementRef.current[requirementId];
      setBusyRequirementActions((prev) => {
        const next = { ...prev };
        delete next[requirementId];
        return next;
      });
    }
  };

  const handleRequirementEdit = async (
    requirementId: string,
    updates: { title: string; description: string },
  ) => {
    if (!project || isArchived || busyRequirementRef.current[requirementId]) {
      return;
    }

    const previous = requirements.find((item) => item.id === requirementId);
    setRequirementActionFeedback(null);
    busyRequirementRef.current[requirementId] = true;
    setBusyRequirementActions((prev) => ({
      ...prev,
      [requirementId]: "edit_details",
    }));

    try {
      const response = await fetch("/api/requirements", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "edit_details",
          requirementId,
          title: updates.title,
          description: updates.description,
        }),
      });

      const payload = (await response.json()) as {
        ok?: boolean;
        data?: { requirement?: Requirement };
        error?: ApiErrorEnvelope;
      };

      if (!response.ok || !payload.ok || !payload.data?.requirement) {
        const errorMessage = extractApiErrorMessage(
          payload.error,
          `Requirement update returned HTTP ${response.status}.`,
        );
        setRequirementActionFeedback({
          type: "error",
          message: errorMessage,
        });
        throw new Error(errorMessage);
      }

      const updated = payload.data.requirement;
      setRequirements((prev) => upsertReviewedRequirement(prev, updated));
      setRequirementActionFeedback({
        type: "info",
        message: formatRequirementEditNotice(
          previous?.approvalStatus ?? updated.approvalStatus,
          updated,
        ),
      });
    } catch (error) {
      if (error instanceof Error) {
        throw error;
      }
      const message = "Failed to reach /api/requirements.";
      setRequirementActionFeedback({
        type: "error",
        message,
      });
      throw new Error(message);
    } finally {
      delete busyRequirementRef.current[requirementId];
      setBusyRequirementActions((prev) => {
        const next = { ...prev };
        delete next[requirementId];
        return next;
      });
    }
  };

  const requirementSummary = buildRequirementReviewSummary(requirements);
  const requirementGroups = groupRequirementsByReviewStatus(requirements);

  const statusBadge = project
    ? PROJECT_STATUS_BADGE[project.status]
    : null;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center gap-2 border-b border-border pb-3">
        {TABS.map((tab) => {
          const Icon = tab.icon;
          const isActive = activeTab === tab.id;
          return (
            <Button
              key={tab.id}
              type="button"
              size="sm"
              variant={isActive ? "default" : "ghost"}
              onClick={() => setActiveTab(tab.id)}
            >
              <Icon className="h-3.5 w-3.5" />
              <span>
                {tab.id === "requirements" && requirements.length > 0
                  ? `${tab.label} (${requirementSummary.activeTotal})`
                  : tab.label}
              </span>
            </Button>
          );
        })}
      </div>

      {projectLoadFeedback ? (
        <p
          role="status"
          className="rounded-md border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-800"
        >
          {projectLoadFeedback}
        </p>
      ) : null}

      {isArchived ? (
        <div
          role="status"
          className="flex items-center gap-2 rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-900"
        >
          <Archive className="h-4 w-4 shrink-0" />
          <span>
            This project is archived and read-only. Updates, new sources, and new workflows are disabled.
          </span>
        </div>
      ) : null}

      {activeTab === "overview" ? (
        <div className="space-y-6">
          {project ? (
            <Card>
              <form onSubmit={(e) => void handleSaveProjectDetails(e)}>
                <CardHeader>
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="space-y-1">
                      <CardTitle>{project.name}</CardTitle>
                      <CardDescription>
                        Manage project metadata or retire the workspace using archive-only lifecycle.
                      </CardDescription>
                    </div>
                    {statusBadge ? (
                      <Badge variant={statusBadge.variant}>
                        {statusBadge.label}
                      </Badge>
                    ) : null}
                  </div>
                </CardHeader>

                <CardContent className="space-y-4">
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    <div className="space-y-2">
                      <Label htmlFor="edit-project-name">Project Name</Label>
                      <Input
                        id="edit-project-name"
                        value={editName}
                        disabled={isArchived || savingDetails}
                        onChange={(e) => setEditName(e.target.value)}
                      />
                    </div>
                    <div className="space-y-2">
                      <Label htmlFor="edit-client-name">Client Name</Label>
                      <Input
                        id="edit-client-name"
                        value={editClientName}
                        disabled={isArchived || savingDetails}
                        onChange={(e) => setEditClientName(e.target.value)}
                      />
                    </div>
                  </div>

                  <div className="space-y-2">
                    <Label htmlFor="edit-project-summary">Summary</Label>
                    <Input
                      id="edit-project-summary"
                      value={editSummary}
                      disabled={isArchived || savingDetails}
                      onChange={(e) => setEditSummary(e.target.value)}
                    />
                  </div>

                  <div className="space-y-2">
                    <Label htmlFor="edit-raw-input">Project Brief Notes</Label>
                    <Textarea
                      id="edit-raw-input"
                      value={editRawInputText}
                      disabled={isArchived || savingDetails}
                      onChange={(e) => setEditRawInputText(e.target.value)}
                      className="min-h-24"
                    />
                  </div>

                  {detailsFeedback ? (
                    <p
                      role="status"
                      className={`rounded-md border px-3 py-2 text-xs ${
                        detailsFeedback.type === "error"
                          ? "border-red-200 bg-red-50 text-red-800"
                          : "border-blue-200 bg-blue-50 text-blue-800"
                      }`}
                    >
                      {detailsFeedback.message}
                    </p>
                  ) : null}
                </CardContent>

                <CardFooter className="border-t border-border pt-4 justify-between">
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    disabled={isArchived || archiving || project.status === "analyzing"}
                    onClick={() => void handleArchiveProject()}
                  >
                    <Archive className="h-3.5 w-3.5" />
                    <span>
                      {isArchived
                        ? "Archived"
                        : archiving
                          ? "Archiving..."
                          : "Archive Project"}
                    </span>
                  </Button>
                  <Button
                    type="submit"
                    size="sm"
                    disabled={isArchived || savingDetails}
                  >
                    <Save className="h-3.5 w-3.5" />
                    <span>{savingDetails ? "Saving..." : "Save Project Details"}</span>
                  </Button>
                </CardFooter>
              </form>
            </Card>
          ) : null}

          <div className="grid gap-6 lg:grid-cols-3">
            <Card className="lg:col-span-2">
              <CardHeader>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <CardTitle>Source Material Input</CardTitle>
                  <Badge variant="outline" className="font-mono text-[11px] break-all">
                    {projectId}
                  </Badge>
                </div>
                <CardDescription>
                  Paste discovery notes or client specs to trigger Gemini
                  extraction via <code className="font-mono text-xs">/api/analysis</code>.
                </CardDescription>
              </CardHeader>
              <CardContent className="space-y-4">
                <Textarea
                  value={sourceText}
                  disabled={isArchived}
                  onChange={(e) => setSourceText(e.target.value)}
                  placeholder="Paste at least 20 characters of raw project notes or client transcripts..."
                  className="min-h-40"
                />
                {analysisFeedback ? (
                  <p
                    role="status"
                    className={`rounded-md border px-3 py-2 text-xs ${
                      analysisFeedback.type === "error"
                        ? "border-red-200 bg-red-50 text-red-800"
                        : "border-blue-200 bg-blue-50 text-blue-800"
                    }`}
                  >
                    {analysisFeedback.message}
                  </p>
                ) : null}
                <Button
                  type="button"
                  disabled={submitting || isArchived}
                  onClick={() => void handleRunAnalysis()}
                >
                  {submitting ? "Checking..." : "Run Starter Analysis Check"}
                </Button>
              </CardContent>
            </Card>

            <ReadinessPanel assessment={null} />
          </div>

          <div className="grid gap-6 lg:grid-cols-2">
            <Card>
              <CardHeader>
                <div className="flex items-center justify-between gap-2">
                  <CardTitle className="text-base">Saved Client Instruction Sources</CardTitle>
                  <Badge variant="secondary" className="font-mono text-[11px]">
                    {sources.length}/{MAX_ANALYSIS_SOURCES} sources ·{" "}
                    {aggregateSourceChars.toLocaleString()}/
                    {MAX_AGGREGATE_SOURCE_TEXT_LENGTH.toLocaleString()} chars
                  </Badge>
                </div>
                <CardDescription>
                  Verified source snapshots persisted for this project in{" "}
                  <code className="font-mono text-xs">public.project_sources</code>.
                </CardDescription>
              </CardHeader>
              <CardContent className="space-y-3">
                {sourceListFeedback ? (
                  <p
                    role="status"
                    className={`rounded-md border px-3 py-2 text-xs ${
                      sourceListFeedback.type === "error"
                        ? "border-red-200 bg-red-50 text-red-800"
                        : "border-blue-200 bg-blue-50 text-blue-800"
                    }`}
                  >
                    {sourceListFeedback.message}
                  </p>
                ) : null}
                {loadingProject ? (
                  <p className="text-xs text-muted-foreground">
                    Loading saved sources...
                  </p>
                ) : sources.length === 0 ? (
                  <p className="text-xs text-muted-foreground">
                    No persisted sources yet for this workspace.
                  </p>
                ) : (
                  <ul className="space-y-3">
                    {sources.map((source) => {
                      const isExpanded = expandedSourceId === source.id;
                      const isEditing = editingSourceId === source.id;
                      const isProvenanceLocked =
                        Boolean(lockedSourceIds[source.id]) ||
                        source.sourceType === "clarification";

                      return (
                        <li
                          key={source.id}
                          className="rounded-md border border-border p-3 space-y-2 text-xs"
                        >
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <span className="font-medium text-foreground">
                              {source.sourceLabel}
                            </span>
                            <div className="flex flex-wrap items-center gap-1.5">
                              <Badge variant="outline">{source.sourceType}</Badge>
                              <span className="font-mono text-[11px] text-muted-foreground">
                                {source.charCount.toLocaleString()} chars
                              </span>
                              {isProvenanceLocked ? (
                                <Badge variant="warning" className="gap-1">
                                  <Lock className="h-3 w-3" />
                                  <span>Analyzed · Read-only</span>
                                </Badge>
                              ) : null}
                            </div>
                          </div>

                          {isEditing ? (
                            <form
                              onSubmit={(e) => void handleSaveSourceEdit(e, source)}
                              className="space-y-3 rounded-md border border-border bg-muted/30 p-3"
                            >
                              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                                <div className="space-y-1">
                                  <Label htmlFor={`edit-source-type-${source.id}`}>
                                    Source Type
                                  </Label>
                                  <select
                                    id={`edit-source-type-${source.id}`}
                                    value={editSourceType}
                                    disabled={
                                      isArchived ||
                                      updatingSource ||
                                      Boolean(lockedSourceIds[source.id])
                                    }
                                    onChange={(e) =>
                                      setEditSourceType(
                                        e.target.value as ClientInstructionSourceType,
                                      )
                                    }
                                    className="flex h-9 w-full rounded-md border border-input bg-background px-3 py-1 text-sm shadow-xs"
                                  >
                                    {CLIENT_INSTRUCTION_SOURCE_TYPES.map((type) => (
                                      <option key={type} value={type}>
                                        {type}
                                      </option>
                                    ))}
                                  </select>
                                </div>
                                <div className="space-y-1">
                                  <Label htmlFor={`edit-source-label-${source.id}`}>
                                    Source Label
                                  </Label>
                                  <Input
                                    id={`edit-source-label-${source.id}`}
                                    value={editSourceLabel}
                                    disabled={
                                      isArchived ||
                                      updatingSource ||
                                      Boolean(lockedSourceIds[source.id])
                                    }
                                    onChange={(e) => setEditSourceLabel(e.target.value)}
                                  />
                                </div>
                              </div>
                              <div className="space-y-1">
                                <div className="flex items-center justify-between gap-2">
                                  <Label htmlFor={`edit-source-text-${source.id}`}>
                                    Source Text
                                  </Label>
                                  <span className="font-mono text-[11px] text-muted-foreground">
                                    {normalizeSourceText(editSourceText).length.toLocaleString()}{" "}
                                    / {MAX_SOURCE_TEXT_LENGTH.toLocaleString()} chars
                                  </span>
                                </div>
                                <Textarea
                                  id={`edit-source-text-${source.id}`}
                                  value={editSourceText}
                                  disabled={
                                    isArchived ||
                                    updatingSource ||
                                    Boolean(lockedSourceIds[source.id])
                                  }
                                  onChange={(e) => setEditSourceText(e.target.value)}
                                  className="min-h-28"
                                />
                              </div>

                              {editSourceFeedback ? (
                                <p
                                  role="status"
                                  className={`rounded-md border px-3 py-2 text-xs ${
                                    editSourceFeedback.type === "error"
                                      ? "border-red-200 bg-red-50 text-red-800"
                                      : "border-blue-200 bg-blue-50 text-blue-800"
                                  }`}
                                >
                                  {editSourceFeedback.message}
                                </p>
                              ) : null}

                              <div className="flex flex-wrap items-center justify-end gap-2">
                                <Button
                                  type="button"
                                  size="sm"
                                  variant="ghost"
                                  disabled={updatingSource}
                                  onClick={handleCancelEditSource}
                                >
                                  <X className="h-3.5 w-3.5" />
                                  <span>Cancel</span>
                                </Button>
                                <Button
                                  type="submit"
                                  size="sm"
                                  disabled={
                                    isArchived ||
                                    updatingSource ||
                                    Boolean(lockedSourceIds[source.id])
                                  }
                                >
                                  <Save className="h-3.5 w-3.5" />
                                  <span>
                                    {updatingSource ? "Saving..." : "Save Changes"}
                                  </span>
                                </Button>
                              </div>
                            </form>
                          ) : (
                            <>
                              <p
                                className={`whitespace-pre-wrap text-muted-foreground ${
                                  isExpanded ? "" : "line-clamp-4"
                                }`}
                              >
                                {source.rawText}
                              </p>
                              {isExpanded ? (
                                <dl className="grid grid-cols-1 sm:grid-cols-2 gap-x-4 gap-y-1 rounded-md border border-border bg-muted/30 p-2 text-[11px] text-muted-foreground">
                                  <div>
                                    <dt className="font-medium text-foreground inline">
                                      Source ID:{" "}
                                    </dt>
                                    <dd className="inline font-mono break-all">
                                      {source.id}
                                    </dd>
                                  </div>
                                  <div>
                                    <dt className="font-medium text-foreground inline">
                                      Content Hash:{" "}
                                    </dt>
                                    <dd className="inline font-mono break-all">
                                      {source.contentHash}
                                    </dd>
                                  </div>
                                  <div>
                                    <dt className="font-medium text-foreground inline">
                                      Created:{" "}
                                    </dt>
                                    <dd className="inline font-mono">
                                      {source.createdAt}
                                    </dd>
                                  </div>
                                  <div>
                                    <dt className="font-medium text-foreground inline">
                                      Updated:{" "}
                                    </dt>
                                    <dd className="inline font-mono">
                                      {source.updatedAt}
                                    </dd>
                                  </div>
                                </dl>
                              ) : null}
                            </>
                          )}

                          {!isEditing ? (
                            <div className="flex flex-wrap items-center justify-end gap-2 pt-1">
                              <Button
                                type="button"
                                size="sm"
                                variant="ghost"
                                onClick={() =>
                                  setExpandedSourceId((prev) =>
                                    prev === source.id ? null : source.id,
                                  )
                                }
                              >
                                {isExpanded ? (
                                  <EyeOff className="h-3.5 w-3.5" />
                                ) : (
                                  <Eye className="h-3.5 w-3.5" />
                                )}
                                <span>
                                  {isExpanded ? "Hide Details" : "View Details"}
                                </span>
                              </Button>
                              {!isArchived ? (
                                <Button
                                  type="button"
                                  size="sm"
                                  variant="outline"
                                  disabled={isProvenanceLocked}
                                  onClick={() => handleStartEditSource(source)}
                                >
                                  <Pencil className="h-3.5 w-3.5" />
                                  <span>
                                    {isProvenanceLocked ? "Locked" : "Edit"}
                                  </span>
                                </Button>
                              ) : null}
                            </div>
                          ) : null}
                        </li>
                      );
                    })}
                  </ul>
                )}
              </CardContent>
            </Card>

            <Card>
              <form onSubmit={(e) => void handleAddSource(e)}>
                <CardHeader>
                  <CardTitle className="text-base">Add Client Instruction Source</CardTitle>
                  <CardDescription>
                    Validates transcripts, documents, emails, or notes (`20..50,000` chars).
                  </CardDescription>
                </CardHeader>
                <CardContent className="space-y-3">
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div className="space-y-1.5">
                      <Label htmlFor="source-type">Source Type</Label>
                      <select
                        id="source-type"
                        value={newSourceType}
                        disabled={isArchived || savingSource}
                        onChange={(e) =>
                          setNewSourceType(e.target.value as ClientInstructionSourceType)
                        }
                        className="flex h-9 w-full rounded-md border border-input bg-background px-3 py-1 text-sm shadow-xs"
                      >
                        {CLIENT_INSTRUCTION_SOURCE_TYPES.map((type) => (
                          <option key={type} value={type}>
                            {type}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div className="space-y-1.5">
                      <Label htmlFor="source-label">Source Label</Label>
                      <Input
                        id="source-label"
                        value={newSourceLabel}
                        disabled={isArchived || savingSource}
                        onChange={(e) => setNewSourceLabel(e.target.value)}
                        placeholder="e.g., Discovery Call #1"
                      />
                    </div>
                  </div>
                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between gap-2">
                      <Label htmlFor="source-raw-text">Source Text</Label>
                      <span className="font-mono text-[11px] text-muted-foreground">
                        {normalizeSourceText(newSourceText).length.toLocaleString()}{" "}
                        / {MAX_SOURCE_TEXT_LENGTH.toLocaleString()} chars
                      </span>
                    </div>
                    <Textarea
                      id="source-raw-text"
                      value={newSourceText}
                      disabled={isArchived || savingSource}
                      onChange={(e) => setNewSourceText(e.target.value)}
                      placeholder="Paste at least 20 characters of source content..."
                      className="min-h-28"
                    />
                  </div>
                  {sourceFeedback ? (
                    <p
                      role="status"
                      className={`rounded-md border px-3 py-2 text-xs ${
                        sourceFeedback.type === "error"
                          ? "border-red-200 bg-red-50 text-red-800"
                          : "border-blue-200 bg-blue-50 text-blue-800"
                      }`}
                    >
                      {sourceFeedback.message}
                    </p>
                  ) : null}
                </CardContent>
                <CardFooter className="border-t border-border pt-3 justify-end">
                  <Button
                    type="submit"
                    size="sm"
                    disabled={isArchived || savingSource}
                  >
                    <PlusCircle className="h-3.5 w-3.5" />
                    <span>{savingSource ? "Submitting..." : "Add Source"}</span>
                  </Button>
                </CardFooter>
              </form>
            </Card>
          </div>
        </div>
      ) : null}

      {activeTab === "requirements" ? (
        <div className="space-y-6">
          <Card>
            <CardHeader className="space-y-3">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="space-y-1">
                  <CardTitle className="text-base">
                    Requirement Review &amp; Approved Scope
                  </CardTitle>
                  <CardDescription>
                    Review each requirement with its source evidence. AI
                    Confirmed reflects extraction clarity only — only
                    Developer Approved items enter approved project scope.
                  </CardDescription>
                </div>

                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  disabled={loadingRequirements}
                  onClick={() => void loadRequirements()}
                >
                  <RefreshCw className="h-3.5 w-3.5" />
                  <span>{loadingRequirements ? "Loading..." : "Refresh"}</span>
                </Button>
              </div>

              <div className="flex flex-wrap items-center gap-2 text-xs">
                <Badge variant="secondary">
                  Pending Review: {requirementSummary.pending}
                </Badge>
                <Badge variant="success">
                  Approved Scope: {requirementSummary.approved}
                </Badge>
                <Badge variant="warning">
                  Needs Revision: {requirementSummary.needsRevision}
                </Badge>
                <Badge variant="destructive">
                  Rejected (Excluded): {requirementSummary.rejected}
                </Badge>
                {requirementSummary.superseded > 0 ? (
                  <Badge variant="outline">
                    Superseded History: {requirementSummary.superseded}
                  </Badge>
                ) : null}
              </div>

              <div className="flex flex-wrap items-center gap-1.5 pt-1">
                {(
                  [
                    { id: "all_active", label: `Active Review (${requirementSummary.activeTotal})` },
                    { id: "pending", label: `Pending (${requirementSummary.pending})` },
                    { id: "approved", label: `Approved (${requirementSummary.approved})` },
                    { id: "needs_revision", label: `Needs Revision (${requirementSummary.needsRevision})` },
                    { id: "rejected", label: `Rejected (${requirementSummary.rejected})` },
                    ...(requirementSummary.superseded > 0
                      ? [
                          {
                            id: "superseded" as const,
                            label: `Superseded (${requirementSummary.superseded})`,
                          },
                        ]
                      : []),
                  ] as Array<{
                    id: "all_active" | DeveloperApprovalStatus;
                    label: string;
                  }>
                ).map((option) => (
                  <Button
                    key={option.id}
                    type="button"
                    size="sm"
                    variant={
                      requirementFilter === option.id ? "default" : "outline"
                    }
                    onClick={() => setRequirementFilter(option.id)}
                  >
                    {option.label}
                  </Button>
                ))}
              </div>
            </CardHeader>

            {requirementsLoadFeedback || requirementActionFeedback ? (
              <CardContent className="pt-0 space-y-2">
                {requirementsLoadFeedback ? (
                  <p
                    role="status"
                    className="rounded-md border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-800"
                  >
                    {requirementsLoadFeedback}
                  </p>
                ) : null}
                {requirementActionFeedback ? (
                  <p
                    role="status"
                    className={`rounded-md border px-3 py-2 text-xs ${
                      requirementActionFeedback.type === "error"
                        ? "border-red-200 bg-red-50 text-red-800"
                        : "border-blue-200 bg-blue-50 text-blue-800"
                    }`}
                  >
                    {requirementActionFeedback.message}
                  </p>
                ) : null}
              </CardContent>
            ) : null}
          </Card>

          {loadingRequirements ? (
            <Card>
              <CardContent className="py-8 text-center text-xs text-muted-foreground">
                Loading persisted requirements and evidence...
              </CardContent>
            </Card>
          ) : requirements.length === 0 ? (
            <EmptyState
              icon={ListChecks}
              title="No requirements extracted for this project"
              description="Confirmed requirements, unclear items, and separate missing decisions will appear here after analysis runs. Remember: AI Confirmed still requires developer approval."
              action={
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={() => setActiveTab("overview")}
                >
                  Go to Overview &amp; Input
                </Button>
              }
            />
          ) : requirementFilter === "all_active" ? (
            <div className="space-y-8">
              {(
                [
                  {
                    key: "pending",
                    title: "Pending Developer Review",
                    description:
                      "Newly extracted or materially edited requirements awaiting an approval decision.",
                    items: requirementGroups.pending,
                  },
                  {
                    key: "needs_revision",
                    title: "Needs Revision",
                    description:
                      "Requirements flagged for clarification or rewrite before entering approved scope.",
                    items: requirementGroups.needsRevision,
                  },
                  {
                    key: "approved",
                    title: "Approved Project Scope",
                    description:
                      "Requirements explicitly approved by the developer for implementation scope.",
                    items: requirementGroups.approved,
                  },
                  {
                    key: "rejected",
                    title: "Rejected (Excluded from Scope)",
                    description:
                      "Unsuitable or out-of-scope requirements excluded from approved scope and readiness.",
                    items: requirementGroups.rejected,
                  },
                ] as const
              )
                .filter((section) => section.items.length > 0)
                .map((section) => (
                  <section key={section.key} className="space-y-3">
                    <div className="flex flex-wrap items-baseline justify-between gap-2 border-b border-border pb-2">
                      <div>
                        <h3 className="text-sm font-semibold text-foreground">
                          {section.title} ({section.items.length})
                        </h3>
                        <p className="text-xs text-muted-foreground">
                          {section.description}
                        </p>
                      </div>
                    </div>

                    <div className="space-y-4">
                      {section.items.map((requirement) => (
                        <RequirementCard
                          key={requirement.id}
                          requirement={requirement}
                          actionsDisabled={isArchived}
                          busyAction={
                            busyRequirementActions[requirement.id] ?? null
                          }
                          onApprovalDecision={handleRequirementDecision}
                          onEditDetails={handleRequirementEdit}
                        />
                      ))}
                    </div>
                  </section>
                ))}

              {requirementGroups.superseded.length > 0 ? (
                <section className="space-y-3 pt-2 border-t border-border">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <h3 className="text-sm font-semibold text-foreground">
                        Superseded Historical Records (
                        {requirementGroups.superseded.length})
                      </h3>
                      <p className="text-xs text-muted-foreground">
                        Replaced during supersede_pending re-analysis runs;
                        read-only historical context excluded from approved
                        scope.
                      </p>
                    </div>
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      onClick={() =>
                        setShowSupersededHistory((prev) => !prev)
                      }
                    >
                      {showSupersededHistory
                        ? "Hide Superseded"
                        : "Show Superseded"}
                    </Button>
                  </div>

                  {showSupersededHistory ? (
                    <div className="space-y-4">
                      {requirementGroups.superseded.map((requirement) => (
                        <RequirementCard
                          key={requirement.id}
                          requirement={requirement}
                          actionsDisabled
                        />
                      ))}
                    </div>
                  ) : null}
                </section>
              ) : null}
            </div>
          ) : (
            (() => {
              const filteredItems = requirements.filter(
                (item) => item.approvalStatus === requirementFilter,
              );
              if (filteredItems.length === 0) {
                return (
                  <Card>
                    <CardContent className="py-8 text-center text-xs text-muted-foreground">
                      No requirements currently match the selected review status.
                    </CardContent>
                  </Card>
                );
              }
              return (
                <div className="space-y-4">
                  {filteredItems.map((requirement) => (
                    <RequirementCard
                      key={requirement.id}
                      requirement={requirement}
                      actionsDisabled={isArchived}
                      busyAction={
                        busyRequirementActions[requirement.id] ?? null
                      }
                      onApprovalDecision={handleRequirementDecision}
                      onEditDetails={handleRequirementEdit}
                    />
                  ))}
                </div>
              );
            })()
          )}

          {missingInformation.length > 0 ? (
            <section className="space-y-3 pt-4 border-t border-border">
              <div>
                <h3 className="text-sm font-semibold text-foreground">
                  Identified Information Gaps ({missingInformation.length})
                </h3>
                <p className="text-xs text-muted-foreground">
                  Unresolved omissions captured separately so gaps never masquerade as confirmed requirements.
                </p>
              </div>
              <div className="grid gap-4 md:grid-cols-2">
                {missingInformation.map((item) => (
                  <MissingInformationCard key={item.id} item={item} />
                ))}
              </div>
            </section>
          ) : null}
        </div>
      ) : null}

      {activeTab === "clarifications" ? (
        <EmptyState
          icon={MessageCircleQuestion}
          title="No clarification questions yet"
          description="Questions generated from unclear requirements or missing decisions will appear here. Incoming stakeholder responses enter pending_review until a developer reviews them."
        />
      ) : null}

      {activeTab === "brief" ? (
        <EmptyState
          icon={FileText}
          title="No requirement brief generated yet"
          description="Generate a structured requirement brief once developers approve core requirements."
        />
      ) : null}

      {activeTab === "checklist" ? (
        <EmptyState
          icon={CheckSquare}
          title="No checklist tasks created yet"
          description="Only developer-approved requirements can be converted into implementation checklist tasks."
        />
      ) : null}

      {activeTab === "readiness" ? <ReadinessPanel assessment={null} /> : null}
    </div>
  );
}
