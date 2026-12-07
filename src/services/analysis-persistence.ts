import "server-only";

import type { AnalyzeRequirementsResult } from "@/lib/ai/analyze-requirements";
import { GeminiGroundingError, GeminiInvalidOutputError } from "@/lib/gemini/errors";
import {
  isExcerptGroundedInSource,
  normalizeGroundingText,
  validateAnalysisReferenceIntegrity,
  validateMissingDecisionsIntegrity,
} from "@/lib/gemini/grounding";
import { buildImportanceAssessment } from "@/lib/scoring/importance";
import { aiAnalysisStructuredOutputSchema } from "@/lib/validation";
import type {
  AiExtractedRequirement,
  AnalysisRunSourceSnapshot,
  ClarificationQuestion,
  ClarificationResponse,
  Database,
  ImportanceAssessment,
  MissingInformation,
  Requirement,
  SourceEvidence,
} from "@/types";
import { resolveAnalysisRunSourceForAiEvidence } from "./requirement.service";
import type {
  ClaimedAnalysisRunHandle,
  CompleteAnalysisRunInput,
} from "./types";
import { DomainInvariantError } from "./types";

type RequirementRow = Database["public"]["Tables"]["requirements"]["Row"];
type RequirementEvidenceRow =
  Database["public"]["Tables"]["requirement_evidence"]["Row"];
type MissingInformationRow =
  Database["public"]["Tables"]["missing_information"]["Row"];
type ClarificationQuestionRow =
  Database["public"]["Tables"]["clarification_questions"]["Row"];
type ClarificationResponseRow =
  Database["public"]["Tables"]["clarification_responses"]["Row"];

export interface PersistenceRequirementEvidencePayload {
  analysisRunId: string;
  analysisRunSourceId: string;
  sourceTempKey: string;
  projectSourceId: string;
  sourceType: string;
  sourceLabel: string;
  excerpt: string;
  locationHint: string | null;
  confidenceNote: string | null;
  startOffset: number | null;
  endOffset: number | null;
}

export interface PersistenceRequirementPayload {
  tempKey: string;
  title: string;
  description: string;
  category: string;
  classification: string;
  importanceFactors: {
    scopeImpact: number;
    timeCostImpact: number;
    dependencyImpact: number;
    urgency: number;
  };
  weightedScore: number;
  priorityBand: string;
  importanceRationale: string | null;
  factorRationales: Partial<
    Record<"scopeImpact" | "timeCostImpact" | "dependencyImpact" | "urgency", string>
  > | null;
  ambiguityNotes: string | null;
  evidence: PersistenceRequirementEvidencePayload[];
  conflictsWithRequirementId: null;
  conflictKind: null;
  conflictNote: null;
}

export interface PersistenceMissingDecisionPayload {
  tempKey: string;
  title: string;
  description: string;
  impactSummary: string;
  severity: string;
  relatedRequirementTempKeys: string[];
  suggestedQuestion: string;
}

export interface PersistenceClarificationQuestionPayload {
  tempKey: string;
  question: string;
  context: string;
  recipientRole: string | null;
  targetMissingDecisionTempKey: string | null;
  targetRequirementTempKey: string | null;
}

function normalizeFiniteNumber(value: number | string, fieldName: string): number {
  const numeric = typeof value === "number" ? value : Number(value);
  if (!Number.isFinite(numeric)) {
    throw new DomainInvariantError(
      `Hydrated persisted requirement column "${fieldName}" is not a finite number.`,
    );
  }
  return numeric;
}

function normalizePromptVersionRecord(
  value: unknown,
): Record<string, string> {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return {};
  }

  const normalized: Record<string, string> = {};
  for (const key of Object.keys(value as Record<string, unknown>).sort()) {
    const raw = (value as Record<string, unknown>)[key];
    if (typeof raw === "string" && raw.trim().length > 0) {
      normalized[key] = raw.trim();
    }
  }
  return normalized;
}

export { normalizePromptVersionRecord };

/**
 * Validates `AnalyzeRequirementsResult` against the authoritative claimed
 * `analysis_run_sources` snapshot and projects it into the exact JSONB structure
 * required by `public.complete_analysis_run_persistence()`.
 */
