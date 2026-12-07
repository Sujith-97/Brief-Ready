"use client";

import * as React from "react";
import {
  AlertCircle,
  Calendar,
  Check,
  CheckCircle2,
  CheckSquare,
  Clock,
  Loader2,
  Plus,
  RefreshCw,
  User,
  X,
} from "lucide-react";
import { EmptyState } from "@/components/layout/empty-state";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { ProgressBar } from "@/components/ui/progress";
import { Select } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { canCreateChecklistTaskFromRequirement } from "@/lib/domain-guards";
import { cn } from "@/lib/utils";
import {
  CHECKLIST_TASK_PRIORITIES,
  CHECKLIST_TASK_STATUSES,
  type ChecklistTask,
  type ChecklistTaskPriority,
  type ChecklistTaskStatus,
  type Requirement,
  type RequirementCategory,
} from "@/types";

export interface ChecklistWorkspaceProps {
  projectId: string;
  projectName: string;
  initialTasks: ChecklistTask[];
  requirements: Requirement[];
  serviceAvailable: boolean;
  onDataChange?: () => void;
  onGoToRequirements?: () => void;
}

const CATEGORY_LABELS: Record<RequirementCategory, string> = {
  functional: "Functional Preparation",
  non_functional: "Non-Functional & Quality",
  technical: "Technical Preparation",
  constraint: "Constraints & Compliance",
  ux: "Design & UX Preparation",
};

const STATUS_LABELS: Record<ChecklistTaskStatus, string> = {
  todo: "Pending",
  in_progress: "In Progress",
  blocked: "Blocked",
  done: "Completed",
};

const STATUS_BADGE_VARIANT: Record<
  ChecklistTaskStatus,
  "secondary" | "info" | "destructive" | "success"
> = {
  todo: "secondary",
  in_progress: "info",
  blocked: "destructive",
  done: "success",
};

const PRIORITY_VARIANT: Record<
  ChecklistTaskPriority,
  "secondary" | "info" | "warning" | "destructive"
> = {
  low: "secondary",
  medium: "info",
  high: "warning",
  critical: "destructive",
};

