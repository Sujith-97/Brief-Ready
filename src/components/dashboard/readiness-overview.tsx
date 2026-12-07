import Link from "next/link";
import { ArrowUpRight, ShieldCheck } from "lucide-react";
import {
  getReadinessBarColor,
  ReadinessBucketBadge,
} from "@/components/dashboard/project-status-badge";
import { CircularProgress, ProgressBar } from "@/components/ui/progress";
import type {
  DashboardProjectRow,
  DashboardStats,
} from "@/lib/dashboard/load-dashboard-data";
import { cn } from "@/lib/utils";

export interface ReadinessOverviewProps {
  stats: DashboardStats;
  projects: DashboardProjectRow[];
}

export function ReadinessOverview({
  stats,
  projects,
}: ReadinessOverviewProps) {
  const total = stats.totalProjects;
  const { ready, almostReady, needsClarification, incomplete } =
    stats.readinessDistribution;

  const stages = [
    {
      label: "Ready",
      count: ready,
      color: "bg-emerald-500",
      dotColor: "bg-emerald-500",
    },
    {
      label: "Almost Ready",
      count: almostReady,
      color: "bg-indigo-500",
      dotColor: "bg-indigo-500",
    },
    {
      label: "Needs Clarification",
      count: needsClarification,
      color: "bg-amber-500",
      dotColor: "bg-amber-500",
    },
    {
      label: "Incomplete",
      count: incomplete,
      color: "bg-slate-400",
      dotColor: "bg-slate-400",
    },
  ];

  const averageScore = stats.averageReadiness ?? 0;

  return (
    <section
      aria-labelledby="readiness-overview-heading"
      className="rounded-xl border border-border bg-card shadow-xs"
    >
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border px-5 py-4">
        <div className="flex items-center gap-2.5">
          <span className="inline-flex h-8 w-8 items-center justify-center rounded-lg bg-indigo-50 text-indigo-600">
            <ShieldCheck className="h-4 w-4" />
          </span>
          <div>
            <h2
              id="readiness-overview-heading"
              className="text-base font-semibold text-foreground"
            >
              Project Readiness Overview
            </h2>
            <p className="text-xs text-muted-foreground">
              Portfolio readiness status across brief verification stages
            </p>
          </div>
        </div>

        <Link
          href="/projects"
          className="inline-flex items-center gap-1 text-xs font-medium text-primary hover:underline"
        >
          <span>View all projects</span>
          <ArrowUpRight className="h-3.5 w-3.5" />
        </Link>
      </div>

      <div className="p-5 grid gap-6 md:grid-cols-12 items-center">
        <div className="md:col-span-5 flex items-center gap-5 rounded-lg border border-border/80 bg-slate-50/70 p-4">
          <CircularProgress
            value={averageScore}
            size={88}
            strokeWidth={8}
            indicatorClassName={
              averageScore >= 85
                ? "text-emerald-500"
                : averageScore >= 50
                  ? "text-indigo-600"
                  : averageScore > 0
                    ? "text-amber-500"
                    : "text-slate-300"
            }
            label="Average portfolio readiness"
          />
          <div className="min-w-0 space-y-1">
            <p className="text-sm font-semibold text-foreground">
              {stats.averageReadiness !== null
                ? "Average Readiness"
                : "No Scores Yet"}
            </p>
            <p className="text-xs text-muted-foreground leading-relaxed">
              {stats.assessedProjectsCount > 0
                ? `Calculated across ${stats.assessedProjectsCount} assessed project${stats.assessedProjectsCount === 1 ? "" : "s"}.`
                : "Readiness scores appear once requirements are analyzed."}
            </p>
          </div>
        </div>

        <div className="md:col-span-7 space-y-3">
          {stages.map((stage) => {
            const pct = total > 0 ? Math.round((stage.count / total) * 100) : 0;
            return (
              <div key={stage.label} className="space-y-1.5">
                <div className="flex items-center justify-between text-xs">
                  <span className="inline-flex items-center gap-2 font-medium text-foreground">
                    <span
                      className={cn("h-2 w-2 rounded-full", stage.dotColor)}
                    />
                    {stage.label}
                  </span>
                  <span className="tabular-nums text-muted-foreground">
                    <strong className="font-semibold text-foreground">
                      {stage.count}
                    </strong>{" "}
                    {total > 0 ? `(${pct}%)` : ""}
                  </span>
                </div>
                <ProgressBar
                  value={pct}
                  indicatorClassName={stage.color}
                  className="h-1.5"
                  label={`${stage.label} projects`}
                />
              </div>
            );
          })}
        </div>
      </div>

      {projects.length > 0 ? (
        <div className="border-t border-border px-5 py-4">
          <p className="mb-3 text-xs font-medium uppercase tracking-wider text-muted-foreground">
            Project Breakdown
          </p>
          <div className="grid gap-3 sm:grid-cols-2">
            {projects.slice(0, 4).map((row) => {
              const score =
                typeof row.readinessScore === "number"
                  ? Math.round(row.readinessScore)
                  : 0;
              return (
                <Link
                  key={row.project.id}
                  href={`/projects/${row.project.id}`}
                  className="group flex flex-col gap-2 rounded-lg border border-border/80 p-3 transition-colors hover:border-indigo-200 hover:bg-slate-50/70"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="truncate text-sm font-medium text-foreground group-hover:text-primary transition-colors">
                      {row.project.name}
                    </span>
                    <ReadinessBucketBadge bucket={row.readinessBucket} />
                  </div>
                  <div className="flex items-center gap-3">
                    <ProgressBar
                      value={score}
                      indicatorClassName={getReadinessBarColor(
                        row.readinessBucket,
                      )}
                      className="h-1.5 flex-1"
                    />
                    <span className="w-9 text-right text-xs font-medium tabular-nums text-muted-foreground">
                      {row.readinessScore !== null ? `${score}%` : "—"}
                    </span>
                  </div>
                </Link>
              );
            })}
          </div>
        </div>
      ) : null}
    </section>
  );
}
