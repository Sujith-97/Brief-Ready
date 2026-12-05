import "server-only";

import { buildImportanceAssessment } from "@/lib/scoring/importance";
import type { RequirementApprovalActionInput } from "@/lib/validation";
import type {
  AiExtractedRequirement,
  MissingInformation,
  Requirement,
} from "@/types";
import {
  NotImplementedServiceError,
  type RequirementService,
  type ServiceContext,
} from "./types";

/**
 * Shared helper that converts AI extraction candidates into application-layer Requirement
 * records while enforcing two core invariants:
 * 1) AI "confirmed" never bypasses developer approval (always starts "pending").
 * 2) Weighted importance score is calculated in the application layer.
 */
export function mapAiRequirementToDraft(
  projectId: string,
  code: string,
  candidate: AiExtractedRequirement,
): Omit<Requirement, "id" | "createdAt" | "updatedAt"> {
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
    evidence: candidate.evidence.map((item, idx) => ({
      id: `${code}-ev-${idx + 1}`,
      ...item,
    })),
    clarificationIds: [],
    reviewerNotes: null,
    approvedBy: null,
    approvedAt: null,
  };
}

export class SupabaseRequirementService implements RequirementService {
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
