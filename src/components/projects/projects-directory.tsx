"use client";

import * as React from "react";
import Link from "next/link";
import {
  ArrowRight,
  ArrowUpDown,
  CheckCircle2,
  Clock,
  FolderKanban,
  LayoutGrid,
  List,
  ListChecks,
  MessageCircleQuestion,
  Plus,
  Search,
  X,
} from "lucide-react";
import {
  getReadinessBarColor,
  ProjectStatusBadge,
} from "@/components/dashboard/project-status-badge";
import { EmptyState } from "@/components/layout/empty-state";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardFooter, CardHeader } from "@/components/ui/card";
import { ProgressBar } from "@/components/ui/progress";
import { Select } from "@/components/ui/select";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import type { DashboardReadinessBucket } from "@/lib/dashboard/load-dashboard-data";
import type { ProjectListItem } from "@/lib/projects/load-projects-list";
import { cn } from "@/lib/utils";
import { PROJECT_STATUSES, type ProjectStatus } from "@/types";

export interface ProjectsDirectoryProps {
  items: ProjectListItem[];
  initialView?: "all" | "active" | "completed";
  initialQuery?: string;
  authStatus: "authenticated" | "unauthenticated" | "unconfigured";
}

type SortOption = "updated_desc" | "name_asc";
type ViewMode = "grid" | "list";
type StatusFilter = "all" | "active" | ProjectStatus;

const STATUS_FILTER_LABELS: Record<ProjectStatus, string> = {
  draft: "Draft",
  analyzing: "Analyzing",
  awaiting_clarification: "Needs Clarification",
  in_review: "In Review",
  ready: "Ready",
  archived: "Archived",
};

function formatDate(isoDate: string): string {
  const date = new Date(isoDate);
  if (Number.isNaN(date.getTime())) return "—";
  return new Intl.DateTimeFormat("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
  }).format(date);
}

function getReadinessBucket(item: ProjectListItem): DashboardReadinessBucket {
  if (item.readinessStatus) {
    switch (item.readinessStatus) {
      case "ready":
        return "ready";
      case "partially_ready":
        return "almost_ready";
      case "needs_clarification":
        return "needs_clarification";
      case "not_ready":
        return "incomplete";
    }
  }

  switch (item.project.status) {
    case "ready":
      return "ready";
    case "in_review":
      return "almost_ready";
    case "awaiting_clarification":
      return "needs_clarification";
    default:
      return "incomplete";
  }
}

