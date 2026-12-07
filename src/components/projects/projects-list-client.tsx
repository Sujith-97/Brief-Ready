"use client";

import * as React from "react";
import Link from "next/link";
import { Archive, ArrowRight, ChevronLeft, ChevronRight, FolderKanban } from "lucide-react";
import { EmptyState } from "@/components/layout/empty-state";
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
import type { Project, ProjectListResult, ProjectStatus } from "@/types";

const STATUS_BADGE_MAP: Record<
  ProjectStatus,
  { label: string; variant: "secondary" | "info" | "warning" | "success" | "outline" }
> = {
  draft: { label: "Draft", variant: "secondary" },
  analyzing: { label: "Analyzing", variant: "info" },
  awaiting_clarification: { label: "Awaiting Clarification", variant: "warning" },
  in_review: { label: "In Review", variant: "info" },
  ready: { label: "Brief Ready", variant: "success" },
  archived: { label: "Archived", variant: "outline" },
};

const FILTER_OPTIONS: Array<{ value: "" | ProjectStatus; label: string }> = [
  { value: "", label: "All Projects" },
  { value: "draft", label: "Draft" },
  { value: "in_review", label: "In Review" },
  { value: "ready", label: "Brief Ready" },
  { value: "archived", label: "Archived" },
];

export function ProjectsListClient() {
  const [statusFilter, setStatusFilter] = React.useState<"" | ProjectStatus>("");
  const [page, setPage] = React.useState(1);
  const [loading, setLoading] = React.useState(true);
  const [projects, setProjects] = React.useState<Project[]>([]);
  const [pagination, setPagination] = React.useState<
    ProjectListResult["pagination"] | null
  >(null);
  const [feedback, setFeedback] = React.useState<string | null>(null);

  const loadProjects = React.useCallback(async () => {
    setLoading(true);
    setFeedback(null);

    try {
      const params = new URLSearchParams({
        page: String(page),
        pageSize: "12",
      });
      if (statusFilter) {
        params.set("status", statusFilter);
      }

      const response = await fetch(`/api/projects?${params.toString()}`, {
        cache: "no-store",
      });
      const payload = (await response.json()) as {
        ok: boolean;
        data?: ProjectListResult;
        error?: { code?: string; message?: string };
      };

      if (!response.ok || !payload.ok || !payload.data) {
        setProjects([]);
        setPagination(null);
        if (response.status !== 401 && response.status !== 503) {
          setFeedback(
            payload.error?.message ??
              `Unable to load projects (HTTP ${response.status}).`,
          );
        }
        return;
      }

      setProjects(payload.data.projects);
      setPagination(payload.data.pagination);
    } catch {
      setFeedback("Failed to reach /api/projects.");
    } finally {
      setLoading(false);
    }
  }, [page, statusFilter]);

  React.useEffect(() => {
    void loadProjects();
  }, [loadProjects]);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-1.5">
          {FILTER_OPTIONS.map((option) => (
            <Button
              key={option.label}
              type="button"
              size="sm"
              variant={statusFilter === option.value ? "default" : "outline"}
              onClick={() => {
                setStatusFilter(option.value);
                setPage(1);
              }}
            >
              {option.label}
            </Button>
          ))}
        </div>
        {pagination ? (
          <span className="text-xs text-muted-foreground">
            {pagination.totalItems} {pagination.totalItems === 1 ? "project" : "projects"}
          </span>
        ) : null}
      </div>

      {feedback ? (
        <p
          role="status"
          className="rounded-md border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-800"
        >
          {feedback}
        </p>
      ) : null}

      {loading ? (
        <Card>
          <CardHeader>
            <CardTitle className="text-base">Loading projects...</CardTitle>
            <CardDescription>
              Fetching projects scoped to your signed-in workspace account.
            </CardDescription>
          </CardHeader>
        </Card>
      ) : projects.length === 0 ? (
        <EmptyState
          icon={FolderKanban}
          title="No projects available"
          description="Projects created via Supabase persistence will list here. You can start a new project or preview the dynamic project workspace route."
          action={
            <div className="flex flex-wrap items-center justify-center gap-3">
              <Button asChild>
                <Link href="/projects/new">Create New Project</Link>
              </Button>
              <Button asChild variant="outline">
                <Link href="/projects/00000000-0000-0000-0000-000000000000">
                  Open Workspace Shell
                </Link>
              </Button>
            </div>
          }
        />
      ) : (
        <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-3">
          {projects.map((project) => {
            const badge = STATUS_BADGE_MAP[project.status];
            return (
              <Card
                key={project.id}
                className={project.status === "archived" ? "opacity-80" : undefined}
              >
                <CardHeader className="space-y-2">
                  <div className="flex items-start justify-between gap-2">
                    <CardTitle className="text-base leading-snug">
                      {project.name}
                    </CardTitle>
                    <Badge variant={badge.variant}>
                      {project.status === "archived" ? (
                        <Archive className="h-3 w-3" />
                      ) : null}
                      <span>{badge.label}</span>
                    </Badge>
                  </div>
                  <CardDescription>
                    {project.clientName ? `Client: ${project.clientName}` : "No client specified"}
                  </CardDescription>
                </CardHeader>

                <CardContent className="text-xs text-muted-foreground space-y-2">
                  <p className="line-clamp-3">
                    {project.summary.trim() || "No project summary provided."}
                  </p>
                  {project.readinessScore !== null ? (
                    <p className="font-mono text-[11px] text-foreground">
                      Readiness: {project.readinessScore}%
                    </p>
                  ) : null}
                </CardContent>

                <CardFooter className="border-t border-border pt-3 justify-between">
                  <span className="text-[11px] text-muted-foreground">
                    Updated {new Date(project.updatedAt).toLocaleDateString()}
                  </span>
                  <Button asChild variant="outline" size="sm">
                    <Link href={`/projects/${project.id}`}>
                      <span>Open</span>
                      <ArrowRight className="h-3.5 w-3.5" />
                    </Link>
                  </Button>
                </CardFooter>
              </Card>
            );
          })}
        </div>
      )}

      {pagination && pagination.totalPages > 1 ? (
        <div className="flex items-center justify-end gap-2 pt-2">
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={page <= 1 || loading}
            onClick={() => setPage((p) => Math.max(1, p - 1))}
          >
            <ChevronLeft className="h-4 w-4" />
            <span>Previous</span>
          </Button>
          <span className="text-xs text-muted-foreground">
            Page {pagination.page} of {pagination.totalPages}
          </span>
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={!pagination.hasMore || loading}
            onClick={() => setPage((p) => p + 1)}
          >
            <span>Next</span>
            <ChevronRight className="h-4 w-4" />
          </Button>
        </div>
      ) : null}
    </div>
  );
}
