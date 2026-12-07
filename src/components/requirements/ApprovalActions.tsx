"use client";

import * as React from "react";
import { Check, Loader2, RotateCcw, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { cn } from "@/lib/utils";
import type { DeveloperApprovalStatus } from "@/types";

export interface ApprovalActionsProps {
  requirementId: string;
  currentStatus: DeveloperApprovalStatus;
  disabled?: boolean;
  onDecision?: (
    requirementId: string,
    status: Exclude<DeveloperApprovalStatus, "pending">,
    notes: string | null,
  ) => void | Promise<void>;
}

export function ApprovalActions({
  requirementId,
  currentStatus,
  disabled = false,
  onDecision,
}: ApprovalActionsProps) {
  const [showNotes, setShowNotes] = React.useState(false);
  const [notes, setNotes] = React.useState("");

  const handleAction = async (
    status: Exclude<DeveloperApprovalStatus, "pending">,
  ) => {
    const trimmedNotes = notes.trim() || null;
    await onDecision?.(requirementId, status, trimmedNotes);
  };

  return (
    <div className="space-y-2.5">
      <div className="flex flex-wrap items-center gap-2">
        <Button
          type="button"
          size="sm"
          variant={currentStatus === "approved" ? "default" : "outline"}
          aria-pressed={currentStatus === "approved"}
          disabled={disabled}
          className={cn(
            currentStatus === "approved" &&
              "bg-emerald-600 hover:bg-emerald-700 text-white",
          )}
          onClick={() => void handleAction("approved")}
        >
          {disabled ? (
            <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
          ) : (
            <Check className="h-3.5 w-3.5" aria-hidden="true" />
          )}
          <span>Approve</span>
        </Button>

        <Button
          type="button"
          size="sm"
          variant="outline"
          aria-pressed={currentStatus === "needs_revision"}
          disabled={disabled}
          className={cn(
            currentStatus === "needs_revision" &&
              "border-amber-300 bg-amber-50 text-amber-800 hover:bg-amber-100",
          )}
          onClick={() => void handleAction("needs_revision")}
        >
          <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
          <span>Needs Revision</span>
        </Button>

        <Button
          type="button"
          size="sm"
          variant={currentStatus === "rejected" ? "destructive" : "outline"}
          aria-pressed={currentStatus === "rejected"}
          disabled={disabled}
          onClick={() => void handleAction("rejected")}
        >
          <X className="h-3.5 w-3.5" aria-hidden="true" />
          <span>Reject</span>
        </Button>

        <Button
          type="button"
          size="sm"
          variant="ghost"
          aria-expanded={showNotes}
          disabled={disabled}
          onClick={() => setShowNotes((prev) => !prev)}
        >
          {showNotes ? "Hide Note" : "Add Review Note"}
        </Button>
      </div>

      {showNotes ? (
        <Textarea
          aria-label="Developer review notes"
          value={notes}
          onChange={(event) => setNotes(event.target.value)}
          placeholder="Optional developer review notes or acceptance criteria..."
          className="min-h-16 text-xs"
          disabled={disabled}
        />
      ) : null}
    </div>
  );
}
