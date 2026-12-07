import {
  AlertTriangle,
  CheckCircle2,
  MessageSquarePlus,
  RotateCcw,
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
import type {
  MissingInformation,
  MissingInfoSeverity,
  MissingInfoStatus,
} from "@/types";

export interface MissingInformationCardProps {
  item: MissingInformation;
  linkedQuestionStatus?: string | null;
  requirementLabels?: Record<string, string>;
  actionsDisabled?: boolean;
  busy?: boolean;
  onCreateClarification?: (missingInfoId: string) => void;
  onUpdateStatus?: (
    missingInfoId: string,
    status: MissingInfoStatus,
  ) => void | Promise<void>;
}

const SEVERITY_VARIANT: Record<
  MissingInfoSeverity,
  "secondary" | "warning" | "destructive" | "info"
> = {
  low: "secondary",
  medium: "info",
  high: "warning",
  critical: "destructive",
};

const MISSING_STATUS_VARIANT: Record<
  MissingInfoStatus,
  "warning" | "info" | "success" | "secondary"
> = {
  open: "warning",
  clarification_requested: "info",
  resolved: "success",
  dismissed: "secondary",
};

export function MissingInformationCard({
  item,
  linkedQuestionStatus,
  requirementLabels,
  actionsDisabled = false,
  busy = false,
  onCreateClarification,
  onUpdateStatus,
}: MissingInformationCardProps) {
  const isClosed = item.status === "resolved" || item.status === "dismissed";

  return (
    <Card className="border-amber-200/80">
      <CardHeader className="space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2">
            <AlertTriangle className="h-4 w-4 text-amber-600" />
            <Badge variant={SEVERITY_VARIANT[item.severity]} className="capitalize">
              {item.severity} gap
            </Badge>
            <Badge
              variant={MISSING_STATUS_VARIANT[item.status]}
              className="capitalize"
            >
              {item.status.replaceAll("_", " ")}
            </Badge>
          </div>
          {linkedQuestionStatus ? (
            <Badge variant="outline" className="text-[11px] capitalize">
              Question: {linkedQuestionStatus.replaceAll("_", " ")}
            </Badge>
          ) : null}
        </div>

        <CardTitle>{item.title}</CardTitle>
        <CardDescription>{item.description}</CardDescription>
      </CardHeader>

      <CardContent className="text-xs space-y-2.5">
        <div className="space-y-1">
          <p className="font-medium text-foreground">
            Delivery / Architecture Impact
          </p>
          <p className="text-muted-foreground leading-relaxed">
            {item.impactSummary}
          </p>
        </div>

        {item.suggestedQuestion ? (
          <div className="rounded-md border border-border/80 bg-secondary/40 p-2.5 space-y-1">
            <p className="font-medium text-foreground">Suggested Question</p>
            <p className="text-muted-foreground leading-relaxed">
              {item.suggestedQuestion}
            </p>
          </div>
        ) : null}

        {item.relatedRequirementIds.length > 0 ? (
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="text-[11px] text-muted-foreground">
              Related requirements:
            </span>
            {item.relatedRequirementIds.map((reqId) => (
              <Badge
                key={reqId}
                variant="outline"
                className="text-[11px] font-mono"
              >
                {requirementLabels?.[reqId] ?? reqId.slice(0, 8)}
              </Badge>
            ))}
          </div>
        ) : null}

        {item.resolutionNote ? (
          <div className="rounded-md border border-emerald-200 bg-emerald-50/70 p-2 text-emerald-950 space-y-0.5">
            <p className="font-medium text-[11px]">Resolution Note</p>
            <p className="leading-relaxed">{item.resolutionNote}</p>
          </div>
        ) : null}
      </CardContent>

      {onCreateClarification || onUpdateStatus ? (
        <CardFooter className="flex flex-wrap items-center gap-2 border-t border-border pt-4">
          {onCreateClarification && !isClosed ? (
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={actionsDisabled || busy}
              onClick={() => onCreateClarification(item.id)}
            >
              <MessageSquarePlus className="h-3.5 w-3.5" />
              <span>
                {item.clarificationQuestionId
                  ? "Ask Follow-up Question"
                  : "Draft Clarification Question"}
              </span>
            </Button>
          ) : null}

          {onUpdateStatus && !isClosed ? (
            <>
              <Button
                type="button"
                size="sm"
                variant="ghost"
                disabled={actionsDisabled || busy}
                onClick={() => void onUpdateStatus(item.id, "resolved")}
              >
                <CheckCircle2 className="h-3.5 w-3.5" />
                <span>Mark Resolved</span>
              </Button>
              <Button
                type="button"
                size="sm"
                variant="ghost"
                disabled={actionsDisabled || busy}
                onClick={() => void onUpdateStatus(item.id, "dismissed")}
              >
                <XCircle className="h-3.5 w-3.5" />
                <span>Dismiss Gap</span>
              </Button>
            </>
          ) : null}

          {onUpdateStatus && isClosed ? (
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={actionsDisabled || busy}
              onClick={() => void onUpdateStatus(item.id, "open")}
            >
              <RotateCcw className="h-3.5 w-3.5" />
              <span>Reopen Gap</span>
            </Button>
          ) : null}
        </CardFooter>
      ) : null}
    </Card>
  );
}
