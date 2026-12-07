import "server-only";

import { getAuthenticatedUser } from "@/lib/auth/session";
import { uuidSchema } from "@/lib/validation";
import {
  briefService,
  checklistService,
  clarificationService,
  NotImplementedServiceError,
  projectService,
  readinessService,
  requirementService,
} from "@/services";
import type {
  ChecklistTask,
  ClarificationQuestion,
  MissingInformation,
  Project,
  ReadinessAssessment,
  Requirement,
  RequirementBrief,
} from "@/types";

export interface ProjectOverviewMetrics {
  totalRequirements: number | null;
  confirmedRequirements: number | null;
  unclearRequirements: number | null;
  approvedRequirements: number | null;
  pendingApprovals: number | null;
  openGaps: number | null;
  totalClarifications: number | null;
  resolvedClarifications: number | null;
  pendingClarifications: number | null;
  totalTasks: number | null;
  completedTasks: number | null;
  readinessScore: number | null;
}

export interface ProjectOverviewData {
  authStatus: "authenticated" | "unauthenticated" | "unconfigured";
  project: Project | null;
  requirements: Requirement[];
  missingInformation: MissingInformation[];
  clarifications: ClarificationQuestion[];
  brief: RequirementBrief | null;
  checklistTasks: ChecklistTask[];
  requirementsServiceAvailable: boolean;
  clarificationsServiceAvailable: boolean;
  briefServiceAvailable: boolean;
  checklistServiceAvailable: boolean;
  readinessServiceAvailable: boolean;
  readinessAssessment: ReadinessAssessment | null;
  metrics: ProjectOverviewMetrics;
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

export async function loadProjectOverviewData(
  projectId: string,
): Promise<ProjectOverviewData> {
  const emptyMetrics: ProjectOverviewMetrics = {
    totalRequirements: null,
    confirmedRequirements: null,
    unclearRequirements: null,
    approvedRequirements: null,
    pendingApprovals: null,
    openGaps: null,
    totalClarifications: null,
    resolvedClarifications: null,
    pendingClarifications: null,
    totalTasks: null,
    completedTasks: null,
    readinessScore: null,
  };

  const idCheck = uuidSchema.safeParse(projectId);
  const authResult = await getAuthenticatedUser();

  if (!idCheck.success || authResult.status !== "authenticated") {
    return {
      authStatus: authResult.status,
      project: null,
      requirements: [],
      missingInformation: [],
      clarifications: [],
      brief: null,
      checklistTasks: [],
      requirementsServiceAvailable: false,
      clarificationsServiceAvailable: false,
      briefServiceAvailable: false,
      checklistServiceAvailable: false,
      readinessServiceAvailable: false,
      readinessAssessment: null,
      metrics: emptyMetrics,
    };
  }

  const ctx = { userId: authResult.user.id };

  const [
    projectResult,
    reqResult,
    missingInfoResult,
    clarResult,
    briefResult,
    tasksResult,
    readinessResult,
  ] = await Promise.all([
    safeCall(() => projectService.getProjectById(ctx, idCheck.data), null),
    safeCall(() => requirementService.listByProject(ctx, idCheck.data), []),
    safeCall(
      () => requirementService.listMissingInfoByProject(ctx, idCheck.data),
      [],
    ),
    safeCall(() => clarificationService.listByProject(ctx, idCheck.data), []),
    safeCall(() => briefService.getLatestBrief(ctx, idCheck.data), null),
    safeCall(() => checklistService.listByProject(ctx, idCheck.data), []),
    safeCall(() => readinessService.assessProject(ctx, idCheck.data), null),
  ]);

  const requirements = reqResult.value;
  const clarifications = clarResult.value;
  const tasks = tasksResult.value;

  const totalRequirements = reqResult.ok ? requirements.length : null;
  const confirmedRequirements = reqResult.ok
    ? requirements.filter((r) => r.classification === "confirmed").length
    : null;
  const unclearRequirements = reqResult.ok
    ? requirements.filter((r) => r.classification === "unclear").length
    : null;
  const approvedRequirements = reqResult.ok
    ? requirements.filter((r) => r.approvalStatus === "approved").length
    : null;
  const pendingApprovals = reqResult.ok
    ? requirements.filter(
        (r) =>
          r.approvalStatus === "pending" ||
          r.approvalStatus === "needs_revision",
      ).length
    : null;

  const openGaps = missingInfoResult.ok
    ? missingInfoResult.value.filter(
        (m) => m.status === "open" || m.status === "clarification_requested",
      ).length
    : null;

  const totalClarifications = clarResult.ok ? clarifications.length : null;
  const resolvedClarifications = clarResult.ok
    ? clarifications.filter((q) => q.status === "accepted").length
    : null;
  const pendingClarifications = clarResult.ok
    ? clarifications.filter(
        (q) =>
          q.status === "sent" ||
          q.status === "answered_pending_review" ||
          q.responses.some((r) => r.reviewStatus === "pending_review"),
      ).length
    : null;

  const totalTasks = tasksResult.ok ? tasks.length : null;
  const completedTasks = tasksResult.ok
    ? tasks.filter((t) => t.status === "done").length
    : null;

  const readinessScore =
    readinessResult.value?.score ?? projectResult.value?.readinessScore ?? null;

  return {
    authStatus: authResult.status,
    project: projectResult.value,
    requirements,
    missingInformation: missingInfoResult.value,
    clarifications,
    brief: briefResult.value,
    checklistTasks: tasks,
    requirementsServiceAvailable: reqResult.ok && missingInfoResult.ok,
    clarificationsServiceAvailable: clarResult.ok,
    briefServiceAvailable: briefResult.ok,
    checklistServiceAvailable: tasksResult.ok,
    readinessServiceAvailable: readinessResult.ok,
    readinessAssessment: readinessResult.value,
    metrics: {
      totalRequirements,
      confirmedRequirements,
      unclearRequirements,
      approvedRequirements,
      pendingApprovals,
      openGaps,
      totalClarifications,
      resolvedClarifications,
      pendingClarifications,
      totalTasks,
      completedTasks,
      readinessScore,
    },
  };
}
