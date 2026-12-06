import Link from "next/link";
import {
  Activity,
  AlertTriangle,
  CheckCircle2,
  FolderKanban,
} from "lucide-react";
import type { DashboardStats } from "@/lib/dashboard/load-dashboard-data";
import { cn } from "@/lib/utils";

interface MetricItem {
  id: string;
  label: string;
  value: number;
  hint: string;
  href: string;
  icon: React.ComponentType<{ className?: string }>;
  accentClass: string;
  iconBgClass: string;
}

export function MetricStrip({ stats }: { stats: DashboardStats }) {
  const items: MetricItem[] = [
    {
      id: "total",
      label: "Total Projects",
      value: stats.totalProjects,
      hint:
        stats.totalProjects === 0
          ? "No workspaces yet"
          : `${stats.assessedProjectsCount} readiness scored`,
      href: "/projects",
      icon: FolderKanban,
      accentClass: "bg-indigo-600",
      iconBgClass: "bg-indigo-50 text-indigo-600",
    },
    {
      id: "active",
      label: "Active Projects",
      value: stats.activeProjects,
      hint: "In discovery or review",
      href: "/projects?view=active",
      icon: Activity,
      accentClass: "bg-violet-500",
      iconBgClass: "bg-violet-50 text-violet-600",
    },
    {
      id: "completed",
      label: "Completed Projects",
      value: stats.completedProjects,
      hint: "Ready for development",
      href: "/projects?view=completed",
      icon: CheckCircle2,
      accentClass: "bg-emerald-500",
      iconBgClass: "bg-emerald-50 text-emerald-600",
    },
    {
      id: "attention",
      label: "Requires Attention",
      value: stats.attentionProjects,
      hint:
        stats.attentionProjects > 0
          ? "Clarifications or reviews open"
          : "No blockers flagged",
      href: "/clarifications",
      icon: AlertTriangle,
      accentClass:
        stats.attentionProjects > 0 ? "bg-amber-500" : "bg-slate-300",
      iconBgClass:
        stats.attentionProjects > 0
          ? "bg-amber-50 text-amber-600"
          : "bg-slate-100 text-slate-500",
    },
  ];

  return (
    <section aria-label="Project statistics">
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 rounded-xl border border-border bg-card shadow-xs divide-y sm:divide-y-0 sm:divide-x divide-border overflow-hidden">
        {items.map((item, idx) => {
          const Icon = item.icon;
          return (
            <Link
              key={item.id}
              href={item.href}
              className={cn(
                "group relative flex flex-col justify-between p-5 transition-colors hover:bg-slate-50/80 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring",
                idx === 2 && "sm:border-t xl:border-t-0 border-border",
                idx === 3 && "sm:border-t xl:border-t-0 border-border",
              )}
            >
              <span
                aria-hidden="true"
                className={cn("absolute left-0 top-0 h-0.5 w-full opacity-80", item.accentClass)}
              />
              <div className="flex items-center justify-between gap-3">
                <span className="text-xs font-medium text-muted-foreground">
                  {item.label}
                </span>
                <span
                  className={cn(
                    "inline-flex h-8 w-8 items-center justify-center rounded-lg transition-transform duration-150 group-hover:scale-105",
                    item.iconBgClass,
                  )}
                >
                  <Icon className="h-4 w-4" />
                </span>
              </div>

              <div className="mt-3 flex items-baseline justify-between gap-2">
                <span className="text-3xl font-semibold tracking-tight tabular-nums text-foreground">
                  {item.value}
                </span>
                <span className="text-xs text-muted-foreground truncate">
                  {item.hint}
                </span>
              </div>
            </Link>
          );
        })}
      </div>
    </section>
  );
}
