"use client";

import * as React from "react";
import { Check, RotateCcw, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import type {
  DeveloperApprovalStatus,
  DeveloperReviewDecisionStatus,
} from "@/types";

export interface ApprovalActionsProps {
  requirementId: string;
  currentStatus: DeveloperApprovalStatus;
  disabled?: boolean;
  onDecision?: (
    requirementId: string,
    status: DeveloperReviewDecisionStatus,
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
  const isSuperseded = currentStatus === "superseded";
  const effectiveDisabled = disabled || isSuperseded;

  const handleAction = async (status: DeveloperReviewDecisionStatus) => {
    if (effectiveDisabled) return;
    const trimmedNotes = notes.trim() || null;
    await onDecision?.(requirementId, status, trimmedNotes);
  };

  if (isSuperseded) {
    return (
      <p className="text-xs text-muted-foreground">
        This requirement has been superseded by a newer analysis run; approval
        actions are disabled.
      </p>
    );
  }

  return (
    <div className="space-y-2.5">
      <div className="flex flex-wrap items-center gap-2">
        <Button
          type="button"
          size="sm"
          variant={currentStatus === "approved" ? "default" : "outline"}
          disabled={effectiveDisabled}
          onClick={() => void handleAction("approved")}
        >
          <Check className="h-3.5 w-3.5" />
          <span>Approve</span>
        </Button>

        <Button
          type="button"
          size="sm"
          variant={currentStatus === "needs_revision" ? "secondary" : "outline"}
          disabled={effectiveDisabled}
          onClick={() => void handleAction("needs_revision")}
        >
          <RotateCcw className="h-3.5 w-3.5" />
          <span>Needs Revision</span>
        </Button>

        <Button
          type="button"
          size="sm"
          variant={currentStatus === "rejected" ? "destructive" : "outline"}
          disabled={effectiveDisabled}
          onClick={() => void handleAction("rejected")}
        >
          <X className="h-3.5 w-3.5" />
          <span>Reject</span>
        </Button>

        <Button
          type="button"
          size="sm"
          variant="ghost"
          disabled={effectiveDisabled}
          onClick={() => setShowNotes((prev) => !prev)}
        >
          {showNotes ? "Hide Note" : "Add Review Note"}
        </Button>
      </div>

      {showNotes ? (
        <Textarea
          value={notes}
          onChange={(event) => setNotes(event.target.value)}
          placeholder="Optional developer review notes or acceptance criteria..."
          className="min-h-16 text-xs"
          disabled={effectiveDisabled}
        />
      ) : null}
    </div>
  );
}