export function buildCompleteAnalysisRunPersistencePayload(input: {
  handle: Pick<
    ClaimedAnalysisRunHandle,
    | "runId"
    | "projectId"
    | "attemptNumber"
    | "claimToken"
    | "leaseExpiresAt"
    | "startedAtMs"
    | "hardExecutionLimitMs"
  >;
  snapshots: readonly AnalysisRunSourceSnapshot[];
  aiResult: AnalyzeRequirementsResult;
  nowMs?: number;
}): CompleteAnalysisRunInput {
  const { handle, snapshots, aiResult } = input;

  if (aiResult.projectId !== handle.projectId) {
    throw new DomainInvariantError(
      `AI analysis result projectId "${aiResult.projectId}" does not match claimed run projectId "${handle.projectId}".`,
    );
  }

  if (snapshots.length === 0) {
    throw new DomainInvariantError(
      `Claimed analysis run ${handle.runId} has no persisted source snapshots.`,
    );
  }

  for (const snapshot of snapshots) {
    if (
      snapshot.analysisRunId !== handle.runId ||
      snapshot.projectId !== handle.projectId
    ) {
      throw new DomainInvariantError(
        `Source snapshot ${snapshot.id} does not match claimed analysis run ${handle.runId}.`,
      );
    }
  }

  const rawStructuredMissingDecisions = (
    aiResult.structuredOutput as { missingDecisions?: unknown }
  )?.missingDecisions;
  if (Array.isArray(rawStructuredMissingDecisions)) {
    const rawGapIssues = validateMissingDecisionsIntegrity(
      rawStructuredMissingDecisions as never,
    );
    if (rawGapIssues.length > 0) {
      throw new GeminiGroundingError(rawGapIssues);
    }
  }

  const validatedOutput = aiAnalysisStructuredOutputSchema.safeParse(
    aiResult.structuredOutput,
  );
  if (!validatedOutput.success) {
    throw new GeminiInvalidOutputError(
      "SCHEMA_VALIDATION_FAILED",
      "AI analysis structured output failed final pre-persistence schema validation.",
      {
        validationIssues: validatedOutput.error.issues.map((issue) => ({
          path: issue.path.join("."),
          message: issue.message,
          code: issue.code,
        })),
      },
    );
  }

  const structured = validatedOutput.data;

  const integrityIssues = [
    ...validateMissingDecisionsIntegrity(structured.missingDecisions),
    ...validateMissingDecisionsIntegrity(aiResult.missingDecisions),
    ...validateAnalysisReferenceIntegrity(structured),
  ];
  if (integrityIssues.length > 0) {
    throw new GeminiGroundingError(integrityIssues);
  }

  const analysisSummary = aiResult.analysisSummary.trim();
  if (!analysisSummary) {
    throw new GeminiInvalidOutputError(
      "EMPTY_RESPONSE",
      "AI analysis summary cannot be blank before database persistence.",
    );
  }

  const structuredCandidates: AiExtractedRequirement[] = [
    ...structured.confirmedRequirements,
    ...structured.unclearRequirements,
  ];
  const candidateByTempKey = new Map<string, AiExtractedRequirement>();
  for (const candidate of structuredCandidates) {
    const key = candidate.tempKey.trim();
    if (candidateByTempKey.has(key)) {
      throw new DomainInvariantError(
        `Duplicate structured requirement tempKey "${key}" detected before persistence.`,
      );
    }
    candidateByTempKey.set(key, candidate);
  }

  if (aiResult.requirements.length !== candidateByTempKey.size) {
    throw new DomainInvariantError(
      "AI requirement draft list does not match structured output requirements 1:1.",
    );
  }

  const requirementTempKeys = new Set<string>();
  const requirementsPayload: PersistenceRequirementPayload[] = [];

  for (const draft of aiResult.requirements) {
    const tempKey = draft.tempKey.trim();
    const candidate = candidateByTempKey.get(tempKey);
    if (!candidate) {
      throw new DomainInvariantError(
        `Draft requirement "${tempKey}" is missing matching structured extraction metadata.`,
      );
    }

    if (requirementTempKeys.has(tempKey)) {
      throw new DomainInvariantError(
        `Duplicate draft requirement tempKey "${tempKey}".`,
      );
    }
    requirementTempKeys.add(tempKey);

    if (draft.requirement.approvalStatus !== "pending") {
      throw new DomainInvariantError(
        `AI requirement "${tempKey}" attempted non-pending approval status "${draft.requirement.approvalStatus}".`,
      );
    }

    const deterministicImportance = buildImportanceAssessment(
      draft.requirement.importance.factors,
      draft.requirement.importance.rationale,
    );

    if (candidate.evidence.length === 0) {
      throw new DomainInvariantError(
        `Requirement "${tempKey}" must cite at least one source evidence item.`,
      );
    }

    const mappedEvidence: PersistenceRequirementEvidencePayload[] = [];
    for (const evidenceItem of candidate.evidence) {
      const matchedSnapshot = resolveAnalysisRunSourceForAiEvidence(
        evidenceItem,
        handle.runId,
        snapshots,
      );

      if (
        !normalizeGroundingText(evidenceItem.excerpt) ||
        !isExcerptGroundedInSource(
          evidenceItem.excerpt,
          matchedSnapshot.sourceText,
        )
      ) {
        throw new GeminiGroundingError([
          {
            code: "UNGROUNDED_EVIDENCE_EXCERPT",
            targetType: "requirement",
            tempKey,
            sourceLabel: matchedSnapshot.sourceLabel,
            message: `Requirement "${tempKey}" evidence excerpt is not grounded verbatim in claimed snapshot "${matchedSnapshot.sourceLabel}".`,
          },
        ]);
      }

      mappedEvidence.push({
        analysisRunId: handle.runId,
        analysisRunSourceId: matchedSnapshot.id,
        sourceTempKey: matchedSnapshot.sourceTempKey,
        projectSourceId: matchedSnapshot.projectSourceId,
        sourceType: matchedSnapshot.sourceType,
        sourceLabel: matchedSnapshot.sourceLabel,
        excerpt: evidenceItem.excerpt.trim(),
        locationHint: evidenceItem.locationHint?.trim() || null,
        confidenceNote: evidenceItem.confidenceNote?.trim() || null,
        startOffset: null,
        endOffset: null,
      });
    }

    requirementsPayload.push({
      tempKey,
      title: draft.requirement.title.trim(),
      description: draft.requirement.description.trim(),
      category: draft.requirement.category,
      classification: draft.requirement.classification,
      importanceFactors: {
        scopeImpact: deterministicImportance.factors.scopeImpact,
        timeCostImpact: deterministicImportance.factors.timeCostImpact,
        dependencyImpact: deterministicImportance.factors.dependencyImpact,
        urgency: deterministicImportance.factors.urgency,
      },
      weightedScore: deterministicImportance.weightedScore,
      priorityBand: deterministicImportance.priorityBand,
      importanceRationale: deterministicImportance.rationale,
      factorRationales: candidate.factorRationales ?? null,
      ambiguityNotes: candidate.ambiguityNotes?.trim() || null,
      evidence: mappedEvidence,
      conflictsWithRequirementId: null,
      conflictKind: null,
      conflictNote: null,
    });
  }

  const gapTempKeys = new Set<string>();
  const missingDecisionsPayload: PersistenceMissingDecisionPayload[] = [];

  for (const decision of aiResult.missingDecisions) {
    if (
      (decision as { evidence?: unknown }).evidence !== undefined &&
      (decision as { evidence?: unknown }).evidence !== null
    ) {
      throw new GeminiGroundingError([
        {
          code: "FABRICATED_MISSING_DECISION_EVIDENCE",
          targetType: "missing_decision",
          tempKey: decision.tempKey,
          message: `Missing decision "${decision.tempKey}" must not carry fabricated source evidence.`,
        },
      ]);
    }

    const tempKey = decision.tempKey.trim();
    if (gapTempKeys.has(tempKey)) {
      throw new DomainInvariantError(
        `Duplicate missing-decision tempKey "${tempKey}".`,
      );
    }
    gapTempKeys.add(tempKey);

    const dedupedRelatedKeys = Array.from(
      new Set(decision.relatedRequirementTempKeys.map((k) => k.trim())),
    ).filter(Boolean);

    for (const relKey of dedupedRelatedKeys) {
      if (!requirementTempKeys.has(relKey)) {
        throw new DomainInvariantError(
          `Missing decision "${tempKey}" references unknown requirement tempKey "${relKey}".`,
        );
      }
    }

    missingDecisionsPayload.push({
      tempKey,
      title: decision.title.trim(),
      description: decision.description.trim(),
      impactSummary: decision.impactSummary.trim(),
      severity: decision.severity,
      relatedRequirementTempKeys: dedupedRelatedKeys,
      suggestedQuestion: decision.suggestedQuestion.trim(),
    });
  }

  const clarificationTempKeys = new Set<string>();
  const clarificationQuestionsPayload: PersistenceClarificationQuestionPayload[] =
    [];

  for (const clarification of aiResult.clarificationQuestions) {
    const tempKey = clarification.tempKey.trim();
    if (clarificationTempKeys.has(tempKey)) {
      throw new DomainInvariantError(
        `Duplicate clarification question tempKey "${tempKey}".`,
      );
    }
    clarificationTempKeys.add(tempKey);

    const targetGapKey =
      clarification.targetMissingDecisionTempKey?.trim() || null;
    if (targetGapKey !== null && !gapTempKeys.has(targetGapKey)) {
      throw new DomainInvariantError(
        `Clarification "${tempKey}" references unknown targetMissingDecisionTempKey "${targetGapKey}".`,
      );
    }

    const targetReqKey = clarification.targetRequirementTempKey?.trim() || null;
    if (targetReqKey !== null && !requirementTempKeys.has(targetReqKey)) {
      throw new DomainInvariantError(
        `Clarification "${tempKey}" references unknown targetRequirementTempKey "${targetReqKey}".`,
      );
    }

    clarificationQuestionsPayload.push({
      tempKey,
      question: clarification.question.trim(),
      context: clarification.context.trim(),
      recipientRole: clarification.recipientRole?.trim() || null,
      targetMissingDecisionTempKey: targetGapKey,
      targetRequirementTempKey: targetReqKey,
    });
  }

  return {
    runId: handle.runId,
    claimToken: handle.claimToken,
    attemptNumber: handle.attemptNumber,
    analysisSummary,
    requirements: requirementsPayload,
    missingDecisions: missingDecisionsPayload,
    clarificationQuestions: clarificationQuestionsPayload,
    leaseExpiresAt: handle.leaseExpiresAt,
    startedAtMs: handle.startedAtMs,
    hardExecutionLimitMs: handle.hardExecutionLimitMs,
    ...(typeof input.nowMs === "number" ? { nowMs: input.nowMs } : {}),
  };
}

