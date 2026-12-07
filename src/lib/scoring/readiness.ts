import {
  isRequirementExcludedFromReadiness,
  requiresDeveloperClarificationReview,
} from "@/lib/domain-guards";
import type {
  BriefStatus,
  ChecklistTaskStatus,
  ClarificationResponse,
  ClarificationReviewStatus,
  ClarificationStatus,
  DeveloperApprovalStatus,
  ExplainableReadinessAssessment,
  MissingInformation,
  MissingInfoSeverity,
  MissingInfoStatus,
  ReadinessAssessment,
  ReadinessChecklistCoverageDimension,
  ReadinessClarificationReviewDimension,
  ReadinessDimensionHealth,
  ReadinessDimensions,
  ReadinessMetrics,
  ReadinessMissingInformationDimension,
  ReadinessNextAction,
  ReadinessProjectBriefDimension,
  ReadinessReason,
  ReadinessRequirementApprovalDimension,
  ReadinessScoreBreakdown,
  ReadinessScoreComponent,
  ReadinessStatus,
  Requirement,
  RequirementClassification,
} from "@/types";
import { computeBriefFreshness } from "./brief-freshness";

export { computeBriefFreshness } from "./brief-freshness";

export interface BuildReadinessMetricsInput {
  requirements: Array<
    Pick<Requirement, "classification" | "approvalStatus">
  >;
  missingInformation: Array<Pick<MissingInformation, "status">>;
  clarificationResponses: Array<Pick<ClarificationResponse, "reviewStatus">>;
  checklistTaskCount: number;
}

/**
 * Aggregates readiness counts while excluding rejected and superseded requirements
 * from the active approval denominator.
 */
export function buildReadinessMetrics(
  input: BuildReadinessMetricsInput,
): ReadinessMetrics {
  const activeRequirements = input.requirements.filter(
    (requirement) => !isRequirementExcludedFromReadiness(requirement),
  );

  return {
    totalRequirements: activeRequirements.length,
    confirmedRequirements: activeRequirements.filter(
      (requirement) => requirement.classification === "confirmed",
    ).length,
    unclearRequirements: activeRequirements.filter(
      (requirement) => requirement.classification === "unclear",
    ).length,
    approvedRequirements: activeRequirements.filter(
      (requirement) => requirement.approvalStatus === "approved",
    ).length,
    openMissingInfoCount: input.missingInformation.filter(
      (item) => item.status === "open",
    ).length,
    pendingClarificationReviewCount: input.clarificationResponses.filter(
      (response) => requiresDeveloperClarificationReview(response),
    ).length,
    checklistTaskCount: Math.max(0, Math.trunc(input.checklistTaskCount)),
    rejectedRequirements: input.requirements.filter(
      (requirement) => requirement.approvalStatus === "rejected",
    ).length,
    supersededRequirements: input.requirements.filter(
      (requirement) => requirement.approvalStatus === "superseded",
    ).length,
  };
}

function readSafeNonNegativeInt(
  record: Record<string, unknown>,
  key: keyof ReadinessMetrics,
): number {
  const value = record[key];
  return typeof value === "number" && Number.isFinite(value) && value >= 0
    ? Math.trunc(value)
    : 0;
}

/**
 * Safely hydrates persisted `readiness_assessments.metrics` JSON (including legacy `{}`
 * snapshots created prior to migration 000004) into a complete `ReadinessMetrics` object.
 */
export function normalizeReadinessMetrics(raw: unknown): ReadinessMetrics {
  const record =
    raw && typeof raw === "object" && !Array.isArray(raw)
      ? (raw as Record<string, unknown>)
      : {};

  return {
    totalRequirements: readSafeNonNegativeInt(record, "totalRequirements"),
    confirmedRequirements: readSafeNonNegativeInt(
      record,
      "confirmedRequirements",
    ),
    unclearRequirements: readSafeNonNegativeInt(record, "unclearRequirements"),
    approvedRequirements: readSafeNonNegativeInt(
      record,
      "approvedRequirements",
    ),
    openMissingInfoCount: readSafeNonNegativeInt(
      record,
      "openMissingInfoCount",
    ),
    pendingClarificationReviewCount: readSafeNonNegativeInt(
      record,
      "pendingClarificationReviewCount",
    ),
    checklistTaskCount: readSafeNonNegativeInt(record, "checklistTaskCount"),
    ...(record.rejectedRequirements !== undefined
      ? {
          rejectedRequirements: readSafeNonNegativeInt(
            record,
            "rejectedRequirements",
          ),
        }
      : {}),
    ...(record.supersededRequirements !== undefined
      ? {
          supersededRequirements: readSafeNonNegativeInt(
            record,
            "supersededRequirements",
          ),
        }
      : {}),
  };
}

export interface ReadinessEvaluationInput {
  projectId: string;
  metrics: ReadinessMetrics;
  assessedAt?: string;
}

/**
 * Count-only starter readiness evaluator kept for low-level metric contract checks.
 */
