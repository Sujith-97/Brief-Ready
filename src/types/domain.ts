import type {
  AnalysisRunStatus,
  ApiErrorCode,
  BriefSectionKey,
  BriefStatus,
  ChecklistTaskCreationMode,
  ChecklistTaskPriority,
  ChecklistTaskStatus,
  ClarificationReviewStatus,
  ClarificationStatus,
  DeveloperApprovalStatus,
  ImportanceBand,
  MissingInfoSeverity,
  MissingInfoStatus,
  ProjectStatus,
  ReanalysisMode,
  ReadinessReasonSeverity,
  ReadinessStatus,
  RequirementCategory,
  RequirementClassification,
  RequirementConflictKind,
  SourceType,
} from "./enums";

export interface Project {
  id: string;
  ownerId: string;
  name: string;
  clientName: string | null;
  summary: string;
  rawInputText: string;
  status: ProjectStatus;
  readinessScore: number | null;
  createdAt: string;
  updatedAt: string;
}

export type ClientInstructionSourceType = Exclude<SourceType, "clarification">;

export interface ProjectSource {
  id: string;
  projectId: string;
  sourceType: SourceType;
  sourceLabel: string;
  contentHash: string;
  rawText: string;
  charCount: number;
  createdAt: string;
  updatedAt: string;
}

export interface ProjectListResult {
  projects: Project[];
  pagination: {
    page: number;
    pageSize: number;
    totalItems: number;
    totalPages: number;
    hasMore: boolean;
  };
}

export interface ProjectDetailResult {
  project: Project;
  sources: ProjectSource[];
}

export interface CreateProjectSourceResult {
  source: ProjectSource;
  replayed: boolean;
}

/**
 * Grounded evidence snippet attached to a requirement.
 *
 * Provenance semantics (Milestone 1.2 / B2.1):
 * - AI-extracted evidence maps unambiguously to the originating run input via
 *   `analysisRunId`, `analysisRunSourceId` (`AnalysisRunSource.id`), and `sourceTempKey`.
 * - `projectSourceId` identifies the project-level source entity linked by
 *   `AnalysisRunSource.projectSourceId` and must NOT be treated as a substitute
 *   for run-scoped `analysisRunSourceId` or `sourceTempKey`.
 * - Clarification evidence (`sourceType === "clarification"`) traces directly to
 *   the developer-approved `ClarificationResponse.id` via `clarificationResponseId`
 *   rather than a parent question ID, because a question may receive multiple responses.
 */
export interface SourceEvidence {
  id: string;
  sourceType: SourceType;
  sourceLabel: string;
  excerpt: string;
  locationHint: string | null;
  confidenceNote: string | null;
  analysisRunId?: string | null;
  analysisRunSourceId?: string | null;
  sourceTempKey?: string | null;
  projectSourceId?: string | null;
  clarificationResponseId?: string | null;
  startOffset?: number | null;
  endOffset?: number | null;
}

/**
 * Four individual importance dimensions scored on a 0–100 scale.
 * Weighted total is ALWAYS computed in the application layer, never by Gemini.
 */
export interface ImportanceFactorScores {
  scopeImpact: number;
  timeCostImpact: number;
  dependencyImpact: number;
  urgency: number;
}

export interface ImportanceAssessment {
  factors: ImportanceFactorScores;
  weightedScore: number;
  priorityBand: ImportanceBand;
  rationale: string | null;
  factorRationales?: Partial<Record<keyof ImportanceFactorScores, string>> | null;
}

export interface Requirement {
  id: string;
  projectId: string;
  code: string;
  title: string;
  description: string;
  category: RequirementCategory;
  classification: RequirementClassification;
  approvalStatus: DeveloperApprovalStatus;
  importance: ImportanceAssessment;
  evidence: SourceEvidence[];
  clarificationIds: string[];
  reviewerNotes: string | null;
  approvedBy: string | null;
  approvedAt: string | null;
  analysisRunId?: string | null;
  ambiguityNotes?: string | null;
  /**
   * Canonical run-level supersession lineage when a later run executes with
   * `reanalysisMode = "supersede_pending"`. No one-to-one replacement requirement
   * ID is stored because re-analysis can split, merge, add, or drop requirements.
   */
  supersededByRunId?: string | null;
  supersededAt?: string | null;
  conflictsWithRequirementId?: string | null;
  conflictKind?: RequirementConflictKind | null;
  conflictNote?: string | null;
  createdAt: string;
  updatedAt: string;
}

