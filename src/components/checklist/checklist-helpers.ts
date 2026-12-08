import type {
  ChecklistTask,
  ChecklistTaskPriority,
  ChecklistTaskStatus,
  DeveloperApprovalStatus,
  Requirement,
} from "@/types";

export interface ChecklistSummary {
  total: number;
  todoCount: number;
  inProgressCount: number;
  blockedCount: number;
  doneCount: number;
  completionPercent: number;
  generatedCount: number;
  manualCount: number;
  staleOriginCount: number;
}

export interface TaskEditValidationResult {
  ok: true;
  title: string;
  description: string;
  priority: ChecklistTaskPriority;
  assigneeName: string | null;
  dueDate: string | null;
  hasChanges: boolean;
}

export function buildChecklistSummary(
  tasks: readonly ChecklistTask[],
  requirementsById?: ReadonlyMap<string, Pick<Requirement, "approvalStatus">>,
): ChecklistSummary {
  let todoCount = 0;
  let inProgressCount = 0;
  let blockedCount = 0;
  let doneCount = 0;
  let generatedCount = 0;
  let manualCount = 0;
  let staleOriginCount = 0;

  for (const task of tasks) {
    switch (task.status) {
      case "todo":
        todoCount += 1;
        break;
      case "in_progress":
        inProgressCount += 1;
        break;
      case "blocked":
        blockedCount += 1;
        break;
      case "done":
        doneCount += 1;
        break;
    }

    if (task.creationMode === "generated") {
      generatedCount += 1;
    } else {
      manualCount += 1;
    }

    const originStatus =
      requirementsById?.get(task.requirementId)?.approvalStatus ??
      task.requirementApprovalStatus;
    if (originStatus && originStatus !== "approved") {
      staleOriginCount += 1;
    }
  }

  const total = tasks.length;
  const completionPercent =
    total === 0 ? 0 : Math.round((doneCount / total) * 100);

  return {
    total,
    todoCount,
    inProgressCount,
    blockedCount,
    doneCount,
    completionPercent,
    generatedCount,
    manualCount,
    staleOriginCount,
  };
}

export function filterChecklistTasks(
  tasks: readonly ChecklistTask[],
  statusFilter: "all" | ChecklistTaskStatus,
): ChecklistTask[] {
  if (statusFilter === "all") {
    return [...tasks];
  }
  return tasks.filter((task) => task.status === statusFilter);
}

export function upsertChecklistTask(
  existing: readonly ChecklistTask[],
  updated: ChecklistTask,
): ChecklistTask[] {
  const index = existing.findIndex((item) => item.id === updated.id);
  if (index === -1) {
    return [updated, ...existing];
  }
  return existing.map((item) => (item.id === updated.id ? updated : item));
}

export function removeChecklistTask(
  existing: readonly ChecklistTask[],
  taskId: string,
): ChecklistTask[] {
  return existing.filter((item) => item.id !== taskId);
}

export function resolveEligibleTaskRequirements(
  requirements: readonly Requirement[],
): Requirement[] {
  return requirements.filter((req) => req.approvalStatus === "approved");
}

export function getOriginatingRequirementWarning(
  status: DeveloperApprovalStatus | undefined,
): string | null {
  if (!status || status === "approved") {
    return null;
  }

  switch (status) {
    case "rejected":
      return "Originating requirement was rejected. Review or delete this task if no longer needed.";
    case "superseded":
      return "Originating requirement was superseded during re-analysis. Verify against current approved scope.";
    case "pending":
      return "Originating requirement was reset to pending review after an edit and awaits re-approval.";
    case "needs_revision":
      return "Originating requirement currently needs revision before re-approval.";
  }
}

export function isValidIsoCalendarDateString(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    return false;
  }
  const [yText, mText, dText] = value.split("-");
  const y = Number(yText);
  const m = Number(mText);
  const d = Number(dText);
  if (!y || m < 1 || m > 12 || d < 1 || d > 31) return false;
  const date = new Date(Date.UTC(y, m - 1, d));
  return (
    date.getUTCFullYear() === y &&
    date.getUTCMonth() === m - 1 &&
    date.getUTCDate() === d
  );
}

export function validateChecklistTaskEditDraft(input: {
  title: string;
  description: string;
  priority: ChecklistTaskPriority;
  assigneeName: string;
  dueDate: string;
  current: Pick<
    ChecklistTask,
    "title" | "description" | "priority" | "assigneeName" | "dueDate"
  >;
}): TaskEditValidationResult | { ok: false; message: string } {
  const trimmedTitle = input.title.trim();
  const trimmedDescription = input.description.trim();
  const normalizedAssignee = input.assigneeName.trim() || null;
  const normalizedDueDate = input.dueDate.trim() || null;

  if (!trimmedTitle) {
    return { ok: false, message: "Task title cannot be empty." };
  }
  if (trimmedTitle.length > 200) {
    return { ok: false, message: "Task title must be 200 characters or fewer." };
  }
  if (trimmedDescription.length > 4000) {
    return {
      ok: false,
      message: "Task description must be 4000 characters or fewer.",
    };
  }
  if (normalizedAssignee && normalizedAssignee.length > 120) {
    return {
      ok: false,
      message: "Assignee name must be 120 characters or fewer.",
    };
  }
  if (normalizedDueDate && !isValidIsoCalendarDateString(normalizedDueDate)) {
    return {
      ok: false,
      message: "Due date must be a valid calendar date formatted as YYYY-MM-DD.",
    };
  }

  const hasChanges =
    trimmedTitle !== input.current.title.trim() ||
    trimmedDescription !== (input.current.description ?? "").trim() ||
    input.priority !== input.current.priority ||
    normalizedAssignee !== (input.current.assigneeName?.trim() || null) ||
    normalizedDueDate !== (input.current.dueDate ?? null);

  return {
    ok: true,
    title: trimmedTitle,
    description: trimmedDescription,
    priority: input.priority,
    assigneeName: normalizedAssignee,
    dueDate: normalizedDueDate,
    hasChanges,
  };
}
