"use client";

import * as React from "react";
import {
  AlertTriangle,
  Calendar,
  CheckSquare,
  Pencil,
  Save,
  Trash2,
  User,
  X,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import {
  CHECKLIST_TASK_PRIORITIES,
  CHECKLIST_TASK_STATUSES,
  type ChecklistTask as ChecklistTaskModel,
  type ChecklistTaskPriority,
  type ChecklistTaskStatus,
  type DeveloperApprovalStatus,
} from "@/types";
import {
  getOriginatingRequirementWarning,
  validateChecklistTaskEditDraft,
} from "./checklist-helpers";

export interface ChecklistTaskEditPayload {
  taskId: string;
  title?: string;
  description?: string;
  priority?: ChecklistTaskPriority;
  assigneeName?: string | null;
  dueDate?: string | null;
}

export interface ChecklistTaskProps {
  task: ChecklistTaskModel;
  originatingRequirement?: {
    code: string;
    title: string;
    approvalStatus: DeveloperApprovalStatus;
  } | null;
  actionsDisabled?: boolean;
  busy?: boolean;
  onStatusChange?: (
    taskId: string,
    nextStatus: ChecklistTaskStatus,
  ) => void | Promise<void>;
  onEditTask?: (payload: ChecklistTaskEditPayload) => void | Promise<void>;
  onDeleteTask?: (taskId: string) => void | Promise<void>;
}

const PRIORITY_VARIANT: Record<
  ChecklistTaskPriority,
  "secondary" | "info" | "warning" | "destructive"
> = {
  low: "secondary",
  medium: "info",
  high: "warning",
  critical: "destructive",
};

const STATUS_VARIANT: Record<
  ChecklistTaskStatus,
  "secondary" | "info" | "destructive" | "success"
> = {
  todo: "secondary",
  in_progress: "info",
  blocked: "destructive",
  done: "success",
};

export function ChecklistTask({
  task,
  originatingRequirement,
  actionsDisabled = false,
  busy = false,
  onStatusChange,
  onEditTask,
  onDeleteTask,
}: ChecklistTaskProps) {
  const [isEditing, setIsEditing] = React.useState(false);
  const [confirmingDelete, setConfirmingDelete] = React.useState(false);
  const [draftTitle, setDraftTitle] = React.useState(task.title);
  const [draftDescription, setDraftDescription] = React.useState(
    task.description,
  );
  const [draftPriority, setDraftPriority] =
    React.useState<ChecklistTaskPriority>(task.priority);
  const [draftAssignee, setDraftAssignee] = React.useState(
    task.assigneeName ?? "",
  );
  const [draftDueDate, setDraftDueDate] = React.useState(task.dueDate ?? "");
  const [validationError, setValidationError] = React.useState<string | null>(
    null,
  );

  React.useEffect(() => {
    setDraftTitle(task.title);
    setDraftDescription(task.description);
    setDraftPriority(task.priority);
    setDraftAssignee(task.assigneeName ?? "");
    setDraftDueDate(task.dueDate ?? "");
    setValidationError(null);
  }, [
    task.assigneeName,
    task.description,
    task.dueDate,
    task.priority,
    task.title,
  ]);

  const reqCode =
    task.requirementCode ?? originatingRequirement?.code ?? task.requirementId.slice(0, 8);
  const reqTitle = task.requirementTitle ?? originatingRequirement?.title;
  const reqApprovalStatus =
    task.requirementApprovalStatus ?? originatingRequirement?.approvalStatus;
  const staleWarning = getOriginatingRequirementWarning(reqApprovalStatus);
  const isGenerated = task.creationMode === "generated";

  const handleSaveEdit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!onEditTask || actionsDisabled || busy) return;

    const checked = validateChecklistTaskEditDraft({
      title: draftTitle,
      description: draftDescription,
      priority: draftPriority,
      assigneeName: draftAssignee,
      dueDate: draftDueDate,
      current: task,
    });

    if (!checked.ok) {
      setValidationError(checked.message);
      return;
    }

    if (!checked.hasChanges) {
      setIsEditing(false);
      setValidationError(null);
      return;
    }

    setValidationError(null);
    await onEditTask({
      taskId: task.id,
      title: checked.title,
      description: checked.description,
      priority: checked.priority,
      assigneeName: checked.assigneeName,
      dueDate: checked.dueDate,
    });
    setIsEditing(false);
  };

  return (
    <Card className={staleWarning ? "border-amber-300/90" : undefined}>
      <CardContent className="p-4 space-y-3">
        <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-4">
          <div className="space-y-2 min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-2">
              <CheckSquare className="h-4 w-4 text-muted-foreground shrink-0" />
              <span className="font-medium text-sm text-foreground">
                {task.title}
              </span>
              <Badge
                variant={STATUS_VARIANT[task.status]}
                className="capitalize text-[10px]"
              >
                {task.status.replaceAll("_", " ")}
              </Badge>
              <Badge variant={PRIORITY_VARIANT[task.priority]} className="capitalize">
                {task.priority}
              </Badge>
              <Badge variant="outline" className="font-mono text-[11px]">
                Score {task.importanceScore.toFixed(2)}/100
              </Badge>
              <Badge
                variant={isGenerated ? "info" : "secondary"}
                className="text-[10px]"
              >
                {isGenerated ? "Generated" : "Developer-Created"}
              </Badge>
            </div>

            {task.description ? (
              <p className="text-xs text-muted-foreground leading-relaxed whitespace-pre-wrap">
                {task.description}
              </p>
            ) : null}

            <div className="flex flex-wrap items-center gap-3 text-[11px] text-muted-foreground">
              <span className="inline-flex items-center gap-1 font-mono">
                {isGenerated ? "Derived from:" : "Linked requirement:"}{" "}
                <strong className="text-foreground">{reqCode}</strong>
                {reqTitle ? (
                  <span className="font-sans text-muted-foreground">
                    · {reqTitle}
                  </span>
                ) : null}
              </span>
              {task.assigneeName ? (
                <span className="inline-flex items-center gap-1">
                  <User className="h-3 w-3" />
                  {task.assigneeName}
                </span>
              ) : null}
              {task.dueDate ? (
                <span className="inline-flex items-center gap-1 font-mono">
                  <Calendar className="h-3 w-3" />
                  {task.dueDate}
                </span>
              ) : null}
            </div>

            {staleWarning ? (
              <div
                role="status"
                className="flex items-start gap-1.5 rounded-md border border-amber-200 bg-amber-50 px-2.5 py-1.5 text-[11px] text-amber-900"
              >
                <AlertTriangle className="h-3.5 w-3.5 text-amber-600 shrink-0 mt-0.5" />
                <span>{staleWarning}</span>
              </div>
            ) : null}
          </div>

          <div className="flex flex-col sm:items-end gap-2 shrink-0">
            <div className="w-full sm:w-40">
              <Select
                aria-label={`Status for ${task.title}`}
                value={task.status}
                disabled={actionsDisabled || busy || !onStatusChange}
                onChange={(event) =>
                  void onStatusChange?.(
                    task.id,
                    event.target.value as ChecklistTaskStatus,
                  )
                }
              >
                {CHECKLIST_TASK_STATUSES.map((statusOption) => (
                  <option key={statusOption} value={statusOption}>
                    {statusOption.replaceAll("_", " ")}
                  </option>
                ))}
              </Select>
            </div>

            {!actionsDisabled && (onEditTask || onDeleteTask) && !isEditing ? (
              <div className="flex flex-wrap items-center gap-1.5">
                {onEditTask ? (
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    disabled={busy}
                    onClick={() => {
                      setConfirmingDelete(false);
                      setValidationError(null);
                      setIsEditing(true);
                    }}
                  >
                    <Pencil className="h-3 w-3" />
                    <span>Edit</span>
                  </Button>
                ) : null}
                {onDeleteTask && !confirmingDelete ? (
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    disabled={busy}
                    onClick={() => setConfirmingDelete(true)}
                  >
                    <Trash2 className="h-3 w-3" />
                    <span>Delete</span>
                  </Button>
                ) : null}
              </div>
            ) : null}
          </div>
        </div>

        {confirmingDelete && onDeleteTask && !actionsDisabled ? (
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-900">
            <span>
              Delete this checklist task? Its originating requirement ({reqCode})
              will remain unchanged.
            </span>
            <div className="flex items-center gap-2 shrink-0">
              <Button
                type="button"
                size="sm"
                variant="destructive"
                disabled={busy}
                onClick={() => {
                  setConfirmingDelete(false);
                  void onDeleteTask(task.id);
                }}
              >
                Confirm Delete
              </Button>
              <Button
                type="button"
                size="sm"
                variant="ghost"
                disabled={busy}
                onClick={() => setConfirmingDelete(false)}
              >
                Cancel
              </Button>
            </div>
          </div>
        ) : null}

        {isEditing && onEditTask && !actionsDisabled ? (
          <form
            onSubmit={(event) => void handleSaveEdit(event)}
            className="space-y-3 rounded-md border border-border bg-secondary/20 p-3 text-xs"
          >
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="space-y-1 sm:col-span-2">
                <Label htmlFor={`task-title-${task.id}`}>Task Title</Label>
                <Input
                  id={`task-title-${task.id}`}
                  value={draftTitle}
                  maxLength={200}
                  onChange={(event) => setDraftTitle(event.target.value)}
                  className="h-8 text-xs"
                />
              </div>

              <div className="space-y-1 sm:col-span-2">
                <Label htmlFor={`task-desc-${task.id}`}>Description</Label>
                <Textarea
                  id={`task-desc-${task.id}`}
                  value={draftDescription}
                  maxLength={4000}
                  rows={2}
                  onChange={(event) => setDraftDescription(event.target.value)}
                  className="text-xs"
                />
              </div>

              <div className="space-y-1">
                <Label htmlFor={`task-prio-${task.id}`}>Priority</Label>
                <Select
                  id={`task-prio-${task.id}`}
                  value={draftPriority}
                  onChange={(event) =>
                    setDraftPriority(event.target.value as ChecklistTaskPriority)
                  }
                >
                  {CHECKLIST_TASK_PRIORITIES.map((prio) => (
                    <option key={prio} value={prio}>
                      {prio}
                    </option>
                  ))}
                </Select>
              </div>

              <div className="grid gap-2 grid-cols-2">
                <div className="space-y-1">
                  <Label htmlFor={`task-assignee-${task.id}`}>Assignee</Label>
                  <Input
                    id={`task-assignee-${task.id}`}
                    value={draftAssignee}
                    placeholder="Optional"
                    maxLength={120}
                    onChange={(event) => setDraftAssignee(event.target.value)}
                    className="h-8 text-xs"
                  />
                </div>
                <div className="space-y-1">
                  <Label htmlFor={`task-due-${task.id}`}>
                    Due Date (YYYY-MM-DD)
                  </Label>
                  <Input
                    id={`task-due-${task.id}`}
                    value={draftDueDate}
                    placeholder="2026-12-20"
                    maxLength={10}
                    onChange={(event) => setDraftDueDate(event.target.value)}
                    className="h-8 text-xs font-mono"
                  />
                </div>
              </div>
            </div>

            {validationError ? (
              <p className="text-xs text-destructive">{validationError}</p>
            ) : null}

            <div className="flex items-center gap-2">
              <Button type="submit" size="sm" disabled={busy}>
                <Save className="h-3.5 w-3.5" />
                <span>{busy ? "Saving..." : "Save Changes"}</span>
              </Button>
              <Button
                type="button"
                size="sm"
                variant="ghost"
                disabled={busy}
                onClick={() => {
                  setDraftTitle(task.title);
                  setDraftDescription(task.description);
                  setDraftPriority(task.priority);
                  setDraftAssignee(task.assigneeName ?? "");
                  setDraftDueDate(task.dueDate ?? "");
                  setValidationError(null);
                  setIsEditing(false);
                }}
              >
                <X className="h-3.5 w-3.5" />
                <span>Cancel</span>
              </Button>
            </div>
          </form>
        ) : null}
      </CardContent>
    </Card>
  );
}
