"use client";

import { Calendar, CheckSquare, User } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent } from "@/components/ui/card";
import { Select } from "@/components/ui/select";
import {
  CHECKLIST_TASK_STATUSES,
  type ChecklistTask as ChecklistTaskModel,
  type ChecklistTaskPriority,
  type ChecklistTaskStatus,
} from "@/types";

export interface ChecklistTaskProps {
  task: ChecklistTaskModel;
  onStatusChange?: (
    taskId: string,
    nextStatus: ChecklistTaskStatus,
  ) => void | Promise<void>;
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

export function ChecklistTask({ task, onStatusChange }: ChecklistTaskProps) {
  return (
    <Card>
      <CardContent className="p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="space-y-1.5 min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <CheckSquare className="h-4 w-4 text-muted-foreground shrink-0" />
            <span className="font-medium text-sm text-foreground">
              {task.title}
            </span>
            <Badge variant={PRIORITY_VARIANT[task.priority]} className="capitalize">
              {task.priority}
            </Badge>
            <Badge variant="outline" className="font-mono text-[11px]">
              Score {task.importanceScore.toFixed(2)}
            </Badge>
          </div>

          {task.description ? (
            <p className="text-xs text-muted-foreground leading-relaxed">
              {task.description}
            </p>
          ) : null}

          <div className="flex flex-wrap items-center gap-3 text-[11px] text-muted-foreground">
            <span className="font-mono">Req: {task.requirementId}</span>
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

        <div className="w-full sm:w-40 shrink-0">
          <Select
            aria-label={`Status for ${task.title}`}
            value={task.status}
            disabled={!onStatusChange}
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
      </CardContent>
    </Card>
  );
}
