"use client";

import * as React from "react";
import {
  AlertTriangle,
  CheckCircle2,
  Edit3,
  MessageCircle,
  Send,
  UserCheck,
  XCircle,
} from "lucide-react";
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
import type {
  ClarificationQuestion,
  ClarificationReviewStatus,
  ClarificationStatus,
  MissingInformation,
  Requirement,
} from "@/types";
import {
  canEditOrSendClarificationQuestion,
  canRecordClarificationResponse,
  resolveEligibleEvidenceTargetRequirements,
  toggleEvidenceTargetSelection,
  validateClarificationQuestionEditDraft,
} from "./clarification-helpers";

export interface UpdateQuestionActionPayload {
  questionId: string;
  question?: string;
  context?: string;
  recipientRole?: string | null;
  associatedRequirementIds?: string[];
  status?: "draft" | "sent";
}

export interface ReviewResponseActionOptions {
  reviewNotes?: string | null;
  evidenceTargetRequirementIds?: string[];
}

export interface ClarificationCardProps {
  clarification: ClarificationQuestion;
  missingDecision?: MissingInformation | null;
  requirements?: readonly Requirement[];
  actionsDisabled?: boolean;
  busy?: boolean;
  onUpdateQuestion?: (
    input: UpdateQuestionActionPayload,
  ) => void | Promise<void>;
  onSubmitResponse?: (
    questionId: string,
    responseText: string,
    responderName?: string | null,
  ) => void | Promise<void>;
  onReviewResponse?: (
    responseId: string,
    reviewStatus: Exclude<ClarificationReviewStatus, "pending_review">,
    options?: ReviewResponseActionOptions,
  ) => void | Promise<void>;
}

const QUESTION_STATUS_VARIANT: Record<
  ClarificationStatus,
  "secondary" | "info" | "warning" | "success" | "destructive"
> = {
  draft: "secondary",
  sent: "info",
  answered_pending_review: "warning",
  accepted: "success",
  rejected: "destructive",
};

const RESPONSE_STATUS_VARIANT: Record<
  ClarificationReviewStatus,
  "warning" | "success" | "destructive" | "info"
> = {
  pending_review: "warning",
  approved: "success",
  rejected: "destructive",
  needs_followup: "info",
};

