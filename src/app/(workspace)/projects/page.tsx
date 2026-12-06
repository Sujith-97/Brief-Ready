import Link from "next/link";
import { ArrowRight, FolderKanban, PlusCircle } from "lucide-react";
import {
  getReadinessBarColor,
  ProjectStatusBadge,
} from "@/components/dashboard/project-status-badge";
import { EmptyState } from "@/components/layout/empty-state";
import { PageHeader } from "@/components/layout/page-header";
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
import { getAuthenticatedUser } from "@/lib/auth/session";
import { NotImplementedServiceError, projectService } from "@/services";
import type { Project } from "@/types";
import { cn } from "@/lib/utils";

export const dynamic = "force-dynamic";

interface ProjectsPageProps {
  searchParams: Promise<{ view?: string; q?: string }>;
}

function formatDate(isoDate: string): string {
  const date = new Date(isoDate);
  if (Number.isNaN(date.getTime())) return "—";
  return new Intl.DateTimeFormat("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
  }).format(date);
}

export default async function ProjectsPage({ searchParams }: ProjectsPageProps) {
  const params = await searchParams;
  const view =
    params.view === "active" || params.view === "completed"
      ? params.view
      : "all";
  const query = params.q?.trim() ?? "";

  const authResult = await getAuthenticatedUser();
  let projects: Project[] = [];

  if (authResult.status === "authenticated") {
    try {
      projects = await projectService.listProjects({ userId: authResult.user.id });
    } catch (error) {
      if (!(error instanceof NotImplementedServiceError)) {
        throw error;
      }
    }
  }

  const filteredProjects = projects
    .filter((project) => {
      if (view === "active") {
        return project.status !== "ready" && project.status !== "archived";
      }
      if (view === "completed") {
        return project.status === "ready";
      }
      return true;
    })
    .filter((project) => {
      if (!query) return true;
      const needle = query.toLowerCase();
      return (
        project.name.toLowerCase().includes(needle) ||
        project.summary.toLowerCase().includes(needle) ||
        (project.clientName?.toLowerCase().includes(needle) ?? false)
      );
    })
    .sort(
      (a, b) =>
        new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime(),
    );

  const filterTabs = [
    { id: "all", label: "All Projects", href: "/projects" },
    { id: "active", label: "Active", href: "/projects?view=active" },
    { id: "completed", label: "Completed", href: "/projects?view=completed" },
  ] as const;

  const pageTitle =
    view === "active"
      ? "Active Projects"
      : view === "completed"
        ? "Completed Projects"
        : "Projects";

  return (
    <div className="space-y-6">
      <PageHeader
        title={pageTitle}
        description="Manage client engagements, requirement analysis, clarifications, and readiness status."
        actions={
          <Button asChild>
            <Link href="/projects/new">
              <PlusCircle className="h-4 w-4" />
              <span>Create New Project</span>
            </Link>
          </Button>
        }
      />

      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="inline-flex items-center rounded-lg border border-border bg-card p-1">
          {filterTabs.map((tab) => {
            const isActive = view === tab.id;
            return (
              <Link
                key={tab.id}
                href={tab.href}
                className={cn(
                  "rounded-md px-3 py-1.5 text-xs font-medium transition-colors",
                  isActive
                    ? "bg-accent text-accent-foreground"
                    : "text-muted-foreground hover:text-foreground",
                )}
              >
                {tab.label}
              </Link>
            );
          })}
        </div>

        {query ? (
          <div className="flex items-center gap-2 text-xs text-muted-foreground">
            <span>
              Filtering by <strong className="text-foreground">&ldquo;{query}&rdquo;</strong>
            </span>
            <Link href="/projects" className="text-primary hover:underline">
              Clear
            </Link>
          </div>
        ) : null}
      </div>

      {filteredProjects.length === 0 ? (
        <EmptyState
          icon={FolderKanban}
          title={
            query
              ? "No matching projects found"
              : view === "completed"
                ? "No completed projects yet"
                : view === "active"
                  ? "No active projects yet"
                  : "No projects yet"
          }
          description={
            query
              ? "Try adjusting your search terms or clearing the active filter."
              : "Create a project to upload client discovery notes, review extracted requirements, and evaluate brief readiness."
          }
          action={
            <div className="flex flex-wrap items-center justify-center gap-3">
              <Button asChild>
                <Link href="/projects/new">Create New Project</Link>
              </Button>
              {query || view !== "all" ? (
                <Button asChild variant="outline">
                  <Link href="/projects">View All Projects</Link>
                </Button>
              ) : null}
            </div>
          }
        />
      ) : (
        <div className="rounded-xl border border-border bg-card shadow-xs overflow-hidden">
          <Table>
            <TableHeader>
              <TableRow className="hover:bg-transparent">
                <TableHead>Project</TableHead>
                <TableHead>Client</TableHead>
                <TableHead>Status</TableHead>
                <TableHead>Readiness</TableHead>
                <TableHead>Last Updated</TableHead>
                <TableHead className="text-right">Action</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {filteredProjects.map((project) => {
                const score =
                  typeof project.readinessScore === "number"
                    ? Math.round(project.readinessScore)
                    : null;
                const bucket =
                  project.status === "ready"
                    ? "ready"
                    : project.status === "in_review"
                      ? "almost_ready"
                      : project.status === "awaiting_clarification"
                        ? "needs_clarification"
                        : "incomplete";
                return (
                  <TableRow key={project.id}>
                    <TableCell className="max-w-xs">
                      <Link
                        href={`/projects/${project.id}`}
                        className="font-medium text-foreground hover:text-primary transition-colors block truncate"
                      >
                        {project.name}
                      </Link>
                      <p className="text-xs text-muted-foreground truncate mt-0.5">
                        {project.summary || "No summary provided"}
                      </p>
                    </TableCell>
                    <TableCell className="text-xs text-muted-foreground">
                      {project.clientName || "—"}
                    </TableCell>
                    <TableCell>
                      <ProjectStatusBadge status={project.status} />
                    </TableCell>
                    <TableCell className="w-40">
                      <div className="flex items-center gap-2.5">
                        <ProgressBar
                          value={score ?? 0}
                          indicatorClassName={getReadinessBarColor(bucket)}
                          className="h-1.5 w-20"
                        />
                        <span className="text-xs font-medium tabular-nums text-muted-foreground">
                          {score !== null ? `${score}%` : "—"}
                        </span>
                      </div>
                    </TableCell>
                    <TableCell className="text-xs text-muted-foreground whitespace-nowrap">
                      {formatDate(project.updatedAt)}
                    </TableCell>
                    <TableCell className="text-right">
                      <Button asChild variant="ghost" size="sm">
                        <Link href={`/projects/${project.id}`}>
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
      )}
    </div>
  );
}
