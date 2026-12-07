import "server-only";

import { getAuthenticatedUser } from "@/lib/auth/session";
import {
  clarificationService,
  NotImplementedServiceError,
  projectService,
  readinessService,
  requirementService,
} from "@/services";
import type { Project, ReadinessStatus } from "@/types";

export interface ProjectListItem {
  project: Project;
  totalRequirements: number | null;
  approvedRequirements: number | null;
  pendingClarifications: number | null;
  readinessScore: number | null;
  readinessStatus: ReadinessStatus | null;
}

export interface ProjectsListResult {
  authStatus: "authenticated" | "unauthenticated" | "unconfigured";
  projectsServiceAvailable: boolean;
  items: ProjectListItem[];
}

async function safeCall<T>(
  fn: () => Promise<T>,
  fallback: T,
): Promise<{ ok: boolean; value: T }> {
  try {
    return { ok: true, value: await fn() };
  } catch (error) {
    if (error instanceof NotImplementedServiceError) {
      return { ok: false, value: fallback };
    }
    throw error;
  }
}

export async function loadProjectsListData(): Promise<ProjectsListResult> {
  const authResult = await getAuthenticatedUser();

  if (authResult.status !== "authenticated") {
    return {
      authStatus: authResult.status,
      projectsServiceAvailable: true,
      items: [],
    };
  }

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

  const items: ProjectListItem[] = await Promise.all(
    projects.map(async (project) => {
      const [reqResult, clarResult, readinessResult] = await Promise.all([
        safeCall(
          () => requirementService.listByProject({ userId: authResult.user.id }, project.id),
          [],
        ),
        safeCall(
          () => clarificationService.listByProject({ userId: authResult.user.id }, project.id),
          [],
        ),
        safeCall(
          () => readinessService.assessProject({ userId: authResult.user.id }, project.id),
          null,
        ),
      ]);

      const totalRequirements = reqResult.ok ? reqResult.value.length : null;
      const approvedRequirements = reqResult.ok
        ? reqResult.value.filter((r) => r.approvalStatus === "approved").length
        : null;
      const pendingClarifications = clarResult.ok
        ? clarResult.value.filter(
            (q) =>
              q.status === "sent" ||
              q.status === "answered_pending_review" ||
              q.responses.some((res) => res.reviewStatus === "pending_review"),
          ).length
        : null;

      return {
        project,
        totalRequirements,
        approvedRequirements,
        pendingClarifications,
        readinessScore: readinessResult.value?.score ?? project.readinessScore,
        readinessStatus: readinessResult.value?.status ?? null,
      };
    }),
  );

  return {
    authStatus: authResult.status,
    projectsServiceAvailable,
    items,
  };
}
