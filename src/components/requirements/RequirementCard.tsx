import { Badge } from "@/components/ui/badge";
import {
  Card,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import type { DeveloperReviewDecisionStatus, Requirement } from "@/types";
import { ApprovalActions } from "./ApprovalActions";
import { RequirementEvidence } from "./RequirementEvidence";
import { RequirementStatusBadge } from "./RequirementStatusBadge";

export interface RequirementCardProps {
  requirement: Requirement;
  onApprovalDecision?: (
    requirementId: string,
    status: DeveloperReviewDecisionStatus,
    notes: string | null,
  ) => void | Promise<void>;
  actionsDisabled?: boolean;
}

export function RequirementCard({
  requirement,
  onApprovalDecision,
  actionsDisabled = false,
}: RequirementCardProps) {
  const { importance } = requirement;
  const isSuperseded = requirement.approvalStatus === "superseded";

  return (
    <Card className={isSuperseded ? "opacity-75" : undefined}>
      <CardHeader className="space-y-3">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2">
            <span className="rounded bg-secondary px-2 py-0.5 font-mono text-xs font-semibold text-foreground">
              {requirement.code}
            </span>
            <Badge variant="outline" className="capitalize">
              {requirement.category.replace("_", " ")}
            </Badge>
          </div>

          <div className="flex items-center gap-2">
            <Badge variant="secondary" className="font-mono">
              Score: {importance.weightedScore.toFixed(2)} / 10 (
              {importance.priorityBand})
            </Badge>
          </div>
        </div>

        <div className="space-y-1">
          <CardTitle>{requirement.title}</CardTitle>
          <CardDescription className="text-slate-600">
            {requirement.description}
          </CardDescription>
        </div>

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
              {importance.factors.scopeImpact}/10
            </p>
          </div>
          <div>
            <p className="text-muted-foreground">Time/Cost (25%)</p>
            <p className="font-mono font-semibold">
              {importance.factors.timeCostImpact}/10
            </p>
          </div>
          <div>
            <p className="text-muted-foreground">Dependency (25%)</p>
            <p className="font-mono font-semibold">
              {importance.factors.dependencyImpact}/10
            </p>
          </div>
          <div>
            <p className="text-muted-foreground">Urgency (10%)</p>
            <p className="font-mono font-semibold">
              {importance.factors.urgency}/10
            </p>
          </div>
        </div>

        <RequirementEvidence evidence={requirement.evidence} />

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
          disabled={actionsDisabled || isSuperseded}
          onDecision={onApprovalDecision}
        />
      </CardFooter>
    </Card>
  );
}
