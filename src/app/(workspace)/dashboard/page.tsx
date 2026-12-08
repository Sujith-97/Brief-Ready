import Link from "next/link";
import {
  ArrowRight,
  CheckSquare,
  FolderKanban,
  MessageCircleQuestion,
  PlusCircle,
  ShieldCheck,
} from "lucide-react";
import { EmptyState } from "@/components/layout/empty-state";
import { PageHeader } from "@/components/layout/page-header";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { getAuthenticatedUser } from "@/lib/auth/session";
import { projectService } from "@/services";
import type { Project } from "@/types";

export const dynamic = "force-dynamic";

export default async function DashboardPage() {
  let projects: Project[] = [];
  let totalProjects = 0;

  try {
    const auth = await getAuthenticatedUser();
    if (auth.status === "authenticated") {
      const result = await projectService.listProjectsPaginated(
        {
          userId: auth.user.id,
          supabase: auth.supabase,
        },
        { page: 1, pageSize: 50 },
      );
      projects = result.projects;
      totalProjects = result.pagination.totalItems;
    }
  } catch {
    projects = [];
    totalProjects = 0;
  }

  const awaitingClarificationCount = projects.filter(
    (project) => project.status === "awaiting_clarification",
  ).length;
  const inReviewCount = projects.filter(
    (project) => project.status === "in_review",
  ).length;
  const briefReadyCount = projects.filter(
    (project) => project.status === "ready",
  ).length;

  return (
    <div className="space-y-6">
      <PageHeader
        title="Dashboard"
        description="Overview of active projects, developer approvals, pending clarifications, and brief readiness."
        actions={
          <Button asChild>
            <Link href="/projects/new">
              <PlusCircle className="h-4 w-4" />
              <span>New Project</span>
            </Link>
          </Button>
        }
      />

      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <Card>
          <CardHeader className="pb-2">
            <CardDescription className="flex items-center justify-between">
              <span>Projects</span>
              <FolderKanban className="h-4 w-4 text-muted-foreground" />
            </CardDescription>
            <CardTitle className="text-2xl font-mono">
              {totalProjects}
            </CardTitle>
          </CardHeader>
          <CardContent className="text-xs text-muted-foreground">
            Scoped to your authenticated Supabase workspace account.
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="pb-2">
            <CardDescription className="flex items-center justify-between">
              <span>In Review</span>
              <CheckSquare className="h-4 w-4 text-muted-foreground" />
            </CardDescription>
            <CardTitle className="text-2xl font-mono">
              {inReviewCount}
            </CardTitle>
          </CardHeader>
          <CardContent className="text-xs text-muted-foreground">
            Projects with analyzed requirements undergoing developer review.
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="pb-2">
            <CardDescription className="flex items-center justify-between">
              <span>Awaiting Clarification</span>
              <MessageCircleQuestion className="h-4 w-4 text-muted-foreground" />
            </CardDescription>
            <CardTitle className="text-2xl font-mono">
              {awaitingClarificationCount}
            </CardTitle>
          </CardHeader>
          <CardContent className="text-xs text-muted-foreground">
            Open client questions and unreviewed stakeholder responses.
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="pb-2">
            <CardDescription className="flex items-center justify-between">
              <span>Brief-Ready Projects</span>
              <ShieldCheck className="h-4 w-4 text-muted-foreground" />
            </CardDescription>
            <CardTitle className="text-2xl font-mono">
              {briefReadyCount}
            </CardTitle>
          </CardHeader>
          <CardContent className="text-xs text-muted-foreground">
            Scored and validated against explainable readiness gates.
          </CardContent>
        </Card>
      </div>

      {projects.length === 0 ? (
        <EmptyState
          icon={FolderKanban}
          title="No projects stored yet"
          description="Your BriefReady workspace is initialized. Create a project or sign in with Supabase Auth to view persisted workspaces."
          action={
            <div className="flex flex-wrap items-center justify-center gap-3">
              <Button asChild>
                <Link href="/projects/new">Create Project</Link>
              </Button>
              <Button asChild variant="outline">
                <Link href="/settings">Check Environment Setup</Link>
              </Button>
            </div>
          }
        />
      ) : (
        <Card>
          <CardHeader className="flex flex-row items-center justify-between gap-2">
            <div>
              <CardTitle className="text-base">Recent Workspaces</CardTitle>
              <CardDescription>
                Open any workspace to manage sources, requirement reviews, briefs, tasks, and readiness.
              </CardDescription>
            </div>
            <Button asChild variant="outline" size="sm">
              <Link href="/projects">
                <span>View All Projects</span>
                <ArrowRight className="h-3.5 w-3.5" />
              </Link>
            </Button>
          </CardHeader>
          <CardContent>
            <ul className="divide-y divide-border">
              {projects.slice(0, 6).map((project) => (
                <li
                  key={project.id}
                  className="flex flex-wrap items-center justify-between gap-3 py-3 text-xs"
                >
                  <div className="space-y-0.5 min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-medium text-sm text-foreground">
                        {project.name}
                      </span>
                      <Badge variant="outline" className="text-[10px]">
                        {project.status.replaceAll("_", " ")}
                      </Badge>
                    </div>
                    <p className="text-muted-foreground truncate">
                      {project.clientName
                        ? `Client: ${project.clientName}`
                        : "No client specified"}
                      {project.readinessScore !== null
                        ? ` · Saved Readiness: ${project.readinessScore}%`
                        : ""}
                    </p>
                  </div>
                  <Button asChild variant="outline" size="sm">
                    <Link href={`/projects/${project.id}`}>
                      <span>Open Workspace</span>
                      <ArrowRight className="h-3.5 w-3.5" />
                    </Link>
                  </Button>
                </li>
              ))}
            </ul>
          </CardContent>
        </Card>
      )}
    </div>
  );
}
