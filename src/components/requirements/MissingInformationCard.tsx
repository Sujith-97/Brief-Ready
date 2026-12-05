import { AlertTriangle, MessageSquarePlus } from "lucide-react";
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
  onCreateClarification,
}: MissingInformationCardProps) {
  return (
    <Card className="border-amber-200/80">
      <CardHeader className="space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <AlertTriangle className="h-4 w-4 text-amber-600" />
            <Badge variant={SEVERITY_VARIANT[item.severity]} className="capitalize">
              {item.severity} gap
            </Badge>
          </div>
          <Badge variant="outline" className="capitalize">
            {item.status.replaceAll("_", " ")}
          </Badge>
        </div>

        <CardTitle>{item.title}</CardTitle>
        <CardDescription>{item.description}</CardDescription>
      </CardHeader>

      <CardContent className="text-xs space-y-1.5">
        <p className="font-medium text-foreground">Delivery / Architecture Impact</p>
        <p className="text-muted-foreground leading-relaxed">
          {item.impactSummary}
        </p>
      </CardContent>

      {onCreateClarification ? (
        <CardFooter className="border-t border-border pt-4">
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
