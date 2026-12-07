import {
  Archive,
  Bot,
  CheckCircle2,
  Clock,
  HelpCircle,
  RotateCcw,
  XCircle,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import type {
  DeveloperApprovalStatus,
  RequirementClassification,
} from "@/types";

export interface RequirementStatusBadgeProps {
  classification: RequirementClassification;
  approvalStatus: DeveloperApprovalStatus;
}

const APPROVAL_CONFIG: Record<
  DeveloperApprovalStatus,
  {
    label: string;
    variant: "secondary" | "outline" | "success" | "destructive" | "warning";
    icon: typeof Clock;
  }
> = {
  pending: {
    label: "Pending Developer Review",
    variant: "secondary",
    icon: Clock,
  },
  approved: {
    label: "Developer Approved",
    variant: "success",
    icon: CheckCircle2,
  },
  needs_revision: {
    label: "Needs Revision",
    variant: "warning",
    icon: RotateCcw,
  },
  rejected: {
    label: "Developer Rejected",
    variant: "destructive",
    icon: XCircle,
  },
  superseded: {
    label: "Superseded",
    variant: "outline",
    icon: Archive,
  },
};

export function RequirementStatusBadge({
  classification,
  approvalStatus,
}: RequirementStatusBadgeProps) {
  const approval = APPROVAL_CONFIG[approvalStatus];
  const ApprovalIcon = approval.icon;

  return (
    <div className="flex flex-wrap items-center gap-1.5">
      <Badge
        variant={classification === "confirmed" ? "info" : "warning"}
        title="AI extraction clarity — does not constitute developer approval"
      >
        {classification === "confirmed" ? (
          <Bot className="h-3 w-3" />
        ) : (
          <HelpCircle className="h-3 w-3" />
        )}
        <span>
          {classification === "confirmed" ? "AI Confirmed" : "AI Unclear"}
        </span>
      </Badge>

      <Badge variant={approval.variant}>
        <ApprovalIcon className="h-3 w-3" />
        <span>{approval.label}</span>
      </Badge>
    </div>
  );
}
