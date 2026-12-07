import { AlertCircle, CheckCircle2, ShieldAlert, XCircle } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { ProgressBar } from "@/components/ui/progress";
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
  partially_ready: { label: "Almost Ready", variant: "info" },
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
      <Card className="border-dashed bg-card/70">
        <CardHeader>
          <div className="flex items-center gap-2">
            <ShieldAlert
              className="h-4 w-4 text-muted-foreground"
              aria-hidden="true"
            />
            <CardTitle>Readiness Not Assessed</CardTitle>
          </div>
          <CardDescription>
            Analyze project requirements and review items to generate a readiness
            score and verification checklist.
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
            <CardTitle>Readiness Breakdown</CardTitle>
            <CardDescription>
              Verification checks across approved requirements, open gaps, and
              clarifications.
            </CardDescription>
          </div>
          <Badge variant={badge.variant}>{badge.label}</Badge>
        </div>

        <div className="space-y-1.5">
          <div className="flex items-center justify-between text-xs">
            <span className="font-medium text-foreground">Readiness Score</span>
            <span className="font-mono font-semibold tabular-nums">
              {assessment.score}%
            </span>
          </div>
          <ProgressBar
            value={assessment.score}
            indicatorClassName={
              assessment.score >= 85
                ? "bg-emerald-500"
                : assessment.score >= 50
                  ? "bg-indigo-600"
                  : "bg-amber-500"
            }
            label="Readiness Score"
          />
        </div>
      </CardHeader>

      <CardContent className="space-y-4">
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 rounded-lg border border-border bg-slate-50/70 p-3 text-xs">
          <div>
            <p className="text-muted-foreground">Approved</p>
            <p className="font-mono font-semibold tabular-nums text-foreground mt-0.5">
              {assessment.metrics.approvedRequirements}/
              {assessment.metrics.totalRequirements}
            </p>
          </div>
          <div>
            <p className="text-muted-foreground">Missing Gaps</p>
            <p className="font-mono font-semibold tabular-nums text-foreground mt-0.5">
              {assessment.metrics.openMissingInfoCount}
            </p>
          </div>
          <div>
            <p className="text-muted-foreground">Pending Review</p>
            <p className="font-mono font-semibold tabular-nums text-foreground mt-0.5">
              {assessment.metrics.pendingClarificationReviewCount}
            </p>
          </div>
          <div>
            <p className="text-muted-foreground">Checklist Tasks</p>
            <p className="font-mono font-semibold tabular-nums text-foreground mt-0.5">
              {assessment.metrics.checklistTaskCount}
            </p>
          </div>
        </div>

        <div className="space-y-2">
          <h4 className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
            Readiness Checks
          </h4>
          <ul className="space-y-2">
            {assessment.reasons.map((reason) => {
              const Icon = REASON_ICON[reason.severity];
              return (
                <li
                  key={reason.code}
                  className="flex items-start gap-2.5 rounded-lg border border-border p-3 text-xs"
                >
                  <Icon
                    aria-hidden="true"
                    className={`h-4 w-4 shrink-0 mt-0.5 ${REASON_COLOR[reason.severity]}`}
                  />
                  <div className="space-y-0.5 min-w-0">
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
