import Link from "next/link";
import { ArrowRight, FolderKanban, Plus } from "lucide-react";
import {
  getReadinessBarColor,
  ProjectStatusBadge,
} from "@/components/dashboard/project-status-badge";
import { Button } from "@/components/ui/button";
import { ProgressBar } from "@/components/ui/progress";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import type { DashboardProjectRow } from "@/lib/dashboard/load-dashboard-data";

function formatRelativeDate(isoDate: string): string {
  const date = new Date(isoDate);
  if (Number.isNaN(date.getTime())) return "—";
  return new Intl.DateTimeFormat("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
  }).format(date);
}

export function RecentProjectsSection({
  projects,
}: {
  projects: DashboardProjectRow[];
}) {
  return (
    <section
      aria-labelledby="recent-projects-heading"
      className="rounded-xl border border-border bg-card shadow-xs overflow-hidden"
    >
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border px-5 py-4">
        <div>
          <h2
            id="recent-projects-heading"
            className="text-base font-semibold text-foreground"
          >
            Recent Projects
          </h2>
          <p className="text-xs text-muted-foreground">
            Latest project briefs, review statuses, and readiness progress
          </p>
        </div>

        <Link
          href="/projects"
          className="inline-flex items-center gap-1 text-xs font-medium text-primary hover:underline"
        >
          <span>Browse all</span>
          <ArrowRight className="h-3.5 w-3.5" />
        </Link>
      </div>

      {projects.length === 0 ? (
        <div className="flex flex-col items-center justify-center px-6 py-12 text-center">
          <div className="mb-3 flex h-11 w-11 items-center justify-center rounded-lg bg-slate-100 text-slate-500">
            <FolderKanban className="h-5 w-5" />
          </div>
          <h3 className="text-sm font-semibold text-foreground">
            No projects yet
          </h3>
          <p className="mt-1 max-w-sm text-xs text-muted-foreground leading-relaxed">
            Create your first project to analyze client requirements, surface
            missing decisions, and track brief readiness.
          </p>
          <Button asChild size="sm" className="mt-4">
            <Link href="/projects/new">
              <Plus className="h-3.5 w-3.5" />
              <span>Create New Project</span>
            </Link>
          </Button>
        </div>
      ) : (
        <>
          {/* Desktop & tablet table view */}
          <div className="hidden md:block">
            <Table>
              <TableHeader>
                <TableRow className="hover:bg-transparent">
                  <TableHead>Project</TableHead>
                  <TableHead>Status</TableHead>
                  <TableHead>Readiness</TableHead>
                  <TableHead>Updated</TableHead>
                  <TableHead className="text-right">Action</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {projects.map((row) => {
                  const score =
                    typeof row.readinessScore === "number"
                      ? Math.round(row.readinessScore)
                      : null;
                  return (
                    <TableRow key={row.project.id}>
                      <TableCell className="max-w-xs">
                        <div className="space-y-0.5">
                          <Link
                            href={`/projects/${row.project.id}`}
                            className="font-medium text-foreground hover:text-primary transition-colors block truncate"
                          >
                            {row.project.name}
                          </Link>
                          <p className="text-xs text-muted-foreground truncate">
                            {row.project.summary ||
                              row.project.clientName ||
                              "No summary provided"}
                          </p>
                        </div>
                      </TableCell>
                      <TableCell>
                        <ProjectStatusBadge status={row.project.status} />
                      </TableCell>
                      <TableCell className="w-40">
                        <div className="flex items-center gap-2.5">
                          <ProgressBar
                            value={score ?? 0}
                            indicatorClassName={getReadinessBarColor(
                              row.readinessBucket,
                            )}
                            className="h-1.5 w-20"
                          />
                          <span className="text-xs font-medium tabular-nums text-muted-foreground">
                            {score !== null ? `${score}%` : "—"}
                          </span>
                        </div>
                      </TableCell>
                      <TableCell className="text-xs text-muted-foreground whitespace-nowrap">
                        {formatRelativeDate(row.project.updatedAt)}
                      </TableCell>
                      <TableCell className="text-right">
                        <Button asChild variant="ghost" size="sm">
                          <Link href={`/projects/${row.project.id}`}>
                            <span>View Project</span>
                            <ArrowRight className="h-3.5 w-3.5" />
                          </Link>
                        </Button>
                      </TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          </div>

          {/* Mobile structured rows */}
          <div className="divide-y divide-border md:hidden">
            {projects.map((row) => {
              const score =
                typeof row.readinessScore === "number"
                  ? Math.round(row.readinessScore)
                  : null;
              return (
                <div key={row.project.id} className="p-4 space-y-3">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <Link
                        href={`/projects/${row.project.id}`}
                        className="font-medium text-sm text-foreground hover:text-primary block truncate"
                      >
                        {row.project.name}
                      </Link>
                      <p className="text-xs text-muted-foreground line-clamp-1 mt-0.5">
                        {row.project.summary ||
                          row.project.clientName ||
                          "No summary provided"}
                      </p>
                    </div>
                    <ProjectStatusBadge status={row.project.status} />
                  </div>

                  <div className="flex items-center justify-between gap-3">
                    <div className="flex items-center gap-2 flex-1 min-w-0">
                      <ProgressBar
                        value={score ?? 0}
                        indicatorClassName={getReadinessBarColor(
                          row.readinessBucket,
                        )}
                        className="h-1.5 flex-1"
                      />
                      <span className="text-xs font-medium tabular-nums text-muted-foreground">
                        {score !== null ? `${score}%` : "—"}
                      </span>
                    </div>
                    <Link
                      href={`/projects/${row.project.id}`}
                      className="text-xs font-medium text-primary hover:underline shrink-0"
                    >
                      View Project
                    </Link>
                  </div>
                </div>
              );
            })}
          </div>
        </>
      )}
    </section>
  );
}
