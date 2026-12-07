import "server-only";

import { getAuthenticatedUser } from "@/lib/auth/session";
import {
  clarificationService,
  NotImplementedServiceError,
  projectService,
  requirementService,
} from "@/services";
import type {
  ClarificationQuestion,
  MissingInformation,
  Project,
  Requirement,
} from "@/types";

export interface GlobalClarificationsData {
  authStatus: "authenticated" | "unauthenticated" | "unconfigured";
  serviceAvailable: boolean;
  projects: Project[];
  clarifications: ClarificationQuestion[];
  requirements: Requirement[];
  missingInformation: MissingInformation[];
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

export async function loadAllClarificationsData(): Promise<GlobalClarificationsData> {
  const authResult = await getAuthenticatedUser();

  if (authResult.status !== "authenticated") {
    return {
      authStatus: authResult.status,
      serviceAvailable: false,
      projects: [],
      clarifications: [],
      requirements: [],
      missingInformation: [],
    };
  }

  const ctx = { userId: authResult.user.id };
  const projectsResult = await safeCall(() => projectService.listProjects(ctx), []);

  if (!projectsResult.ok || projectsResult.value.length === 0) {
    return {
      authStatus: authResult.status,
      serviceAvailable: projectsResult.ok,
      projects: projectsResult.value,
      clarifications: [],
      requirements: [],
      missingInformation: [],
    };
  }

  const perProject = await Promise.all(
    projectsResult.value.map(async (project) => {
      const [clars, reqs, gaps] = await Promise.all([
        safeCall(() => clarificationService.listByProject(ctx, project.id), []),
        safeCall(() => requirementService.listByProject(ctx, project.id), []),
        safeCall(
          () => requirementService.listMissingInfoByProject(ctx, project.id),
          [],
        ),
      ]);
      return { clars, reqs, gaps };
    }),
  );

  const serviceAvailable = perProject.some((entry) => entry.clars.ok);

  return {
    authStatus: authResult.status,
    serviceAvailable,
    projects: projectsResult.value,
    clarifications: perProject.flatMap((entry) => entry.clars.value),
    requirements: perProject.flatMap((entry) => entry.reqs.value),
    missingInformation: perProject.flatMap((entry) => entry.gaps.value),
  };
}
