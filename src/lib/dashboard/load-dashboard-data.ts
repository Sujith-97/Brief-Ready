import "server-only";

import { getAuthenticatedUser } from "@/lib/auth/session";
import { toUserProfileSummary, type UserProfileSummary } from "@/lib/auth/user-profile";
import {
  clarificationService,
  NotImplementedServiceError,
  projectService,
  readinessService,
  requirementService,
} from "@/services";
import type {
  Project,
  ProjectStatus,
  ReadinessAssessment,
  ReadinessStatus,
} from "@/types";

export type DashboardReadinessBucket =
  | "ready"
  | "almost_ready"
  | "needs_clarification"
  | "incomplete";

export interface DashboardProjectRow {
  project: Project;
  readinessScore: number | null;
  readinessBucket: DashboardReadinessBucket;
  readinessStatus: ReadinessStatus | null;
  pendingApprovalCount: number;
  openGapCount: number;
  pendingClarificationCount: number;
}

export interface DashboardInsight {
  id: string;
  severity: "warning" | "info" | "success";
  title: string;
  description: string;
  projectId: string;
  projectName: string;
  href: string;
}

export interface DashboardStats {
  totalProjects: number;
  activeProjects: number;
  completedProjects: number;
  attentionProjects: number;
  averageReadiness: number | null;
  assessedProjectsCount: number;
  readinessDistribution: {
    ready: number;
    almostReady: number;
    needsClarification: number;
    incomplete: number;
  };
}

export interface DashboardData {
  user: UserProfileSummary | null;
  authStatus: "authenticated" | "unauthenticated" | "unconfigured";
  projectsServiceAvailable: boolean;
  recentProjects: DashboardProjectRow[];
  insights: DashboardInsight[];
  stats: DashboardStats;
}

