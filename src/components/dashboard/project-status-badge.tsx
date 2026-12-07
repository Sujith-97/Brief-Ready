import { Badge } from "@/components/ui/badge";
import type { DashboardReadinessBucket } from "@/lib/dashboard/load-dashboard-data";
import type { ProjectStatus } from "@/types";

const PROJECT_STATUS_DISPLAY: Record<
  ProjectStatus,
  { label: string; variant: "secondary" | "info" | "warning" | "success" | "outline" }
> = {
  draft: { label: "Draft", variant: "secondary" },
  analyzing: { label: "Analyzing", variant: "info" },
  awaiting_clarification: { label: "Needs Clarification", variant: "warning" },
  in_review: { label: "In Review", variant: "info" },
  ready: { label: "Ready", variant: "success" },
  archived: { label: "Archived", variant: "outline" },
};

const READINESS_BUCKET_DISPLAY: Record<
  DashboardReadinessBucket,
  { label: string; variant: "success" | "info" | "warning" | "secondary"; barColor: string }
> = {
  ready: {
    label: "Ready",
    variant: "success",
    barColor: "bg-emerald-500",
  },
  almost_ready: {
    label: "Almost Ready",
    variant: "info",
    barColor: "bg-indigo-500",
  },
  needs_clarification: {
    label: "Needs Clarification",
    variant: "warning",
    barColor: "bg-amber-500",
  },
  incomplete: {
    label: "Incomplete",
    variant: "secondary",
    barColor: "bg-slate-400",
  },
};

export function ProjectStatusBadge({ status }: { status: ProjectStatus }) {
  const config = PROJECT_STATUS_DISPLAY[status];
  return <Badge variant={config.variant}>{config.label}</Badge>;
}

export function ReadinessBucketBadge({
  bucket,
}: {
  bucket: DashboardReadinessBucket;
}) {
  const config = READINESS_BUCKET_DISPLAY[bucket];
  return <Badge variant={config.variant}>{config.label}</Badge>;
}

export function getReadinessBarColor(bucket: DashboardReadinessBucket): string {
  return READINESS_BUCKET_DISPLAY[bucket].barColor;
}