export function mapRequirementEvidenceRow(
  row: RequirementEvidenceRow,
): SourceEvidence {
  return {
    id: row.id,
    sourceType: row.source_type,
    sourceLabel: row.source_label,
    excerpt: row.excerpt,
    locationHint: row.location_hint,
    confidenceNote: row.confidence_note,
    analysisRunId: row.analysis_run_id,
    analysisRunSourceId: row.analysis_run_source_id,
    sourceTempKey: row.source_temp_key,
    projectSourceId: row.project_source_id,
    clarificationResponseId: row.clarification_response_id,
    startOffset: row.start_offset,
    endOffset: row.end_offset,
  };
}

export function mapClarificationResponseRow(
  row: ClarificationResponseRow,
): ClarificationResponse {
  return {
    id: row.id,
    questionId: row.question_id,
    responderName: row.responder_name,
    responseText: row.response_text,
    submittedAt: row.submitted_at,
    reviewStatus: row.review_status,
    reviewedBy: row.reviewed_by,
    reviewedAt: row.reviewed_at,
    reviewNotes: row.review_notes,
    evidenceTargetRequirementIds: row.evidence_target_requirement_ids ?? [],
  };
}

/**
 * Hydrates relational Supabase rows from an analysis run into domain entities
 * (`Requirement[]`, `MissingInformation[]`, `ClarificationQuestion[]`) with
 * identical structure across fresh completion and completed idempotent replay.
 */