export function evaluateStarterReadiness(
  input: ReadinessEvaluationInput,
): ReadinessAssessment {
  const { projectId, metrics } = input;
  const reasons: ReadinessReason[] = [];

  if (metrics.totalRequirements === 0) {
    reasons.push({
      code: "NO_REQUIREMENTS_EXTRACTED",
      severity: "blocker",
      title: "No requirements analyzed yet",
      detail:
        "Run requirement analysis on the project brief or notes before readiness can be evaluated.",
      affectedCount: 0,
    });

    return {
      projectId,
      score: 0,
      status: "not_ready",
      isBriefReady: false,
      metrics,
      reasons,
      assessedAt: input.assessedAt ?? new Date().toISOString(),
    };
  }

  const unapprovedCount =
    metrics.totalRequirements - metrics.approvedRequirements;

  if (metrics.approvedRequirements === 0) {
    reasons.push({
      code: "NO_APPROVED_REQUIREMENTS",
      severity: "blocker",
      title: "No developer-approved requirements",
      detail:
        "AI-confirmed requirements still require explicit developer approval before generating tasks or finalizing a brief.",
      affectedCount: metrics.totalRequirements,
    });
  } else if (unapprovedCount > 0) {
    reasons.push({
      code: "UNAPPROVED_REQUIREMENTS_REMAIN",
      severity: "warning",
      title: "Unapproved requirements pending review",
      detail: `${unapprovedCount} requirement(s) still require developer review and approval.`,
      affectedCount: unapprovedCount,
    });
  } else {
    reasons.push({
      code: "ALL_REQUIREMENTS_APPROVED",
      severity: "pass",
      title: "All requirements developer-approved",
      detail: `All ${metrics.approvedRequirements} requirement(s) have passed developer review.`,
      affectedCount: metrics.approvedRequirements,
    });
  }

  if (metrics.openMissingInfoCount > 0) {
    reasons.push({
      code: "OPEN_MISSING_INFORMATION",
      severity: "blocker",
      title: "Open missing decisions remain",
      detail: `${metrics.openMissingInfoCount} missing decision(s) must be clarified or resolved.`,
      affectedCount: metrics.openMissingInfoCount,
    });
  } else {
    reasons.push({
      code: "NO_OPEN_MISSING_INFORMATION",
      severity: "pass",
      title: "No open missing decisions",
      detail: "All detected information gaps are resolved or dismissed.",
    });
  }

  if (metrics.pendingClarificationReviewCount > 0) {
    reasons.push({
      code: "CLARIFICATIONS_PENDING_DEVELOPER_REVIEW",
      severity: "blocker",
      title: "Clarification responses await developer review",
      detail: `${metrics.pendingClarificationReviewCount} client clarification response(s) must be reviewed by a developer.`,
      affectedCount: metrics.pendingClarificationReviewCount,
    });
  }

  const hasBlockers = reasons.some((reason) => reason.severity === "blocker");
  const approvalRatio =
    metrics.totalRequirements > 0
      ? metrics.approvedRequirements / metrics.totalRequirements
      : 0;

  let score = Math.round(approvalRatio * 70);
  if (metrics.openMissingInfoCount === 0) score += 20;
  if (metrics.pendingClarificationReviewCount === 0) score += 10;
  score = Math.max(0, Math.min(100, score));

  let status: ReadinessStatus = "ready";
  if (metrics.approvedRequirements === 0) {
    status = "not_ready";
  } else if (
    metrics.openMissingInfoCount > 0 ||
    metrics.pendingClarificationReviewCount > 0
  ) {
    status = "needs_clarification";
  } else if (hasBlockers || unapprovedCount > 0) {
    status = "partially_ready";
  }

  return {
    projectId,
    score,
    status,
    isBriefReady: status === "ready" && !hasBlockers,
    metrics,
    reasons,
    assessedAt: input.assessedAt ?? new Date().toISOString(),
  };
}

export interface ExplainableReadinessInput {
  projectId: string;
  requirements: ReadonlyArray<{
    id: string;
    code: string;
    title: string;
    classification: RequirementClassification;
    approvalStatus: DeveloperApprovalStatus;
  }>;
  missingInformation: ReadonlyArray<{
    id: string;
    title: string;
    severity: MissingInfoSeverity;
    status: MissingInfoStatus;
    relatedRequirementIds: readonly string[];
  }>;
  clarificationQuestions: ReadonlyArray<{
    id: string;
    status: ClarificationStatus;
  }>;
  clarificationResponses: ReadonlyArray<{
    id: string;
    reviewStatus: ClarificationReviewStatus;
    reviewedAt: string | null;
  }>;
  checklistTasks: ReadonlyArray<{
    id: string;
    requirementId: string;
    status: ChecklistTaskStatus;
  }>;
  brief: {
    id: string;
    version: number;
    status: BriefStatus;
    generatedAt: string;
    approvedRequirementIds: readonly string[];
    unresolvedMissingInfoIds: readonly string[];
  } | null;
  assessedAt?: string;
}

const BLOCKER_SCORE_CEILING = 69;
const WARNING_SCORE_CEILING = 95;

