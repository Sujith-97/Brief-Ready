import { CheckCircle2, Clock, HelpCircle, RotateCcw, ShieldCheck, XCircle } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import type {
  DeveloperApprovalStatus,
  RequirementClassification,
} from "@/types";

export interface RequirementStatusBadgeProps {
  classification: RequirementClassification;
  approvalStatus: DeveloperApprovalStatus;
  compact?: boolean;
}

const APPROVAL_CONFIG: Record<
  DeveloperApprovalStatus,
  {
    label: string;
    shortLabel: string;
    variant: "secondary" | "success" | "destructive" | "warning" | "info";
    icon: typeof Clock;
  }
> = {
  pending: {
    label: "Pending Developer Review",
    shortLabel: "Pending Review",
    variant: "secondary",
    icon: Clock,
  },
  approved: {
    label: "Developer Approved",
    shortLabel: "Approved",
    variant: "info",
    icon: ShieldCheck,
  },
  needs_revision: {
    label: "Needs Revision",
    shortLabel: "Needs Revision",
    variant: "warning",
    icon: RotateCcw,
  },
  rejected: {
    label: "Developer Rejected",
    shortLabel: "Rejected",
    variant: "destructive",
    icon: XCircle,
  },
};

export function RequirementStatusBadge({
  classification,
  approvalStatus,
  compact = false,
}: RequirementStatusBadgeProps) {
  const approval = APPROVAL_CONFIG[approvalStatus];
  const ApprovalIcon = approval.icon;
  const isConfirmed = classification === "confirmed";

  return (
    <div className="flex flex-wrap items-center gap-1.5">
      <Badge
        variant={isConfirmed ? "success" : "warning"}
        title={
          isConfirmed
            ? "Supported by client instructions — still requires developer review"
            : "Requires additional information or clarification"
        }
      >
        {isConfirmed ? (
          <CheckCircle2 className="h-3 w-3 shrink-0" />
        ) : (
          <HelpCircle className="h-3 w-3 shrink-0" />
        )}
        <span>{isConfirmed ? "Confirmed" : "Unclear"}</span>
      </Badge>

      <Badge
        variant={approval.variant}
        title="Human developer review status"
      >
        <ApprovalIcon className="h-3 w-3 shrink-0" />
        <span>{compact ? approval.shortLabel : approval.label}</span>
      </Badge>
    </div>
  );
}
