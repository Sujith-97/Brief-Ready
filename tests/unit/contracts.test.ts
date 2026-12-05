import { describe, expect, it } from "vitest";
import {
  canCreateChecklistTaskFromRequirement,
  requiresDeveloperClarificationReview,
} from "@/lib/domain-guards";
import { SAMPLE_AI_ANALYSIS_FIXTURE } from "@/lib/gemini/fixtures/sample-analysis";
import { evaluateStarterReadiness } from "@/lib/scoring/readiness";
import {
  aiAnalysisStructuredOutputSchema,
  createProjectInputSchema,
  requirementApprovalActionSchema,
} from "@/lib/validation";
import {
  assertChecklistRequirementEligible,
  DomainInvariantError,
  mapAiRequirementToDraft,
} from "@/services";

describe("shared contracts and domain invariants", () => {
  it("validates the synthetic Gemini AI analysis fixture", () => {
    const parsed = aiAnalysisStructuredOutputSchema.safeParse(
      SAMPLE_AI_ANALYSIS_FIXTURE,
    );
    expect(parsed.success).toBe(true);
  });

  it("rejects AI-confirmed requirements that lack source evidence", () => {
    const invalidFixture = {
      ...SAMPLE_AI_ANALYSIS_FIXTURE,
      confirmedRequirements: [
        {
          ...SAMPLE_AI_ANALYSIS_FIXTURE.confirmedRequirements[0],
          evidence: [],
        },
      ],
    };

    const parsed = aiAnalysisStructuredOutputSchema.safeParse(invalidFixture);
    expect(parsed.success).toBe(false);
  });

  it("keeps AI confirmed distinct from developer approved when mapping drafts", () => {
    const confirmedCandidate =
      SAMPLE_AI_ANALYSIS_FIXTURE.confirmedRequirements[0]!;
    const draft = mapAiRequirementToDraft(
      "11111111-1111-4111-8111-111111111111",
      "REQ-001",
      confirmedCandidate,
    );

    expect(draft.classification).toBe("confirmed");
    expect(draft.approvalStatus).toBe("pending");
    expect(draft.importance.weightedScore).toBe(7.75);
    expect(canCreateChecklistTaskFromRequirement(draft)).toBe(false);
  });

  it("enforces developer approval before creating checklist tasks", () => {
    expect(
      canCreateChecklistTaskFromRequirement({ approvalStatus: "approved" }),
    ).toBe(true);
    expect(
      canCreateChecklistTaskFromRequirement({ approvalStatus: "pending" }),
    ).toBe(false);
    expect(
      canCreateChecklistTaskFromRequirement({ approvalStatus: "rejected" }),
    ).toBe(false);
    expect(
      canCreateChecklistTaskFromRequirement({
        approvalStatus: "needs_revision",
      }),
    ).toBe(false);

    expect(() =>
      assertChecklistRequirementEligible({
        id: "22222222-2222-4222-8222-222222222222",
        approvalStatus: "pending",
      }),
    ).toThrow(DomainInvariantError);
  });

  it("requires developer review for pending clarification responses", () => {
    expect(
      requiresDeveloperClarificationReview({ reviewStatus: "pending_review" }),
    ).toBe(true);
    expect(
      requiresDeveloperClarificationReview({ reviewStatus: "needs_followup" }),
    ).toBe(true);
    expect(
      requiresDeveloperClarificationReview({ reviewStatus: "approved" }),
    ).toBe(false);
  });

  it("validates project and approval payloads with Zod", () => {
    expect(
      createProjectInputSchema.safeParse({ name: "" }).success,
    ).toBe(false);

    expect(
      requirementApprovalActionSchema.safeParse({
        requirementId: "not-a-uuid",
        approvalStatus: "approved",
      }).success,
    ).toBe(false);
  });

  it("produces explainable readiness reasons for blocked and ready projects", () => {
    const emptyReadiness = evaluateStarterReadiness({
      projectId: "11111111-1111-4111-8111-111111111111",
      metrics: {
        totalRequirements: 0,
        confirmedRequirements: 0,
        unclearRequirements: 0,
        approvedRequirements: 0,
        openMissingInfoCount: 0,
        pendingClarificationReviewCount: 0,
        checklistTaskCount: 0,
      },
    });

    expect(emptyReadiness.status).toBe("not_ready");
    expect(emptyReadiness.isBriefReady).toBe(false);
    expect(emptyReadiness.reasons[0]?.code).toBe("NO_REQUIREMENTS_EXTRACTED");

    const readyProject = evaluateStarterReadiness({
      projectId: "11111111-1111-4111-8111-111111111111",
      metrics: {
        totalRequirements: 4,
        confirmedRequirements: 4,
        unclearRequirements: 0,
        approvedRequirements: 4,
        openMissingInfoCount: 0,
        pendingClarificationReviewCount: 0,
        checklistTaskCount: 4,
      },
    });

    expect(readyProject.status).toBe("ready");
    expect(readyProject.score).toBe(100);
    expect(readyProject.isBriefReady).toBe(true);
    expect(readyProject.reasons.some((r) => r.severity === "pass")).toBe(true);
  });
});
