"use client";

import * as React from "react";
import { CheckCircle2, MessageCircle, Send, UserCheck, XCircle } from "lucide-react";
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
import { Textarea } from "@/components/ui/textarea";
import type {
  ClarificationQuestion,
  ClarificationReviewStatus,
  ClarificationStatus,
} from "@/types";

export interface ClarificationCardProps {
  clarification: ClarificationQuestion;
  onSubmitResponse?: (
    questionId: string,
    responseText: string,
  ) => void | Promise<void>;
  onReviewResponse?: (
    responseId: string,
    reviewStatus: Exclude<ClarificationReviewStatus, "pending_review">,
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

export function ClarificationCard({
  clarification,
  onSubmitResponse,
  onReviewResponse,
}: ClarificationCardProps) {
  const [draftResponse, setDraftResponse] = React.useState("");
  const [isComposing, setIsComposing] = React.useState(false);

  const handleSubmit = async (event: React.FormEvent) => {
    event.preventDefault();
    const text = draftResponse.trim();
    if (!text) return;
    await onSubmitResponse?.(clarification.id, text);
    setDraftResponse("");
    setIsComposing(false);
  };

  return (
    <Card>
      <CardHeader className="space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <MessageCircle className="h-4 w-4 text-blue-600" />
            <Badge
              variant={QUESTION_STATUS_VARIANT[clarification.status]}
              className="capitalize"
            >
              {clarification.status.replaceAll("_", " ")}
            </Badge>
          </div>
          {clarification.recipientRole ? (
            <Badge variant="outline">{clarification.recipientRole}</Badge>
          ) : null}
        </div>

        <CardTitle>{clarification.question}</CardTitle>
        {clarification.context ? (
          <CardDescription>{clarification.context}</CardDescription>
        ) : null}
      </CardHeader>

      <CardContent className="space-y-3">
        {clarification.responses.length === 0 ? (
          <p className="text-xs text-muted-foreground">
            No stakeholder response recorded yet.
          </p>
        ) : (
          <ul className="space-y-2.5">
            {clarification.responses.map((response) => (
              <li
                key={response.id}
                className="rounded-md border border-border bg-secondary/30 p-3 space-y-2 text-xs"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-medium text-foreground">
                    {response.responderName ?? "Stakeholder response"}
                  </span>
                  <Badge
                    variant={
                      response.reviewStatus === "approved"
                        ? "success"
                        : response.reviewStatus === "rejected"
                          ? "destructive"
                          : "warning"
                    }
                    className="capitalize"
                  >
                    {response.reviewStatus.replaceAll("_", " ")}
                  </Badge>
                </div>

                <p className="text-slate-700 leading-relaxed">
                  {response.responseText}
                </p>

                {response.reviewStatus === "pending_review" && onReviewResponse ? (
                  <div className="flex flex-wrap items-center gap-2 pt-1">
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      onClick={() => void onReviewResponse(response.id, "approved")}
                    >
                      <CheckCircle2 className="h-3.5 w-3.5" />
                      <span>Accept After Review</span>
                    </Button>
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      onClick={() =>
                        void onReviewResponse(response.id, "needs_followup")
                      }
                    >
                      <UserCheck className="h-3.5 w-3.5" />
                      <span>Needs Follow-up</span>
                    </Button>
                    <Button
                      type="button"
                      size="sm"
                      variant="destructive"
                      onClick={() => void onReviewResponse(response.id, "rejected")}
                    >
                      <XCircle className="h-3.5 w-3.5" />
                      <span>Reject</span>
                    </Button>
                  </div>
                ) : null}
              </li>
            ))}
          </ul>
        )}

        {isComposing ? (
          <form onSubmit={(e) => void handleSubmit(e)} className="space-y-2">
            <Textarea
              value={draftResponse}
              onChange={(event) => setDraftResponse(event.target.value)}
              placeholder="Record stakeholder answer (will enter pending_review for developer sign-off)..."
              className="min-h-20 text-xs"
            />
            <div className="flex items-center gap-2">
              <Button type="submit" size="sm">
                <Send className="h-3.5 w-3.5" />
                <span>Submit for Developer Review</span>
              </Button>
              <Button
                type="button"
                size="sm"
                variant="ghost"
                onClick={() => setIsComposing(false)}
              >
                Cancel
              </Button>
            </div>
          </form>
        ) : null}
      </CardContent>

      {onSubmitResponse && !isComposing ? (
        <CardFooter className="border-t border-border pt-4">
          <Button
            type="button"
            size="sm"
            variant="outline"
            onClick={() => setIsComposing(true)}
          >
            Record Stakeholder Response
          </Button>
        </CardFooter>
      ) : null}
    </Card>
  );
}