export function ProjectsDirectory({
  items,
  initialView = "all",
  initialQuery = "",
  authStatus,
}: ProjectsDirectoryProps) {
  const [searchQuery, setSearchQuery] = React.useState(initialQuery);
  const [statusFilter, setStatusFilter] = React.useState<StatusFilter>(() => {
    if (initialView === "active") return "active";
    if (initialView === "completed") return "ready";
    return "all";
  });
  const [sortBy, setSortBy] = React.useState<SortOption>("updated_desc");
  const [viewMode, setViewMode] = React.useState<ViewMode>("grid");

  React.useEffect(() => {
    setSearchQuery(initialQuery);
  }, [initialQuery]);

  React.useEffect(() => {
    if (initialView === "active") setStatusFilter("active");
    else if (initialView === "completed") setStatusFilter("ready");
    else setStatusFilter("all");
  }, [initialView]);

  const filteredItems = React.useMemo(() => {
    const query = searchQuery.trim().toLowerCase();

    return items
      .filter((item) => {
        if (statusFilter === "active") {
          return (
            item.project.status !== "ready" &&
            item.project.status !== "archived"
          );
        }
        if (statusFilter !== "all") {
          return item.project.status === statusFilter;
        }
        return true;
      })
      .filter((item) => {
        if (!query) return true;
        return item.project.name.toLowerCase().includes(query);
      })
      .sort((a, b) => {
        if (sortBy === "name_asc") {
          return a.project.name.localeCompare(b.project.name);
        }
        return (
          new Date(b.project.updatedAt).getTime() -
          new Date(a.project.updatedAt).getTime()
        );
      });
  }, [items, searchQuery, statusFilter, sortBy]);

  const hasActiveFilters = searchQuery.trim().length > 0 || statusFilter !== "all";

  const handleClearFilters = () => {
    setSearchQuery("");
    setStatusFilter("all");
  };

  return (
    <div className="space-y-5">
      {/* Search, filter, sort, and view controls */}
      <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
        <div className="flex flex-1 flex-col gap-2.5 sm:flex-row sm:items-center">
          <div className="relative flex-1 sm:max-w-xs">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search projects..."
              aria-label="Search projects by name"
              className="h-9 w-full rounded-md border border-input bg-card pl-9 pr-8 text-sm text-foreground shadow-xs transition-colors placeholder:text-muted-foreground focus-visible:border-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/20"
            />
            {searchQuery ? (
              <button
                type="button"
                onClick={() => setSearchQuery("")}
                aria-label="Clear search"
                className="absolute right-2.5 top-1/2 -translate-y-1/2 rounded p-0.5 text-muted-foreground hover:text-foreground cursor-pointer"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            ) : null}
          </div>

          <div className="w-full sm:w-48">
            <Select
              aria-label="Filter by project status"
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value as StatusFilter)}
            >
              <option value="all">All statuses</option>
              <option value="active">Active projects</option>
              {PROJECT_STATUSES.map((status) => (
                <option key={status} value={status}>
                  {STATUS_FILTER_LABELS[status]}
                </option>
              ))}
            </Select>
          </div>
        </div>

        <div className="flex items-center justify-between sm:justify-end gap-2.5">
          <div className="flex items-center gap-1.5">
            <ArrowUpDown className="h-3.5 w-3.5 text-muted-foreground shrink-0 hidden sm:block" />
            <Select
              aria-label="Sort projects"
              value={sortBy}
              onChange={(e) => setSortBy(e.target.value as SortOption)}
              className="w-44"
            >
              <option value="updated_desc">Recently updated</option>
              <option value="name_asc">Alphabetical (A–Z)</option>
            </Select>
          </div>

          <div
            role="group"
            aria-label="View mode"
            className="inline-flex items-center rounded-md border border-border bg-card p-0.5 shadow-xs"
          >
            <button
              type="button"
              onClick={() => setViewMode("grid")}
              aria-label="Grid view"
              aria-pressed={viewMode === "grid"}
              className={cn(
                "inline-flex h-8 w-8 items-center justify-center rounded-sm transition-colors cursor-pointer",
                viewMode === "grid"
                  ? "bg-accent text-accent-foreground"
                  : "text-muted-foreground hover:text-foreground",
              )}
            >
              <LayoutGrid className="h-4 w-4" />
            </button>
            <button
              type="button"
              onClick={() => setViewMode("list")}
              aria-label="List view"
              aria-pressed={viewMode === "list"}
              className={cn(
                "inline-flex h-8 w-8 items-center justify-center rounded-sm transition-colors cursor-pointer",
                viewMode === "list"
                  ? "bg-accent text-accent-foreground"
                  : "text-muted-foreground hover:text-foreground",
              )}
            >
              <List className="h-4 w-4" />
            </button>
          </div>
        </div>
      </div>

      {/* Results count bar */}
      {items.length > 0 ? (
        <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
          <span>
            Showing{" "}
            <strong className="font-medium text-foreground">
              {filteredItems.length}
            </strong>{" "}
            of {items.length} project{items.length === 1 ? "" : "s"}
          </span>
          {hasActiveFilters ? (
            <button
              type="button"
              onClick={handleClearFilters}
              className="font-medium text-primary hover:underline cursor-pointer"
            >
              Reset filters
            </button>
          ) : null}
        </div>
      ) : null}

      {/* Empty state or Project Grid / List */}
      {items.length === 0 ? (
        <EmptyState
          icon={FolderKanban}
          title="No projects yet"
          description={
            authStatus === "unauthenticated"
              ? "Sign in to view your saved projects or start a new project workspace."
              : "Start your first project to organize client requirements, manage clarifications, and track readiness."
          }
          action={
            <div className="flex flex-wrap items-center justify-center gap-3">
              <Button asChild>
                <Link href="/projects/new">
                  <Plus className="h-4 w-4" />
                  <span>Create Your First Project</span>
                </Link>
              </Button>
              {authStatus === "unauthenticated" ? (
                <Button asChild variant="outline">
                  <Link href="/login">Sign In</Link>
                </Button>
              ) : null}
            </div>
          }
        />
      ) : filteredItems.length === 0 ? (
        <EmptyState
          icon={Search}
          title="No matching projects"
          description="No projects match your current search query or status filter."
          action={
            <Button type="button" variant="outline" onClick={handleClearFilters}>
              Clear Filters
            </Button>
          }
        />
      ) : viewMode === "grid" ? (
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
          {filteredItems.map((item) => {
            const bucket = getReadinessBucket(item);
            const score =
              typeof item.readinessScore === "number"
                ? Math.round(item.readinessScore)
                : null;

            return (
              <Card
                key={item.project.id}
                className="group flex flex-col justify-between transition-all duration-150 hover:border-indigo-200 hover:shadow-sm"
              >
                <CardHeader className="space-y-2.5 pb-3">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0 space-y-0.5">
                      <Link
                        href={`/projects/${item.project.id}`}
                        className="block truncate text-base font-semibold text-foreground group-hover:text-primary transition-colors"
                      >
                        {item.project.name}
                      </Link>
                      {item.project.clientName ? (
                        <p className="truncate text-xs text-muted-foreground">
                          {item.project.clientName}
                        </p>
                      ) : null}
                    </div>
                    <ProjectStatusBadge status={item.project.status} />
                  </div>

                  <p className="line-clamp-2 text-xs leading-relaxed text-muted-foreground min-h-8">
                    {item.project.summary || "No project description added yet."}
                  </p>
                </CardHeader>

                <CardContent className="space-y-3.5 pb-4">
                  {/* Requirement & clarification metrics */}
                  <div className="grid grid-cols-3 gap-2 rounded-lg border border-border/80 bg-slate-50/70 px-3 py-2 text-xs">
                    <div>
                      <p className="text-[11px] text-muted-foreground flex items-center gap-1">
                        <ListChecks className="h-3 w-3 shrink-0" />
                        <span>Total</span>
                      </p>
                      <p className="font-semibold tabular-nums text-foreground mt-0.5">
                        {item.totalRequirements !== null ? item.totalRequirements : "—"}
                      </p>
                    </div>
                    <div>
                      <p className="text-[11px] text-muted-foreground flex items-center gap-1">
                        <CheckCircle2 className="h-3 w-3 shrink-0" />
                        <span>Approved</span>
                      </p>
                      <p className="font-semibold tabular-nums text-foreground mt-0.5">
                        {item.approvedRequirements !== null
                          ? item.approvedRequirements
                          : "—"}
                      </p>
                    </div>
                    <div>
                      <p className="text-[11px] text-muted-foreground flex items-center gap-1">
                        <MessageCircleQuestion className="h-3 w-3 shrink-0" />
                        <span>Pending</span>
                      </p>
                      <p className="font-semibold tabular-nums text-foreground mt-0.5">
                        {item.pendingClarifications !== null
                          ? item.pendingClarifications
                          : "—"}
                      </p>
                    </div>
                  </div>

                  {/* Readiness progress */}
                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between text-xs">
                      <span className="text-muted-foreground">Readiness</span>
                      <span className="font-medium tabular-nums text-foreground">
                        {score !== null ? `${score}%` : "Not assessed"}
                      </span>
                    </div>
                    <ProgressBar
                      value={score ?? 0}
                      indicatorClassName={getReadinessBarColor(bucket)}
                      className="h-1.5"
                      label={`Readiness for ${item.project.name}`}
                    />
                  </div>
                </CardContent>

                <CardFooter className="border-t border-border/80 pt-3 pb-3.5 flex items-center justify-between text-xs">
                  <span className="inline-flex items-center gap-1.5 text-muted-foreground">
                    <Clock className="h-3.5 w-3.5" />
                    <span>Updated {formatDate(item.project.updatedAt)}</span>
                  </span>
                  <Link
                    href={`/projects/${item.project.id}`}
                    className="inline-flex items-center gap-1 font-medium text-primary hover:underline"
                  >
                    <span>Open</span>
                    <ArrowRight className="h-3.5 w-3.5" />
                  </Link>
                </CardFooter>
              </Card>
            );
          })}
        </div>
      ) : (
        <div className="rounded-xl border border-border bg-card shadow-xs overflow-hidden">
          <div className="hidden md:block">
            <Table>
              <TableHeader>
                <TableRow className="hover:bg-transparent">
                  <TableHead>Project</TableHead>
                  <TableHead>Status</TableHead>
                  <TableHead>Requirements</TableHead>
                  <TableHead>Clarifications</TableHead>
                  <TableHead>Readiness</TableHead>
                  <TableHead>Last Updated</TableHead>
                  <TableHead className="text-right">Action</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {filteredItems.map((item) => {
                  const bucket = getReadinessBucket(item);
                  const score =
                    typeof item.readinessScore === "number"
                      ? Math.round(item.readinessScore)
                      : null;

                  return (
                    <TableRow key={item.project.id}>
                      <TableCell className="max-w-xs">
                        <Link
                          href={`/projects/${item.project.id}`}
                          className="font-medium text-foreground hover:text-primary transition-colors block truncate"
                        >
                          {item.project.name}
                        </Link>
                        <p className="text-xs text-muted-foreground truncate mt-0.5">
                          {item.project.summary ||
                            item.project.clientName ||
                            "No description"}
                        </p>
                      </TableCell>
                      <TableCell>
                        <ProjectStatusBadge status={item.project.status} />
                      </TableCell>
                      <TableCell className="text-xs tabular-nums text-muted-foreground">
                        {item.totalRequirements !== null &&
                        item.approvedRequirements !== null
                          ? `${item.approvedRequirements}/${item.totalRequirements} approved`
                          : "—"}
                      </TableCell>
                      <TableCell className="text-xs tabular-nums text-muted-foreground">
                        {item.pendingClarifications !== null
                          ? `${item.pendingClarifications} pending`
                          : "—"}
                      </TableCell>
                      <TableCell className="w-36">
                        <div className="flex items-center gap-2">
                          <ProgressBar
                            value={score ?? 0}
                            indicatorClassName={getReadinessBarColor(bucket)}
                            className="h-1.5 w-16"
                          />
                          <span className="text-xs font-medium tabular-nums text-muted-foreground">
                            {score !== null ? `${score}%` : "—"}
                          </span>
                        </div>
                      </TableCell>
                      <TableCell className="text-xs text-muted-foreground whitespace-nowrap">
                        {formatDate(item.project.updatedAt)}
                      </TableCell>
                      <TableCell className="text-right">
                        <Button asChild variant="ghost" size="sm">
                          <Link href={`/projects/${item.project.id}`}>
                            <span>Open</span>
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

          {/* Mobile list rows */}
          <div className="divide-y divide-border md:hidden">
            {filteredItems.map((item) => {
              const bucket = getReadinessBucket(item);
              const score =
                typeof item.readinessScore === "number"
                  ? Math.round(item.readinessScore)
                  : null;

              return (
                <Link
                  key={item.project.id}
                  href={`/projects/${item.project.id}`}
                  className="block p-4 space-y-2.5 hover:bg-slate-50/80 transition-colors"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <p className="font-medium text-sm text-foreground truncate">
                        {item.project.name}
                      </p>
                      <p className="text-xs text-muted-foreground line-clamp-1 mt-0.5">
                        {item.project.summary || "No description"}
                      </p>
                    </div>
                    <ProjectStatusBadge status={item.project.status} />
                  </div>
                  <div className="flex items-center justify-between gap-3 text-xs text-muted-foreground">
                    <span>Updated {formatDate(item.project.updatedAt)}</span>
                    <div className="flex items-center gap-2">
                      <ProgressBar
                        value={score ?? 0}
                        indicatorClassName={getReadinessBarColor(bucket)}
                        className="h-1.5 w-16"
                      />
                      <span className="tabular-nums font-medium">
                        {score !== null ? `${score}%` : "—"}
                      </span>
                    </div>
                  </div>
                </Link>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}
