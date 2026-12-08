"use client";

import * as React from "react";
import { Eye, EyeOff, Pencil, Save, X } from "lucide-react";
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
import type { DeveloperReviewDecisionStatus, Requirement } from "@/types";
import { ApprovalActions } from "./ApprovalActions";
import { RequirementEvidence } from "./RequirementEvidence";
import { RequirementStatusBadge } from "./RequirementStatusBadge";
import { validateRequirementEditDraft } from "./review-helpers";

export interface RequirementCardProps {
  requirement: Requirement;
  onApprovalDecision?: (
    requirementId: string,
    status: DeveloperReviewDecisionStatus,
    notes: string | null,
    clearNotes?: boolean,
  ) => void | Promise<void>;
  onEditDetails?: (
    requirementId: string,
    updates: { title: string; description: string },
  ) => Promise<void>;
  actionsDisabled?: boolean;
  busyAction?: DeveloperReviewDecisionStatus | "edit_details" | null;
  defaultInspectOpen?: boolean;
}

export function RequirementCard({
  requirement,
  onApprovalDecision,
  onEditDetails,
  actionsDisabled = false,
  busyAction = null,
  defaultInspectOpen = false,
}: RequirementCardProps) {
  const { importance } = requirement;
  const isSuperseded = requirement.approvalStatus === "superseded";
  const isApproved = requirement.approvalStatus === "approved";

  const [inspectOpen, setInspectOpen] = React.useState(defaultInspectOpen);
  const [editing, setEditing] = React.useState(false);
  const [draftTitle, setDraftTitle] = React.useState(requirement.title);
  const [draftDescription, setDraftDescription] = React.useState(
    requirement.description,
  );
  const [editError, setEditError] = React.useState<string | null>(null);
  const editInFlightRef = React.useRef(false);

  React.useEffect(() => {
    if (!editing) {
      setDraftTitle(requirement.title);
      setDraftDescription(requirement.description);
    }
  }, [editing, requirement.description, requirement.title]);

  const handleStartEdit = () => {
    if (actionsDisabled || isSuperseded || Boolean(busyAction)) return;
    setDraftTitle(requirement.title);
    setDraftDescription(requirement.description);
    setEditError(null);
    setEditing(true);
  };

  const handleCancelEdit = () => {
    if (busyAction === "edit_details" || editInFlightRef.current) return;
    setEditing(false);
    setEditError(null);
    setDraftTitle(requirement.title);
    setDraftDescription(requirement.description);
  };

  const handleSaveEdit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (
      !onEditDetails ||
      actionsDisabled ||
      isSuperseded ||
      editInFlightRef.current
    ) {
      return;
    }

    const validation = validateRequirementEditDraft(requirement, {
      title: draftTitle,
      description: draftDescription,
    });

    if (!validation.ok) {
      setEditError(validation.message);
      return;
    }

    if (!validation.hasChanges) {
      setEditing(false);
      setEditError(null);
      return;
    }

    setEditError(null);
    editInFlightRef.current = true;
    try {
      await onEditDetails(requirement.id, {
        title: validation.title,
        description: validation.description,
      });
      setEditing(false);
    } catch (error) {
      setEditError(
        error instanceof Error
          ? error.message
          : "Unable to save requirement changes.",
      );
    } finally {
      editInFlightRef.current = false;
    }
  };

  const cardDisabled = actionsDisabled || Boolean(busyAction) || isSuperseded;

  return (
    <Card
      className={
        isSuperseded
          ? "opacity-80 border-dashed"
          : isApproved
            ? "border-emerald-300/80"
            : undefined
      }
    >
      <CardHeader className="space-y-3">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2">
            <span className="rounded bg-secondary px-2 py-0.5 font-mono text-xs font-semibold text-foreground">
              {requirement.code}
            </span>
            <Badge variant="outline" className="capitalize">
              {requirement.category.replace("_", " ")}
            </Badge>
            <Badge variant="secondary" className="font-mono">
              Score: {importance.weightedScore.toFixed(2)} / 100 (
              {importance.priorityBand})
            </Badge>
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            <Button
              type="button"
              size="sm"
              variant="ghost"
              aria-expanded={inspectOpen}
              onClick={() => setInspectOpen((prev) => !prev)}
            >
              {inspectOpen ? (
                <EyeOff className="h-3.5 w-3.5" />
              ) : (
                <Eye className="h-3.5 w-3.5" />
              )}
              <span>{inspectOpen ? "Hide Details" : "Inspect"}</span>
            </Button>

            {onEditDetails && !isSuperseded && !editing ? (
              <Button
                type="button"
                size="sm"
                variant="outline"
                disabled={cardDisabled}
                onClick={handleStartEdit}
              >
                <Pencil className="h-3.5 w-3.5" />
                <span>Edit</span>
              </Button>
            ) : null}
          </div>
        </div>

        {editing ? (
          <form
            onSubmit={(event) => void handleSaveEdit(event)}
            className="space-y-3 rounded-md border border-border bg-muted/30 p-3"
          >
            {isApproved ? (
              <p className="rounded border border-amber-200 bg-amber-50 px-2.5 py-1.5 text-xs text-amber-900">
                Editing title or description on a developer-approved requirement
                automatically resets its status to Pending Developer Review for
                re-approval. Existing source evidence stays preserved.
              </p>
            ) : null}

            <div className="space-y-1.5">
              <Label htmlFor={`req-title-${requirement.id}`}>
                Requirement Title
              </Label>
              <Input
                id={`req-title-${requirement.id}`}
                value={draftTitle}
                maxLength={200}
                disabled={busyAction === "edit_details"}
                onChange={(event) => setDraftTitle(event.target.value)}
              />
            </div>

            <div className="space-y-1.5">
              <Label htmlFor={`req-description-${requirement.id}`}>
                Requirement Description
              </Label>
              <Textarea
                id={`req-description-${requirement.id}`}
                value={draftDescription}
                maxLength={4000}
                disabled={busyAction === "edit_details"}
                onChange={(event) => setDraftDescription(event.target.value)}
                className="min-h-24 bg-background text-sm"
              />
            </div>

            {editError ? (
              <p
                role="status"
                className="rounded-md border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-800"
              >
                {editError}
              </p>
            ) : null}

            <div className="flex flex-wrap items-center justify-end gap-2">
              <Button
                type="button"
                size="sm"
                variant="ghost"
                disabled={busyAction === "edit_details"}
                onClick={handleCancelEdit}
              >
                <X className="h-3.5 w-3.5" />
                <span>Cancel</span>
              </Button>
              <Button
                type="submit"
                size="sm"
                disabled={busyAction === "edit_details"}
              >
                <Save className="h-3.5 w-3.5" />
                <span>
                  {busyAction === "edit_details" ? "Saving..." : "Save Edits"}
                </span>
              </Button>
            </div>
          </form>
        ) : (
          <div className="space-y-1">
            <CardTitle>{requirement.title}</CardTitle>
            <CardDescription className="whitespace-pre-wrap text-slate-600">
              {requirement.description}
            </CardDescription>
          </div>
        )}

        <RequirementStatusBadge
          classification={requirement.classification}
          approvalStatus={requirement.approvalStatus}
        />
      </CardHeader>

      <CardContent className="space-y-4">
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 rounded-md border border-border bg-secondary/30 p-3 text-xs">
          <div>
            <p className="text-muted-foreground">Scope (40%)</p>
            <p className="font-mono font-semibold">
              {importance.factors.scopeImpact}/100
            </p>
          </div>
          <div>
            <p className="text-muted-foreground">Time/Cost (25%)</p>
            <p className="font-mono font-semibold">
              {importance.factors.timeCostImpact}/100
            </p>
          </div>
          <div>
            <p className="text-muted-foreground">Dependency (25%)</p>
            <p className="font-mono font-semibold">
              {importance.factors.dependencyImpact}/100
            </p>
          </div>
          <div>
            <p className="text-muted-foreground">Urgency (10%)</p>
            <p className="font-mono font-semibold">
              {importance.factors.urgency}/100
            </p>
          </div>
        </div>

        <div className="rounded-md border border-border bg-secondary/20 px-3 py-2 text-xs space-y-1">
          <p className="font-semibold text-foreground">Importance Rationale</p>
          <p className="text-muted-foreground leading-relaxed">
            {importance.rationale?.trim() ||
              `Weighted importance score ${importance.weightedScore.toFixed(2)}/100 (${importance.priorityBand}) calculated deterministically from factor inputs.`}
          </p>
        </div>

        {requirement.ambiguityNotes ? (
          <div className="rounded-md border border-amber-200/80 bg-amber-50/70 px-3 py-2 text-xs space-y-1">
            <p className="font-semibold text-amber-950">AI Ambiguity Note</p>
            <p className="text-amber-900 leading-relaxed">
              {requirement.ambiguityNotes}
            </p>
          </div>
        ) : null}

        {inspectOpen ? (
          <div className="rounded-md border border-border bg-muted/30 p-3 text-xs space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="font-semibold text-foreground">
                Inspection &amp; Scope Details
              </span>
              <span className="font-mono text-[11px] text-muted-foreground">
                {requirement.id}
              </span>
            </div>

            <p className="text-muted-foreground">
              {isApproved
                ? "Scope inclusion: Included in approved project scope and eligible for brief generation and checklist creation."
                : requirement.approvalStatus === "rejected"
                  ? "Scope inclusion: Rejected and excluded from approved project scope and readiness denominator."
                  : isSuperseded
                    ? "Scope inclusion: Superseded historical record excluded from active approval scope and readiness."
                    : "Scope inclusion: Outside approved project scope until explicitly approved by the developer."}
            </p>

            {importance.factorRationales ? (
              <dl className="grid grid-cols-1 sm:grid-cols-2 gap-2 pt-1">
                {importance.factorRationales.scopeImpact ? (
                  <div>
                    <dt className="font-medium text-foreground">Scope Rationale</dt>
                    <dd className="text-muted-foreground">
                      {importance.factorRationales.scopeImpact}
                    </dd>
                  </div>
                ) : null}
                {importance.factorRationales.timeCostImpact ? (
                  <div>
                    <dt className="font-medium text-foreground">
                      Time/Cost Rationale
                    </dt>
                    <dd className="text-muted-foreground">
                      {importance.factorRationales.timeCostImpact}
                    </dd>
                  </div>
                ) : null}
                {importance.factorRationales.dependencyImpact ? (
                  <div>
                    <dt className="font-medium text-foreground">
                      Dependency Rationale
                    </dt>
                    <dd className="text-muted-foreground">
                      {importance.factorRationales.dependencyImpact}
                    </dd>
                  </div>
                ) : null}
                {importance.factorRationales.urgency ? (
                  <div>
                    <dt className="font-medium text-foreground">Urgency Rationale</dt>
                    <dd className="text-muted-foreground">
                      {importance.factorRationales.urgency}
                    </dd>
                  </div>
                ) : null}
              </dl>
            ) : null}

            <div className="flex flex-wrap gap-x-4 gap-y-1 text-[11px] text-muted-foreground pt-1">
              <span>Updated: {requirement.updatedAt}</span>
              {requirement.approvedAt ? (
                <span>Approved at: {requirement.approvedAt}</span>
              ) : null}
              {requirement.supersededAt ? (
                <span>Superseded at: {requirement.supersededAt}</span>
              ) : null}
              {requirement.analysisRunId ? (
                <span className="font-mono">
                  Run: {requirement.analysisRunId}
                </span>
              ) : null}
            </div>
          </div>
        ) : null}

        <RequirementEvidence
          evidence={requirement.evidence}
          defaultExpanded={defaultInspectOpen}
        />

        {requirement.reviewerNotes ? (
          <div className="rounded-md border border-border bg-secondary/40 px-3 py-2 text-xs">
            <span className="font-semibold">Reviewer note: </span>
            <span className="text-muted-foreground">
              {requirement.reviewerNotes}
            </span>
          </div>
        ) : null}
      </CardContent>

      <CardFooter className="border-t border-border pt-4">
        <ApprovalActions
          requirementId={requirement.id}
          currentStatus={requirement.approvalStatus}
          existingNotes={requirement.reviewerNotes}
          disabled={actionsDisabled || editing}
          busyAction={busyAction}
          onDecision={onApprovalDecision}
        />
      </CardFooter>
    </Card>
  );
}
