"use client";

import * as React from "react";
import {
  Archive,
  CheckSquare,
  FileText,
  Layers,
  ListChecks,
  MessageCircleQuestion,
  PlusCircle,
  Save,
  ShieldCheck,
} from "lucide-react";
import { EmptyState } from "@/components/layout/empty-state";
import { ReadinessPanel } from "@/components/checklist/ReadinessPanel";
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
  checkProjectSourceLimits,
  createProjectSourceInputSchema,
  runAnalysisRequestSchema,
  updateProjectInputSchema,
} from "@/lib/validation";
import type {
  ClientInstructionSourceType,
  Project,
  ProjectDetailResult,
  ProjectSource,
  ProjectStatus,
} from "@/types";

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

  // Standalone source addition state (persisting gated by reviewed DB migration)
  const [newSourceType, setNewSourceType] =
    React.useState<ClientInstructionSourceType>("document");
  const [newSourceLabel, setNewSourceLabel] = React.useState("");
  const [newSourceText, setNewSourceText] = React.useState("");
  const [savingSource, setSavingSource] = React.useState(false);
  const [sourceFeedback, setSourceFeedback] = React.useState<{
    type: "error" | "info";
    message: string;
  } | null>(null);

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

  const applyLoadedProject = React.useCallback((detail: ProjectDetailResult) => {
    setProject(detail.project);
    setSources(detail.sources);
    setEditName(detail.project.name);
    setEditClientName(detail.project.clientName ?? "");
    setEditSummary(detail.project.summary);
    setEditRawInputText(detail.project.rawInputText);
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
    return () => {
      active = false;
    };
  }, [applyLoadedProject, projectId]);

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

    const limitCheck = checkProjectSourceLimits(sources, parsed.data.rawText);
    if (!limitCheck.ok) {
      setSourceFeedback({
        type: "error",
        message: limitCheck.reason,
      });
      return;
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
        error?: { message?: string };
      };

      if (!response.ok || !payload.ok || !payload.data?.source) {
        setSourceFeedback({
          type: response.status === 501 ? "info" : "error",
          message:
            payload.error?.message ??
            `Source creation returned HTTP ${response.status}.`,
        });
        return;
      }

      setSources((prev) => [payload.data!.source!, ...prev]);
      setNewSourceLabel("");
      setNewSourceText("");
      setSourceFeedback({
        type: "info",
        message: "Client instruction source saved.",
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

      if (response.ok) {
        pendingSubmissionRef.current = null;
      }

      const payload = (await response.json()) as {
        error?: {
          message?: string;
          details?: { issues?: Array<{ message?: string }> };
        };
      };

      const specificIssue = payload.error?.details?.issues?.[0]?.message;
      setAnalysisFeedback({
        type: response.status === 501 ? "info" : "error",
        message:
          specificIssue ??
          payload.error?.message ??
          `Analysis endpoint returned HTTP ${response.status}.`,
      });
    } catch {
      setAnalysisFeedback({
        type: "error",
        message: "Failed to reach /api/analysis.",
      });
    } finally {
      setSubmitting(false);
    }
  };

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
              <span>{tab.label}</span>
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
              <CardContent>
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
                    {sources.map((source) => (
                      <li
                        key={source.id}
                        className="rounded-md border border-border p-3 space-y-1.5 text-xs"
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span className="font-medium text-foreground">
                            {source.sourceLabel}
                          </span>
                          <div className="flex items-center gap-1.5">
                            <Badge variant="outline">{source.sourceType}</Badge>
                            <span className="font-mono text-[11px] text-muted-foreground">
                              {source.charCount.toLocaleString()} chars
                            </span>
                          </div>
                        </div>
                        <p className="whitespace-pre-wrap text-muted-foreground line-clamp-4">
                          {source.rawText}
                        </p>
                      </li>
                    ))}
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
                    <Label htmlFor="source-raw-text">Source Text</Label>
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
        <EmptyState
          icon={ListChecks}
          title="No requirements extracted for this project"
          description="Confirmed requirements, unclear items, and separate missing decisions will appear here after analysis runs. Remember: AI Confirmed still requires developer approval."
        />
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
