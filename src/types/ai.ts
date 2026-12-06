import type { ImportanceFactorScores } from "./domain";
import type {
  MissingInfoSeverity,
  RequirementCategory,
  RequirementClassification,
  SourceType,
} from "./enums";

export interface AiSourceEvidence {
  sourceType: SourceType;
  sourceLabel: string;
  excerpt: string;
  locationHint: string | null;
  confidenceNote: string | null;
}

/**
 * Gemini extraction output for a requirement candidate.
 * Note: weightedScore and approvalStatus are intentionally excluded so the
 * application layer enforces scoring math and human developer approval.
 */
export interface AiExtractedRequirement {
  tempKey: string;
  title: string;
  description: string;
  category: RequirementCategory;
  classification: RequirementClassification;
  importanceFactors: ImportanceFactorScores;
  factorRationales?: Partial<Record<keyof ImportanceFactorScores, string>>;
  evidence: AiSourceEvidence[];
  ambiguityNotes: string | null;
}

export interface AiMissingDecision {
  tempKey: string;
  title: string;
  description: string;
  impactSummary: string;
  severity: MissingInfoSeverity;
  relatedRequirementTempKeys: string[];
  suggestedQuestion: string;
}

export interface AiClarificationQuestion {
  tempKey: string;
  question: string;
  context: string;
  recipientRole: string | null;
  targetMissingDecisionTempKey: string | null;
  targetRequirementTempKey: string | null;
}

export interface AiAnalysisStructuredOutput {
  analysisSummary: string;
  confirmedRequirements: AiExtractedRequirement[];
  unclearRequirements: AiExtractedRequirement[];
  missingDecisions: AiMissingDecision[];
  clarificationQuestions: AiClarificationQuestion[];
  modelMetadata?: {
    model: string;
    promptVersion: string;
  };
}

export interface AiVerificationMissedRequirement {
  title: string;
  description: string;
  category: RequirementCategory;
  suggestedClassification: RequirementClassification;
  evidenceExcerpt: string;
  reason: string;
}

export interface AiVerificationIssue {
  relatedRequirementTempKey: string | null;
  severity: "low" | "medium" | "high";
  summary: string;
  detail: string;
}

export interface AiVerificationImportanceFlag {
  requirementTempKey: string;
  issue: string;
  suggestedClassification?: RequirementClassification;
  suggestedAdjustmentNote: string;
}

export interface AiVerificationReport {
  verificationSummary: string;
  missedRequirements: AiVerificationMissedRequirement[];
  contradictions: AiVerificationIssue[];
  unsupportedAssumptions: AiVerificationIssue[];
  incorrectInterpretations: AiVerificationIssue[];
  missingEvidence: AiVerificationIssue[];
  importanceClassificationFlags: AiVerificationImportanceFlag[];
  modelMetadata?: {
    model: string;
    promptVersion: string;
  };
}

export interface GroundedAnalysisResult {
  analysis: AiAnalysisStructuredOutput;
  downgradedRequirementTempKeys: string[];
  droppedInvalidLinksCount: number;
  ungroundedEvidenceItems: Array<{
    requirementTempKey: string;
    excerpt: string;
  }>;
}