function mapReadinessBucket(
  readiness: ReadinessAssessment | null,
  projectStatus: ProjectStatus,
): DashboardReadinessBucket {
  if (readiness) {
    switch (readiness.status) {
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

  switch (projectStatus) {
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

async function safeServiceCall<T>(fn: () => Promise<T>, fallback: T): Promise<T> {
  try {
    return await fn();
  } catch (error) {
    if (error instanceof NotImplementedServiceError) {
      return fallback;
    }
    throw error;
  }
}

export async function loadDashboardData(): Promise<DashboardData> {
  const authResult = await getAuthenticatedUser();

  if (authResult.status !== "authenticated") {
    return {
      user: null,
      authStatus: authResult.status,
      projectsServiceAvailable: true,
      recentProjects: [],
      insights: [],
      stats: {
        totalProjects: 0,
        activeProjects: 0,
        completedProjects: 0,
        attentionProjects: 0,
        averageReadiness: null,
        assessedProjectsCount: 0,
        readinessDistribution: {
          ready: 0,
          almostReady: 0,
          needsClarification: 0,
          incomplete: 0,
        },
      },
    };
  }

  const user = toUserProfileSummary(authResult.user);
  let projects: Project[] = [];
  let projectsServiceAvailable = true;

  try {
    projects = await projectService.listProjects({ userId: authResult.user.id });
  } catch (error) {
    if (error instanceof NotImplementedServiceError) {
      projectsServiceAvailable = false;
    } else {
      throw error;
    }
  }

  const sortedProjects = [...projects].sort(
    (a, b) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime(),
  );

  const enrichedRows: DashboardProjectRow[] = await Promise.all(
    sortedProjects.slice(0, 12).map(async (project) => {
      const [assessment, requirements, missingInfo, clarifications] =
        await Promise.all([
          safeServiceCall(
            () => readinessService.assessProject({ userId: authResult.user.id }, project.id),
            null,
          ),
          safeServiceCall(
            () => requirementService.listByProject({ userId: authResult.user.id }, project.id),
            [],
          ),
          safeServiceCall(
            () =>
              requirementService.listMissingInfoByProject(
                { userId: authResult.user.id },
                project.id,
              ),
            [],
          ),
          safeServiceCall(
            () => clarificationService.listByProject({ userId: authResult.user.id }, project.id),
            [],
          ),
        ]);

      const pendingApprovalCount = requirements.filter(
        (req) => req.approvalStatus === "pending" || req.approvalStatus === "needs_revision",
      ).length;

      const openGapCount = missingInfo.filter(
        (item) => item.status === "open" || item.status === "clarification_requested",
      ).length;

      const pendingClarificationCount = clarifications.filter(
        (q) =>
          q.status === "answered_pending_review" ||
          q.status === "sent" ||
          q.responses.some((r) => r.reviewStatus === "pending_review"),
      ).length;

      const readinessScore = assessment?.score ?? project.readinessScore;
      const readinessBucket = mapReadinessBucket(assessment, project.status);

      return {
        project,
        readinessScore,
        readinessBucket,
        readinessStatus: assessment?.status ?? null,
        pendingApprovalCount,
        openGapCount,
        pendingClarificationCount,
      };
    }),
  );

  const enrichedMap = new Map(enrichedRows.map((row) => [row.project.id, row]));

  let activeProjects = 0;
  let completedProjects = 0;
  let attentionProjects = 0;
  const distribution = {
    ready: 0,
    almostReady: 0,
    needsClarification: 0,
    incomplete: 0,
  };
  const scores: number[] = [];

  for (const project of sortedProjects) {
    const row = enrichedMap.get(project.id);
    const bucket = row?.readinessBucket ?? mapReadinessBucket(null, project.status);
    const score = row?.readinessScore ?? project.readinessScore;

    if (project.status === "ready") {
      completedProjects += 1;
    } else if (project.status !== "archived") {
      activeProjects += 1;
    }

    const needsAttention =
      project.status === "awaiting_clarification" ||
      project.status === "in_review" ||
      (row ? row.openGapCount > 0 || row.pendingClarificationCount > 0 || row.pendingApprovalCount > 0 : false);

    if (needsAttention) {
      attentionProjects += 1;
    }

    if (bucket === "ready") distribution.ready += 1;
    else if (bucket === "almost_ready") distribution.almostReady += 1;
    else if (bucket === "needs_clarification") distribution.needsClarification += 1;
    else distribution.incomplete += 1;

    if (typeof score === "number") {
      scores.push(score);
    }
  }

  const averageReadiness =
    scores.length > 0
      ? Math.round(scores.reduce((sum, val) => sum + val, 0) / scores.length)
      : null;

  const insights: DashboardInsight[] = [];
  for (const row of enrichedRows) {
    if (row.pendingClarificationCount > 0 || row.project.status === "awaiting_clarification") {
      insights.push({
        id: `clarification-${row.project.id}`,
        severity: "warning",
        title: "Clarifications awaiting resolution",
        description:
          row.pendingClarificationCount > 0
            ? `${row.pendingClarificationCount} clarification item(s) need stakeholder response or developer review.`
            : "Project is awaiting client clarification before brief sign-off.",
        projectId: row.project.id,
        projectName: row.project.name,
        href: `/projects/${row.project.id}`,
      });
    }

    if (row.openGapCount > 0) {
      insights.push({
        id: `gaps-${row.project.id}`,
        severity: "warning",
        title: "Missing project information detected",
        description: `${row.openGapCount} unresolved information gap(s) should be addressed before development.`,
        projectId: row.project.id,
        projectName: row.project.name,
        href: `/projects/${row.project.id}`,
      });
    }

    if (row.pendingApprovalCount > 0) {
      insights.push({
        id: `approvals-${row.project.id}`,
        severity: "info",
        title: "Requirements pending approval",
        description: `${row.pendingApprovalCount} extracted requirement(s) require developer review.`,
        projectId: row.project.id,
        projectName: row.project.name,
        href: `/projects/${row.project.id}`,
      });
    }

    if (
      typeof row.readinessScore === "number" &&
      row.readinessScore >= 70 &&
      row.readinessScore < 100 &&
      row.readinessBucket !== "ready"
    ) {
      insights.push({
        id: `approaching-${row.project.id}`,
        severity: "success",
        title: "Approaching brief readiness",
        description: `Currently at ${Math.round(row.readinessScore)}% readiness — resolve remaining review items to finalize.`,
        projectId: row.project.id,
        projectName: row.project.name,
        href: `/projects/${row.project.id}`,
      });
    }
  }

  return {
    user,
    authStatus: authResult.status,
    projectsServiceAvailable,
    recentProjects: enrichedRows.slice(0, 6),
    insights: insights.slice(0, 5),
    stats: {
      totalProjects: sortedProjects.length,
      activeProjects,
      completedProjects,
      attentionProjects,
      averageReadiness,
      assessedProjectsCount: scores.length,
      readinessDistribution: distribution,
    },
  };
}