/**
 * Distinct entity representing an unresolved gap or unmade decision.
 * Missing information must never be stored as a fabricated Requirement.
 */
export interface MissingInformation {
  id: string;
  projectId: string;
  title: string;
  description: string;
  impactSummary: string;
  severity: MissingInfoSeverity;
  status: MissingInfoStatus;
  relatedRequirementIds: string[];
  clarificationQuestionId: string | null;
  analysisRunId?: string | null;
  suggestedQuestion?: string | null;
  resolutionNote?: string | null;
  resolvedAt?: string | null;
  createdAt: string;
  updatedAt: string;
}

/**
 * Stakeholder answer subject to explicit developer review.
 *
 * When `reviewStatus === "approved"`, `"clarification"` source evidence
 * (`clarificationResponseId = id`) may be created ONLY for requirements in
 * `evidenceTargetRequirementIds`, and never automatically approves any requirement.
 */
export interface ClarificationResponse {
  id: string;
  questionId: string;
  responderName: string | null;
  responseText: string;
  submittedAt: string;
  reviewStatus: ClarificationReviewStatus;
  reviewedBy: string | null;
  reviewedAt: string | null;
  reviewNotes: string | null;
  evidenceTargetRequirementIds?: string[];
}

/**
 * Clarification question sent to stakeholders.
 * `requirementId` and `associatedRequirementIds` express contextual question
 * associations only and are never implicit targets for clarification evidence.
 */
export interface ClarificationQuestion {
  id: string;
  projectId: string;
  missingInfoId: string | null;
  requirementId: string | null;
  associatedRequirementIds?: string[];
  analysisRunId?: string | null;
  question: string;
  context: string;
  recipientRole: string | null;
  status: ClarificationStatus;
  responses: ClarificationResponse[];
  createdAt: string;
  updatedAt: string;
}

export interface BriefSectionData {
  id: string;
  key: BriefSectionKey;
  title: string;
  content: string;
  order: number;
  sourceRequirementIds: string[];
}

export interface BriefFreshnessInfo {
  hasUpdatesSinceGenerated: boolean;
  newlyApprovedCount: number;
  removedFromApprovedCount: number;
  acceptedClarificationsAfterBriefCount: number;
  unresolvedMissingInfoChanged: boolean;
}

export interface RequirementBrief {
  id: string;
  projectId: string;
  version: number;
  status: BriefStatus;
  title: string;
  summary: string;
  sections: BriefSectionData[];
  approvedRequirementIds: string[];
  unresolvedMissingInfoIds: string[];
  generatedAt: string;
  updatedAt: string;
}

/**
 * Checklist task derived exclusively from a developer-approved requirement.
 */
export interface ChecklistTask {
  id: string;
  projectId: string;
  requirementId: string;
  title: string;
  description: string;
  status: ChecklistTaskStatus;
  priority: ChecklistTaskPriority;
  importanceScore: number;
  assigneeName: string | null;
  dueDate: string | null;
  creationMode?: ChecklistTaskCreationMode;
  requirementCode?: string;
  requirementTitle?: string;
  requirementApprovalStatus?: DeveloperApprovalStatus;
  createdAt: string;
  updatedAt: string;
}

export type ReadinessDimensionKey =
  | "requirement_approval"
  | "missing_information"
  | "clarification_review"
  | "checklist_coverage"
  | "project_brief";

export type ReadinessDimensionHealth = "blocked" | "warning" | "pass";

export type ReadinessWorkspaceTab =
  | "overview"
  | "requirements"
  | "clarifications"
  | "brief"
  | "checklist"
  | "readiness";

export interface ReadinessReason {
  code: string;
  severity: ReadinessReasonSeverity;
  title: string;
  detail: string;
  affectedCount?: number;
  dimension?: ReadinessDimensionKey;
  targetTab?: ReadinessWorkspaceTab;
  targetIds?: string[];
}

