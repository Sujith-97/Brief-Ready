import {
  isRequirementExcludedFromReadiness,
  requiresDeveloperClarificationReview,
} from "@/lib/domain-guards";
import type {
  ClarificationResponse,
  MissingInformation,
  ReadinessAssessment,
  ReadinessMetrics,
  ReadinessReason,
  ReadinessStatus,
  Requirement,
} from "@/types";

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
 * Starter readiness evaluator contract.
 * Produces deterministic, explainable readiness reasons from current project metrics.
 * TODO (Team - Readiness Module): Expand weighting, risk thresholds, and brief gate rules.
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