export function hydrateCompletedAnalysisEntities(input: {
  requirementRows: readonly RequirementRow[];
  evidenceRows: readonly RequirementEvidenceRow[];
  missingInfoRows: readonly MissingInformationRow[];
  questionRows: readonly ClarificationQuestionRow[];
  responseRows: readonly ClarificationResponseRow[];
}): {
  requirements: Requirement[];
  missingInformation: MissingInformation[];
  clarificationQuestions: ClarificationQuestion[];
} {
  const evidenceByReqId = new Map<string, SourceEvidence[]>();
  for (const row of input.evidenceRows) {
    const mapped = mapRequirementEvidenceRow(row);
    const list = evidenceByReqId.get(row.requirement_id);
    if (list) {
      list.push(mapped);
    } else {
      evidenceByReqId.set(row.requirement_id, [mapped]);
    }
  }

  const responsesByQuestionId = new Map<string, ClarificationResponse[]>();
  for (const row of input.responseRows) {
    const mapped = mapClarificationResponseRow(row);
    const list = responsesByQuestionId.get(row.question_id);
    if (list) {
      list.push(mapped);
    } else {
      responsesByQuestionId.set(row.question_id, [mapped]);
    }
  }

  const clarificationIdsByReqId = new Map<string, string[]>();
  const firstQuestionIdByMissingInfoId = new Map<string, string>();

  const clarificationQuestions: ClarificationQuestion[] =
    input.questionRows.map((row) => {
      const associatedReqIds = Array.isArray(row.associated_requirement_ids)
        ? row.associated_requirement_ids
        : [];
      const linkedReqIds = Array.from(
        new Set(
          row.requirement_id
            ? [row.requirement_id, ...associatedReqIds]
            : associatedReqIds,
        ),
      );

      for (const reqId of linkedReqIds) {
        const ids = clarificationIdsByReqId.get(reqId);
        if (ids) {
          if (!ids.includes(row.id)) {
            ids.push(row.id);
          }
        } else {
          clarificationIdsByReqId.set(reqId, [row.id]);
        }
      }

      if (
        row.missing_info_id &&
        !firstQuestionIdByMissingInfoId.has(row.missing_info_id)
      ) {
        firstQuestionIdByMissingInfoId.set(row.missing_info_id, row.id);
      }

      return {
        id: row.id,
        projectId: row.project_id,
        missingInfoId: row.missing_info_id,
        requirementId: row.requirement_id,
        associatedRequirementIds: associatedReqIds,
        analysisRunId: row.analysis_run_id,
        question: row.question,
        context: row.context,
        recipientRole: row.recipient_role,
        status: row.status,
        responses: responsesByQuestionId.get(row.id) ?? [],
        createdAt: row.created_at,
        updatedAt: row.updated_at,
      };
    });

  const requirements: Requirement[] = input.requirementRows.map((row) => {
    const importance: ImportanceAssessment = {
      factors: {
        scopeImpact: normalizeFiniteNumber(row.scope_impact, "scope_impact"),
        timeCostImpact: normalizeFiniteNumber(
          row.time_cost_impact,
          "time_cost_impact",
        ),
        dependencyImpact: normalizeFiniteNumber(
          row.dependency_impact,
          "dependency_impact",
        ),
        urgency: normalizeFiniteNumber(row.urgency, "urgency"),
      },
      weightedScore: normalizeFiniteNumber(
        row.weighted_importance_score,
        "weighted_importance_score",
      ),
      priorityBand: row.priority_band,
      rationale: row.importance_rationale,
      ...(row.factor_rationales ? { factorRationales: row.factor_rationales } : {}),
    };

    return {
      id: row.id,
      projectId: row.project_id,
      code: row.code,
      title: row.title,
      description: row.description,
      category: row.category,
      classification: row.classification,
      approvalStatus: row.approval_status,
      importance,
      evidence: evidenceByReqId.get(row.id) ?? [],
      clarificationIds: clarificationIdsByReqId.get(row.id) ?? [],
      reviewerNotes: row.reviewer_notes,
      approvedBy: row.approved_by,
      approvedAt: row.approved_at,
      analysisRunId: row.analysis_run_id,
      ambiguityNotes: row.ambiguity_notes,
      supersededByRunId: row.superseded_by_run_id,
      supersededAt: row.superseded_at,
      conflictsWithRequirementId: row.conflicts_with_requirement_id,
      conflictKind: row.conflict_kind,
      conflictNote: row.conflict_note,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
    };
  });

  const missingInformation: MissingInformation[] = input.missingInfoRows.map(
    (row) => ({
      id: row.id,
      projectId: row.project_id,
      title: row.title,
      description: row.description,
      impactSummary: row.impact_summary,
      severity: row.severity,
      status: row.status,
      relatedRequirementIds: row.related_requirement_ids ?? [],
      clarificationQuestionId:
        firstQuestionIdByMissingInfoId.get(row.id) ?? null,
      analysisRunId: row.analysis_run_id,
      suggestedQuestion: row.suggested_question,
      resolutionNote: row.resolution_note,
      resolvedAt: row.resolved_at,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
    }),
  );

  return {
    requirements,
    missingInformation,
    clarificationQuestions,
  };
}
