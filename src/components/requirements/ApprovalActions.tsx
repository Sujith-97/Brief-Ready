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
  existingNotes?: string | null;
  disabled?: boolean;
  busyAction?: DeveloperReviewDecisionStatus | "edit_details" | null;
  onDecision?: (
    requirementId: string,
    status: DeveloperReviewDecisionStatus,
    notes: string | null,
    clearNotes?: boolean,
  ) => void | Promise<void>;
}

export function ApprovalActions({
  requirementId,
  currentStatus,
  existingNotes = null,
  disabled = false,
  busyAction = null,
  onDecision,
}: ApprovalActionsProps) {
  const [showNotes, setShowNotes] = React.useState(false);
  const [notes, setNotes] = React.useState(existingNotes ?? "");
  const [clearSavedNote, setClearSavedNote] = React.useState(false);
  const inFlightRef = React.useRef(false);

  React.useEffect(() => {
    if (!showNotes) {
      setNotes(existingNotes ?? "");
      setClearSavedNote(false);
    }
  }, [existingNotes, showNotes]);

  const isSuperseded = currentStatus === "superseded";
  const effectiveDisabled = disabled || Boolean(busyAction) || isSuperseded;

  const handleAction = async (status: DeveloperReviewDecisionStatus) => {
    if (effectiveDisabled || inFlightRef.current) return;
    inFlightRef.current = true;
    try {
      const trimmedNotes = notes.trim() || null;
      const shouldClear =
        clearSavedNote && trimmedNotes === null && Boolean(existingNotes);
      await onDecision?.(
        requirementId,
        status,
        shouldClear ? null : trimmedNotes,
        shouldClear,
      );
      setShowNotes(false);
      setClearSavedNote(false);
    } finally {
      inFlightRef.current = false;
    }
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
    <div className="w-full space-y-2.5">
      <div className="flex flex-wrap items-center gap-2">
        <Button
          type="button"
          size="sm"
          variant={currentStatus === "approved" ? "default" : "outline"}
          disabled={effectiveDisabled}
          onClick={() => void handleAction("approved")}
        >
          <Check className="h-3.5 w-3.5" />
          <span>{busyAction === "approved" ? "Approving..." : "Approve"}</span>
        </Button>

        <Button
          type="button"
          size="sm"
          variant={currentStatus === "needs_revision" ? "secondary" : "outline"}
          disabled={effectiveDisabled}
          onClick={() => void handleAction("needs_revision")}
        >
          <RotateCcw className="h-3.5 w-3.5" />
          <span>
            {busyAction === "needs_revision"
              ? "Saving..."
              : "Request Revision"}
          </span>
        </Button>

        <Button
          type="button"
          size="sm"
          variant={currentStatus === "rejected" ? "destructive" : "outline"}
          disabled={effectiveDisabled}
          onClick={() => void handleAction("rejected")}
        >
          <X className="h-3.5 w-3.5" />
          <span>{busyAction === "rejected" ? "Rejecting..." : "Reject"}</span>
        </Button>

        <Button
          type="button"
          size="sm"
          variant="ghost"
          disabled={effectiveDisabled}
          onClick={() => {
            if (!showNotes) {
              setNotes(existingNotes ?? "");
              setClearSavedNote(false);
            }
            setShowNotes((prev) => !prev);
          }}
        >
          {showNotes
            ? "Hide Note"
            : existingNotes
              ? "Edit Review Note"
              : "Add Review Note"}
        </Button>
      </div>

      {showNotes ? (
        <div className="space-y-2 rounded-md border border-border bg-muted/30 p-2.5">
          <Textarea
            value={notes}
            onChange={(event) => {
              const nextValue = event.target.value;
              setNotes(nextValue);
              if (nextValue.trim()) {
                setClearSavedNote(false);
              }
            }}
            placeholder="Optional developer review notes or acceptance criteria..."
            className="min-h-16 bg-background text-xs"
            maxLength={2000}
            disabled={effectiveDisabled}
          />
          <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-muted-foreground">
            <span>
              Notes are saved when you click Approve, Request Revision, or Reject.
            </span>
            {existingNotes ? (
              <Button
                type="button"
                size="sm"
                variant="ghost"
                className="h-7 px-2 text-xs"
                disabled={effectiveDisabled}
                onClick={() => {
                  setNotes("");
                  setClearSavedNote(true);
                }}
              >
                {clearSavedNote ? "Will clear saved note" : "Clear saved note"}
              </Button>
            ) : null}
          </div>
        </div>
      ) : null}
    </div>
  );
}
