import "server-only";

import { buildImportanceAssessment } from "@/lib/scoring/importance";
import {
  aiPersistedSourceEvidenceSchema,
  type RequirementApprovalActionInput,
} from "@/lib/validation";
import type {
  AiExtractedRequirement,
  AiSourceEvidence,
  AnalysisRunSource,
  MissingInformation,
  Requirement,
  SourceEvidence,
} from "@/types";
import {
  SupabaseDomainService,
  type SupabaseServiceDependencies,
} from "./supabase-service";
import {
  DomainInvariantError,
  NotImplementedServiceError,
  type RequirementService,
  type ServiceContext,
} from "./types";

export type AnalysisRunSourceRef = Pick<
  AnalysisRunSource,
  | "id"
  | "analysisRunId"
  | "projectSourceId"
  | "sourceTempKey"
  | "sourceType"
  | "sourceLabel"
>;

export interface MapAiRequirementProvenanceOptions {
  analysisRunId: string;
  runSources: readonly AnalysisRunSourceRef[];
  generateEvidenceId?: () => string;
}

/**
 * Deterministically resolves an AI-extracted evidence item to its originating
 * `AnalysisRunSource` row so persistence never drops or guesses source-slot lineage.
 */
export function resolveAnalysisRunSourceForAiEvidence<
  TSource extends AnalysisRunSourceRef,
>(
  item: AiSourceEvidence,
  analysisRunId: string,
  runSources: readonly TSource[],
): TSource {
  if (runSources.length === 0) {
    throw new DomainInvariantError(
      `Cannot map AI evidence for analysis run ${analysisRunId} without registered AnalysisRunSource records.`,
    );
  }

  const seenTempKeys = new Set<string>();
  const seenTypeLabels = new Set<string>();

  for (const source of runSources) {
    if (source.analysisRunId !== analysisRunId) {
      throw new DomainInvariantError(
        `AnalysisRunSource ${source.id} belongs to run ${source.analysisRunId}, expected ${analysisRunId}.`,
      );
    }

    const tempKey = source.sourceTempKey.trim();
    if (!tempKey || seenTempKeys.has(tempKey)) {
      throw new DomainInvariantError(
        `AnalysisRunSource entries for run ${analysisRunId} must have unique non-empty sourceTempKey values.`,
      );
    }
    seenTempKeys.add(tempKey);

    const typeLabelKey = `${source.sourceType}::${source.sourceLabel.trim().toLowerCase()}`;
    if (seenTypeLabels.has(typeLabelKey)) {
      throw new DomainInvariantError(
        `AnalysisRunSource entries for run ${analysisRunId} contain duplicate (sourceType, sourceLabel) key "${typeLabelKey}".`,
      );
    }
    seenTypeLabels.add(typeLabelKey);
  }

  const normalizedEvidenceLabel = item.sourceLabel.trim().toLowerCase();

  if (item.sourceTempKey?.trim()) {
    const requestedKey = item.sourceTempKey.trim();
    const matchedByKey = runSources.find(
      (source) => source.sourceTempKey.trim() === requestedKey,
    );
    if (!matchedByKey) {
      throw new DomainInvariantError(
        `AI evidence cites unknown sourceTempKey "${requestedKey}" for analysis run ${analysisRunId}.`,
      );
    }

    if (
      matchedByKey.sourceType !== item.sourceType ||
      matchedByKey.sourceLabel.trim().toLowerCase() !== normalizedEvidenceLabel
    ) {
      throw new DomainInvariantError(
        `AI evidence sourceTempKey "${requestedKey}" conflicts with cited source "${item.sourceLabel}" (${item.sourceType}).`,
      );
    }

    return matchedByKey;
  }

  const matches = runSources.filter(
    (source) =>
      source.sourceType === item.sourceType &&
      source.sourceLabel.trim().toLowerCase() === normalizedEvidenceLabel,
  );

  if (matches.length !== 1) {
    throw new DomainInvariantError(
      `Unable to resolve AI evidence "${item.sourceLabel}" (${item.sourceType}) unambiguously to an AnalysisRunSource for run ${analysisRunId}.`,
    );
  }

  return matches[0]!;
}