export function ChecklistWorkspace({
  projectId,
  projectName,
  initialTasks,
  requirements,
  serviceAvailable,
  onDataChange,
  onGoToRequirements,
}: ChecklistWorkspaceProps) {
  const [tasks, setTasks] = React.useState<ChecklistTask[]>(initialTasks);
  const [refreshing, setRefreshing] = React.useState(false);
  const [updatingTaskId, setUpdatingTaskId] = React.useState<string | null>(
    null,
  );
  const [statusFilter, setStatusFilter] = React.useState<
    "all" | ChecklistTaskStatus
  >("all");
  const [categoryFilter, setCategoryFilter] = React.useState<
    "all" | RequirementCategory
  >("all");

  const [isCreating, setIsCreating] = React.useState(false);
  const [newReqId, setNewReqId] = React.useState("");
  const [newTitle, setNewTitle] = React.useState("");
  const [newDescription, setNewDescription] = React.useState("");
  const [newPriority, setNewPriority] =
    React.useState<ChecklistTaskPriority>("medium");
  const [newAssignee, setNewAssignee] = React.useState("");
  const [newDueDate, setNewDueDate] = React.useState("");
  const [creatingTask, setCreatingTask] = React.useState(false);

  const [feedback, setFeedback] = React.useState<{
    type: "error" | "success";
    message: string;
  } | null>(null);

  React.useEffect(() => {
    setTasks(initialTasks);
  }, [initialTasks]);

  const approvedRequirements = React.useMemo(
    () => requirements.filter(canCreateChecklistTaskFromRequirement),
    [requirements],
  );

  React.useEffect(() => {
    if (!newReqId && approvedRequirements[0]) {
      setNewReqId(approvedRequirements[0].id);
    }
  }, [approvedRequirements, newReqId]);

  const requirementById = React.useMemo(() => {
    const map = new Map<string, Requirement>();
    for (const req of requirements) {
      map.set(req.id, req);
    }
    return map;
  }, [requirements]);

  const completedCount = React.useMemo(
    () => tasks.filter((t) => t.status === "done").length,
    [tasks],
  );
  const pendingCount = React.useMemo(
    () => tasks.filter((t) => t.status === "todo").length,
    [tasks],
  );
  const inProgressCount = React.useMemo(
    () => tasks.filter((t) => t.status === "in_progress").length,
    [tasks],
  );
  const blockedCount = React.useMemo(
    () => tasks.filter((t) => t.status === "blocked").length,
    [tasks],
  );

  const progressPct =
    tasks.length > 0 ? Math.round((completedCount / tasks.length) * 100) : 0;

  const filteredTasks = React.useMemo(() => {
    return tasks.filter((task) => {
      if (statusFilter !== "all" && task.status !== statusFilter) {
        return false;
      }
      if (categoryFilter !== "all") {
        const req = requirementById.get(task.requirementId);
        if (!req || req.category !== categoryFilter) {
          return false;
        }
      }
      return true;
    });
  }, [tasks, statusFilter, categoryFilter, requirementById]);

  const groupedTasks = React.useMemo(() => {
    const groups = new Map<string, ChecklistTask[]>();

    for (const task of filteredTasks) {
      const req = requirementById.get(task.requirementId);
      const groupName = req
        ? CATEGORY_LABELS[req.category]
        : "General Preparation";
      const list = groups.get(groupName) ?? [];
      list.push(task);
      groups.set(groupName, list);
    }

    return Array.from(groups.entries()).map(([category, items]) => ({
      category,
      items,
      doneCount: items.filter((t) => t.status === "done").length,
    }));
  }, [filteredTasks, requirementById]);

  const handleRefresh = async () => {
    if (refreshing) return;
    setFeedback(null);
    setRefreshing(true);

    try {
      const response = await fetch(
        `/api/tasks?projectId=${encodeURIComponent(projectId)}`,
      );
      const payload = (await response.json()) as {
        ok: boolean;
        data?: { tasks?: ChecklistTask[] };
        error?: { message?: string };
      };

      if (!response.ok || !payload.ok) {
        setFeedback({
          type: "error",
          message:
            payload.error?.message ?? "Unable to refresh checklist tasks.",
        });
        return;
      }

      setTasks(payload.data?.tasks ?? []);
    } catch {
      setFeedback({
        type: "error",
        message: "Network error while refreshing checklist tasks.",
      });
    } finally {
      setRefreshing(false);
    }
  };

  const handleStatusChange = async (
    taskId: string,
    nextStatus: ChecklistTaskStatus,
  ) => {
    if (updatingTaskId) return;
    setFeedback(null);
    setUpdatingTaskId(taskId);

    try {
      const response = await fetch("/api/tasks", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          taskId,
          status: nextStatus,
        }),
      });
      const payload = (await response.json()) as {
        ok: boolean;
        data?: { task?: ChecklistTask };
        error?: { message?: string };
      };

      if (!response.ok || !payload.ok || !payload.data?.task) {
        setFeedback({
          type: "error",
          message: payload.error?.message ?? "Unable to update task status.",
        });
        return;
      }

      const updated = payload.data.task;
      setTasks((prev) =>
        prev.map((item) => (item.id === updated.id ? updated : item)),
      );
      onDataChange?.();
    } catch {
      setFeedback({
        type: "error",
        message: "Network error while updating checklist task.",
      });
    } finally {
      setUpdatingTaskId(null);
    }
  };

  const handleCreateTask = async (event: React.FormEvent) => {
    event.preventDefault();
    if (creatingTask) return;

    const title = newTitle.trim();
    if (!newReqId || !title) {
      setFeedback({
        type: "error",
        message: "Select an approved requirement and provide a task title.",
      });
      return;
    }

    setFeedback(null);
    setCreatingTask(true);

    try {
      const response = await fetch("/api/tasks", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          projectId,
          requirementId: newReqId,
          title,
          description: newDescription.trim(),
          priority: newPriority,
          assigneeName: newAssignee.trim() || null,
          dueDate: newDueDate.trim() || null,
        }),
      });

      const payload = (await response.json()) as {
        ok: boolean;
        data?: { task?: ChecklistTask };
        error?: { message?: string };
      };

      if (!response.ok || !payload.ok || !payload.data?.task) {
        setFeedback({
          type: "error",
          message:
            payload.error?.message ?? "Unable to create checklist task.",
        });
        return;
      }

      const created = payload.data.task;
      setTasks((prev) => [created, ...prev]);
      setNewTitle("");
      setNewDescription("");
      setNewAssignee("");
      setNewDueDate("");
      setIsCreating(false);
      setFeedback({
        type: "success",
        message: "Checklist task added.",
      });
      onDataChange?.();
    } catch {
      setFeedback({
        type: "error",
        message: "Network error while creating checklist task.",
      });
    } finally {
      setCreatingTask(false);
    }
  };

  const displayCount = (count: number) =>
    serviceAvailable || tasks.length > 0 ? count : "—";

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div className="space-y-1">
          <p className="text-xs font-medium uppercase tracking-wider text-muted-foreground">
            {projectName}
          </p>
          <h2 className="text-xl font-semibold tracking-tight text-foreground">
            Development Checklist
          </h2>
          <p className="text-sm text-muted-foreground">
            Track preparation tasks derived from developer-approved requirements.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={refreshing}
            onClick={() => void handleRefresh()}
          >
            {refreshing ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <RefreshCw className="h-3.5 w-3.5" />
            )}
            <span>{refreshing ? "Refreshing..." : "Refresh"}</span>
          </Button>

          {approvedRequirements.length > 0 ? (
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
                  <span>Add Task</span>
                </>
              )}
            </Button>
          ) : null}
        </div>
      </div>

      {/* Checklist Progress Card */}
      <section
        aria-label="Checklist progress"
        className="rounded-xl border border-border bg-card p-5 shadow-xs space-y-4"
      >
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="space-y-0.5">
            <h3 className="text-sm font-semibold text-foreground">
              Overall Checklist Progress
            </h3>
            <p className="text-xs text-muted-foreground">
              {tasks.length > 0
                ? `${completedCount} of ${tasks.length} task${tasks.length === 1 ? "" : "s"} completed`
                : "No checklist tasks tracked yet"}
            </p>
          </div>
          <span className="text-2xl font-semibold tabular-nums text-foreground">
            {tasks.length > 0
              ? `${progressPct}%`
              : serviceAvailable
                ? "0%"
                : "—"}
          </span>
        </div>

        <ProgressBar
          value={progressPct}
          indicatorClassName={
            progressPct === 100 ? "bg-emerald-500" : "bg-indigo-600"
          }
          className="h-2"
          label="Overall checklist completion"
        />

        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 pt-1 text-xs">
          <div className="rounded-lg border border-border/80 bg-slate-50/60 px-3 py-2">
            <span className="text-muted-foreground">Pending</span>
            <p className="mt-0.5 text-base font-semibold tabular-nums text-foreground">
              {displayCount(pendingCount)}
            </p>
          </div>
          <div className="rounded-lg border border-border/80 bg-slate-50/60 px-3 py-2">
            <span className="text-muted-foreground">In Progress</span>
            <p className="mt-0.5 text-base font-semibold tabular-nums text-foreground">
              {displayCount(inProgressCount)}
            </p>
          </div>
          <div className="rounded-lg border border-border/80 bg-slate-50/60 px-3 py-2">
            <span className="text-muted-foreground">Blocked</span>
            <p className="mt-0.5 text-base font-semibold tabular-nums text-foreground">
              {displayCount(blockedCount)}
            </p>
          </div>
          <div className="rounded-lg border border-border/80 bg-slate-50/60 px-3 py-2">
            <span className="text-muted-foreground">Completed</span>
            <p className="mt-0.5 text-base font-semibold tabular-nums text-emerald-700">
              {displayCount(completedCount)}
            </p>
          </div>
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

      {/* Create Task Form (only available for developer-approved requirements) */}
      {isCreating && approvedRequirements.length > 0 ? (
        <form
          onSubmit={(e) => void handleCreateTask(e)}
          className="rounded-xl border border-indigo-200 bg-card p-5 shadow-xs space-y-4"
        >
          <div className="flex items-center justify-between gap-2">
            <div>
              <h3 className="text-sm font-semibold text-foreground">
                Create Checklist Task
              </h3>
              <p className="text-xs text-muted-foreground">
                Tasks can only be created from developer-approved requirements.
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

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div className="space-y-1.5">
              <Label htmlFor="task-req">Approved Requirement</Label>
              <Select
                id="task-req"
                value={newReqId}
                onChange={(e) => setNewReqId(e.target.value)}
              >
                {approvedRequirements.map((req) => (
                  <option key={req.id} value={req.id}>
                    {req.code} · {req.title}
                  </option>
                ))}
              </Select>
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="task-priority">Priority</Label>
              <Select
                id="task-priority"
                value={newPriority}
                onChange={(e) =>
                  setNewPriority(e.target.value as ChecklistTaskPriority)
                }
              >
                {CHECKLIST_TASK_PRIORITIES.map((p) => (
                  <option key={p} value={p} className="capitalize">
                    {p}
                  </option>
                ))}
              </Select>
            </div>
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="task-title">Task Title</Label>
            <Input
              id="task-title"
              value={newTitle}
              onChange={(e) => setNewTitle(e.target.value)}
              placeholder="e.g., Configure role-based access policy"
              required
            />
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="task-description">Description (Optional)</Label>
            <Textarea
              id="task-description"
              value={newDescription}
              onChange={(e) => setNewDescription(e.target.value)}
              placeholder="Implementation notes or acceptance criteria..."
              className="min-h-20"
            />
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div className="space-y-1.5">
              <Label htmlFor="task-assignee">Assignee (Optional)</Label>
              <Input
                id="task-assignee"
                value={newAssignee}
                onChange={(e) => setNewAssignee(e.target.value)}
                placeholder="e.g., Alex"
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="task-due">Due Date (Optional)</Label>
              <Input
                id="task-due"
                type="date"
                value={newDueDate}
                onChange={(e) => setNewDueDate(e.target.value)}
              />
            </div>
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
            <Button type="submit" size="sm" disabled={creatingTask}>
              <Plus className="h-3.5 w-3.5" />
              <span>{creatingTask ? "Creating..." : "Create Task"}</span>
            </Button>
          </div>
        </form>
      ) : null}

      {/* Filters when tasks exist */}
      {tasks.length > 0 ? (
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2">
            <Select
              aria-label="Filter checklist by status"
              value={statusFilter}
              onChange={(e) =>
                setStatusFilter(e.target.value as "all" | ChecklistTaskStatus)
              }
              className="w-40"
            >
              <option value="all">All statuses</option>
              {CHECKLIST_TASK_STATUSES.map((s) => (
                <option key={s} value={s}>
                  {STATUS_LABELS[s]}
                </option>
              ))}
            </Select>

            <Select
              aria-label="Filter checklist by category"
              value={categoryFilter}
              onChange={(e) =>
                setCategoryFilter(
                  e.target.value as "all" | RequirementCategory,
                )
              }
              className="w-52"
            >
              <option value="all">All categories</option>
              {(Object.keys(CATEGORY_LABELS) as RequirementCategory[]).map(
                (cat) => (
                  <option key={cat} value={cat}>
                    {CATEGORY_LABELS[cat]}
                  </option>
                ),
              )}
            </Select>
          </div>

          <span className="text-xs text-muted-foreground">
            Showing{" "}
            <strong className="font-medium text-foreground">
              {filteredTasks.length}
            </strong>{" "}
            of {tasks.length} task{tasks.length === 1 ? "" : "s"}
          </span>
        </div>
      ) : null}

      {/* Tasks List or Empty State */}
      {tasks.length === 0 ? (
        <EmptyState
          icon={CheckSquare}
          title="No checklist tasks created yet"
          description={
            approvedRequirements.length > 0
              ? "Create development preparation tasks from your approved requirements."
              : "Approve at least one project requirement before creating development checklist tasks."
          }
          action={
            approvedRequirements.length > 0 ? (
              <Button
                type="button"
                variant="outline"
                onClick={() => setIsCreating(true)}
              >
                <Plus className="h-4 w-4" />
                <span>Create First Task</span>
              </Button>
            ) : onGoToRequirements ? (
              <Button
                type="button"
                variant="outline"
                onClick={onGoToRequirements}
              >
                Review Requirements
              </Button>
            ) : undefined
          }
        />
      ) : filteredTasks.length === 0 ? (
        <EmptyState
          icon={Clock}
          title="No matching tasks"
          description="No checklist tasks match your current status or category filter."
          action={
            <Button
              type="button"
              variant="outline"
              onClick={() => {
                setStatusFilter("all");
                setCategoryFilter("all");
              }}
            >
              Clear Filters
            </Button>
          }
        />
      ) : (
        <div className="space-y-6">
          {groupedTasks.map((group) => (
            <section key={group.category} className="space-y-2.5">
              <div className="flex items-center justify-between px-1">
                <h3 className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                  {group.category}
                </h3>
                <span className="text-xs text-muted-foreground tabular-nums">
                  {group.doneCount}/{group.items.length} completed
                </span>
              </div>

              <div className="rounded-xl border border-border bg-card shadow-xs divide-y divide-border overflow-hidden">
                {group.items.map((task) => {
                  const isDone = task.status === "done";
                  const isUpdating = updatingTaskId === task.id;
                  const linkedReq = requirementById.get(task.requirementId);

                  return (
                    <div
                      key={task.id}
                      className={cn(
                        "flex flex-col gap-3 p-4 transition-colors sm:flex-row sm:items-center sm:justify-between",
                        isDone && "bg-slate-50/60",
                      )}
                    >
                      <div className="flex items-start gap-3 min-w-0 flex-1">
                        <button
                          type="button"
                          role="checkbox"
                          aria-checked={isDone}
                          aria-label={`Mark "${task.title}" as ${isDone ? "pending" : "completed"}`}
                          disabled={isUpdating}
                          onClick={() =>
                            void handleStatusChange(
                              task.id,
                              isDone ? "todo" : "done",
                            )
                          }
                          className={cn(
                            "mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded border transition-colors cursor-pointer disabled:opacity-50",
                            isDone
                              ? "border-emerald-600 bg-emerald-600 text-white"
                              : "border-slate-300 bg-card hover:border-primary",
                          )}
                        >
                          {isDone ? <Check className="h-3.5 w-3.5" /> : null}
                        </button>

                        <div className="min-w-0 space-y-1">
                          <div className="flex flex-wrap items-center gap-2">
                            <span
                              className={cn(
                                "text-sm font-medium",
                                isDone
                                  ? "line-through text-muted-foreground"
                                  : "text-foreground",
                              )}
                            >
                              {task.title}
                            </span>
                            <Badge
                              variant={STATUS_BADGE_VARIANT[task.status]}
                            >
                              {STATUS_LABELS[task.status]}
                            </Badge>
                            <Badge
                              variant={PRIORITY_VARIANT[task.priority]}
                              className="capitalize"
                            >
                              {task.priority}
                            </Badge>
                          </div>

                          {task.description ? (
                            <p className="text-xs text-muted-foreground leading-relaxed">
                              {task.description}
                            </p>
                          ) : null}

                          <div className="flex flex-wrap items-center gap-3 text-[11px] text-muted-foreground pt-0.5">
                            {linkedReq ? (
                              <span className="rounded bg-secondary px-1.5 py-0.5 font-mono text-foreground">
                                {linkedReq.code}
                              </span>
                            ) : null}
                            <span className="font-mono">
                              Importance {task.importanceScore.toFixed(1)}/10
                            </span>
                            {task.assigneeName ? (
                              <span className="inline-flex items-center gap-1">
                                <User className="h-3 w-3" />
                                {task.assigneeName}
                              </span>
                            ) : null}
                            {task.dueDate ? (
                              <span className="inline-flex items-center gap-1">
                                <Calendar className="h-3 w-3" />
                                {task.dueDate}
                              </span>
                            ) : null}
                          </div>
                        </div>
                      </div>

                      <div className="w-full sm:w-40 shrink-0 pl-8 sm:pl-0">
                        <Select
                          aria-label={`Status for ${task.title}`}
                          value={task.status}
                          disabled={isUpdating}
                          onChange={(e) =>
                            void handleStatusChange(
                              task.id,
                              e.target.value as ChecklistTaskStatus,
                            )
                          }
                        >
                          {CHECKLIST_TASK_STATUSES.map((statusOption) => (
                            <option key={statusOption} value={statusOption}>
                              {STATUS_LABELS[statusOption]}
                            </option>
                          ))}
                        </Select>
                      </div>
                    </div>
                  );
                })}
              </div>
            </section>
          ))}
        </div>
      )}
    </div>
  );
}