export interface ReadinessMetrics {
  totalRequirements: number;
  confirmedRequirements: number;
  unclearRequirements: number;
  approvedRequirements: number;
  openMissingInfoCount: number;
  pendingClarificationReviewCount: number;
  checklistTaskCount: number;
  rejectedRequirements?: number;
  supersededRequirements?: number;
}

export interface AnalysisRunLease {
  claimToken: string;
  attemptNumber: number;
  leaseExpiresAt: string;
}

export interface AnalysisRunSource {
  id: string;
  analysisRunId: string;
  projectSourceId: string;
  sourceTempKey: string;
  sourceLabel: string;
  sourceType: SourceType;
  characterCount: number;
  orderIndex: number;
  createdAt: string;
}

export interface AnalysisRunSourceSnapshot extends AnalysisRunSource {
  projectId: string;
  ownerId: string;
  sourceText: string;
}

export interface AnalysisRunModelMetadata {
  model: string;
  promptVersions: Record<string, string>;
}

export interface AnalysisRunPersistedIds {
  requirementIds: string[];
  missingInfoIds: string[];
  clarificationQuestionIds: string[];
  supersededRequirementIds: string[];
}

export interface AnalysisRunRecord {
  id: string;
  projectId: string;
  idempotencyKey: string;
  requestHash: string;
  reanalysisMode: ReanalysisMode;
  status: AnalysisRunStatus;
  projectSummaryUsed: string | null;
  promptVersions: {
    extraction: string;
    classification: string;
    missingInfo: string;
  };
  modelName: string;
  claimToken: string | null;
  attemptNumber: number;
  leaseExpiresAt: string | null;
  errorCode: ApiErrorCode | null;
  errorMessage: string | null;
  startedAt: string | null;
  completedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface AnalysisRunResultSummary {
  runId: string;
  projectId: string;
  reanalysisMode: ReanalysisMode;
  status: AnalysisRunStatus;
  replayed?: boolean;
  confirmedCount: number;
  unclearCount: number;
  missingInfoCount: number;
  clarificationQuestionCount: number;
  supersededCount: number;
  duplicateCandidateCount: number;
}

export interface PublicAnalysisRunState {
  runId: string;
  projectId: string;
  status: AnalysisRunStatus;
  reanalysisMode: ReanalysisMode;
  attemptNumber: number;
  leaseExpiresAt: string | null;
  projectName: string;
  projectSummary: string;
  sources: AnalysisRunSource[];
  analysisSummary?: string | null;
  resultSummary?: AnalysisRunResultSummary | null;
  completedAt?: string | null;
  modelName?: string;
  promptVersions?: Record<string, string>;
}

export interface CompletedAnalysisRunResponseData {
  outcome: "completed";
  run: PublicAnalysisRunState;
  analysisSummary: string;
  resultSummary: AnalysisRunResultSummary;
  persisted: AnalysisRunPersistedIds;
  requirements: Requirement[];
  missingInformation: MissingInformation[];
  clarificationQuestions: ClarificationQuestion[];
  modelMetadata: AnalysisRunModelMetadata;
}

export type AnalysisRunLifecycleOutcome =
  | "claimed"
  | "already_running"
  | "completed";

export type AnalysisRunLifecycleResponseData =
  | {
      outcome: "claimed" | "already_running";
      run: PublicAnalysisRunState;
    }
  | CompletedAnalysisRunResponseData
  | {
      outcome: "completed";
      run: PublicAnalysisRunState;
    };

export interface ProjectWorkflowProgress {
  projectId: string;
  activeRequirementCount: number;
  approvedRequirementCount: number;
  supersededRequirementCount: number;
  rejectedRequirementCount: number;
  openMissingInfoCount: number;
  pendingClarificationReviewCount: number;
  checklistTaskCount: number;
  latestAnalysisRunId: string | null;
  latestAnalysisStatus: AnalysisRunStatus | null;
  latestAnalysisCompletedAt: string | null;
}

export interface ReadinessAssessment {
  projectId: string;
  score: number;
  status: ReadinessStatus;
  isBriefReady: boolean;
  metrics: ReadinessMetrics;
  reasons: ReadinessReason[];
  assessedAt: string;
}

export interface ReadinessNextAction {
  id: string;
  priority: "blocker" | "recommended";
  dimension: ReadinessDimensionKey;
  title: string;
  detail: string;
  targetTab: ReadinessWorkspaceTab;
  affectedIds: string[];
}

export interface ReadinessScoreComponent {
  key: ReadinessDimensionKey;
  label: string;
  earned: number;
  max: number;
  detail: string;
}

export interface ReadinessScoreBreakdown {
  formulaVersion: "v1_explainable_weighted_capped";
  rawScore: number;
  cappedScore: number;
  blockerCapApplied: boolean;
  blockerCeiling: number | null;
  components: ReadinessScoreComponent[];
}

export interface ReadinessRequirementApprovalDimension {
  status: ReadinessDimensionHealth;
  activeTotal: number;
  approvedCount: number;
  pendingCount: number;
  needsRevisionCount: number;
  rejectedCount: number;
  supersededCount: number;
  confirmedActiveCount: number;
  unclearActiveCount: number;
  approvedIds: string[];
  pendingIds: string[];
  needsRevisionIds: string[];
  rejectedIds: string[];
  supersededIds: string[];
}

export interface ReadinessMissingInformationDimension {
  status: ReadinessDimensionHealth;
  total: number;
  openCount: number;
  clarificationRequestedCount: number;
  resolvedCount: number;
  dismissedCount: number;
  blockingCount: number;
  informationalCount: number;
  criticalOpenCount: number;
  highOpenCount: number;
  mediumOpenCount: number;
  lowOpenCount: number;
  blockingIds: string[];
  informationalIds: string[];
}

export interface ReadinessClarificationReviewDimension {
  status: ReadinessDimensionHealth;
  totalQuestions: number;
  draftQuestionsCount: number;
  awaitingResponseQuestionsCount: number;
  answeredPendingReviewQuestionsCount: number;
  totalResponses: number;
  pendingReviewResponsesCount: number;
  needsFollowupResponsesCount: number;
  acceptedResponsesCount: number;
  rejectedResponsesCount: number;
  pendingResponseIds: string[];
  awaitingQuestionIds: string[];
}

export interface ReadinessChecklistCoverageDimension {
  status: ReadinessDimensionHealth;
  approvedRequirementsCount: number;
  coveredApprovedRequirementCount: number;
  uncoveredApprovedRequirementCount: number;
  uncoveredApprovedRequirementIds: string[];
  totalTasks: number;
  completedTasksCount: number;
  inProgressTasksCount: number;
  blockedTasksCount: number;
  todoTasksCount: number;
  staleRequirementTaskCount: number;
  staleTaskIds: string[];
}

export interface ReadinessProjectBriefDimension {
  status: ReadinessDimensionHealth;
  exists: boolean;
  briefId: string | null;
  version: number | null;
  briefStatus: BriefStatus | null;
  isStale: boolean;
  freshness: BriefFreshnessInfo | null;
}

export interface ReadinessDimensions {
  requirementApproval: ReadinessRequirementApprovalDimension;
  missingInformation: ReadinessMissingInformationDimension;
  clarificationReview: ReadinessClarificationReviewDimension;
  checklistCoverage: ReadinessChecklistCoverageDimension;
  projectBrief: ReadinessProjectBriefDimension;
}

export interface ExplainableReadinessAssessment extends ReadinessAssessment {
  dimensions: ReadinessDimensions;
  blockers: ReadinessReason[];
  warnings: ReadinessReason[];
  passingChecks: ReadinessReason[];
  nextSteps: ReadinessNextAction[];
  scoreBreakdown: ReadinessScoreBreakdown;
}

export interface ReadinessSnapshotFreshness {
  hasPersistedAssessment: boolean;
  isStale: boolean;
  staleReasons: string[];
  lastAssessedAt: string | null;
  lastRecordedStatus: ReadinessStatus | null;
  lastRecordedScore: number | null;
  latestDataChangeAt: string | null;
}

export interface ReadinessReportResult {
  project: {
    id: string;
    status: ProjectStatus;
    readinessScore: number | null;
  };
  assessment: ExplainableReadinessAssessment;
  snapshot: ReadinessSnapshotFreshness;
}
