export const PROJECT_STATUSES = [
  "draft",
  "analyzing",
  "awaiting_clarification",
  "in_review",
  "ready",
  "archived",
] as const;
export type ProjectStatus = (typeof PROJECT_STATUSES)[number];

export const SOURCE_TYPES = [
  "transcript",
  "document",
  "email",
  "note",
  "clarification",
] as const;
export type SourceType = (typeof SOURCE_TYPES)[number];

/**
 * AI extraction clarity classification.
 * IMPORTANT: "confirmed" means AI found explicit source backing — it is NOT developer "approved".
 */
export const REQUIREMENT_CLASSIFICATIONS = ["confirmed", "unclear"] as const;
export type RequirementClassification =
  (typeof REQUIREMENT_CLASSIFICATIONS)[number];

export const REQUIREMENT_CATEGORIES = [
  "functional",
  "non_functional",
  "technical",
  "constraint",
  "ux",
] as const;
export type RequirementCategory = (typeof REQUIREMENT_CATEGORIES)[number];

/**
 * Human developer review state.
 * Only requirements with "approved" status may generate checklist tasks.
 */
export const DEVELOPER_APPROVAL_STATUSES = [
  "pending",
  "approved",
  "rejected",
  "needs_revision",
  "superseded",
] as const;
export type DeveloperApprovalStatus =
  (typeof DEVELOPER_APPROVAL_STATUSES)[number];

export const DEVELOPER_REVIEW_DECISION_STATUSES = [
  "approved",
  "rejected",
  "needs_revision",
] as const;
export type DeveloperReviewDecisionStatus =
  (typeof DEVELOPER_REVIEW_DECISION_STATUSES)[number];

export const IMPORTANCE_BANDS = ["low", "medium", "high", "critical"] as const;
export type ImportanceBand = (typeof IMPORTANCE_BANDS)[number];

export const MISSING_INFO_SEVERITIES = [
  "low",
  "medium",
  "high",
  "critical",
] as const;
export type MissingInfoSeverity = (typeof MISSING_INFO_SEVERITIES)[number];

export const MISSING_INFO_STATUSES = [
  "open",
  "clarification_requested",
  "resolved",
  "dismissed",
] as const;
export type MissingInfoStatus = (typeof MISSING_INFO_STATUSES)[number];

export const CLARIFICATION_STATUSES = [
  "draft",
  "sent",
  "answered_pending_review",
  "accepted",
  "rejected",
] as const;
export type ClarificationStatus = (typeof CLARIFICATION_STATUSES)[number];

/**
 * Clarification responses must pass explicit developer review before changing requirements.
 */
export const CLARIFICATION_REVIEW_STATUSES = [
  "pending_review",
  "approved",
  "rejected",
  "needs_followup",
] as const;
export type ClarificationReviewStatus =
  (typeof CLARIFICATION_REVIEW_STATUSES)[number];

export const BRIEF_STATUSES = [
  "draft",
  "ready_for_review",
  "finalized",
] as const;
export type BriefStatus = (typeof BRIEF_STATUSES)[number];

export const BRIEF_SECTION_KEYS = [
  "overview",
  "scope",
  "functional_requirements",
  "constraints",
  "open_questions",
  "assumptions",
  "custom",
] as const;
export type BriefSectionKey = (typeof BRIEF_SECTION_KEYS)[number];

export const CHECKLIST_TASK_STATUSES = [
  "todo",
  "in_progress",
  "blocked",
  "done",
] as const;
export type ChecklistTaskStatus = (typeof CHECKLIST_TASK_STATUSES)[number];

export const CHECKLIST_TASK_PRIORITIES = [
  "low",
  "medium",
  "high",
  "critical",
] as const;
export type ChecklistTaskPriority = (typeof CHECKLIST_TASK_PRIORITIES)[number];

export const CHECKLIST_TASK_CREATION_MODES = [
  "manual",
  "generated",
] as const;
export type ChecklistTaskCreationMode =
  (typeof CHECKLIST_TASK_CREATION_MODES)[number];

export const READINESS_STATUSES = [
  "not_ready",
  "needs_clarification",
  "partially_ready",
  "ready",
] as const;
export type ReadinessStatus = (typeof READINESS_STATUSES)[number];

export const READINESS_REASON_SEVERITIES = [
  "blocker",
  "warning",
  "pass",
] as const;
export type ReadinessReasonSeverity =
  (typeof READINESS_REASON_SEVERITIES)[number];

export const API_ERROR_CODES = [
  "VALIDATION_ERROR",
  "UNAUTHORIZED",
  "FORBIDDEN",
  "NOT_FOUND",
  "CONFLICT",
  "PAYLOAD_TOO_LARGE",
  "UNPROCESSABLE_ENTITY",
  "NOT_IMPLEMENTED",
  "CONFIGURATION_ERROR",
  "UPSTREAM_ERROR",
  "GATEWAY_TIMEOUT",
  "AI_INVALID_OUTPUT",
  "GROUNDING_ERROR",
  "SERVICE_UNAVAILABLE",
  "INTERNAL_ERROR",
] as const;
export type ApiErrorCode = (typeof API_ERROR_CODES)[number];

/**
 * Approved Milestone 1.2 synchronous leased analysis_runs lifecycle:
 * - Initial claim or reclaim of an expired/failed run enters "running" with incremented attemptNumber and fresh claimToken.
 * - Fenced completion transitions with matching claimToken: "running" -> "completed" | "failed".
 * - Retry or stale recovery: expired "running" | "failed" -> "running".
 * Queued/cancelled states are excluded because POST /api/analysis executes synchronously without a job queue or cancel API.
 */
export const ANALYSIS_RUN_STATUSES = [
  "running",
  "completed",
  "failed",
] as const;
export type AnalysisRunStatus = (typeof ANALYSIS_RUN_STATUSES)[number];

export const REANALYSIS_MODES = ["append", "supersede_pending"] as const;
export type ReanalysisMode = (typeof REANALYSIS_MODES)[number];

export const REQUIREMENT_CONFLICT_KINDS = [
  "duplicate_candidate",
  "contradiction_candidate",
] as const;
export type RequirementConflictKind =
  (typeof REQUIREMENT_CONFLICT_KINDS)[number];
