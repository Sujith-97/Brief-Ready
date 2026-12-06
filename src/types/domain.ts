import type {
  BriefSectionKey,
  BriefStatus,
  ChecklistTaskPriority,
  ChecklistTaskStatus,
  ClarificationReviewStatus,
  ClarificationStatus,
  DeveloperApprovalStatus,
  ImportanceBand,
  MissingInfoSeverity,
  MissingInfoStatus,
  ProjectStatus,
  ReadinessReasonSeverity,
  ReadinessStatus,
  RequirementCategory,
  RequirementClassification,
  SourceType,
  VerificationFindingKind,
  VerificationReviewAction,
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

export interface SourceEvidence {
  id: string;
  sourceType: SourceType;
  sourceLabel: string;
  excerpt: string;
  locationHint: string | null;
  confidenceNote: string | null;
}

/**
 * Four individual importance dimensions scored on a 0–10 scale.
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
  importancePercentage: number;
  priorityBand: ImportanceBand;
  rationale: string | null;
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
  resolutionNote?: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface VerificationFindingReview {
  id: string;
  analysisRunId: string;
  projectId: string;
  findingKind: VerificationFindingKind;
  findingIndex: number;
  action: VerificationReviewAction;
  promotedRequirementId: string | null;
  reason: string | null;
  reviewedBy: string;
  reviewedAt: string;
}

export interface AnalysisRunRecord {
  id: string;
  projectId: string;
  sourceType: SourceType;
  sourceLabel: string;
  sourceText: string;
  analysisSummary: string;
  verificationReport: Record<string, unknown>;
  groundingReport: Record<string, unknown>;
  createdRequirementIds: string[];
  verificationReviews?: VerificationFindingReview[];
  createdAt: string;
}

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
}

export interface ClarificationQuestion {
  id: string;
  projectId: string;
  missingInfoId: string | null;
  requirementId: string | null;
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
  createdAt: string;
  updatedAt: string;
}

export interface ReadinessReason {
  code: string;
  severity: ReadinessReasonSeverity;
  title: string;
  detail: string;
  affectedCount?: number;
}

export interface ReadinessMetrics {
  totalRequirements: number;
  confirmedRequirements: number;
  unclearRequirements: number;
  approvedRequirements: number;
  openMissingInfoCount: number;
  pendingClarificationReviewCount: number;
  checklistTaskCount: number;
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
