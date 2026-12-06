import {
  CheckCircle2,
  Clock,
  FileEdit,
  MessageSquare,
  XCircle,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import type {
  ClarificationQuestion,
  ClarificationReviewStatus,
  ClarificationStatus,
} from "@/types";

export type ClarificationStage = "pending" | "answered" | "resolved";

export function getClarificationStage(
  clarification: ClarificationQuestion,
): ClarificationStage {
  if (
    clarification.status === "accepted" ||
    clarification.status === "rejected"
  ) {
    return "resolved";
  }

  if (
    clarification.status === "answered_pending_review" ||
    clarification.responses.some(
      (r) =>
        r.reviewStatus === "pending_review" ||
        r.reviewStatus === "needs_followup",
    )
  ) {
    return "answered";
  }

  return "pending";
}

const QUESTION_STATUS_CONFIG: Record<
  ClarificationStatus,
  {
    label: string;
    variant: "secondary" | "warning" | "info" | "success" | "destructive";
    icon: typeof Clock;
  }
> = {
  draft: {
    label: "Draft",
    variant: "secondary",
    icon: FileEdit,
  },
  sent: {
    label: "Pending Response",
    variant: "warning",
    icon: Clock,
  },
  answered_pending_review: {
    label: "Answered · Needs Review",
    variant: "info",
    icon: MessageSquare,
  },
  accepted: {
    label: "Resolved",
    variant: "success",
    icon: CheckCircle2,
  },
  rejected: {
    label: "Rejected",
    variant: "destructive",
    icon: XCircle,
  },
};

const REVIEW_STATUS_CONFIG: Record<
  ClarificationReviewStatus,
  {
    label: string;
    variant: "warning" | "success" | "destructive" | "info";
  }
> = {
  pending_review: { label: "Awaiting Review", variant: "warning" },
  approved: { label: "Approved", variant: "success" },
  needs_followup: { label: "Needs Follow-up", variant: "info" },
  rejected: { label: "Rejected", variant: "destructive" },
};

export function ClarificationStatusBadge({
  status,
}: {
  status: ClarificationStatus;
}) {
  const config = QUESTION_STATUS_CONFIG[status];
  const Icon = config.icon;

  return (
    <Badge variant={config.variant}>
      <Icon className="h-3 w-3 shrink-0" />
      <span>{config.label}</span>
    </Badge>
  );
}

export function ClarificationReviewBadge({
  reviewStatus,
}: {
  reviewStatus: ClarificationReviewStatus;
}) {
  const config = REVIEW_STATUS_CONFIG[reviewStatus];
  return <Badge variant={config.variant}>{config.label}</Badge>;
}
