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
import { BriefSection } from "@/components/brief/BriefSection";
import {
  BRIEF_STATUS_BADGE,
  canEditBrief,
  formatBriefFreshnessNotice,
  formatBriefTimestamp,
} from "@/components/brief/brief-helpers";
import { ReadinessPanel } from "@/components/checklist/ReadinessPanel";
import { buildReadinessTabBadgeLabel } from "@/components/checklist/readiness-helpers";
import {
  ChecklistTask,
  type ChecklistTaskEditPayload,
} from "@/components/checklist/ChecklistTask";
import {
  buildChecklistSummary,
  filterChecklistTasks,
  isValidIsoCalendarDateString,
  removeChecklistTask,
  resolveEligibleTaskRequirements,
  upsertChecklistTask,
} from "@/components/checklist/checklist-helpers";
import {
  ClarificationCard,
  type ReviewResponseActionOptions,
  type UpdateQuestionActionPayload,
} from "@/components/clarifications/ClarificationCard";
import {
  buildClarificationComposerDefaults,
  buildClarificationSummary,
  groupClarificationsByStatus,
  resolveEligibleEvidenceTargetRequirements,
  toggleEvidenceTargetSelection,
  upsertClarificationQuestion,
  upsertMissingInformationItem,
} from "@/components/clarifications/clarification-helpers";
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
import { Select } from "@/components/ui/select";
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
  selectedSourcesAnalysisRequestSchema,
  updateProjectInputSchema,
  updateProjectSourceInputSchema,
} from "@/lib/validation";
import type {
  BriefStatus,
  ChecklistTask as ChecklistTaskModel,
  ChecklistTaskPriority,
  ChecklistTaskStatus,
  ClarificationQuestion,
  ClarificationReviewStatus,
  ClarificationStatus,
  ClientInstructionSourceType,
  DeveloperApprovalStatus,
  DeveloperReviewDecisionStatus,
  MissingInformation,
  MissingInfoStatus,
  Project,
  ProjectDetailResult,
  ProjectSource,
  ProjectStatus,
  ReadinessReportResult,
  ReanalysisMode,
  Requirement,
  RequirementBrief,
  SourceType,
} from "@/types";
import {
  CHECKLIST_TASK_PRIORITIES,
  CHECKLIST_TASK_STATUSES,
} from "@/types";
import type { BriefFreshnessInfo } from "@/services/types";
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
  const [projectAccessNotice, setProjectAccessNotice] = React.useState<
    string | null
  >(null);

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

  // Clarification workflow state
  const [clarifications, setClarifications] = React.useState<
    ClarificationQuestion[]
  >([]);
  const [loadingClarifications, setLoadingClarifications] =
    React.useState(true);
  const [clarificationsLoadFeedback, setClarificationsLoadFeedback] =
    React.useState<string | null>(null);
  const [clarificationActionFeedback, setClarificationActionFeedback] =
    React.useState<{
      type: "error" | "info";
      message: string;
    } | null>(null);
  const [clarificationFilter, setClarificationFilter] = React.useState<
    "all" | ClarificationStatus
  >("all");
  const [busyClarificationIds, setBusyClarificationIds] = React.useState<
    Record<string, boolean>
  >({});
  const busyClarificationRef = React.useRef<Record<string, boolean>>({});
  const [busyMissingInfoIds, setBusyMissingInfoIds] = React.useState<
    Record<string, boolean>
  >({});
  const busyMissingInfoRef = React.useRef<Record<string, boolean>>({});
  const [isComposingQuestion, setIsComposingQuestion] = React.useState(false);
  const [composerMissingInfoId, setComposerMissingInfoId] = React.useState<
    string | null
  >(null);
  const [composerQuestion, setComposerQuestion] = React.useState("");
  const [composerContext, setComposerContext] = React.useState("");
  const [composerRecipientRole, setComposerRecipientRole] = React.useState("");
  const [composerAssociations, setComposerAssociations] = React.useState<
    string[]
  >([]);
  const [submittingQuestion, setSubmittingQuestion] = React.useState(false);

  // Brief generation & editing state
  const [brief, setBrief] = React.useState<RequirementBrief | null>(null);
  const [briefVersionCount, setBriefVersionCount] = React.useState(0);
  const [briefFreshness, setBriefFreshness] =
    React.useState<BriefFreshnessInfo | null>(null);
  const [loadingBrief, setLoadingBrief] = React.useState(true);
  const [briefLoadFeedback, setBriefLoadFeedback] = React.useState<
    string | null
  >(null);
  const [briefActionFeedback, setBriefActionFeedback] = React.useState<{
    type: "error" | "info";
    message: string;
  } | null>(null);
  const [generatingBrief, setGeneratingBrief] = React.useState(false);
  const [showRegenerateConfirm, setShowRegenerateConfirm] =
    React.useState(false);
  const [briefTitleDraft, setBriefTitleDraft] = React.useState("");
  const [blockOnUnresolvedBrief, setBlockOnUnresolvedBrief] =
    React.useState(false);
  const [busyBriefSectionId, setBusyBriefSectionId] = React.useState<
    string | null
  >(null);
  const [updatingBriefStatus, setUpdatingBriefStatus] = React.useState(false);

  // Checklist & task management state
  const [tasks, setTasks] = React.useState<ChecklistTaskModel[]>([]);
  const [loadingTasks, setLoadingTasks] = React.useState(true);
  const [tasksLoadFeedback, setTasksLoadFeedback] = React.useState<
    string | null
  >(null);
  const [taskActionFeedback, setTaskActionFeedback] = React.useState<{
    type: "error" | "info";
    message: string;
  } | null>(null);
  const [taskStatusFilter, setTaskStatusFilter] = React.useState<
    "all" | ChecklistTaskStatus
  >("all");
  const [showGenerateTasksConfirm, setShowGenerateTasksConfirm] =
    React.useState(false);
  const [generatingTasks, setGeneratingTasks] = React.useState(false);
  const [isComposingTask, setIsComposingTask] = React.useState(false);
  const [taskRequirementId, setTaskRequirementId] = React.useState("");
  const [taskTitleDraft, setTaskTitleDraft] = React.useState("");
  const [taskDescriptionDraft, setTaskDescriptionDraft] = React.useState("");
  const [taskPriorityDraft, setTaskPriorityDraft] =
    React.useState<ChecklistTaskPriority>("medium");
  const [taskAssigneeDraft, setTaskAssigneeDraft] = React.useState("");
  const [taskDueDateDraft, setTaskDueDateDraft] = React.useState("");
  const [creatingTask, setCreatingTask] = React.useState(false);
  const [busyTaskIds, setBusyTaskIds] = React.useState<Record<string, boolean>>(
    {},
  );
  const busyTaskRef = React.useRef<Record<string, boolean>>({});

  // Explainable readiness & project lifecycle integration state
  const [readinessReport, setReadinessReport] =
    React.useState<ReadinessReportResult | null>(null);
  const [loadingReadiness, setLoadingReadiness] = React.useState(true);
  const [readinessLoadFeedback, setReadinessLoadFeedback] = React.useState<
    string | null
  >(null);
  const [recalculatingReadiness, setRecalculatingReadiness] =
    React.useState(false);
  const [transitioningProjectLifecycle, setTransitioningProjectLifecycle] =
    React.useState(false);
  const [readinessActionFeedback, setReadinessActionFeedback] = React.useState<{
    type: "error" | "info";
    message: string;
  } | null>(null);

  // Analysis trigger state
  const [sourceText, setSourceText] = React.useState("");
  const [reanalysisMode, setReanalysisMode] =
    React.useState<ReanalysisMode>("append");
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

  const loadClarifications = React.useCallback(async () => {
    setLoadingClarifications(true);
    setClarificationsLoadFeedback(null);
    try {
      const response = await fetch(
        `/api/clarifications?projectId=${encodeURIComponent(projectId)}`,
        {
          cache: "no-store",
        },
      );
      const payload = (await response.json()) as {
        ok?: boolean;
        data?: {
          clarifications?: ClarificationQuestion[];
          missingInformation?: MissingInformation[];
        };
        error?: ApiErrorEnvelope;
      };

      if (!response.ok || !payload.ok || !payload.data) {
        setClarifications([]);
        if (
          response.status !== 401 &&
          response.status !== 404 &&
          response.status !== 503
        ) {
          setClarificationsLoadFeedback(
            extractApiErrorMessage(
              payload.error,
              `Clarifications lookup returned HTTP ${response.status}.`,
            ),
          );
        }
        return;
      }

      setClarifications(payload.data.clarifications ?? []);
      if (payload.data.missingInformation) {
        setMissingInformation(payload.data.missingInformation);
      }
    } catch {
      setClarificationsLoadFeedback(
        "Unable to load clarifications from /api/clarifications.",
      );
    } finally {
      setLoadingClarifications(false);
    }
  }, [projectId]);

  const loadBrief = React.useCallback(async () => {
    setLoadingBrief(true);
    setBriefLoadFeedback(null);
    try {
      const response = await fetch(
        `/api/brief?projectId=${encodeURIComponent(projectId)}`,
        {
          cache: "no-store",
        },
      );
      const payload = (await response.json()) as {
        ok?: boolean;
        data?: {
          brief?: RequirementBrief | null;
          versionCount?: number;
          freshness?: BriefFreshnessInfo | null;
        };
        error?: ApiErrorEnvelope;
      };

      if (!response.ok || !payload.ok || !payload.data) {
        setBrief(null);
        setBriefVersionCount(0);
        setBriefFreshness(null);
        if (
          response.status !== 401 &&
          response.status !== 404 &&
          response.status !== 503
        ) {
          setBriefLoadFeedback(
            extractApiErrorMessage(
              payload.error,
              `Brief lookup returned HTTP ${response.status}.`,
            ),
          );
        }
        return;
      }

      setBrief(payload.data.brief ?? null);
      setBriefVersionCount(
        payload.data.versionCount ?? (payload.data.brief ? 1 : 0),
      );
      setBriefFreshness(payload.data.freshness ?? null);
    } catch {
      setBriefLoadFeedback("Unable to load project brief from /api/brief.");
    } finally {
      setLoadingBrief(false);
    }
  }, [projectId]);

  const loadTasks = React.useCallback(async () => {
    setLoadingTasks(true);
    setTasksLoadFeedback(null);
    try {
      const response = await fetch(
        `/api/tasks?projectId=${encodeURIComponent(projectId)}`,
        {
          cache: "no-store",
        },
      );
      const payload = (await response.json()) as {
        ok?: boolean;
        data?: { tasks?: ChecklistTaskModel[] };
        error?: ApiErrorEnvelope;
      };

      if (!response.ok || !payload.ok || !payload.data) {
        setTasks([]);
        if (
          response.status !== 401 &&
          response.status !== 404 &&
          response.status !== 503
        ) {
          setTasksLoadFeedback(
            extractApiErrorMessage(
              payload.error,
              `Checklist lookup returned HTTP ${response.status}.`,
            ),
          );
        }
        return;
      }

      setTasks(payload.data.tasks ?? []);
    } catch {
      setTasksLoadFeedback("Unable to load checklist tasks from /api/tasks.");
    } finally {
      setLoadingTasks(false);
    }
  }, [projectId]);

  const loadReadiness = React.useCallback(async () => {
    setLoadingReadiness(true);
    setReadinessLoadFeedback(null);
    try {
      const response = await fetch(
        `/api/readiness?projectId=${encodeURIComponent(projectId)}`,
        {
          cache: "no-store",
        },
      );
      const payload = (await response.json()) as {
        ok?: boolean;
        data?: ReadinessReportResult;
        error?: ApiErrorEnvelope;
      };

      if (!response.ok || !payload.ok || !payload.data) {
        setReadinessReport(null);
        if (
          response.status !== 401 &&
          response.status !== 404 &&
          response.status !== 503
        ) {
          setReadinessLoadFeedback(
            extractApiErrorMessage(
              payload.error,
              `Readiness lookup returned HTTP ${response.status}.`,
            ),
          );
        }
        return;
      }

      setReadinessReport(payload.data);
    } catch {
      setReadinessLoadFeedback("Unable to load readiness from /api/readiness.");
    } finally {
      setLoadingReadiness(false);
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
      setProjectAccessNotice(null);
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
          if (response.status === 401) {
            setProjectAccessNotice(
              "Sign in with Supabase Auth to load, edit, or analyze this project workspace.",
            );
          } else if (response.status === 404) {
            setProjectAccessNotice(
              "Project was not found or belongs to another workspace account.",
            );
          } else if (response.status !== 503) {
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
    void loadClarifications();
    void loadBrief();
    void loadTasks();
    void loadReadiness();
    return () => {
      active = false;
    };
  }, [
    applyLoadedProject,
    loadBrief,
    loadClarifications,
    loadReadiness,
    loadRequirements,
    loadTasks,
    projectId,
  ]);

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
      void loadReadiness();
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
      void loadReadiness();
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
      void loadReadiness();
    } catch {
      setEditSourceFeedback({
        type: "error",
        message: "Failed to reach project sources endpoint.",
      });
    } finally {
      setUpdatingSource(false);
    }
  };

  const executeAnalysisSubmission = async (
    requestPayload:
      | {
          projectId: string;
          sourceText: string;
          sourceLabel: string;
          sourceType: SourceType;
          reanalysisMode: ReanalysisMode;
        }
      | {
          projectId: string;
          sourceIds: string[];
          reanalysisMode: ReanalysisMode;
        },
  ) => {
    const submissionSignature = JSON.stringify(requestPayload);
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
        body: JSON.stringify(requestPayload),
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
        loadClarifications(),
        loadBrief(),
        loadTasks(),
        loadReadiness(),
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

  const analyzableSavedSources = React.useMemo(
    () => sources.filter((source) => source.sourceType !== "clarification"),
    [sources],
  );

  const handleRunAnalysis = async () => {
    if (isArchived || submitting) {
      if (isArchived) {
        setAnalysisFeedback({
          type: "error",
          message: "Archived projects cannot start new analysis runs.",
        });
      }
      return;
    }

    setAnalysisFeedback(null);

    const parsed = runAnalysisRequestSchema.safeParse({
      projectId,
      sourceText,
      sourceLabel: "Workspace Input",
      sourceType: "document",
      reanalysisMode,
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

    await executeAnalysisSubmission({
      projectId: parsed.data.projectId,
      sourceText: parsed.data.sourceText,
      sourceLabel: parsed.data.sourceLabel,
      sourceType: parsed.data.sourceType,
      reanalysisMode: parsed.data.reanalysisMode,
    });
  };

  const handleAnalyzeSavedSources = async () => {
    if (isArchived || submitting) return;

    setAnalysisFeedback(null);
    const parsed = selectedSourcesAnalysisRequestSchema.safeParse({
      projectId,
      sourceIds: analyzableSavedSources
        .slice(0, MAX_ANALYSIS_SOURCES)
        .map((source) => source.id),
      reanalysisMode,
    });

    if (!parsed.success) {
      setAnalysisFeedback({
        type: "error",
        message:
          parsed.error.issues[0]?.message ??
          "Add at least one saved client instruction source before running multi-source analysis.",
      });
      return;
    }

    await executeAnalysisSubmission(parsed.data);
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
      void loadBrief();
      void loadTasks();
      void loadReadiness();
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
      void loadBrief();
      void loadTasks();
      void loadReadiness();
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
  const clarificationSummary = buildClarificationSummary(
    clarifications,
    missingInformation,
  );
  const clarificationGroups = groupClarificationsByStatus(clarifications);
  const eligibleEvidenceTargets =
    resolveEligibleEvidenceTargetRequirements(requirements);

  const missingInfoById = React.useMemo(() => {
    const map = new Map<string, MissingInformation>();
    for (const item of missingInformation) {
      map.set(item.id, item);
    }
    return map;
  }, [missingInformation]);

  const requirementLabelById = React.useMemo(() => {
    const map: Record<string, string> = {};
    for (const req of requirements) {
      map[req.id] = `${req.code} (${req.approvalStatus.replaceAll("_", " ")})`;
    }
    return map;
  }, [requirements]);

  const linkedQuestionStatusByMissingInfoId = React.useMemo(() => {
    const map: Record<string, ClarificationStatus> = {};
    for (const q of clarifications) {
      if (q.missingInfoId && !(q.missingInfoId in map)) {
        map[q.missingInfoId] = q.status;
      }
    }
    return map;
  }, [clarifications]);

  const openQuestionComposer = (missingInfo?: MissingInformation | null) => {
    const defaults = buildClarificationComposerDefaults(missingInfo);
    setComposerMissingInfoId(defaults.missingInfoId);
    setComposerQuestion(defaults.question);
    setComposerContext(defaults.context);
    setComposerRecipientRole(defaults.recipientRole);
    setComposerAssociations(defaults.associatedRequirementIds);
    setClarificationActionFeedback(null);
    setIsComposingQuestion(true);
    setActiveTab("clarifications");
  };

  const handleCreateClarificationQuestion = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!project || isArchived || submittingQuestion) return;

    const trimmedQuestion = composerQuestion.trim();
    if (!trimmedQuestion) {
      setClarificationActionFeedback({
        type: "error",
        message: "Clarification question wording is required.",
      });
      return;
    }

    setClarificationActionFeedback(null);
    setSubmittingQuestion(true);
    try {
      const response = await fetch("/api/clarifications", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "create_question",
          projectId,
          missingInfoId: composerMissingInfoId,
          question: trimmedQuestion,
          context: composerContext.trim(),
          recipientRole: composerRecipientRole.trim() || null,
          associatedRequirementIds: composerAssociations,
        }),
      });

      const payload = (await response.json()) as {
        ok?: boolean;
        data?: { question?: ClarificationQuestion };
        error?: ApiErrorEnvelope;
      };

      if (!response.ok || !payload.ok || !payload.data?.question) {
        setClarificationActionFeedback({
          type: "error",
          message: extractApiErrorMessage(
            payload.error,
            `Failed to create clarification question (HTTP ${response.status}).`,
          ),
        });
        return;
      }

      const created = payload.data.question;
      setClarifications((prev) => upsertClarificationQuestion(prev, created));
      setIsComposingQuestion(false);
      setComposerMissingInfoId(null);
      setComposerQuestion("");
      setComposerContext("");
      setComposerRecipientRole("");
      setComposerAssociations([]);
      setClarificationActionFeedback({
        type: "info",
        message:
          "Clarification question saved as draft. Edit wording or mark it sent when ready.",
      });
      await loadClarifications();
      void loadReadiness();
    } catch {
      setClarificationActionFeedback({
        type: "error",
        message: "Failed to reach /api/clarifications.",
      });
    } finally {
      setSubmittingQuestion(false);
    }
  };

  const handleUpdateClarificationQuestion = async (
    input: UpdateQuestionActionPayload,
  ) => {
    if (
      !project ||
      isArchived ||
      busyClarificationRef.current[input.questionId]
    ) {
      return;
    }

    setClarificationActionFeedback(null);
    busyClarificationRef.current[input.questionId] = true;
    setBusyClarificationIds((prev) => ({ ...prev, [input.questionId]: true }));

    try {
      const response = await fetch("/api/clarifications", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "update_question",
          ...input,
        }),
      });

      const payload = (await response.json()) as {
        ok?: boolean;
        data?: { question?: ClarificationQuestion };
        error?: ApiErrorEnvelope;
      };

      if (!response.ok || !payload.ok || !payload.data?.question) {
        setClarificationActionFeedback({
          type: "error",
          message: extractApiErrorMessage(
            payload.error,
            `Clarification question update returned HTTP ${response.status}.`,
          ),
        });
        return;
      }

      const updated = payload.data.question;
      setClarifications((prev) => upsertClarificationQuestion(prev, updated));
      setClarificationActionFeedback({
        type: "info",
        message:
          input.status === "sent"
            ? "Clarification question marked as sent externally."
            : "Clarification question updated.",
      });
      void loadReadiness();
    } catch {
      setClarificationActionFeedback({
        type: "error",
        message: "Failed to reach /api/clarifications.",
      });
    } finally {
      delete busyClarificationRef.current[input.questionId];
      setBusyClarificationIds((prev) => {
        const next = { ...prev };
        delete next[input.questionId];
        return next;
      });
    }
  };

  const handleSubmitClarificationResponse = async (
    questionId: string,
    responseText: string,
    responderName?: string | null,
  ) => {
    if (!project || isArchived || busyClarificationRef.current[questionId]) {
      return;
    }

    setClarificationActionFeedback(null);
    busyClarificationRef.current[questionId] = true;
    setBusyClarificationIds((prev) => ({ ...prev, [questionId]: true }));

    try {
      const response = await fetch("/api/clarifications", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "submit_response",
          questionId,
          responderName: responderName?.trim() || null,
          responseText,
        }),
      });

      const payload = (await response.json()) as {
        ok?: boolean;
        error?: ApiErrorEnvelope;
      };

      if (!response.ok || !payload.ok) {
        setClarificationActionFeedback({
          type: "error",
          message: extractApiErrorMessage(
            payload.error,
            `Recording response returned HTTP ${response.status}.`,
          ),
        });
        return;
      }

      setClarificationActionFeedback({
        type: "info",
        message:
          "Client response recorded in pending_review. Review it to accept, request follow-up, or reject.",
      });
      await loadClarifications();
      void loadReadiness();
    } catch {
      setClarificationActionFeedback({
        type: "error",
        message: "Failed to reach /api/clarifications.",
      });
    } finally {
      delete busyClarificationRef.current[questionId];
      setBusyClarificationIds((prev) => {
        const next = { ...prev };
        delete next[questionId];
        return next;
      });
    }
  };

  const handleReviewClarificationResponse = async (
    responseId: string,
    reviewStatus: Exclude<ClarificationReviewStatus, "pending_review">,
    options?: ReviewResponseActionOptions,
  ) => {
    const parentQuestion = clarifications.find((q) =>
      q.responses.some((r) => r.id === responseId),
    );
    const lockKey = parentQuestion?.id ?? responseId;
    if (!project || isArchived || busyClarificationRef.current[lockKey]) {
      return;
    }

    setClarificationActionFeedback(null);
    busyClarificationRef.current[lockKey] = true;
    setBusyClarificationIds((prev) => ({ ...prev, [lockKey]: true }));

    try {
      const selectedTargets =
        reviewStatus === "approved"
          ? options?.evidenceTargetRequirementIds ?? []
          : [];

      const response = await fetch("/api/clarifications", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "review_response",
          responseId,
          reviewStatus,
          reviewNotes: options?.reviewNotes ?? null,
          evidenceTargetRequirementIds: selectedTargets,
        }),
      });

      const payload = (await response.json()) as {
        ok?: boolean;
        data?: { attachedEvidenceIds?: string[] };
        error?: ApiErrorEnvelope;
      };

      if (!response.ok || !payload.ok) {
        setClarificationActionFeedback({
          type: "error",
          message: extractApiErrorMessage(
            payload.error,
            `Clarification review returned HTTP ${response.status}.`,
          ),
        });
        return;
      }

      const attachedCount = payload.data?.attachedEvidenceIds?.length ?? 0;
      const notice =
        reviewStatus === "approved"
          ? attachedCount > 0
            ? `Clarification response accepted and linked as evidence to ${attachedCount} selected requirement(s). Requirement approval remains separate.`
            : "Clarification response accepted and linked missing decision resolved."
          : reviewStatus === "needs_followup"
            ? "Clarification marked for follow-up. Question returned to sent status so a new client response can be recorded."
            : "Clarification response rejected.";

      setClarificationActionFeedback({
        type: "info",
        message: notice,
      });

      await Promise.all([
        loadClarifications(),
        loadRequirements(),
        loadBrief(),
        loadReadiness(),
      ]);
    } catch {
      setClarificationActionFeedback({
        type: "error",
        message: "Failed to reach /api/clarifications.",
      });
    } finally {
      delete busyClarificationRef.current[lockKey];
      setBusyClarificationIds((prev) => {
        const next = { ...prev };
        delete next[lockKey];
        return next;
      });
    }
  };

  const handleUpdateMissingInfoStatus = async (
    missingInfoId: string,
    status: MissingInfoStatus,
  ) => {
    if (!project || isArchived || busyMissingInfoRef.current[missingInfoId]) {
      return;
    }

    setClarificationActionFeedback(null);
    setRequirementActionFeedback(null);
    busyMissingInfoRef.current[missingInfoId] = true;
    setBusyMissingInfoIds((prev) => ({ ...prev, [missingInfoId]: true }));

    try {
      const response = await fetch("/api/clarifications", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "update_missing_info",
          missingInfoId,
          status,
        }),
      });

      const payload = (await response.json()) as {
        ok?: boolean;
        data?: { missingInformation?: MissingInformation };
        error?: ApiErrorEnvelope;
      };

      if (!response.ok || !payload.ok || !payload.data?.missingInformation) {
        const message = extractApiErrorMessage(
          payload.error,
          `Missing decision update returned HTTP ${response.status}.`,
        );
        setClarificationActionFeedback({ type: "error", message });
        setRequirementActionFeedback({ type: "error", message });
        return;
      }

      const updated = payload.data.missingInformation;
      setMissingInformation((prev) =>
        upsertMissingInformationItem(prev, updated),
      );
      setClarificationActionFeedback({
        type: "info",
        message: `Missing decision "${updated.title}" marked as ${updated.status.replaceAll("_", " ")}.`,
      });
      void loadBrief();
      void loadReadiness();
    } catch {
      const message = "Failed to reach /api/clarifications.";
      setClarificationActionFeedback({ type: "error", message });
      setRequirementActionFeedback({ type: "error", message });
    } finally {
      delete busyMissingInfoRef.current[missingInfoId];
      setBusyMissingInfoIds((prev) => {
        const next = { ...prev };
        delete next[missingInfoId];
        return next;
      });
    }
  };

  const requirementCodeById = React.useMemo(() => {
    const map: Record<string, string> = {};
    for (const req of requirements) {
      map[req.id] = req.code;
    }
    return map;
  }, [requirements]);

  const handleGenerateBrief = async (confirmRegenerate: boolean) => {
    if (!project || isArchived || generatingBrief) return;

    setBriefActionFeedback(null);
    setGeneratingBrief(true);
    try {
      const response = await fetch("/api/brief", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          projectId,
          ...(briefTitleDraft.trim() ? { title: briefTitleDraft.trim() } : {}),
          includeUnresolvedBlockers: !blockOnUnresolvedBrief,
          ...(confirmRegenerate ? { confirmRegenerate: true } : {}),
        }),
      });

      const payload = (await response.json()) as {
        ok?: boolean;
        data?: { brief?: RequirementBrief };
        error?: ApiErrorEnvelope;
      };

      if (!response.ok || !payload.ok || !payload.data?.brief) {
        setBriefActionFeedback({
          type: "error",
          message: extractApiErrorMessage(
            payload.error,
            `Brief generation returned HTTP ${response.status}.`,
          ),
        });
        return;
      }

      const generated = payload.data.brief;
      setBrief(generated);
      setShowRegenerateConfirm(false);
      setBriefTitleDraft("");
      setBriefActionFeedback({
        type: "info",
        message: `Generated project brief version v${generated.version} from approved requirements and accepted clarifications.`,
      });
      await loadBrief();
      void loadReadiness();
    } catch {
      setBriefActionFeedback({
        type: "error",
        message: "Failed to reach /api/brief.",
      });
    } finally {
      setGeneratingBrief(false);
    }
  };

  const handleSaveBriefSection = async (
    sectionId: string,
    content: string,
    title?: string,
  ) => {
    if (!brief || isArchived || busyBriefSectionId || updatingBriefStatus) {
      return;
    }

    setBriefActionFeedback(null);
    setBusyBriefSectionId(sectionId);
    try {
      const response = await fetch("/api/brief", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          briefId: brief.id,
          sectionId,
          content,
          ...(title !== undefined ? { title } : {}),
        }),
      });

      const payload = (await response.json()) as {
        ok?: boolean;
        data?: { brief?: RequirementBrief };
        error?: ApiErrorEnvelope;
      };

      if (!response.ok || !payload.ok || !payload.data?.brief) {
        setBriefActionFeedback({
          type: "error",
          message: extractApiErrorMessage(
            payload.error,
            `Brief save returned HTTP ${response.status}.`,
          ),
        });
        return;
      }

      const updated = payload.data.brief;
      setBrief(updated);
      setBriefActionFeedback({
        type: "info",
        message: `Saved section changes (v${updated.version}, last saved ${formatBriefTimestamp(updated.updatedAt)}).`,
      });
      void loadReadiness();
    } catch {
      setBriefActionFeedback({
        type: "error",
        message: "Failed to save brief section via /api/brief.",
      });
    } finally {
      setBusyBriefSectionId(null);
    }
  };

  const handleUpdateBriefStatus = async (status: BriefStatus) => {
    if (
      !brief ||
      brief.sections.length === 0 ||
      isArchived ||
      busyBriefSectionId ||
      updatingBriefStatus
    ) {
      return;
    }

    setBriefActionFeedback(null);
    setUpdatingBriefStatus(true);
    try {
      const response = await fetch("/api/brief", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          briefId: brief.id,
          sectionId: brief.sections[0]!.id,
          status,
        }),
      });

      const payload = (await response.json()) as {
        ok?: boolean;
        data?: { brief?: RequirementBrief };
        error?: ApiErrorEnvelope;
      };

      if (!response.ok || !payload.ok || !payload.data?.brief) {
        setBriefActionFeedback({
          type: "error",
          message: extractApiErrorMessage(
            payload.error,
            `Brief status update returned HTTP ${response.status}.`,
          ),
        });
        return;
      }

      const updated = payload.data.brief;
      setBrief(updated);
      setBriefActionFeedback({
        type: "info",
        message:
          updated.status === "finalized"
            ? `Brief v${updated.version} finalized and locked against edits. Generate a new version to make future changes.`
            : `Brief v${updated.version} marked as ${BRIEF_STATUS_BADGE[updated.status].label}.`,
      });
      await loadBrief();
      void loadReadiness();
    } catch {
      setBriefActionFeedback({
        type: "error",
        message: "Failed to update brief status via /api/brief.",
      });
    } finally {
      setUpdatingBriefStatus(false);
    }
  };

  const requirementsById = React.useMemo(() => {
    const map = new Map<string, Requirement>();
    for (const req of requirements) {
      map.set(req.id, req);
    }
    return map;
  }, [requirements]);

  const eligibleTaskRequirements =
    resolveEligibleTaskRequirements(requirements);
  const checklistSummary = buildChecklistSummary(tasks, requirementsById);
  const filteredTasks = filterChecklistTasks(tasks, taskStatusFilter);

  const existingGeneratedForApprovedCount = React.useMemo(() => {
    const approvedIds = new Set(eligibleTaskRequirements.map((r) => r.id));
    return tasks.filter(
      (task) =>
        task.creationMode === "generated" &&
        approvedIds.has(task.requirementId),
    ).length;
  }, [eligibleTaskRequirements, tasks]);

  const handleOpenManualTaskComposer = () => {
    setTaskActionFeedback(null);
    setTaskRequirementId(eligibleTaskRequirements[0]?.id ?? "");
    setTaskTitleDraft("");
    setTaskDescriptionDraft("");
    setTaskPriorityDraft(
      eligibleTaskRequirements[0]?.importance.priorityBand ?? "medium",
    );
    setTaskAssigneeDraft("");
    setTaskDueDateDraft("");
    setIsComposingTask(true);
  };

  const handleGenerateChecklistTasks = async () => {
    if (!project || isArchived || generatingTasks) return;

    setTaskActionFeedback(null);
    setGeneratingTasks(true);
    try {
      const response = await fetch("/api/tasks", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "generate_from_approved",
          projectId,
        }),
      });

      const payload = (await response.json()) as {
        ok?: boolean;
        data?: {
          generation?: {
            eligibleApprovedCount: number;
            createdCount: number;
            skippedExistingCount: number;
            tasks: ChecklistTaskModel[];
          };
        };
        error?: ApiErrorEnvelope;
      };

      if (!response.ok || !payload.ok || !payload.data?.generation) {
        setTaskActionFeedback({
          type: "error",
          message: extractApiErrorMessage(
            payload.error,
            `Checklist generation returned HTTP ${response.status}.`,
          ),
        });
        return;
      }

      const gen = payload.data.generation;
      setTasks(gen.tasks);
      setShowGenerateTasksConfirm(false);
      setTaskActionFeedback({
        type: "info",
        message:
          gen.createdCount > 0
            ? `Generated ${gen.createdCount} checklist task(s) from ${gen.eligibleApprovedCount} approved requirement(s) (${gen.skippedExistingCount} existing generated task(s) preserved).`
            : `All ${gen.eligibleApprovedCount} approved requirement(s) already have generated tasks (${gen.skippedExistingCount} preserved without duplicates).`,
      });
      void loadReadiness();
    } catch {
      setTaskActionFeedback({
        type: "error",
        message: "Failed to reach /api/tasks.",
      });
    } finally {
      setGeneratingTasks(false);
    }
  };

  const handleCreateManualTask = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!project || isArchived || creatingTask) return;

    const trimmedTitle = taskTitleDraft.trim();
    if (!taskRequirementId) {
      setTaskActionFeedback({
        type: "error",
        message: "Select an approved requirement to link this task.",
      });
      return;
    }
    if (!trimmedTitle) {
      setTaskActionFeedback({
        type: "error",
        message: "Task title is required.",
      });
      return;
    }
    const trimmedDueDate = taskDueDateDraft.trim();
    if (trimmedDueDate && !isValidIsoCalendarDateString(trimmedDueDate)) {
      setTaskActionFeedback({
        type: "error",
        message: "Due date must be a valid calendar date (YYYY-MM-DD).",
      });
      return;
    }

    setTaskActionFeedback(null);
    setCreatingTask(true);
    try {
      const response = await fetch("/api/tasks", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          projectId,
          requirementId: taskRequirementId,
          title: trimmedTitle,
          description: taskDescriptionDraft.trim(),
          priority: taskPriorityDraft,
          assigneeName: taskAssigneeDraft.trim() || null,
          dueDate: trimmedDueDate || null,
        }),
      });

      const payload = (await response.json()) as {
        ok?: boolean;
        data?: { task?: ChecklistTaskModel };
        error?: ApiErrorEnvelope;
      };

      if (!response.ok || !payload.ok || !payload.data?.task) {
        setTaskActionFeedback({
          type: "error",
          message: extractApiErrorMessage(
            payload.error,
            `Task creation returned HTTP ${response.status}.`,
          ),
        });
        return;
      }

      const created = payload.data.task;
      setTasks((prev) => upsertChecklistTask(prev, created));
      setIsComposingTask(false);
      setTaskTitleDraft("");
      setTaskDescriptionDraft("");
      setTaskAssigneeDraft("");
      setTaskDueDateDraft("");
      setTaskActionFeedback({
        type: "info",
        message: `Added developer-created task "${created.title}".`,
      });
      await loadTasks();
      void loadReadiness();
    } catch {
      setTaskActionFeedback({
        type: "error",
        message: "Failed to reach /api/tasks.",
      });
    } finally {
      setCreatingTask(false);
    }
  };

  const handleChecklistStatusChange = async (
    taskId: string,
    nextStatus: ChecklistTaskStatus,
  ) => {
    if (!project || isArchived || busyTaskRef.current[taskId]) return;

    setTaskActionFeedback(null);
    busyTaskRef.current[taskId] = true;
    setBusyTaskIds((prev) => ({ ...prev, [taskId]: true }));

    try {
      const response = await fetch("/api/tasks", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ taskId, status: nextStatus }),
      });

      const payload = (await response.json()) as {
        ok?: boolean;
        data?: { task?: ChecklistTaskModel };
        error?: ApiErrorEnvelope;
      };

      if (!response.ok || !payload.ok || !payload.data?.task) {
        setTaskActionFeedback({
          type: "error",
          message: extractApiErrorMessage(
            payload.error,
            `Task update returned HTTP ${response.status}.`,
          ),
        });
        return;
      }

      const updated = payload.data.task;
      setTasks((prev) => upsertChecklistTask(prev, updated));
      setTaskActionFeedback({
        type: "info",
        message: `Task "${updated.title}" moved to ${updated.status.replaceAll("_", " ")}.`,
      });
      void loadReadiness();
    } catch {
      setTaskActionFeedback({
        type: "error",
        message: "Failed to reach /api/tasks.",
      });
    } finally {
      delete busyTaskRef.current[taskId];
      setBusyTaskIds((prev) => {
        const next = { ...prev };
        delete next[taskId];
        return next;
      });
    }
  };

  const handleChecklistTaskEdit = async (input: ChecklistTaskEditPayload) => {
    if (!project || isArchived || busyTaskRef.current[input.taskId]) return;

    setTaskActionFeedback(null);
    busyTaskRef.current[input.taskId] = true;
    setBusyTaskIds((prev) => ({ ...prev, [input.taskId]: true }));

    try {
      const response = await fetch("/api/tasks", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(input),
      });

      const payload = (await response.json()) as {
        ok?: boolean;
        data?: { task?: ChecklistTaskModel };
        error?: ApiErrorEnvelope;
      };

      if (!response.ok || !payload.ok || !payload.data?.task) {
        setTaskActionFeedback({
          type: "error",
          message: extractApiErrorMessage(
            payload.error,
            `Task update returned HTTP ${response.status}.`,
          ),
        });
        return;
      }

      const updated = payload.data.task;
      setTasks((prev) => upsertChecklistTask(prev, updated));
      setTaskActionFeedback({
        type: "info",
        message: `Saved edits for "${updated.title}".`,
      });
      void loadReadiness();
    } catch {
      setTaskActionFeedback({
        type: "error",
        message: "Failed to reach /api/tasks.",
      });
    } finally {
      delete busyTaskRef.current[input.taskId];
      setBusyTaskIds((prev) => {
        const next = { ...prev };
        delete next[input.taskId];
        return next;
      });
    }
  };

  const handleDeleteChecklistTask = async (taskId: string) => {
    if (!project || isArchived || busyTaskRef.current[taskId]) return;

    setTaskActionFeedback(null);
    busyTaskRef.current[taskId] = true;
    setBusyTaskIds((prev) => ({ ...prev, [taskId]: true }));

    try {
      const response = await fetch(
        `/api/tasks?taskId=${encodeURIComponent(taskId)}`,
        {
          method: "DELETE",
        },
      );

      const payload = (await response.json()) as {
        ok?: boolean;
        error?: ApiErrorEnvelope;
      };

      if (!response.ok || !payload.ok) {
        setTaskActionFeedback({
          type: "error",
          message: extractApiErrorMessage(
            payload.error,
            `Task deletion returned HTTP ${response.status}.`,
          ),
        });
        return;
      }

      setTasks((prev) => removeChecklistTask(prev, taskId));
      setTaskActionFeedback({
        type: "info",
        message: "Checklist task deleted.",
      });
      void loadReadiness();
    } catch {
      setTaskActionFeedback({
        type: "error",
        message: "Failed to reach /api/tasks.",
      });
    } finally {
      delete busyTaskRef.current[taskId];
      setBusyTaskIds((prev) => {
        const next = { ...prev };
        delete next[taskId];
        return next;
      });
    }
  };

  const handleRecalculateReadiness = async () => {
    if (!project || isArchived || recalculatingReadiness) return;

    setReadinessActionFeedback(null);
    setRecalculatingReadiness(true);
    try {
      const response = await fetch("/api/readiness", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ projectId }),
      });
      const payload = (await response.json()) as {
        ok?: boolean;
        data?: ReadinessReportResult;
        error?: ApiErrorEnvelope;
      };

      if (!response.ok || !payload.ok || !payload.data) {
        setReadinessActionFeedback({
          type: "error",
          message: extractApiErrorMessage(
            payload.error,
            `Readiness calculation returned HTTP ${response.status}.`,
          ),
        });
        return;
      }

      const nextReport = payload.data;
      setReadinessReport(nextReport);
      setProject((prev) =>
        prev
          ? {
              ...prev,
              status: nextReport.project.status,
              readinessScore: nextReport.project.readinessScore,
            }
          : prev,
      );
      setReadinessActionFeedback({
        type: "info",
        message: `Saved readiness snapshot (${nextReport.assessment.status.replaceAll("_", " ")}, ${nextReport.assessment.score}%).`,
      });
    } catch {
      setReadinessActionFeedback({
        type: "error",
        message: "Failed to reach /api/readiness.",
      });
    } finally {
      setRecalculatingReadiness(false);
    }
  };

  const handleProjectLifecycleStatusChange = async (
    nextStatus: "ready" | "in_review",
  ) => {
    if (!project || isArchived || transitioningProjectLifecycle) return;

    setReadinessActionFeedback(null);
    setTransitioningProjectLifecycle(true);
    try {
      const response = await fetch(`/api/projects/${projectId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ status: nextStatus }),
      });
      const payload = (await response.json()) as {
        ok?: boolean;
        data?: { project?: Project };
        error?: ApiErrorEnvelope;
      };

      if (!response.ok || !payload.ok || !payload.data?.project) {
        setReadinessActionFeedback({
          type: "error",
          message: extractApiErrorMessage(
            payload.error,
            `Project status update returned HTTP ${response.status}.`,
          ),
        });
        return;
      }

      const updatedProject = payload.data.project;
      setProject(updatedProject);
      setReadinessActionFeedback({
        type: "info",
        message:
          updatedProject.status === "ready"
            ? "Project lifecycle status updated to Brief Ready."
            : "Project returned to In Review lifecycle status.",
      });
      await loadReadiness();
    } catch {
      setReadinessActionFeedback({
        type: "error",
        message: "Failed to update project status via /api/projects.",
      });
    } finally {
      setTransitioningProjectLifecycle(false);
    }
  };

  const statusBadge = project
    ? PROJECT_STATUS_BADGE[project.status]
    : null;
  const readinessTabBadge = buildReadinessTabBadgeLabel(readinessReport);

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
              onClick={() => {
                setActiveTab(tab.id);
                if (tab.id === "readiness") {
                  void loadReadiness();
                }
              }}
            >
              <Icon className="h-3.5 w-3.5" />
              <span>
                {tab.id === "requirements" && requirements.length > 0
                  ? `${tab.label} (${requirementSummary.activeTotal})`
                  : tab.id === "clarifications" &&
                      clarificationSummary.totalQuestions > 0
                    ? `${tab.label} (${clarificationSummary.totalQuestions})`
                    : tab.id === "brief" && brief
                      ? `${tab.label} (v${brief.version})`
                      : tab.id === "checklist" && checklistSummary.total > 0
                        ? `${tab.label} (${checklistSummary.doneCount}/${checklistSummary.total})`
                        : tab.id === "readiness" && readinessTabBadge
                          ? `${tab.label} (${readinessTabBadge})`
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
          {!loadingProject && !project && projectAccessNotice ? (
            <p
              role="status"
              className="rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-900"
            >
              {projectAccessNotice}
            </p>
          ) : null}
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
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="flex items-center gap-2">
                    <Label htmlFor="analysis-mode" className="text-xs whitespace-nowrap">
                      Re-analysis Mode
                    </Label>
                    <Select
                      id="analysis-mode"
                      value={reanalysisMode}
                      disabled={submitting || isArchived}
                      onChange={(e) =>
                        setReanalysisMode(e.target.value as ReanalysisMode)
                      }
                      className="h-8 text-xs w-44"
                    >
                      <option value="append">Append findings</option>
                      <option value="supersede_pending">Supersede pending</option>
                    </Select>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    {analyzableSavedSources.length > 0 ? (
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        disabled={submitting || isArchived}
                        onClick={() => void handleAnalyzeSavedSources()}
                      >
                        {submitting
                          ? "Analyzing..."
                          : `Analyze Saved Sources (${analyzableSavedSources.length})`}
                      </Button>
                    ) : null}
                    <Button
                      type="button"
                      disabled={submitting || isArchived}
                      onClick={() => void handleRunAnalysis()}
                    >
                      {submitting ? "Analyzing..." : "Run Requirement Analysis"}
                    </Button>
                  </div>
                </div>
              </CardContent>
            </Card>

            <ReadinessPanel
              compact
              report={readinessReport}
              projectStatus={project?.status}
              loading={loadingReadiness}
              recalculating={recalculatingReadiness}
              error={readinessLoadFeedback}
              isArchived={isArchived}
              onRecalculate={handleRecalculateReadiness}
              onNavigateTab={(tab) => setActiveTab(tab)}
            />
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
                  <MissingInformationCard
                    key={item.id}
                    item={item}
                    linkedQuestionStatus={
                      linkedQuestionStatusByMissingInfoId[item.id] ?? null
                    }
                    requirementLabels={requirementLabelById}
                    actionsDisabled={isArchived}
                    busy={Boolean(busyMissingInfoIds[item.id])}
                    onCreateClarification={(id) =>
                      openQuestionComposer(missingInfoById.get(id) ?? null)
                    }
                    onUpdateStatus={handleUpdateMissingInfoStatus}
                  />
                ))}
              </div>
            </section>
          ) : null}
        </div>
      ) : null}

      {activeTab === "clarifications" ? (
        <div className="space-y-6">
          <Card>
            <CardHeader className="space-y-3">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="space-y-1">
                  <CardTitle className="text-base">
                    Clarifications &amp; Missing Project Decisions
                  </CardTitle>
                  <CardDescription>
                    Inspect AI-identified gaps, edit or mark clarification
                    questions as sent externally, record client responses
                    manually, and review answers before optionally linking
                    evidence to active requirements.
                  </CardDescription>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    disabled={isArchived}
                    onClick={() => openQuestionComposer(null)}
                  >
                    <PlusCircle className="h-3.5 w-3.5" />
                    <span>New Clarification Question</span>
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    disabled={loadingClarifications}
                    onClick={() => void loadClarifications()}
                  >
                    <RefreshCw className="h-3.5 w-3.5" />
                    <span>
                      {loadingClarifications ? "Loading..." : "Refresh"}
                    </span>
                  </Button>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2 text-xs">
                <Badge variant="warning">
                  Open Missing Decisions:{" "}
                  {clarificationSummary.openMissingInfoCount}
                </Badge>
                <Badge variant="secondary">
                  Draft Questions: {clarificationSummary.draftCount}
                </Badge>
                <Badge variant="info">
                  Sent / Awaiting Client: {clarificationSummary.sentCount}
                </Badge>
                <Badge variant="warning">
                  Needs Review:{" "}
                  {clarificationSummary.answeredPendingReviewCount}
                </Badge>
                <Badge variant="success">
                  Accepted: {clarificationSummary.acceptedCount}
                </Badge>
                <Badge variant="destructive">
                  Rejected: {clarificationSummary.rejectedCount}
                </Badge>
              </div>

              <div className="flex flex-wrap items-center gap-1.5 pt-1">
                {(
                  [
                    {
                      id: "all",
                      label: `All Questions (${clarificationSummary.totalQuestions})`,
                    },
                    {
                      id: "answered_pending_review",
                      label: `Needs Review (${clarificationSummary.answeredPendingReviewCount})`,
                    },
                    {
                      id: "draft",
                      label: `Draft (${clarificationSummary.draftCount})`,
                    },
                    {
                      id: "sent",
                      label: `Sent (${clarificationSummary.sentCount})`,
                    },
                    {
                      id: "accepted",
                      label: `Accepted (${clarificationSummary.acceptedCount})`,
                    },
                    {
                      id: "rejected",
                      label: `Rejected (${clarificationSummary.rejectedCount})`,
                    },
                  ] as Array<{ id: "all" | ClarificationStatus; label: string }>
                ).map((option) => (
                  <Button
                    key={option.id}
                    type="button"
                    size="sm"
                    variant={
                      clarificationFilter === option.id ? "default" : "outline"
                    }
                    onClick={() => setClarificationFilter(option.id)}
                  >
                    {option.label}
                  </Button>
                ))}
              </div>
            </CardHeader>

            {clarificationsLoadFeedback || clarificationActionFeedback ? (
              <CardContent className="pt-0 space-y-2">
                {clarificationsLoadFeedback ? (
                  <p
                    role="status"
                    className="rounded-md border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-800"
                  >
                    {clarificationsLoadFeedback}
                  </p>
                ) : null}
                {clarificationActionFeedback ? (
                  <p
                    role="status"
                    className={`rounded-md border px-3 py-2 text-xs ${
                      clarificationActionFeedback.type === "error"
                        ? "border-red-200 bg-red-50 text-red-800"
                        : "border-blue-200 bg-blue-50 text-blue-800"
                    }`}
                  >
                    {clarificationActionFeedback.message}
                  </p>
                ) : null}
              </CardContent>
            ) : null}
          </Card>

          {isComposingQuestion ? (
            <Card className="border-blue-200">
              <form
                onSubmit={(event) => void handleCreateClarificationQuestion(event)}
              >
                <CardHeader>
                  <CardTitle className="text-base">
                    {composerMissingInfoId
                      ? `Draft Clarification for "${missingInfoById.get(composerMissingInfoId)?.title ?? "Missing Decision"}"`
                      : "Create Clarification Question"}
                  </CardTitle>
                  <CardDescription>
                    New questions start in draft so you can refine wording before
                    marking them sent externally.
                  </CardDescription>
                </CardHeader>
                <CardContent className="space-y-3 text-xs">
                  <div className="space-y-1">
                    <Label htmlFor="composer-question-text">
                      Clarification Question
                    </Label>
                    <Textarea
                      id="composer-question-text"
                      value={composerQuestion}
                      onChange={(event) =>
                        setComposerQuestion(event.target.value)
                      }
                      placeholder="Write a clear, specific question for the client..."
                      rows={3}
                      maxLength={1000}
                    />
                  </div>

                  <div className="grid gap-3 sm:grid-cols-2">
                    <div className="space-y-1">
                      <Label htmlFor="composer-recipient-role">
                        Target Stakeholder Role (optional)
                      </Label>
                      <Input
                        id="composer-recipient-role"
                        value={composerRecipientRole}
                        onChange={(event) =>
                          setComposerRecipientRole(event.target.value)
                        }
                        placeholder="e.g. Client / Product Owner"
                        maxLength={120}
                      />
                    </div>
                    <div className="space-y-1">
                      <Label htmlFor="composer-context">
                        Context / Why Needed (optional)
                      </Label>
                      <Textarea
                        id="composer-context"
                        value={composerContext}
                        onChange={(event) =>
                          setComposerContext(event.target.value)
                        }
                        placeholder="Explain which scope or technical decision depends on this answer..."
                        rows={2}
                        maxLength={2000}
                      />
                    </div>
                  </div>

                  {eligibleEvidenceTargets.length > 0 ? (
                    <div className="space-y-1.5">
                      <Label className="text-xs">
                        Related Active Requirements (context only; evidence is
                        chosen separately upon response acceptance)
                      </Label>
                      <div className="max-h-32 overflow-y-auto rounded-md border border-border bg-secondary/20 p-2 space-y-1">
                        {eligibleEvidenceTargets.map((req) => (
                          <label
                            key={req.id}
                            className="flex items-center gap-2 cursor-pointer"
                          >
                            <input
                              type="checkbox"
                              checked={composerAssociations.includes(req.id)}
                              onChange={() =>
                                setComposerAssociations((prev) =>
                                  toggleEvidenceTargetSelection(prev, req.id),
                                )
                              }
                            />
                            <span className="font-mono font-medium">
                              {req.code}
                            </span>
                            <span className="truncate text-muted-foreground">
                              {req.title}
                            </span>
                          </label>
                        ))}
                      </div>
                    </div>
                  ) : null}
                </CardContent>
                <CardFooter className="flex flex-wrap items-center gap-2 border-t border-border pt-4">
                  <Button
                    type="submit"
                    size="sm"
                    disabled={
                      isArchived ||
                      submittingQuestion ||
                      !composerQuestion.trim()
                    }
                  >
                    <Save className="h-3.5 w-3.5" />
                    <span>
                      {submittingQuestion
                        ? "Saving Draft..."
                        : "Save Clarification Draft"}
                    </span>
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    disabled={submittingQuestion}
                    onClick={() => setIsComposingQuestion(false)}
                  >
                    <X className="h-3.5 w-3.5" />
                    <span>Cancel</span>
                  </Button>
                </CardFooter>
              </form>
            </Card>
          ) : null}

          {missingInformation.length > 0 ? (
            <section className="space-y-3">
              <div>
                <h3 className="text-sm font-semibold text-foreground">
                  Missing Project Decisions ({missingInformation.length})
                </h3>
                <p className="text-xs text-muted-foreground">
                  Omissions detected during analysis. Accepting a linked
                  clarification response automatically marks its missing decision
                  resolved.
                </p>
              </div>
              <div className="grid gap-4 md:grid-cols-2">
                {missingInformation.map((item) => (
                  <MissingInformationCard
                    key={item.id}
                    item={item}
                    linkedQuestionStatus={
                      linkedQuestionStatusByMissingInfoId[item.id] ?? null
                    }
                    requirementLabels={requirementLabelById}
                    actionsDisabled={isArchived}
                    busy={Boolean(busyMissingInfoIds[item.id])}
                    onCreateClarification={(id) =>
                      openQuestionComposer(missingInfoById.get(id) ?? null)
                    }
                    onUpdateStatus={handleUpdateMissingInfoStatus}
                  />
                ))}
              </div>
            </section>
          ) : null}

          {loadingClarifications && clarifications.length === 0 ? (
            <Card>
              <CardContent className="py-8 text-center text-xs text-muted-foreground">
                Loading clarification questions...
              </CardContent>
            </Card>
          ) : clarifications.length === 0 ? (
            <EmptyState
              icon={MessageCircleQuestion}
              title="No clarification questions yet"
              description="Run requirement analysis or draft a question from any missing decision above. Recorded client answers enter pending_review until you accept or reject them."
              action={
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  disabled={isArchived}
                  onClick={() => openQuestionComposer(null)}
                >
                  <PlusCircle className="h-3.5 w-3.5" />
                  <span>Draft Manual Question</span>
                </Button>
              }
            />
          ) : clarificationFilter === "all" ? (
            <div className="space-y-6">
              {(
                [
                  {
                    key: "answered_pending_review",
                    title: "Needs Developer Review",
                    description:
                      "Client responses recorded and awaiting acceptance, follow-up, or rejection.",
                    items: clarificationGroups.answeredPendingReview,
                  },
                  {
                    key: "draft",
                    title: "Draft Questions",
                    description:
                      "Refine wording or linked requirements, then mark sent externally when ready.",
                    items: clarificationGroups.draft,
                  },
                  {
                    key: "sent",
                    title: "Sent — Awaiting Client Response",
                    description:
                      "Shared externally with stakeholders; record their reply manually once received.",
                    items: clarificationGroups.sent,
                  },
                  {
                    key: "accepted",
                    title: "Accepted Clarifications",
                    description:
                      "Developer-accepted answers with optional attached requirement evidence.",
                    items: clarificationGroups.accepted,
                  },
                  {
                    key: "rejected",
                    title: "Rejected Clarifications",
                    description:
                      "Closed clarification threads whose responses were rejected.",
                    items: clarificationGroups.rejected,
                  },
                ] as const
              )
                .filter((section) => section.items.length > 0)
                .map((section) => (
                  <section key={section.key} className="space-y-3">
                    <div className="border-b border-border pb-2">
                      <h3 className="text-sm font-semibold text-foreground">
                        {section.title} ({section.items.length})
                      </h3>
                      <p className="text-xs text-muted-foreground">
                        {section.description}
                      </p>
                    </div>
                    <div className="space-y-4">
                      {section.items.map((question) => (
                        <ClarificationCard
                          key={question.id}
                          clarification={question}
                          missingDecision={
                            question.missingInfoId
                              ? missingInfoById.get(question.missingInfoId) ??
                                null
                              : null
                          }
                          requirements={requirements}
                          actionsDisabled={isArchived}
                          busy={Boolean(busyClarificationIds[question.id])}
                          onUpdateQuestion={handleUpdateClarificationQuestion}
                          onSubmitResponse={handleSubmitClarificationResponse}
                          onReviewResponse={handleReviewClarificationResponse}
                        />
                      ))}
                    </div>
                  </section>
                ))}
            </div>
          ) : (
            (() => {
              const filtered = clarifications.filter(
                (q) => q.status === clarificationFilter,
              );
              if (filtered.length === 0) {
                return (
                  <Card>
                    <CardContent className="py-8 text-center text-xs text-muted-foreground">
                      No clarification questions currently match the selected
                      status filter.
                    </CardContent>
                  </Card>
                );
              }
              return (
                <div className="space-y-4">
                  {filtered.map((question) => (
                    <ClarificationCard
                      key={question.id}
                      clarification={question}
                      missingDecision={
                        question.missingInfoId
                          ? missingInfoById.get(question.missingInfoId) ?? null
                          : null
                      }
                      requirements={requirements}
                      actionsDisabled={isArchived}
                      busy={Boolean(busyClarificationIds[question.id])}
                      onUpdateQuestion={handleUpdateClarificationQuestion}
                      onSubmitResponse={handleSubmitClarificationResponse}
                      onReviewResponse={handleReviewClarificationResponse}
                    />
                  ))}
                </div>
              );
            })()
          )}
        </div>
      ) : null}

      {activeTab === "brief" ? (
        <div className="space-y-6">
          <Card>
            <CardHeader className="space-y-3">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="space-y-1">
                  <CardTitle className="text-base">
                    {brief ? brief.title : "Editable Project Brief"}
                  </CardTitle>
                  <CardDescription>
                    Deterministically assembled from developer-approved
                    requirements, accepted clarifications, and unresolved
                    decisions. Manual brief edits stay local to this brief
                    version and never rewrite source records.
                  </CardDescription>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  {brief && !showRegenerateConfirm ? (
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      disabled={isArchived || generatingBrief}
                      onClick={() => {
                        setBriefActionFeedback(null);
                        setShowRegenerateConfirm(true);
                      }}
                    >
                      <RefreshCw className="h-3.5 w-3.5" />
                      <span>Regenerate Brief</span>
                    </Button>
                  ) : null}

                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    disabled={loadingBrief}
                    onClick={() => void loadBrief()}
                  >
                    <RefreshCw className="h-3.5 w-3.5" />
                    <span>{loadingBrief ? "Loading..." : "Refresh"}</span>
                  </Button>
                </div>
              </div>

              {brief ? (
                <div className="flex flex-wrap items-center gap-2 text-xs">
                  <Badge variant="outline" className="font-mono">
                    Version {brief.version}
                    {briefVersionCount > 1
                      ? ` (${briefVersionCount} revisions saved)`
                      : ""}
                  </Badge>
                  <Badge variant={BRIEF_STATUS_BADGE[brief.status].variant}>
                    {BRIEF_STATUS_BADGE[brief.status].label}
                  </Badge>
                  <Badge variant="success">
                    Approved Scope: {brief.approvedRequirementIds.length} req(s)
                  </Badge>
                  <Badge
                    variant={
                      brief.unresolvedMissingInfoIds.length > 0
                        ? "warning"
                        : "secondary"
                    }
                  >
                    Unresolved Decisions:{" "}
                    {brief.unresolvedMissingInfoIds.length}
                  </Badge>
                  <span className="text-muted-foreground">
                    Generated: {formatBriefTimestamp(brief.generatedAt)} · Last
                    saved: {formatBriefTimestamp(brief.updatedAt)}
                  </span>
                </div>
              ) : null}

              {brief && !isArchived && brief.status !== "finalized" ? (
                <div className="flex flex-wrap items-center gap-2 pt-1">
                  {brief.status === "draft" ? (
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      disabled={updatingBriefStatus}
                      onClick={() =>
                        void handleUpdateBriefStatus("ready_for_review")
                      }
                    >
                      Mark Ready for Review
                    </Button>
                  ) : (
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      disabled={updatingBriefStatus}
                      onClick={() => void handleUpdateBriefStatus("draft")}
                    >
                      Return to Draft
                    </Button>
                  )}
                  <Button
                    type="button"
                    size="sm"
                    variant="default"
                    disabled={updatingBriefStatus}
                    onClick={() => void handleUpdateBriefStatus("finalized")}
                  >
                    <Lock className="h-3.5 w-3.5" />
                    <span>Finalize Brief Version</span>
                  </Button>
                </div>
              ) : null}
            </CardHeader>

            {briefLoadFeedback ||
            briefActionFeedback ||
            formatBriefFreshnessNotice(briefFreshness) ? (
              <CardContent className="pt-0 space-y-2">
                {briefLoadFeedback ? (
                  <p
                    role="status"
                    className="rounded-md border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-800"
                  >
                    {briefLoadFeedback}
                  </p>
                ) : null}
                {briefActionFeedback ? (
                  <p
                    role="status"
                    className={`rounded-md border px-3 py-2 text-xs ${
                      briefActionFeedback.type === "error"
                        ? "border-red-200 bg-red-50 text-red-800"
                        : "border-blue-200 bg-blue-50 text-blue-800"
                    }`}
                  >
                    {briefActionFeedback.message}
                  </p>
                ) : null}
                {formatBriefFreshnessNotice(briefFreshness) ? (
                  <p
                    role="status"
                    className="rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-900"
                  >
                    {formatBriefFreshnessNotice(briefFreshness)}
                  </p>
                ) : null}
              </CardContent>
            ) : null}
          </Card>

          {showRegenerateConfirm && brief ? (
            <Card className="border-amber-300 bg-amber-50/50">
              <CardHeader className="space-y-1.5">
                <CardTitle className="text-base text-amber-950">
                  Confirm Brief Regeneration (Version {brief.version + 1})
                </CardTitle>
                <CardDescription className="text-amber-900">
                  Regenerating builds a fresh Version {brief.version + 1} from
                  current approved requirements, accepted clarifications, and
                  unresolved decisions. Any manual section edits in Version{" "}
                  {brief.version} will NOT automatically copy into Version{" "}
                  {brief.version + 1}, though Version {brief.version} remains
                  preserved in database history.
                </CardDescription>
              </CardHeader>
              <CardContent className="space-y-3 text-xs">
                <div className="space-y-1">
                  <Label htmlFor="regenerate-brief-title">
                    New Version Title (optional)
                  </Label>
                  <Input
                    id="regenerate-brief-title"
                    value={briefTitleDraft}
                    onChange={(event) => setBriefTitleDraft(event.target.value)}
                    placeholder={brief.title}
                    maxLength={180}
                    className="bg-background"
                  />
                </div>
                <label className="flex items-center gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={blockOnUnresolvedBrief}
                    onChange={(event) =>
                      setBlockOnUnresolvedBrief(event.target.checked)
                    }
                  />
                  <span>
                    Block regeneration if unresolved missing decisions or pending
                    clarifications still exist
                  </span>
                </label>
              </CardContent>
              <CardFooter className="flex flex-wrap items-center gap-2 border-t border-amber-200 pt-4">
                <Button
                  type="button"
                  size="sm"
                  disabled={isArchived || generatingBrief}
                  onClick={() => void handleGenerateBrief(true)}
                >
                  <RefreshCw className="h-3.5 w-3.5" />
                  <span>
                    {generatingBrief
                      ? "Regenerating..."
                      : `Confirm & Generate Version ${brief.version + 1}`}
                  </span>
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  disabled={generatingBrief}
                  onClick={() => {
                    setShowRegenerateConfirm(false);
                    setBriefTitleDraft("");
                  }}
                >
                  Cancel
                </Button>
              </CardFooter>
            </Card>
          ) : null}

          {loadingBrief && !brief ? (
            <Card>
              <CardContent className="py-8 text-center text-xs text-muted-foreground">
                Loading project brief...
              </CardContent>
            </Card>
          ) : !brief ? (
            <Card>
              <CardHeader className="space-y-2">
                <CardTitle className="text-base">
                  Generate Initial Project Brief
                </CardTitle>
                <CardDescription>
                  No project brief has been saved yet. Approved requirements (
                  {requirementSummary.approved}) will form confirmed scope, while
                  open missing decisions (
                  {clarificationSummary.openMissingInfoCount}) will appear as
                  unresolved risks.
                </CardDescription>
              </CardHeader>
              <CardContent className="space-y-3 text-xs">
                <div className="space-y-1">
                  <Label htmlFor="initial-brief-title">
                    Brief Title (optional)
                  </Label>
                  <Input
                    id="initial-brief-title"
                    value={briefTitleDraft}
                    disabled={isArchived || generatingBrief}
                    onChange={(event) => setBriefTitleDraft(event.target.value)}
                    placeholder={
                      project
                        ? `${project.name} — Approved Project Brief`
                        : "Project Brief Title"
                    }
                    maxLength={180}
                  />
                </div>
                <label className="flex items-center gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={blockOnUnresolvedBrief}
                    disabled={isArchived || generatingBrief}
                    onChange={(event) =>
                      setBlockOnUnresolvedBrief(event.target.checked)
                    }
                  />
                  <span>
                    Block brief generation if unresolved missing decisions or
                    pending clarification responses remain
                  </span>
                </label>
                {requirementSummary.approved === 0 ? (
                  <p className="rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-amber-900">
                    Approve at least one requirement on the Requirements tab
                    before generating the project brief.
                  </p>
                ) : null}
              </CardContent>
              <CardFooter className="border-t border-border pt-4">
                <Button
                  type="button"
                  size="sm"
                  disabled={
                    isArchived ||
                    generatingBrief ||
                    requirementSummary.approved === 0
                  }
                  onClick={() => void handleGenerateBrief(false)}
                >
                  <FileText className="h-3.5 w-3.5" />
                  <span>
                    {generatingBrief
                      ? "Generating Brief..."
                      : "Generate Project Brief"}
                  </span>
                </Button>
              </CardFooter>
            </Card>
          ) : (
            <div className="space-y-4">
              {brief.unresolvedMissingInfoIds.length > 0 ? (
                <div
                  role="status"
                  className="rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-900"
                >
                  This brief records{" "}
                  <span className="font-semibold">
                    {brief.unresolvedMissingInfoIds.length} unresolved decision(s)
                  </span>{" "}
                  in the Unresolved Decisions &amp; Missing Information section.
                  Unresolved items remain excluded from confirmed project scope
                  until clarified and approved.
                </div>
              ) : null}

              {brief.sections.map((section) => (
                <BriefSection
                  key={section.id}
                  section={section}
                  editable={canEditBrief(brief, isArchived)}
                  busy={busyBriefSectionId === section.id}
                  requirementCodeById={requirementCodeById}
                  onSave={handleSaveBriefSection}
                />
              ))}
            </div>
          )}
        </div>
      ) : null}

      {activeTab === "checklist" ? (
        <div className="space-y-6">
          <Card>
            <CardHeader className="space-y-3">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="space-y-1">
                  <CardTitle className="text-base">
                    Execution Checklist &amp; Approved Scope Tasks
                  </CardTitle>
                  <CardDescription>
                    Checklist tasks can only be generated from or linked to
                    developer-approved requirements. Completing tasks tracks
                    engineering delivery without mutating requirement approval.
                  </CardDescription>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <Button
                    type="button"
                    size="sm"
                    variant="default"
                    disabled={
                      isArchived ||
                      generatingTasks ||
                      eligibleTaskRequirements.length === 0
                    }
                    onClick={() => {
                      setTaskActionFeedback(null);
                      setShowGenerateTasksConfirm(true);
                    }}
                  >
                    <ListChecks className="h-3.5 w-3.5" />
                    <span>Generate Tasks</span>
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    disabled={
                      isArchived || eligibleTaskRequirements.length === 0
                    }
                    onClick={handleOpenManualTaskComposer}
                  >
                    <PlusCircle className="h-3.5 w-3.5" />
                    <span>New Manual Task</span>
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    disabled={loadingTasks}
                    onClick={() =>
                      void Promise.all([
                        loadTasks(),
                        loadRequirements(),
                        loadReadiness(),
                      ])
                    }
                  >
                    <RefreshCw className="h-3.5 w-3.5" />
                    <span>{loadingTasks ? "Loading..." : "Refresh"}</span>
                  </Button>
                </div>
              </div>

              <div className="space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                  <span className="font-medium text-foreground">
                    Overall Completion Progress:{" "}
                    {checklistSummary.doneCount}/{checklistSummary.total}{" "}
                    task(s) ({checklistSummary.completionPercent}%)
                  </span>
                  <span className="text-muted-foreground">
                    Generated: {checklistSummary.generatedCount} · Developer-Created:{" "}
                    {checklistSummary.manualCount}
                  </span>
                </div>
                <div className="h-2 w-full overflow-hidden rounded-full bg-secondary">
                  <div
                    className="h-full bg-emerald-600 transition-all"
                    style={{ width: `${checklistSummary.completionPercent}%` }}
                  />
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2 text-xs">
                <Badge variant="secondary">
                  Todo: {checklistSummary.todoCount}
                </Badge>
                <Badge variant="info">
                  In Progress: {checklistSummary.inProgressCount}
                </Badge>
                <Badge variant="destructive">
                  Blocked: {checklistSummary.blockedCount}
                </Badge>
                <Badge variant="success">
                  Done: {checklistSummary.doneCount}
                </Badge>
                {checklistSummary.staleOriginCount > 0 ? (
                  <Badge variant="warning">
                    Non-Approved Origin Warning:{" "}
                    {checklistSummary.staleOriginCount}
                  </Badge>
                ) : null}
              </div>

              <div className="flex flex-wrap items-center gap-1.5 pt-1">
                {(
                  [
                    { id: "all", label: `All Tasks (${checklistSummary.total})` },
                    ...CHECKLIST_TASK_STATUSES.map((statusOption) => ({
                      id: statusOption,
                      label: `${statusOption.replaceAll("_", " ")} (${
                        statusOption === "todo"
                          ? checklistSummary.todoCount
                          : statusOption === "in_progress"
                            ? checklistSummary.inProgressCount
                            : statusOption === "blocked"
                              ? checklistSummary.blockedCount
                              : checklistSummary.doneCount
                      })`,
                    })),
                  ] as Array<{ id: "all" | ChecklistTaskStatus; label: string }>
                ).map((option) => (
                  <Button
                    key={option.id}
                    type="button"
                    size="sm"
                    variant={
                      taskStatusFilter === option.id ? "default" : "outline"
                    }
                    className="capitalize"
                    onClick={() => setTaskStatusFilter(option.id)}
                  >
                    {option.label}
                  </Button>
                ))}
              </div>
            </CardHeader>

            {tasksLoadFeedback ||
            taskActionFeedback ||
            eligibleTaskRequirements.length === 0 ? (
              <CardContent className="pt-0 space-y-2">
                {tasksLoadFeedback ? (
                  <p
                    role="status"
                    className="rounded-md border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-800"
                  >
                    {tasksLoadFeedback}
                  </p>
                ) : null}
                {taskActionFeedback ? (
                  <p
                    role="status"
                    className={`rounded-md border px-3 py-2 text-xs ${
                      taskActionFeedback.type === "error"
                        ? "border-red-200 bg-red-50 text-red-800"
                        : "border-blue-200 bg-blue-50 text-blue-800"
                    }`}
                  >
                    {taskActionFeedback.message}
                  </p>
                ) : null}
                {eligibleTaskRequirements.length === 0 ? (
                  <p className="rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-900">
                    Approve at least one requirement on the Requirements tab to
                    generate or add checklist tasks.
                  </p>
                ) : null}
              </CardContent>
            ) : null}
          </Card>

          {showGenerateTasksConfirm ? (
            <Card className="border-blue-200 bg-blue-50/40">
              <CardHeader className="space-y-1.5">
                <CardTitle className="text-base">
                  Generate Checklist Tasks from Approved Requirements
                </CardTitle>
                <CardDescription>
                  Found {eligibleTaskRequirements.length} developer-approved
                  requirement(s).{" "}
                  {existingGeneratedForApprovedCount > 0
                    ? `${existingGeneratedForApprovedCount} already have a generated task and will NOT be duplicated or overwritten.`
                    : "One checklist task will be generated deterministically per approved requirement."}{" "}
                  Pending, needs-revision, rejected, and superseded requirements
                  are excluded.
                </CardDescription>
              </CardHeader>
              <CardFooter className="flex flex-wrap items-center gap-2 border-t border-border pt-4">
                <Button
                  type="button"
                  size="sm"
                  disabled={isArchived || generatingTasks}
                  onClick={() => void handleGenerateChecklistTasks()}
                >
                  <ListChecks className="h-3.5 w-3.5" />
                  <span>
                    {generatingTasks
                      ? "Generating..."
                      : "Confirm & Generate Tasks"}
                  </span>
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  disabled={generatingTasks}
                  onClick={() => setShowGenerateTasksConfirm(false)}
                >
                  Cancel
                </Button>
              </CardFooter>
            </Card>
          ) : null}

          {isComposingTask ? (
            <Card className="border-border">
              <form onSubmit={(event) => void handleCreateManualTask(event)}>
                <CardHeader>
                  <CardTitle className="text-base">
                    Create Developer Checklist Task
                  </CardTitle>
                  <CardDescription>
                    Add a manual implementation task anchored to an approved
                    requirement. Manual tasks carry a Developer-Created badge so
                    they remain distinct from auto-generated tasks.
                  </CardDescription>
                </CardHeader>
                <CardContent className="space-y-3 text-xs">
                  <div className="space-y-1">
                    <Label htmlFor="manual-task-req">
                      Linked Approved Requirement
                    </Label>
                    <Select
                      id="manual-task-req"
                      value={taskRequirementId}
                      onChange={(event) => {
                        const nextId = event.target.value;
                        setTaskRequirementId(nextId);
                        const match = requirementsById.get(nextId);
                        if (match) {
                          setTaskPriorityDraft(match.importance.priorityBand);
                        }
                      }}
                    >
                      {eligibleTaskRequirements.map((req) => (
                        <option key={req.id} value={req.id}>
                          {req.code} — {req.title} (score{" "}
                          {req.importance.weightedScore.toFixed(1)}/100)
                        </option>
                      ))}
                    </Select>
                  </div>

                  <div className="space-y-1">
                    <Label htmlFor="manual-task-title">Task Title</Label>
                    <Input
                      id="manual-task-title"
                      value={taskTitleDraft}
                      onChange={(event) => setTaskTitleDraft(event.target.value)}
                      placeholder="e.g. Write integration tests for OAuth callback validation"
                      maxLength={200}
                    />
                  </div>

                  <div className="space-y-1">
                    <Label htmlFor="manual-task-desc">
                      Description (optional)
                    </Label>
                    <Textarea
                      id="manual-task-desc"
                      value={taskDescriptionDraft}
                      onChange={(event) =>
                        setTaskDescriptionDraft(event.target.value)
                      }
                      placeholder="Implementation details or verification notes..."
                      rows={2}
                      maxLength={4000}
                    />
                  </div>

                  <div className="grid gap-3 sm:grid-cols-3">
                    <div className="space-y-1">
                      <Label htmlFor="manual-task-priority">Priority</Label>
                      <Select
                        id="manual-task-priority"
                        value={taskPriorityDraft}
                        onChange={(event) =>
                          setTaskPriorityDraft(
                            event.target.value as ChecklistTaskPriority,
                          )
                        }
                      >
                        {CHECKLIST_TASK_PRIORITIES.map((prio) => (
                          <option key={prio} value={prio}>
                            {prio}
                          </option>
                        ))}
                      </Select>
                    </div>
                    <div className="space-y-1">
                      <Label htmlFor="manual-task-assignee">
                        Assignee (optional)
                      </Label>
                      <Input
                        id="manual-task-assignee"
                        value={taskAssigneeDraft}
                        onChange={(event) =>
                          setTaskAssigneeDraft(event.target.value)
                        }
                        placeholder="Developer name"
                        maxLength={120}
                      />
                    </div>
                    <div className="space-y-1">
                      <Label htmlFor="manual-task-due">
                        Due Date (YYYY-MM-DD)
                      </Label>
                      <Input
                        id="manual-task-due"
                        value={taskDueDateDraft}
                        onChange={(event) =>
                          setTaskDueDateDraft(event.target.value)
                        }
                        placeholder="2026-12-20"
                        maxLength={10}
                        className="font-mono"
                      />
                    </div>
                  </div>
                </CardContent>
                <CardFooter className="flex flex-wrap items-center gap-2 border-t border-border pt-4">
                  <Button
                    type="submit"
                    size="sm"
                    disabled={
                      isArchived ||
                      creatingTask ||
                      !taskRequirementId ||
                      !taskTitleDraft.trim()
                    }
                  >
                    <Save className="h-3.5 w-3.5" />
                    <span>{creatingTask ? "Creating..." : "Create Task"}</span>
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    disabled={creatingTask}
                    onClick={() => setIsComposingTask(false)}
                  >
                    Cancel
                  </Button>
                </CardFooter>
              </form>
            </Card>
          ) : null}

          {loadingTasks && tasks.length === 0 ? (
            <Card>
              <CardContent className="py-8 text-center text-xs text-muted-foreground">
                Loading checklist tasks...
              </CardContent>
            </Card>
          ) : tasks.length === 0 ? (
            <EmptyState
              icon={CheckSquare}
              title="No checklist tasks created yet"
              description="Generate tasks deterministically from developer-approved requirements or add a manual task linked to approved scope."
              action={
                eligibleTaskRequirements.length > 0 ? (
                  <div className="flex flex-wrap items-center justify-center gap-2">
                    <Button
                      type="button"
                      size="sm"
                      disabled={isArchived}
                      onClick={() => setShowGenerateTasksConfirm(true)}
                    >
                      <ListChecks className="h-3.5 w-3.5" />
                      <span>Generate Tasks</span>
                    </Button>
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      disabled={isArchived}
                      onClick={handleOpenManualTaskComposer}
                    >
                      <PlusCircle className="h-3.5 w-3.5" />
                      <span>New Manual Task</span>
                    </Button>
                  </div>
                ) : undefined
              }
            />
          ) : filteredTasks.length === 0 ? (
            <Card>
              <CardContent className="py-8 text-center text-xs text-muted-foreground">
                No checklist tasks match the selected status filter.
              </CardContent>
            </Card>
          ) : (
            <div className="space-y-3">
              {filteredTasks.map((task) => {
                const originReq = requirementsById.get(task.requirementId);
                return (
                  <ChecklistTask
                    key={task.id}
                    task={task}
                    originatingRequirement={
                      originReq
                        ? {
                            code: originReq.code,
                            title: originReq.title,
                            approvalStatus: originReq.approvalStatus,
                          }
                        : null
                    }
                    actionsDisabled={isArchived}
                    busy={Boolean(busyTaskIds[task.id])}
                    onStatusChange={handleChecklistStatusChange}
                    onEditTask={handleChecklistTaskEdit}
                    onDeleteTask={handleDeleteChecklistTask}
                  />
                );
              })}
            </div>
          )}
        </div>
      ) : null}

      {activeTab === "readiness" ? (
        <ReadinessPanel
          report={readinessReport}
          projectStatus={project?.status}
          loading={loadingReadiness}
          recalculating={recalculatingReadiness}
          transitioningProjectStatus={transitioningProjectLifecycle}
          error={readinessLoadFeedback}
          actionFeedback={readinessActionFeedback}
          isArchived={isArchived}
          onRecalculate={handleRecalculateReadiness}
          onNavigateTab={(tab) => setActiveTab(tab)}
          onMarkProjectReady={() => handleProjectLifecycleStatusChange("ready")}
          onReopenProjectReview={() =>
            handleProjectLifecycleStatusChange("in_review")
          }
        />
      ) : null}
    </div>
  );
}
