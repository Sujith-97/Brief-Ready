import { describe, expect, it } from "vitest";
import {
  canCreateChecklistTaskFromRequirement,
  requiresDeveloperClarificationReview,
} from "@/lib/domain-guards";
import { SAMPLE_AI_ANALYSIS_FIXTURE } from "@/lib/gemini/fixtures/sample-analysis";
import { evaluateStarterReadiness } from "@/lib/scoring/readiness";
import {
  aiAnalysisStructuredOutputSchema,
  calendarDateSchema,
  createChecklistTaskInputSchema,
  createProjectInputSchema,
  requirementApprovalActionSchema,
  requirementSchema,
  updateChecklistTaskInputSchema,
  updateMissingInfoStatusInputSchema,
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
    expect(draft.importance.importancePercentage).toBe(78);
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

  it("validates checklist calendar due dates strictly in YYYY-MM-DD format", () => {
    expect(calendarDateSchema.safeParse("2026-12-06").success).toBe(true);
    expect(calendarDateSchema.safeParse("2024-02-29").success).toBe(true);

    for (const invalidDate of [
      "2026-02-30",
      "2025-02-29",
      "2026-04-31",
      "2026-13-01",
      "2026-00-10",
      "12/06/2026",
      "2026-12-06T00:00:00Z",
      "tomorrow",
      "",
    ]) {
      expect(calendarDateSchema.safeParse(invalidDate).success).toBe(false);
    }

    const baseCreate = {
      projectId: "11111111-1111-4111-8111-111111111111",
      requirementId: "22222222-2222-4222-8222-222222222222",
      title: "Implement SSO callback",
    };

    expect(
      createChecklistTaskInputSchema.safeParse({
        ...baseCreate,
        dueDate: "2026-12-31",
      }).success,
    ).toBe(true);
    expect(
      createChecklistTaskInputSchema.safeParse({
        ...baseCreate,
        dueDate: null,
      }).success,
    ).toBe(true);
    expect(
      createChecklistTaskInputSchema.safeParse({
        ...baseCreate,
        dueDate: "2026-02-30",
      }).success,
    ).toBe(false);

    expect(
      updateChecklistTaskInputSchema.safeParse({
        taskId: "33333333-3333-4333-8333-333333333333",
        dueDate: "2026-02-30",
      }).success,
    ).toBe(false);
    expect(
      updateChecklistTaskInputSchema.safeParse({
        taskId: "33333333-3333-4333-8333-333333333333",
        dueDate: "2026-03-15",
      }).success,
    ).toBe(true);

    expect(
      requirementSchema.safeParse({
        id: "22222222-2222-4222-8222-222222222222",
        projectId: "11111111-1111-4111-8111-111111111111",
        code: "REQ-001",
        title: "Auth",
        description: "SSO auth",
        category: "functional",
        classification: "confirmed",
        approvalStatus: "pending",
        importance: {
          factors: { scopeImpact: 8, timeCostImpact: 6, dependencyImpact: 9, urgency: 8 },
          weightedScore: 7.75,
          importancePercentage: 78,
          priorityBand: "high",
          rationale: null,
        },
        evidence: [],
        clarificationIds: [],
        reviewerNotes: null,
        approvedBy: null,
        approvedAt: null,
        createdAt: "2026-12-06T00:00:00Z",
        updatedAt: "2026-12-06T00:00:00Z",
      }).success,
    ).toBe(true);

    expect(
      updateMissingInfoStatusInputSchema.safeParse({
        missingInfoId: "44444444-4444-4444-8444-444444444444",
        status: "clarification_requested",
      }).success,
    ).toBe(false);
  });
});
