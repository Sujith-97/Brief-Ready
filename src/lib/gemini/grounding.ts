import "server-only";

import type {
  AiAnalysisStructuredOutput,
  AiExtractedRequirement,
  AiMissingDecision,
  RequirementClassification,
} from "@/types";
import { GeminiGroundingError, type GeminiGroundingIssue } from "./errors";

export interface GroundingValidationResult {
  valid: boolean;
  issues: GeminiGroundingIssue[];
}

/**
 * Conservative text normalization for verbatim source-evidence checks:
 * - NFC Unicode canonical normalization
 * - CRLF / CR line-break normalization
 * - Collapses whitespace runs (spaces, tabs, newlines) to a single space
 * - Trims leading/trailing whitespace
 *
 * Preserves case, punctuation, quotation marks, and all non-whitespace characters.
 */
export function normalizeGroundingText(text: string): string {
  return text
    .normalize("NFC")
    .replace(/\r\n?/g, "\n")
    .replace(/\s+/g, " ")
    .trim();
}

export function isExcerptGroundedInSource(
  excerpt: string,
  sourceText: string,
): boolean {
  const normalizedExcerpt = normalizeGroundingText(excerpt);
  const normalizedSource = normalizeGroundingText(sourceText);

  if (!normalizedExcerpt || !normalizedSource) {
    return false;
  }

  return normalizedSource.includes(normalizedExcerpt);
}

function validateRequirementBucket(
  requirements: AiExtractedRequirement[],
  expectedClassification: RequirementClassification,
  sourceText: string,
): GeminiGroundingIssue[] {
  const issues: GeminiGroundingIssue[] = [];
  const normalizedSource = normalizeGroundingText(sourceText);

  for (const requirement of requirements) {
    if (requirement.classification !== expectedClassification) {
      issues.push({
        code: "CLASSIFICATION_BUCKET_MISMATCH",
        targetType: "requirement",
        tempKey: requirement.tempKey,
        message: `Requirement "${requirement.tempKey}" has classification "${requirement.classification}" inside "${expectedClassification}" list.`,
      });
    }

    if (requirement.evidence.length === 0) {
      issues.push({
        code: "MISSING_EVIDENCE",
        targetType: "requirement",
        tempKey: requirement.tempKey,
        message: `Requirement "${requirement.tempKey}" (${requirement.classification}) must cite at least one source evidence item.`,
      });
      continue;
    }

    requirement.evidence.forEach((evidenceItem, evidenceIndex) => {
      const normalizedExcerpt = normalizeGroundingText(evidenceItem.excerpt);

      if (!normalizedExcerpt) {
        issues.push({
          code: "EMPTY_EVIDENCE_EXCERPT",
          targetType: "requirement",
          tempKey: requirement.tempKey,
          evidenceIndex,
          sourceLabel: evidenceItem.sourceLabel,
          message: `Requirement "${requirement.tempKey}" evidence[${evidenceIndex}] has an empty excerpt.`,
        });
        return;
      }

      if (!normalizedSource.includes(normalizedExcerpt)) {
        issues.push({
          code: "UNGROUNDED_EVIDENCE_EXCERPT",
          targetType: "requirement",
          tempKey: requirement.tempKey,
          evidenceIndex,
          sourceLabel: evidenceItem.sourceLabel,
          message: `Requirement "${requirement.tempKey}" evidence[${evidenceIndex}] excerpt does not appear verbatim in the source text.`,
        });
      }
    });
  }

  return issues;
}

export function validateRequirementEvidence(
  requirements: AiExtractedRequirement[],
  sourceText: string,
): GeminiGroundingIssue[] {
  const issues: GeminiGroundingIssue[] = [];
  const normalizedSource = normalizeGroundingText(sourceText);

  if (!normalizedSource) {
    issues.push({
      code: "EMPTY_SOURCE_TEXT",
      targetType: "analysis",
      message: "Source text must not be empty when validating evidence grounding.",
    });
    return issues;
  }

  for (const requirement of requirements) {
    issues.push(
      ...validateRequirementBucket(
        [requirement],
        requirement.classification,
        sourceText,
      ),
    );
  }

  return issues;
}

export function validateMissingDecisionsIntegrity(
  missingDecisions: AiMissingDecision[],
): GeminiGroundingIssue[] {
  const issues: GeminiGroundingIssue[] = [];

  for (const decision of missingDecisions) {
    const runtimeEvidence = (decision as { evidence?: unknown }).evidence;
    if (runtimeEvidence !== undefined && runtimeEvidence !== null) {
      issues.push({
        code: "FABRICATED_MISSING_DECISION_EVIDENCE",
        targetType: "missing_decision",
        tempKey: decision.tempKey,
        message: `Missing decision "${decision.tempKey}" must not carry fabricated source evidence.`,
      });
    }
  }

  return issues;
}