/**
 * Maps an AI evidence candidate to a validated persistence-ready `SourceEvidence`
 * carrying the complete `(analysisRunId, analysisRunSourceId, sourceTempKey)` tuple.
 */
export function mapAiEvidenceToPersistedDraft(
  item: AiSourceEvidence,
  options: MapAiRequirementProvenanceOptions,
): SourceEvidence {
  const matched = resolveAnalysisRunSourceForAiEvidence(
    item,
    options.analysisRunId,
    options.runSources,
  );

  const evidenceDraft: SourceEvidence = {
    id: options.generateEvidenceId?.() ?? crypto.randomUUID(),
    sourceType: matched.sourceType,
    sourceLabel: matched.sourceLabel,
    excerpt: item.excerpt,
    locationHint: item.locationHint,
    confidenceNote: item.confidenceNote,
    analysisRunId: matched.analysisRunId,
    analysisRunSourceId: matched.id,
    sourceTempKey: matched.sourceTempKey,
    projectSourceId: matched.projectSourceId,
    clarificationResponseId: null,
  };

  return aiPersistedSourceEvidenceSchema.parse(evidenceDraft);
}

/**
 * Shared helper that converts AI extraction candidates into application-layer Requirement
 * records while enforcing core invariants:
 * 1) AI "confirmed" never bypasses developer approval (always starts "pending").
 * 2) Weighted importance score is calculated in the application layer.
 * 3) When run provenance is supplied, AI evidence must resolve unambiguously to `AnalysisRunSource`.
 */
export function mapAiRequirementToDraft(
  projectId: string,
  code: string,
  candidate: AiExtractedRequirement,
  provenance?: MapAiRequirementProvenanceOptions,
): Omit<Requirement, "id" | "createdAt" | "updatedAt"> {
  if (provenance && candidate.evidence.length === 0) {
    throw new DomainInvariantError(
      `AI requirement draft ${code} must include at least one grounded evidence item before persistence.`,
    );
  }

  const evidence: SourceEvidence[] = provenance
    ? candidate.evidence.map((item) =>
        mapAiEvidenceToPersistedDraft(item, provenance),
      )
    : candidate.evidence.map((item, idx) => ({
        id: `${code}-ev-${idx + 1}`,
        ...item,
      }));

  return {
    projectId,
    code,
    title: candidate.title,
    description: candidate.description,
    category: candidate.category,
    classification: candidate.classification,
    approvalStatus: "pending",
    importance: buildImportanceAssessment(
      candidate.importanceFactors,
      candidate.ambiguityNotes,
    ),
    evidence,
    clarificationIds: [],
    reviewerNotes: null,
    approvedBy: null,
    approvedAt: null,
    ...(provenance
      ? {
          analysisRunId: provenance.analysisRunId,
          ambiguityNotes: candidate.ambiguityNotes,
        }
      : {}),
  };
}

export class SupabaseRequirementService
  extends SupabaseDomainService
  implements RequirementService
{
  constructor(dependencies?: SupabaseServiceDependencies) {
    super(dependencies);
  }
  async listByProject(
    ctx: ServiceContext,
    projectId: string,
  ): Promise<Requirement[]> {
    void ctx;
    void projectId;
    throw new NotImplementedServiceError(
      "Requirement listing",
      "requirements",
      "Query public.requirements joined with public.requirement_evidence.",
    );
  }

  async listMissingInfoByProject(
    ctx: ServiceContext,
    projectId: string,
  ): Promise<MissingInformation[]> {
    void ctx;
    void projectId;
    throw new NotImplementedServiceError(
      "Missing information listing",
      "requirements",
      "Query public.missing_information scoped to project_id and owner_id.",
    );
  }

  async updateApprovalStatus(
    ctx: ServiceContext,
    input: RequirementApprovalActionInput,
  ): Promise<Requirement> {
    void ctx;
    void input;
    throw new NotImplementedServiceError(
      "Requirement approval workflow",
      "requirements",
      "Verify ownership and persist developer approvalStatus, approvedBy, and approvedAt.",
    );
  }
}

export const requirementService: RequirementService =
  new SupabaseRequirementService();
