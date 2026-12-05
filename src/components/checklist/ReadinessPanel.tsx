import { AlertCircle, CheckCircle2, ShieldAlert, XCircle } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import type {
  ReadinessAssessment,
  ReadinessReasonSeverity,
  ReadinessStatus,
} from "@/types";

export interface ReadinessPanelProps {
  assessment: ReadinessAssessment | null;
}

const STATUS_BADGE: Record<
  ReadinessStatus,
  { label: string; variant: "destructive" | "warning" | "info" | "success" }
> = {
  not_ready: { label: "Not Ready", variant: "destructive" },
  needs_clarification: { label: "Needs Clarification", variant: "warning" },
  partially_ready: { label: "Partially Ready", variant: "info" },
  ready: { label: "Brief Ready", variant: "success" },
};

const REASON_ICON: Record<ReadinessReasonSeverity, typeof CheckCircle2> = {
  pass: CheckCircle2,
  warning: AlertCircle,
  blocker: XCircle,
};

const REASON_COLOR: Record<ReadinessReasonSeverity, string> = {
  pass: "text-emerald-600",
  warning: "text-amber-600",
  blocker: "text-red-600",
};

export function ReadinessPanel({ assessment }: ReadinessPanelProps) {
  if (!assessment) {
    return (
      <Card className="border-dashed">
        <CardHeader>
          <div className="flex items-center gap-2">
            <ShieldAlert className="h-4 w-4 text-muted-foreground" />
            <CardTitle>Readiness Not Assessed</CardTitle>
          </div>
          <CardDescription>
            Submit source inputs and run requirement analysis to generate an
            explainable readiness score and blocker breakdown.
          </CardDescription>
        </CardHeader>
      </Card>
    );
  }

  const badge = STATUS_BADGE[assessment.status];

  return (
    <Card>
      <CardHeader className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="space-y-0.5">
            <CardTitle>Brief Readiness Assessment</CardTitle>
            <CardDescription>
              Explainable readiness gate based on developer approvals, missing
              decisions, and clarification reviews.
            </CardDescription>
          </div>
          <Badge variant={badge.variant}>{badge.label}</Badge>
        </div>

        <div className="space-y-1.5">
          <div className="flex items-center justify-between text-xs">
            <span className="font-medium text-foreground">Readiness Score</span>
            <span className="font-mono font-semibold">
              {assessment.score}%
            </span>
          </div>
          <div className="h-2 w-full overflow-hidden rounded-full bg-secondary">
            <div
              className="h-full bg-primary transition-all"
              style={{ width: `${Math.max(0, Math.min(100, assessment.score))}%` }}
            />
          </div>
        </div>
      </CardHeader>

      <CardContent className="space-y-4">
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 rounded-md border border-border bg-secondary/30 p-3 text-xs">
          <div>
            <p className="text-muted-foreground">Approved Reqs</p>
            <p className="font-mono font-semibold">
              {assessment.metrics.approvedRequirements}/
              {assessment.metrics.totalRequirements}
            </p>
          </div>
          <div>
            <p className="text-muted-foreground">Open Gaps</p>
            <p className="font-mono font-semibold">
              {assessment.metrics.openMissingInfoCount}
            </p>
          </div>
          <div>
            <p className="text-muted-foreground">Pending Review</p>
            <p className="font-mono font-semibold">
              {assessment.metrics.pendingClarificationReviewCount}
            </p>
          </div>
          <div>
            <p className="text-muted-foreground">Checklist Tasks</p>
            <p className="font-mono font-semibold">
              {assessment.metrics.checklistTaskCount}
            </p>
          </div>
        </div>

        <div className="space-y-2">
          <h4 className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
            Explainable Reasons
          </h4>
          <ul className="space-y-2">
            {assessment.reasons.map((reason) => {
              const Icon = REASON_ICON[reason.severity];
              return (
                <li
                  key={reason.code}
                  className="flex items-start gap-2.5 rounded-md border border-border p-3 text-xs"
                >
                  <Icon
                    className={`h-4 w-4 shrink-0 mt-0.5 ${REASON_COLOR[reason.severity]}`}
                  />
                  <div className="space-y-0.5">
                    <p className="font-medium text-foreground">{reason.title}</p>
                    <p className="text-muted-foreground leading-relaxed">
                      {reason.detail}
                    </p>
                  </div>
                </li>
              );
            })}
          </ul>
        </div>
      </CardContent>
    </Card>
  );
}
