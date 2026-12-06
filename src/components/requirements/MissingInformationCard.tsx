import { AlertCircle, MessageSquarePlus } from "lucide-react";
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
import type { MissingInformation, MissingInfoSeverity } from "@/types";

export interface MissingInformationCardProps {
  item: MissingInformation;
  relatedCodes?: string[];
  onCreateClarification?: (missingInfoId: string) => void;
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

export function MissingInformationCard({
  item,
  relatedCodes = [],
  onCreateClarification,
}: MissingInformationCardProps) {
  return (
    <Card className="border-red-200/80 bg-card">
      <CardHeader className="space-y-2 pb-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2">
            <Badge variant="destructive">
              <AlertCircle className="h-3 w-3 shrink-0" />
              <span>Missing</span>
            </Badge>
            <Badge variant={SEVERITY_VARIANT[item.severity]} className="capitalize">
              {item.severity} severity
            </Badge>
          </div>
          <Badge variant="outline" className="capitalize">
            {item.status.replaceAll("_", " ")}
          </Badge>
        </div>

        <CardTitle className="text-base">{item.title}</CardTitle>
        <CardDescription className="text-slate-600 leading-relaxed">
          {item.description}
        </CardDescription>
      </CardHeader>

      <CardContent className="text-xs space-y-2.5 pb-4">
        <div className="rounded-lg border border-red-100 bg-red-50/50 p-3 space-y-1">
          <p className="font-semibold text-red-900 uppercase tracking-wider text-[11px]">
            Why This Matters
          </p>
          <p className="text-slate-700 leading-relaxed">{item.impactSummary}</p>
        </div>

        {relatedCodes.length > 0 ? (
          <div className="flex flex-wrap items-center gap-1.5 text-muted-foreground">
            <span className="font-medium text-foreground">Related:</span>
            {relatedCodes.map((code) => (
              <span
                key={code}
                className="rounded bg-secondary px-1.5 py-0.5 font-mono text-[11px] text-foreground"
              >
                {code}
              </span>
            ))}
          </div>
        ) : null}
      </CardContent>

      {onCreateClarification ? (
        <CardFooter className="border-t border-border pt-3.5">
          <Button
            type="button"
            size="sm"
            variant="outline"
            onClick={() => onCreateClarification(item.id)}
          >
            <MessageSquarePlus className="h-3.5 w-3.5" />
            <span>Draft Clarification Question</span>
          </Button>
        </CardFooter>
      ) : null}
    </Card>
  );
}