export function ClarificationCard({
  clarification,
  missingDecision = null,
  requirements = [],
  actionsDisabled = false,
  busy = false,
  onUpdateQuestion,
  onSubmitResponse,
  onReviewResponse,
}: ClarificationCardProps) {
  const [draftResponderName, setDraftResponderName] = React.useState("");
  const [draftResponse, setDraftResponse] = React.useState("");
  const [isComposing, setIsComposing] = React.useState(false);

  const [isEditing, setIsEditing] = React.useState(false);
  const [editQuestionText, setEditQuestionText] = React.useState(
    clarification.question,
  );
  const [editContextText, setEditContextText] = React.useState(
    clarification.context,
  );
  const [editRecipientRole, setEditRecipientRole] = React.useState(
    clarification.recipientRole ?? "",
  );
  const [editAssociations, setEditAssociations] = React.useState<string[]>(
    clarification.associatedRequirementIds ?? [],
  );
  const [editValidationError, setEditValidationError] = React.useState<
    string | null
  >(null);

  const [reviewNotesByResponse, setReviewNotesByResponse] = React.useState<
    Record<string, string>
  >({});
  const [selectedTargetsByResponse, setSelectedTargetsByResponse] =
    React.useState<Record<string, string[]>>({});

  React.useEffect(() => {
    setEditQuestionText(clarification.question);
    setEditContextText(clarification.context);
    setEditRecipientRole(clarification.recipientRole ?? "");
    setEditAssociations(clarification.associatedRequirementIds ?? []);
    setEditValidationError(null);
  }, [
    clarification.associatedRequirementIds,
    clarification.context,
    clarification.question,
    clarification.recipientRole,
  ]);

  const requirementMap = React.useMemo(() => {
    const map = new Map<string, Requirement>();
    for (const req of requirements) {
      map.set(req.id, req);
    }
    return map;
  }, [requirements]);

  const eligibleEvidenceTargets = React.useMemo(
    () => resolveEligibleEvidenceTargetRequirements(requirements),
    [requirements],
  );

  const canEditOrSend =
    !actionsDisabled &&
    canEditOrSendClarificationQuestion(clarification.status);
  const canRecord =
    !actionsDisabled &&
    canRecordClarificationResponse(clarification.status) &&
    Boolean(onSubmitResponse);

  const handleSubmitResponse = async (event: React.FormEvent) => {
    event.preventDefault();
    const text = draftResponse.trim();
    if (!text || busy || actionsDisabled) return;
    await onSubmitResponse?.(
      clarification.id,
      text,
      draftResponderName.trim() || null,
    );
    setDraftResponse("");
    setDraftResponderName("");
    setIsComposing(false);
  };

  const handleSaveEdit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!onUpdateQuestion || busy || actionsDisabled) return;

    const checked = validateClarificationQuestionEditDraft({
      question: editQuestionText,
      context: editContextText,
      recipientRole: editRecipientRole,
      associatedRequirementIds: editAssociations,
      current: clarification,
    });

    if (!checked.ok) {
      setEditValidationError(checked.message);
      return;
    }

    if (!checked.hasChanges) {
      setIsEditing(false);
      setEditValidationError(null);
      return;
    }

    setEditValidationError(null);
    await onUpdateQuestion({
      questionId: clarification.id,
      question: checked.question,
      context: checked.context,
      recipientRole: checked.recipientRole,
      associatedRequirementIds: checked.associatedRequirementIds,
    });
    setIsEditing(false);
  };

  return (
    <Card>
      <CardHeader className="space-y-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2">
            <MessageCircle className="h-4 w-4 text-blue-600" />
            <Badge
              variant={QUESTION_STATUS_VARIANT[clarification.status]}
              className="capitalize"
            >
              {clarification.status.replaceAll("_", " ")}
            </Badge>
            {clarification.recipientRole ? (
              <Badge variant="outline">{clarification.recipientRole}</Badge>
            ) : null}
          </div>

          {canEditOrSend && onUpdateQuestion && !isEditing ? (
            <div className="flex flex-wrap items-center gap-2">
              <Button
                type="button"
                size="sm"
                variant="outline"
                disabled={busy}
                onClick={() => {
                  setEditValidationError(null);
                  setIsEditing(true);
                }}
              >
                <Edit3 className="h-3.5 w-3.5" />
                <span>Edit Question</span>
              </Button>
              {clarification.status === "draft" ? (
                <Button
                  type="button"
                  size="sm"
                  variant="secondary"
                  disabled={busy}
                  onClick={() =>
                    void onUpdateQuestion({
                      questionId: clarification.id,
                      status: "sent",
                    })
                  }
                >
                  <Send className="h-3.5 w-3.5" />
                  <span>Mark Sent Externally</span>
                </Button>
              ) : null}
            </div>
          ) : null}
        </div>

        {missingDecision ? (
          <div className="rounded-md border border-amber-200 bg-amber-50/70 px-3 py-2 text-xs text-amber-950 space-y-1">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="inline-flex items-center gap-1.5 font-medium">
                <AlertTriangle className="h-3.5 w-3.5 text-amber-600" />
                Missing Decision: {missingDecision.title}
              </span>
              <Badge variant="outline" className="text-[10px] capitalize">
                {missingDecision.status.replaceAll("_", " ")}
              </Badge>
            </div>
            <p className="text-amber-900/90 leading-relaxed">
              {missingDecision.impactSummary}
            </p>
          </div>
        ) : null}

        {isEditing ? (
          <form
            onSubmit={(event) => void handleSaveEdit(event)}
            className="space-y-3 rounded-md border border-border bg-secondary/20 p-3"
          >
            <div className="space-y-1">
              <Label htmlFor={`question-edit-${clarification.id}`}>
                Clarification Question
              </Label>
              <Textarea
                id={`question-edit-${clarification.id}`}
                value={editQuestionText}
                onChange={(event) => setEditQuestionText(event.target.value)}
                rows={2}
                maxLength={1000}
                className="text-xs"
              />
            </div>

            <div className="grid gap-3 sm:grid-cols-2">
              <div className="space-y-1">
                <Label htmlFor={`role-edit-${clarification.id}`}>
                  Target Stakeholder Role
                </Label>
                <Input
                  id={`role-edit-${clarification.id}`}
                  value={editRecipientRole}
                  onChange={(event) => setEditRecipientRole(event.target.value)}
                  placeholder="e.g. Client / Product Owner"
                  maxLength={120}
                  className="text-xs h-8"
                />
              </div>
              <div className="space-y-1">
                <Label htmlFor={`context-edit-${clarification.id}`}>
                  Context / Why Needed
                </Label>
                <Textarea
                  id={`context-edit-${clarification.id}`}
                  value={editContextText}
                  onChange={(event) => setEditContextText(event.target.value)}
                  rows={2}
                  maxLength={2000}
                  className="text-xs"
                />
              </div>
            </div>

            {eligibleEvidenceTargets.length > 0 ? (
              <div className="space-y-1.5">
                <Label className="text-xs">
                  Related Active Requirements (context only)
                </Label>
                <div className="max-h-32 overflow-y-auto rounded-md border border-border bg-background p-2 space-y-1">
                  {eligibleEvidenceTargets.map((req) => (
                    <label
                      key={req.id}
                      className="flex items-center gap-2 text-xs cursor-pointer"
                    >
                      <input
                        type="checkbox"
                        checked={editAssociations.includes(req.id)}
                        onChange={() =>
                          setEditAssociations((prev) =>
                            toggleEvidenceTargetSelection(prev, req.id),
                          )
                        }
                      />
                      <span className="font-mono text-[11px] font-medium">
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

            {editValidationError ? (
              <p className="text-xs text-destructive">{editValidationError}</p>
            ) : null}

            <div className="flex flex-wrap items-center gap-2">
              <Button type="submit" size="sm" disabled={busy}>
                Save Question
              </Button>
              <Button
                type="button"
                size="sm"
                variant="ghost"
                disabled={busy}
                onClick={() => {
                  setEditQuestionText(clarification.question);
                  setEditContextText(clarification.context);
                  setEditRecipientRole(clarification.recipientRole ?? "");
                  setEditAssociations(
                    clarification.associatedRequirementIds ?? [],
                  );
                  setEditValidationError(null);
                  setIsEditing(false);
                }}
              >
                Cancel
              </Button>
            </div>
          </form>
        ) : (
          <>
            <CardTitle>{clarification.question}</CardTitle>
            {clarification.context ? (
              <CardDescription>{clarification.context}</CardDescription>
            ) : null}
          </>
        )}

        {(clarification.associatedRequirementIds?.length ?? 0) > 0 ? (
          <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
            <span className="text-[11px] text-muted-foreground">
              Referenced requirements:
            </span>
            {(clarification.associatedRequirementIds ?? []).map((reqId) => {
              const req = requirementMap.get(reqId);
              return (
                <Badge
                  key={reqId}
                  variant="outline"
                  className="text-[11px] font-mono"
                >
                  {req ? `${req.code} (${req.approvalStatus})` : reqId.slice(0, 8)}
                </Badge>
              );
            })}
          </div>
        ) : null}
      </CardHeader>

      <CardContent className="space-y-3">
        {clarification.responses.length === 0 ? (
          <p className="text-xs text-muted-foreground">
            No client response recorded yet.
          </p>
        ) : (
          <ul className="space-y-3">
            {clarification.responses.map((response) => {
              const selectedTargets =
                selectedTargetsByResponse[response.id] ?? [];
              const reviewNotes = reviewNotesByResponse[response.id] ?? "";

              return (
                <li
                  key={response.id}
                  className="rounded-md border border-border bg-secondary/30 p-3 space-y-2.5 text-xs"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="font-medium text-foreground">
                      {response.responderName ?? "Client response"}
                    </span>
                    <Badge
                      variant={RESPONSE_STATUS_VARIANT[response.reviewStatus]}
                      className="capitalize"
                    >
                      {response.reviewStatus.replaceAll("_", " ")}
                    </Badge>
                  </div>

                  <p className="text-slate-700 leading-relaxed whitespace-pre-wrap">
                    {response.responseText}
                  </p>

                  {response.reviewNotes ? (
                    <div className="rounded border border-border/80 bg-background/80 p-2 text-[11px] text-muted-foreground">
                      <span className="font-medium text-foreground">
                        Developer Review Notes:{" "}
                      </span>
                      {response.reviewNotes}
                    </div>
                  ) : null}

                  {response.reviewStatus === "approved" &&
                  (response.evidenceTargetRequirementIds?.length ?? 0) > 0 ? (
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="text-[11px] font-medium text-emerald-700">
                        Attached as clarification evidence to:
                      </span>
                      {(response.evidenceTargetRequirementIds ?? []).map(
                        (reqId) => {
                          const req = requirementMap.get(reqId);
                          return (
                            <Badge
                              key={reqId}
                              variant="success"
                              className="text-[11px] font-mono"
                            >
                              {req ? req.code : reqId.slice(0, 8)}
                            </Badge>
                          );
                        },
                      )}
                    </div>
                  ) : null}

                  {response.reviewStatus === "pending_review" &&
                  onReviewResponse &&
                  !actionsDisabled ? (
                    <div className="space-y-2.5 border-t border-border pt-2.5">
                      <div className="space-y-1">
                        <Label
                          htmlFor={`review-notes-${response.id}`}
                          className="text-[11px]"
                        >
                          Developer Review Notes (optional)
                        </Label>
                        <Textarea
                          id={`review-notes-${response.id}`}
                          value={reviewNotes}
                          onChange={(event) =>
                            setReviewNotesByResponse((prev) => ({
                              ...prev,
                              [response.id]: event.target.value,
                            }))
                          }
                          placeholder="Record decision rationale or follow-up instructions..."
                          rows={2}
                          maxLength={2000}
                          className="text-xs"
                        />
                      </div>

                      <div className="space-y-1.5 rounded-md border border-border/80 bg-background p-2.5">
                        <p className="text-[11px] font-medium text-foreground">
                          Optional: Attach Accepted Clarification as Evidence to
                          Selected Requirements
                        </p>
                        <p className="text-[11px] text-muted-foreground">
                          Nothing is attached automatically. Select only active
                          requirements that this response substantiates (does not
                          auto-approve requirements).
                        </p>

                        {eligibleEvidenceTargets.length === 0 ? (
                          <p className="text-[11px] text-muted-foreground italic">
                            No active non-rejected, non-superseded requirements
                            are available to link yet.
                          </p>
                        ) : (
                          <div className="max-h-32 overflow-y-auto space-y-1 pt-1">
                            {eligibleEvidenceTargets.map((req) => (
                              <label
                                key={req.id}
                                className="flex items-center gap-2 text-[11px] cursor-pointer"
                              >
                                <input
                                  type="checkbox"
                                  checked={selectedTargets.includes(req.id)}
                                  disabled={busy}
                                  onChange={() =>
                                    setSelectedTargetsByResponse((prev) => ({
                                      ...prev,
                                      [response.id]:
                                        toggleEvidenceTargetSelection(
                                          prev[response.id] ?? [],
                                          req.id,
                                        ),
                                    }))
                                  }
                                />
                                <span className="font-mono font-medium">
                                  {req.code}
                                </span>
                                <span className="truncate text-muted-foreground">
                                  {req.title}
                                </span>
                                <Badge
                                  variant="outline"
                                  className="ml-auto text-[10px] capitalize shrink-0"
                                >
                                  {req.approvalStatus.replaceAll("_", " ")}
                                </Badge>
                              </label>
                            ))}
                          </div>
                        )}
                      </div>

                      <div className="flex flex-wrap items-center gap-2">
                        <Button
                          type="button"
                          size="sm"
                          variant="default"
                          disabled={busy}
                          onClick={() =>
                            void onReviewResponse(response.id, "approved", {
                              reviewNotes: reviewNotes.trim() || null,
                              evidenceTargetRequirementIds: selectedTargets,
                            })
                          }
                        >
                          <CheckCircle2 className="h-3.5 w-3.5" />
                          <span>Accept Response</span>
                        </Button>
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          disabled={busy}
                          onClick={() =>
                            void onReviewResponse(
                              response.id,
                              "needs_followup",
                              {
                                reviewNotes: reviewNotes.trim() || null,
                              },
                            )
                          }
                        >
                          <UserCheck className="h-3.5 w-3.5" />
                          <span>Needs Follow-up</span>
                        </Button>
                        <Button
                          type="button"
                          size="sm"
                          variant="destructive"
                          disabled={busy}
                          onClick={() =>
                            void onReviewResponse(response.id, "rejected", {
                              reviewNotes: reviewNotes.trim() || null,
                            })
                          }
                        >
                          <XCircle className="h-3.5 w-3.5" />
                          <span>Reject Response</span>
                        </Button>
                      </div>
                    </div>
                  ) : null}
                </li>
              );
            })}
          </ul>
        )}

        {isComposing ? (
          <form
            onSubmit={(event) => void handleSubmitResponse(event)}
            className="space-y-2.5 rounded-md border border-border bg-secondary/20 p-3"
          >
            <div className="space-y-1">
              <Label
                htmlFor={`responder-name-${clarification.id}`}
                className="text-xs"
              >
                Responder Name / Role (optional)
              </Label>
              <Input
                id={`responder-name-${clarification.id}`}
                value={draftResponderName}
                onChange={(event) => setDraftResponderName(event.target.value)}
                placeholder="e.g. Jane Doe (Product Owner)"
                maxLength={120}
                className="h-8 text-xs"
              />
            </div>

            <div className="space-y-1">
              <Label
                htmlFor={`response-text-${clarification.id}`}
                className="text-xs"
              >
                Client Response
              </Label>
              <Textarea
                id={`response-text-${clarification.id}`}
                value={draftResponse}
                onChange={(event) => setDraftResponse(event.target.value)}
                placeholder="Record client answer manually (enters pending_review for developer sign-off)..."
                className="min-h-20 text-xs"
                maxLength={5000}
              />
            </div>

            <div className="flex items-center gap-2">
              <Button type="submit" size="sm" disabled={busy || !draftResponse.trim()}>
                <Send className="h-3.5 w-3.5" />
                <span>Submit for Developer Review</span>
              </Button>
              <Button
                type="button"
                size="sm"
                variant="ghost"
                disabled={busy}
                onClick={() => setIsComposing(false)}
              >
                Cancel
              </Button>
            </div>
          </form>
        ) : null}
      </CardContent>

      {canRecord && !isComposing ? (
        <CardFooter className="border-t border-border pt-4">
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={busy}
            onClick={() => setIsComposing(true)}
          >
            Record Client Response
          </Button>
        </CardFooter>
      ) : null}
    </Card>
  );
}