export function validateAnalysisReferenceIntegrity(
  analysis: AiAnalysisStructuredOutput,
): GeminiGroundingIssue[] {
  const issues: GeminiGroundingIssue[] = [];

  const requirementTempKeys = new Set<string>();
  const allRequirements = [
    ...analysis.confirmedRequirements,
    ...analysis.unclearRequirements,
  ];

  for (const requirement of allRequirements) {
    if (requirementTempKeys.has(requirement.tempKey)) {
      issues.push({
        code: "DUPLICATE_REQUIREMENT_TEMP_KEY",
        targetType: "requirement",
        tempKey: requirement.tempKey,
        message: `Duplicate requirement tempKey "${requirement.tempKey}" detected across extracted requirements.`,
      });
    } else {
      requirementTempKeys.add(requirement.tempKey);
    }
  }

  const missingDecisionTempKeys = new Set<string>();
  for (const decision of analysis.missingDecisions) {
    if (missingDecisionTempKeys.has(decision.tempKey)) {
      issues.push({
        code: "DUPLICATE_MISSING_DECISION_TEMP_KEY",
        targetType: "missing_decision",
        tempKey: decision.tempKey,
        message: `Duplicate missing-decision tempKey "${decision.tempKey}" detected.`,
      });
    } else {
      missingDecisionTempKeys.add(decision.tempKey);
    }

    for (const relatedReqKey of decision.relatedRequirementTempKeys) {
      if (!requirementTempKeys.has(relatedReqKey)) {
        issues.push({
          code: "INVALID_RELATED_REQUIREMENT_REF",
          targetType: "missing_decision",
          tempKey: decision.tempKey,
          invalidReference: relatedReqKey,
          message: `Missing decision "${decision.tempKey}" references unknown requirement tempKey "${relatedReqKey}".`,
        });
      }
    }
  }

  const clarificationTempKeys = new Set<string>();
  for (const clarification of analysis.clarificationQuestions) {
    if (clarificationTempKeys.has(clarification.tempKey)) {
      issues.push({
        code: "DUPLICATE_CLARIFICATION_TEMP_KEY",
        targetType: "clarification",
        tempKey: clarification.tempKey,
        message: `Duplicate clarification tempKey "${clarification.tempKey}" detected.`,
      });
    } else {
      clarificationTempKeys.add(clarification.tempKey);
    }

    if (clarification.targetRequirementTempKey !== null) {
      if (
        !clarification.targetRequirementTempKey.trim() ||
        !requirementTempKeys.has(clarification.targetRequirementTempKey)
      ) {
        issues.push({
          code: "INVALID_CLARIFICATION_REQUIREMENT_REF",
          targetType: "clarification",
          tempKey: clarification.tempKey,
          invalidReference: clarification.targetRequirementTempKey,
          message: `Clarification "${clarification.tempKey}" references unknown requirement tempKey "${clarification.targetRequirementTempKey}".`,
        });
      }
    }

    if (clarification.targetMissingDecisionTempKey !== null) {
      if (
        !clarification.targetMissingDecisionTempKey.trim() ||
        !missingDecisionTempKeys.has(clarification.targetMissingDecisionTempKey)
      ) {
        issues.push({
          code: "INVALID_CLARIFICATION_MISSING_DECISION_REF",
          targetType: "clarification",
          tempKey: clarification.tempKey,
          invalidReference: clarification.targetMissingDecisionTempKey,
          message: `Clarification "${clarification.tempKey}" references unknown missing decision tempKey "${clarification.targetMissingDecisionTempKey}".`,
        });
      }
    }
  }

  return issues;
}

export function validateAnalysisGrounding(
  analysis: AiAnalysisStructuredOutput,
  sourceText: string,
): GroundingValidationResult {
  const issues: GeminiGroundingIssue[] = [];

  if (!normalizeGroundingText(sourceText)) {
    issues.push({
      code: "EMPTY_SOURCE_TEXT",
      targetType: "analysis",
      message: "Source text must not be empty when validating evidence grounding.",
    });
    return { valid: false, issues };
  }

  issues.push(
    ...validateRequirementBucket(
      analysis.confirmedRequirements,
      "confirmed",
      sourceText,
    ),
    ...validateRequirementBucket(
      analysis.unclearRequirements,
      "unclear",
      sourceText,
    ),
    ...validateMissingDecisionsIntegrity(analysis.missingDecisions),
    ...validateAnalysisReferenceIntegrity(analysis),
  );

  return {
    valid: issues.length === 0,
    issues,
  };
}

/**
 * Asserts deterministic evidence grounding and reference integrity across an AI analysis result.
 * Throws GeminiGroundingError on any violation without mutating or discarding items.
 */
export function assertAnalysisGrounded(
  analysis: AiAnalysisStructuredOutput,
  sourceText: string,
): AiAnalysisStructuredOutput {
  const result = validateAnalysisGrounding(analysis, sourceText);
  if (!result.valid) {
    throw new GeminiGroundingError(result.issues);
  }
  return analysis;
}