/**
 * Evaluates full 5-dimension deterministic readiness from persisted PostgreSQL records:
 * 1. Requirement Approval (45 pts; active scope only, excluding rejected/superseded)
 * 2. Missing Information (20 pts; severity + status distinguishes blocking vs informational)
 * 3. Clarification Review (15 pts; pending_review/needs_followup block evidence & readiness)
 * 4. Checklist Coverage (10 pts; every approved requirement must have >= 1 linked task)
 * 5. Project Brief (10 pts; exists, fresh vs stale, finalized/ready_for_review vs draft)
 *
 * When any hard blocker is present, total score is capped at <= 69 so weighted
 * completeness can never conceal an unresolved blocker.
 */
export function evaluateExplainableReadiness(
  input: ExplainableReadinessInput,
): ExplainableReadinessAssessment {
  const assessedAt = input.assessedAt ?? new Date().toISOString();
  const metrics = buildReadinessMetrics({
    requirements: [...input.requirements],
    missingInformation: [...input.missingInformation],
    clarificationResponses: [...input.clarificationResponses],
    checklistTaskCount: input.checklistTasks.length,
  });

  // Dimension A: Requirement Approval (active denominator excludes rejected & superseded)
  const rejectedReqs = input.requirements.filter(
    (r) => r.approvalStatus === "rejected",
  );
  const supersededReqs = input.requirements.filter(
    (r) => r.approvalStatus === "superseded",
  );
  const activeReqs = input.requirements.filter(
    (r) => !isRequirementExcludedFromReadiness(r),
  );
  const approvedReqs = activeReqs.filter((r) => r.approvalStatus === "approved");
  const pendingReqs = activeReqs.filter((r) => r.approvalStatus === "pending");
  const needsRevisionReqs = activeReqs.filter(
    (r) => r.approvalStatus === "needs_revision",
  );

  const reqStatus: ReadinessDimensionHealth =
    approvedReqs.length === 0
      ? "blocked"
      : pendingReqs.length > 0 || needsRevisionReqs.length > 0
        ? "warning"
        : "pass";

  const requirementApproval: ReadinessRequirementApprovalDimension = {
    status: reqStatus,
    activeTotal: activeReqs.length,
    approvedCount: approvedReqs.length,
    pendingCount: pendingReqs.length,
    needsRevisionCount: needsRevisionReqs.length,
    rejectedCount: rejectedReqs.length,
    supersededCount: supersededReqs.length,
    confirmedActiveCount: activeReqs.filter(
      (r) => r.classification === "confirmed",
    ).length,
    unclearActiveCount: activeReqs.filter((r) => r.classification === "unclear")
      .length,
    approvedIds: approvedReqs.map((r) => r.id),
    pendingIds: pendingReqs.map((r) => r.id),
    needsRevisionIds: needsRevisionReqs.map((r) => r.id),
    rejectedIds: rejectedReqs.map((r) => r.id),
    supersededIds: supersededReqs.map((r) => r.id),
  };

  // Dimension B: Missing Information (blocking decisions vs informational gaps)
  const activeIdSet = new Set(activeReqs.map((r) => r.id));
  const openGaps = input.missingInformation.filter((m) => m.status === "open");
  const clarificationRequestedGaps = input.missingInformation.filter(
    (m) => m.status === "clarification_requested",
  );
  const resolvedGaps = input.missingInformation.filter(
    (m) => m.status === "resolved",
  );
  const dismissedGaps = input.missingInformation.filter(
    (m) => m.status === "dismissed",
  );
  const unresolvedGaps = [...openGaps, ...clarificationRequestedGaps];

  const blockingGaps = unresolvedGaps.filter((gap) => {
    if (gap.severity === "critical" || gap.severity === "high") {
      return true;
    }
    if (gap.severity === "medium") {
      return (
        gap.status === "open" ||
        gap.relatedRequirementIds.some((reqId) => activeIdSet.has(reqId))
      );
    }
    return false;
  });
  const blockingIdSet = new Set(blockingGaps.map((gap) => gap.id));
  const informationalGaps = unresolvedGaps.filter(
    (gap) => !blockingIdSet.has(gap.id),
  );

  const missingStatus: ReadinessDimensionHealth =
    blockingGaps.length > 0
      ? "blocked"
      : informationalGaps.length > 0
        ? "warning"
        : "pass";

  const missingInformation: ReadinessMissingInformationDimension = {
    status: missingStatus,
    total: input.missingInformation.length,
    openCount: openGaps.length,
    clarificationRequestedCount: clarificationRequestedGaps.length,
    resolvedCount: resolvedGaps.length,
    dismissedCount: dismissedGaps.length,
    blockingCount: blockingGaps.length,
    informationalCount: informationalGaps.length,
    criticalOpenCount: unresolvedGaps.filter((g) => g.severity === "critical")
      .length,
    highOpenCount: unresolvedGaps.filter((g) => g.severity === "high").length,
    mediumOpenCount: unresolvedGaps.filter((g) => g.severity === "medium")
      .length,
    lowOpenCount: unresolvedGaps.filter((g) => g.severity === "low").length,
    blockingIds: blockingGaps.map((g) => g.id),
    informationalIds: informationalGaps.map((g) => g.id),
  };

  // Dimension C: Clarification Review
  const draftQuestions = input.clarificationQuestions.filter(
    (q) => q.status === "draft",
  );
  const sentQuestions = input.clarificationQuestions.filter(
    (q) => q.status === "sent",
  );
  const answeredPendingQuestions = input.clarificationQuestions.filter(
    (q) => q.status === "answered_pending_review",
  );
  const pendingReviewResponses = input.clarificationResponses.filter(
    (r) => r.reviewStatus === "pending_review",
  );
  const needsFollowupResponses = input.clarificationResponses.filter(
    (r) => r.reviewStatus === "needs_followup",
  );
  const acceptedResponses = input.clarificationResponses.filter(
    (r) => r.reviewStatus === "approved",
  );
  const rejectedResponses = input.clarificationResponses.filter(
    (r) => r.reviewStatus === "rejected",
  );
  const unresolvedResponseReviews = [
    ...pendingReviewResponses,
    ...needsFollowupResponses,
  ];
  const awaitingQuestions = [...draftQuestions, ...sentQuestions];

  const clarificationStatus: ReadinessDimensionHealth =
    unresolvedResponseReviews.length > 0
      ? "blocked"
      : awaitingQuestions.length > 0
        ? "warning"
        : "pass";

  const clarificationReview: ReadinessClarificationReviewDimension = {
    status: clarificationStatus,
    totalQuestions: input.clarificationQuestions.length,
    draftQuestionsCount: draftQuestions.length,
    awaitingResponseQuestionsCount: sentQuestions.length,
    answeredPendingReviewQuestionsCount: answeredPendingQuestions.length,
    totalResponses: input.clarificationResponses.length,
    pendingReviewResponsesCount: pendingReviewResponses.length,
    needsFollowupResponsesCount: needsFollowupResponses.length,
    acceptedResponsesCount: acceptedResponses.length,
    rejectedResponsesCount: rejectedResponses.length,
    pendingResponseIds: unresolvedResponseReviews.map((r) => r.id),
    awaitingQuestionIds: awaitingQuestions.map((q) => q.id),
  };

  // Dimension D: Checklist Coverage (canonical requirementId relationship)
  const taskCountsByReq = new Map<string, number>();
  for (const task of input.checklistTasks) {
    taskCountsByReq.set(
      task.requirementId,
      (taskCountsByReq.get(task.requirementId) ?? 0) + 1,
    );
  }
  const coveredApprovedReqs = approvedReqs.filter(
    (req) => (taskCountsByReq.get(req.id) ?? 0) > 0,
  );
  const uncoveredApprovedReqs = approvedReqs.filter(
    (req) => (taskCountsByReq.get(req.id) ?? 0) === 0,
  );
  const reqStatusById = new Map(
    input.requirements.map((req) => [req.id, req.approvalStatus]),
  );
  const staleTasks = input.checklistTasks.filter(
    (task) => reqStatusById.get(task.requirementId) !== "approved",
  );
  const completedTasksCount = input.checklistTasks.filter(
    (t) => t.status === "done",
  ).length;
  const inProgressTasksCount = input.checklistTasks.filter(
    (t) => t.status === "in_progress",
  ).length;
  const blockedTasksCount = input.checklistTasks.filter(
    (t) => t.status === "blocked",
  ).length;
  const todoTasksCount = input.checklistTasks.filter(
    (t) => t.status === "todo",
  ).length;

  const checklistStatus: ReadinessDimensionHealth =
    approvedReqs.length === 0 || uncoveredApprovedReqs.length > 0
      ? "blocked"
      : staleTasks.length > 0 || blockedTasksCount > 0
        ? "warning"
        : "pass";

  const checklistCoverage: ReadinessChecklistCoverageDimension = {
    status: checklistStatus,
    approvedRequirementsCount: approvedReqs.length,
    coveredApprovedRequirementCount: coveredApprovedReqs.length,
    uncoveredApprovedRequirementCount: uncoveredApprovedReqs.length,
    uncoveredApprovedRequirementIds: uncoveredApprovedReqs.map((r) => r.id),
    totalTasks: input.checklistTasks.length,
    completedTasksCount,
    inProgressTasksCount,
    blockedTasksCount,
    todoTasksCount,
    staleRequirementTaskCount: staleTasks.length,
    staleTaskIds: staleTasks.map((t) => t.id),
  };

  // Dimension E: Project Brief & Shared Freshness Calculation
  const briefFreshness = input.brief
    ? computeBriefFreshness({
        brief: input.brief,
        requirements: input.requirements,
        missingInformation: input.missingInformation,
        clarificationResponses: input.clarificationResponses,
      })
    : null;
  const isBriefStale = Boolean(briefFreshness?.hasUpdatesSinceGenerated);
  const briefHealth: ReadinessDimensionHealth = !input.brief || isBriefStale
    ? "blocked"
    : input.brief.status === "draft"
      ? "warning"
      : "pass";

  const projectBrief: ReadinessProjectBriefDimension = {
    status: briefHealth,
    exists: Boolean(input.brief),
    briefId: input.brief?.id ?? null,
    version: input.brief?.version ?? null,
    briefStatus: input.brief?.status ?? null,
    isStale: isBriefStale,
    freshness: briefFreshness,
  };

  const dimensions: ReadinessDimensions = {
    requirementApproval,
    missingInformation,
    clarificationReview,
    checklistCoverage,
    projectBrief,
  };

  // Collect structured blockers, warnings, and passing checks
  const reasons: ReadinessReason[] = [];
  const nextSteps: ReadinessNextAction[] = [];

  if (activeReqs.length === 0) {
    reasons.push({
      code: "NO_REQUIREMENTS_EXTRACTED",
      severity: "blocker",
      dimension: "requirement_approval",
      targetTab: "overview",
      title: "No active requirements analyzed yet",
      detail:
        rejectedReqs.length + supersededReqs.length > 0
          ? `No active requirements remain (${rejectedReqs.length} rejected, ${supersededReqs.length} superseded excluded from scope). Re-run analysis or add source instructions.`
          : "Add source inputs and run requirement analysis before evaluating readiness.",
      affectedCount: 0,
    });
    nextSteps.push({
      id: "step-run-analysis",
      priority: "blocker",
      dimension: "requirement_approval",
      title: "Run requirement analysis",
      detail:
        "Upload or review client source material and run requirement extraction.",
      targetTab: "overview",
      affectedIds: [],
    });
  } else if (approvedReqs.length === 0) {
    reasons.push({
      code: "NO_APPROVED_REQUIREMENTS",
      severity: "blocker",
      dimension: "requirement_approval",
      targetTab: "requirements",
      targetIds: activeReqs.map((r) => r.id),
      title: "No developer-approved requirements",
      detail: `${activeReqs.length} active requirement(s) exist, but none have been approved by a developer. AI-confirmed status does not grant readiness.`,
      affectedCount: activeReqs.length,
    });
    nextSteps.push({
      id: "step-approve-requirements",
      priority: "blocker",
      dimension: "requirement_approval",
      title: "Review and approve requirements",
      detail: `Review the ${activeReqs.length} active requirement(s) and approve confirmed project scope.`,
      targetTab: "requirements",
      affectedIds: activeReqs.map((r) => r.id),
    });
  } else if (pendingReqs.length > 0 || needsRevisionReqs.length > 0) {
    const unapprovedIds = [...pendingReqs, ...needsRevisionReqs].map(
      (r) => r.id,
    );
    reasons.push({
      code: "UNAPPROVED_REQUIREMENTS_REMAIN",
      severity: "warning",
      dimension: "requirement_approval",
      targetTab: "requirements",
      targetIds: unapprovedIds,
      title: "Active requirements still awaiting developer sign-off",
      detail: `${pendingReqs.length} pending and ${needsRevisionReqs.length} needing revision remain out of ${activeReqs.length} active requirement(s) (${rejectedReqs.length} rejected and ${supersededReqs.length} superseded excluded from denominator).`,
      affectedCount: unapprovedIds.length,
    });
    nextSteps.push({
      id: "step-finish-requirement-review",
      priority: "recommended",
      dimension: "requirement_approval",
      title: "Complete review of remaining active requirements",
      detail: `Approve or reject the remaining ${unapprovedIds.length} active requirement(s) before final brief handoff.`,
      targetTab: "requirements",
      affectedIds: unapprovedIds,
    });
  } else {
    reasons.push({
      code: "ALL_REQUIREMENTS_APPROVED",
      severity: "pass",
      dimension: "requirement_approval",
      targetTab: "requirements",
      title: "All active requirements approved",
      detail: `All ${approvedReqs.length} active requirement(s) are developer-approved (${rejectedReqs.length} rejected, ${supersededReqs.length} superseded excluded from denominator).`,
      affectedCount: approvedReqs.length,
    });
  }

  if (blockingGaps.length > 0) {
    reasons.push({
      code: "BLOCKING_MISSING_INFORMATION",
      severity: "blocker",
      dimension: "missing_information",
      targetTab: "clarifications",
      targetIds: blockingGaps.map((g) => g.id),
      title: "Unresolved blocking missing decisions",
      detail: `${blockingGaps.length} critical/high or scope-linked missing decision(s) remain unresolved (${openGaps.length} open, ${clarificationRequestedGaps.length} clarification requested).`,
      affectedCount: blockingGaps.length,
    });
    nextSteps.push({
      id: "step-resolve-blocking-gaps",
      priority: "blocker",
      dimension: "missing_information",
      title: "Resolve blocking missing decisions",
      detail: `Clarify, resolve, or dismiss the ${blockingGaps.length} blocking information gap(s).`,
      targetTab: "clarifications",
      affectedIds: blockingGaps.map((g) => g.id),
    });
  } else if (informationalGaps.length > 0) {
    reasons.push({
      code: "ADVISORY_MISSING_INFORMATION",
      severity: "warning",
      dimension: "missing_information",
      targetTab: "clarifications",
      targetIds: informationalGaps.map((g) => g.id),
      title: "Non-blocking informational gaps remain",
      detail: `${informationalGaps.length} low-priority or informational gap(s) remain open without blocking core scope readiness.`,
      affectedCount: informationalGaps.length,
    });
  } else {
    reasons.push({
      code: "NO_BLOCKING_MISSING_INFORMATION",
      severity: "pass",
      dimension: "missing_information",
      targetTab: "clarifications",
      title: "No unresolved blocking missing decisions",
      detail: `All detected project decisions are settled (${resolvedGaps.length} resolved, ${dismissedGaps.length} dismissed).`,
    });
  }

  if (unresolvedResponseReviews.length > 0) {
    reasons.push({
      code: "CLARIFICATIONS_PENDING_DEVELOPER_REVIEW",
      severity: "blocker",
      dimension: "clarification_review",
      targetTab: "clarifications",
      targetIds: unresolvedResponseReviews.map((r) => r.id),
      title: "Clarification responses await developer review",
      detail: `${pendingReviewResponses.length} pending-review and ${needsFollowupResponses.length} follow-up clarification response(s) must be accepted or rejected by a developer and cannot be treated as evidence yet.`,
      affectedCount: unresolvedResponseReviews.length,
    });
    nextSteps.push({
      id: "step-review-clarification-responses",
      priority: "blocker",
      dimension: "clarification_review",
      title: "Review pending client clarification responses",
      detail: `Accept or reject ${unresolvedResponseReviews.length} unreviewed client response(s) and link explicit target requirements.`,
      targetTab: "clarifications",
      affectedIds: unresolvedResponseReviews.map((r) => r.id),
    });
  } else if (awaitingQuestions.length > 0) {
    reasons.push({
      code: "CLARIFICATION_QUESTIONS_AWAITING_RESPONSE",
      severity: "warning",
      dimension: "clarification_review",
      targetTab: "clarifications",
      targetIds: awaitingQuestions.map((q) => q.id),
      title: "Clarification questions awaiting client response",
      detail: `${draftQuestions.length} draft and ${sentQuestions.length} sent clarification question(s) have no client reply yet.`,
      affectedCount: awaitingQuestions.length,
    });
    nextSteps.push({
      id: "step-track-sent-questions",
      priority: "recommended",
      dimension: "clarification_review",
      title: "Follow up on open clarification questions",
      detail: `Send draft questions or record responses for ${awaitingQuestions.length} open question(s).`,
      targetTab: "clarifications",
      affectedIds: awaitingQuestions.map((q) => q.id),
    });
  } else {
    reasons.push({
      code: "CLARIFICATIONS_REVIEW_CLEAR",
      severity: "pass",
      dimension: "clarification_review",
      targetTab: "clarifications",
      title: "All clarification responses reviewed",
      detail: `${acceptedResponses.length} accepted and ${rejectedResponses.length} rejected clarification response(s); zero awaiting developer review.`,
    });
  }

  if (approvedReqs.length > 0 && uncoveredApprovedReqs.length > 0) {
    reasons.push({
      code: "APPROVED_REQUIREMENTS_WITHOUT_TASKS",
      severity: "blocker",
      dimension: "checklist_coverage",
      targetTab: "checklist",
      targetIds: uncoveredApprovedReqs.map((r) => r.id),
      title: "Approved requirements lack actionable checklist tasks",
      detail: `${uncoveredApprovedReqs.length} of ${approvedReqs.length} approved requirement(s) have no linked checklist task (${uncoveredApprovedReqs.map((r) => r.code).join(", ")}).`,
      affectedCount: uncoveredApprovedReqs.length,
    });
    nextSteps.push({
      id: "step-generate-checklist-tasks",
      priority: "blocker",
      dimension: "checklist_coverage",
      title: "Generate checklist tasks for approved requirements",
      detail: `Cover the remaining ${uncoveredApprovedReqs.length} approved requirement(s) in the Checklist tab.`,
      targetTab: "checklist",
      affectedIds: uncoveredApprovedReqs.map((r) => r.id),
    });
  } else if (approvedReqs.length > 0) {
    reasons.push({
      code: "CHECKLIST_COVERAGE_COMPLETE",
      severity: "pass",
      dimension: "checklist_coverage",
      targetTab: "checklist",
      title: "All approved requirements have checklist tasks",
      detail: `${coveredApprovedReqs.length}/${approvedReqs.length} approved requirement(s) map to ${input.checklistTasks.length} tracked task(s) (${completedTasksCount} done). Task completion alone never auto-approves requirements.`,
      affectedCount: coveredApprovedReqs.length,
    });
  }

  if (staleTasks.length > 0) {
    reasons.push({
      code: "TASKS_LINKED_TO_NON_APPROVED_REQUIREMENTS",
      severity: "warning",
      dimension: "checklist_coverage",
      targetTab: "checklist",
      targetIds: staleTasks.map((t) => t.id),
      title: "Checklist tasks reference non-approved requirements",
      detail: `${staleTasks.length} task(s) remain linked to requirements currently marked pending, needs_revision, rejected, or superseded.`,
      affectedCount: staleTasks.length,
    });
    nextSteps.push({
      id: "step-reconcile-stale-tasks",
      priority: "recommended",
      dimension: "checklist_coverage",
      title: "Review tasks whose originating requirements changed",
      detail: `Verify or remove ${staleTasks.length} task(s) pointing to non-approved requirements.`,
      targetTab: "checklist",
      affectedIds: staleTasks.map((t) => t.id),
    });
  }

  if (blockedTasksCount > 0) {
    reasons.push({
      code: "CHECKLIST_TASKS_BLOCKED",
      severity: "warning",
      dimension: "checklist_coverage",
      targetTab: "checklist",
      title: "Blocked checklist tasks exist",
      detail: `${blockedTasksCount} checklist task(s) are marked blocked.`,
      affectedCount: blockedTasksCount,
    });
  }

  if (inProgressTasksCount > 0 || todoTasksCount > 0) {
    reasons.push({
      code: "CHECKLIST_TASKS_IN_PROGRESS",
      severity: "warning",
      dimension: "checklist_coverage",
      targetTab: "checklist",
      title: "Checklist execution tasks remain open or in progress",
      detail: `${todoTasksCount} todo and ${inProgressTasksCount} in-progress task(s) out of ${input.checklistTasks.length} total task(s) (${completedTasksCount} done).`,
      affectedCount: todoTasksCount + inProgressTasksCount,
    });
  }

  if (!input.brief) {
    reasons.push({
      code: "PROJECT_BRIEF_MISSING",
      severity: "blocker",
      dimension: "project_brief",
      targetTab: "brief",
      title: "Project brief not generated yet",
      detail:
        "Generate an editable project brief from the approved scope and accepted clarifications before handoff.",
      affectedCount: 1,
    });
    nextSteps.push({
      id: "step-generate-brief",
      priority: "blocker",
      dimension: "project_brief",
      title: "Generate project brief",
      detail:
        "Assemble a deterministic project brief version from approved requirements.",
      targetTab: "brief",
      affectedIds: [],
    });
  } else if (isBriefStale && briefFreshness) {
    const driftParts: string[] = [];
    if (briefFreshness.newlyApprovedCount > 0) {
      driftParts.push(`${briefFreshness.newlyApprovedCount} newly approved requirement(s)`);
    }
    if (briefFreshness.removedFromApprovedCount > 0) {
      driftParts.push(`${briefFreshness.removedFromApprovedCount} requirement(s) removed from approved scope`);
    }
    if (briefFreshness.acceptedClarificationsAfterBriefCount > 0) {
      driftParts.push(`${briefFreshness.acceptedClarificationsAfterBriefCount} clarification(s) accepted after generation`);
    }
    if (briefFreshness.unresolvedMissingInfoChanged) {
      driftParts.push("unresolved missing information changed");
    }
    reasons.push({
      code: "PROJECT_BRIEF_STALE",
      severity: "blocker",
      dimension: "project_brief",
      targetTab: "brief",
      targetIds: [input.brief.id],
      title: `Project brief v${input.brief.version} is stale`,
      detail: `Brief v${input.brief.version} (${input.brief.status}) no longer matches current project state (${driftParts.join("; ")}). Regenerate a new brief version.`,
      affectedCount: 1,
    });
    nextSteps.push({
      id: "step-regenerate-stale-brief",
      priority: "blocker",
      dimension: "project_brief",
      title: `Regenerate stale project brief (currently v${input.brief.version})`,
      detail:
        "Create a new brief version reflecting the updated approved scope and clarifications.",
      targetTab: "brief",
      affectedIds: [input.brief.id],
    });
  } else if (input.brief.status === "draft") {
    reasons.push({
      code: "PROJECT_BRIEF_STILL_DRAFT",
      severity: "warning",
      dimension: "project_brief",
      targetTab: "brief",
      targetIds: [input.brief.id],
      title: `Project brief v${input.brief.version} is still in draft`,
      detail:
        "Brief reflects current approved scope, but remains in draft status awaiting review or finalization.",
      affectedCount: 1,
    });
    nextSteps.push({
      id: "step-review-draft-brief",
      priority: "recommended",
      dimension: "project_brief",
      title: `Move brief v${input.brief.version} to review or finalized`,
      detail:
        "Review brief sections and update status to ready_for_review or finalized when satisfied.",
      targetTab: "brief",
      affectedIds: [input.brief.id],
    });
  } else {
    reasons.push({
      code: "PROJECT_BRIEF_CURRENT",
      severity: "pass",
      dimension: "project_brief",
      targetTab: "brief",
      targetIds: [input.brief.id],
      title: `Project brief v${input.brief.version} is current (${input.brief.status.replaceAll("_", " ")})`,
      detail:
        "Persisted project brief matches all currently approved requirements and accepted clarifications.",
    });
  }

  // Deterministic weighted completeness score with hard-blocker cap
  const blockers = reasons.filter((reason) => reason.severity === "blocker");
  const warnings = reasons.filter((reason) => reason.severity === "warning");
  const passingChecks = reasons.filter((reason) => reason.severity === "pass");

  const reqPoints =
    activeReqs.length > 0
      ? Math.round((approvedReqs.length / activeReqs.length) * 45)
      : 0;
  const missingPoints =
    blockingGaps.length === 0 && informationalGaps.length === 0
      ? 20
      : input.missingInformation.length > 0
        ? Math.round(
            ((resolvedGaps.length + dismissedGaps.length) /
              input.missingInformation.length) *
              20,
          )
        : 0;
  const clarPoints =
    unresolvedResponseReviews.length === 0
      ? 15
      : input.clarificationResponses.length > 0
        ? Math.round(
            ((acceptedResponses.length + rejectedResponses.length) /
              input.clarificationResponses.length) *
              15,
          )
        : 0;
  const checklistPoints =
    approvedReqs.length > 0
      ? Math.round((coveredApprovedReqs.length / approvedReqs.length) * 10)
      : 0;
  const briefPoints =
    !input.brief || isBriefStale
      ? 0
      : input.brief.status === "draft"
        ? 6
        : 10;

  const components: ReadinessScoreComponent[] = [
    {
      key: "requirement_approval",
      label: "Requirement Approval",
      earned: reqPoints,
      max: 45,
      detail: `${approvedReqs.length}/${activeReqs.length} active requirements approved (rejected/superseded excluded)`,
    },
    {
      key: "missing_information",
      label: "Missing Decisions",
      earned: missingPoints,
      max: 20,
      detail:
        blockingGaps.length === 0 && informationalGaps.length === 0
          ? "No unresolved gaps"
          : `${resolvedGaps.length + dismissedGaps.length}/${input.missingInformation.length} resolved or dismissed (${blockingGaps.length} blocking)`,
    },
    {
      key: "clarification_review",
      label: "Clarification Reviews",
      earned: clarPoints,
      max: 15,
      detail:
        unresolvedResponseReviews.length === 0
          ? "No clarification responses awaiting review"
          : `${acceptedResponses.length + rejectedResponses.length}/${input.clarificationResponses.length} responses reviewed`,
    },
    {
      key: "checklist_coverage",
      label: "Checklist Coverage",
      earned: checklistPoints,
      max: 10,
      detail:
        approvedReqs.length > 0
          ? `${coveredApprovedReqs.length}/${approvedReqs.length} approved requirements covered by tasks`
          : "No approved requirements to cover",
    },
    {
      key: "project_brief",
      label: "Project Brief",
      earned: briefPoints,
      max: 10,
      detail: !input.brief
        ? "No brief generated"
        : isBriefStale
          ? `Brief v${input.brief.version} is stale`
          : `Brief v${input.brief.version} (${input.brief.status}) is current`,
    },
  ];

  const rawScore = Math.max(
    0,
    Math.min(
      100,
      components.reduce((sum, component) => sum + component.earned, 0),
    ),
  );

  // Overall status and hard-blocker score cap
  const hasClarificationBlocker =
    blockingGaps.length > 0 || unresolvedResponseReviews.length > 0;
  const hasNonAdvisoryScopeOrBriefWarnings =
    pendingReqs.length > 0 ||
    needsRevisionReqs.length > 0 ||
    !input.brief ||
    input.brief.status === "draft" ||
    staleTasks.length > 0 ||
    blockedTasksCount > 0;

  let status: ReadinessStatus;
  if (activeReqs.length === 0 || approvedReqs.length === 0) {
    status = "not_ready";
  } else if (hasClarificationBlocker) {
    status = "needs_clarification";
  } else if (blockers.length > 0 || hasNonAdvisoryScopeOrBriefWarnings) {
    status = "partially_ready";
  } else {
    status = "ready";
  }

  let cappedScore = rawScore;
  let blockerCapApplied = false;
  let blockerCeiling: number | null = null;

  if (status === "not_ready") {
    cappedScore = 0;
    blockerCeiling = 0;
    blockerCapApplied = rawScore > 0;
  } else if (blockers.length > 0) {
    blockerCeiling = BLOCKER_SCORE_CEILING;
    cappedScore = Math.min(rawScore, BLOCKER_SCORE_CEILING);
    blockerCapApplied = rawScore > BLOCKER_SCORE_CEILING;
  } else if (status === "partially_ready") {
    blockerCeiling = WARNING_SCORE_CEILING;
    cappedScore = Math.min(rawScore, WARNING_SCORE_CEILING);
    blockerCapApplied = rawScore > WARNING_SCORE_CEILING;
  }

  const scoreBreakdown: ReadinessScoreBreakdown = {
    formulaVersion: "v1_explainable_weighted_capped",
    rawScore,
    cappedScore,
    blockerCapApplied,
    blockerCeiling,
    components,
  };

  return {
    projectId: input.projectId,
    score: cappedScore,
    status,
    isBriefReady: status === "ready" && blockers.length === 0,
    metrics,
    reasons,
    assessedAt,
    dimensions,
    blockers,
    warnings,
    passingChecks,
    nextSteps,
    scoreBreakdown,
  };
}
