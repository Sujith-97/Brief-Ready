import { describe, expect, it } from "vitest";
import {
  canCreateChecklistTaskFromRequirement,
  isRequirementDeveloperApproved,
  requiresDeveloperClarificationReview,
} from "@/lib/domain-guards";
import { SYNTHETIC_SCENARIO_FIXTURES } from "@/lib/gemini/fixtures/synthetic-scenarios";
import { evaluateStarterReadiness } from "@/lib/scoring/readiness";
import {
  checklistTaskStatusSchema,
  createChecklistTaskInputSchema,
  requirementApprovalActionSchema,
  reviewClarificationResponseInputSchema,
  updateBriefSectionInputSchema,
  updateChecklistTaskInputSchema,
} from "@/lib/validation";
import {
  assertChecklistRequirementEligible,
  DomainInvariantError,
  mapAiRequirementToDraft,
} from "@/services";

const PROJECT_ID = "11111111-1111-4111-8111-111111111111";
const REQ_ID = "22222222-2222-4222-8222-222222222222";
const BRIEF_ID = "33333333-3333-4333-8333-333333333333";
const SECTION_ID = "44444444-4444-4444-8444-444444444444";
const TASK_ID = "55555555-5555-4555-8555-555555555555";
const RESPONSE_ID = "66666666-6666-4666-8666-666666666666";

describe("core domain rules, transitions & explainable readiness", () => {
  it("keeps AI classification separate from developer approval for all candidates", () => {
    const confirmedCandidate =
      SYNTHETIC_SCENARIO_FIXTURES[0]!.mockAiOutput.confirmedRequirements[0]!;
    const draft = mapAiRequirementToDraft(
      PROJECT_ID,
      "REQ-101",
      confirmedCandidate,
    );

    expect(draft.classification).toBe("confirmed");
    expect(draft.approvalStatus).toBe("pending");
    expect(isRequirementDeveloperApproved(draft)).toBe(false);
    expect(canCreateChecklistTaskFromRequirement(draft)).toBe(false);
  });

  it("enforces developer approval gate for checklist tasks across all approval states", () => {
    expect(
      canCreateChecklistTaskFromRequirement({ approvalStatus: "approved" }),
    ).toBe(true);
    expect(() =>
      assertChecklistRequirementEligible({
        id: REQ_ID,
        approvalStatus: "approved",
      }),
    ).not.toThrow();

    for (const status of ["pending", "rejected", "needs_revision"] as const) {
      expect(
        canCreateChecklistTaskFromRequirement({ approvalStatus: status }),
      ).toBe(false);
      expect(() =>
        assertChecklistRequirementEligible({
          id: REQ_ID,
          approvalStatus: status,
        }),
      ).toThrow(DomainInvariantError);
    }
  });

  it("validates requirement approval, clarification review, brief edit, and checklist status schemas", () => {
    for (const status of [
      "pending",
      "approved",
      "rejected",
      "needs_revision",
    ] as const) {
      expect(
        requirementApprovalActionSchema.safeParse({
          requirementId: REQ_ID,
          approvalStatus: status,
          reviewerNotes: "Checked against client spec.",
        }).success,
      ).toBe(true);
    }

    expect(
      requirementApprovalActionSchema.safeParse({
        requirementId: REQ_ID,
        approvalStatus: "ai_confirmed",
      }).success,
    ).toBe(false);

    expect(
      requiresDeveloperClarificationReview({ reviewStatus: "pending_review" }),
    ).toBe(true);
    expect(
      requiresDeveloperClarificationReview({ reviewStatus: "needs_followup" }),
    ).toBe(true);
    expect(
      requiresDeveloperClarificationReview({ reviewStatus: "approved" }),
    ).toBe(false);
    expect(
      requiresDeveloperClarificationReview({ reviewStatus: "rejected" }),
    ).toBe(false);

    expect(
      reviewClarificationResponseInputSchema.safeParse({
        responseId: RESPONSE_ID,
        reviewStatus: "pending_review",
      }).success,
    ).toBe(false);
    expect(
      reviewClarificationResponseInputSchema.safeParse({
        responseId: RESPONSE_ID,
        reviewStatus: "approved",
        reviewNotes: "Confirmed with stakeholder.",
      }).success,
    ).toBe(true);

    expect(
      updateBriefSectionInputSchema.safeParse({
        briefId: BRIEF_ID,
        sectionId: SECTION_ID,
        content: "To be confirmed: Payment gateway selection.",
      }).success,
    ).toBe(true);

    expect(
      createChecklistTaskInputSchema.safeParse({
        projectId: PROJECT_ID,
        requirementId: REQ_ID,
        title: "Build role guard middleware",
      }).success,
    ).toBe(true);

    for (const status of ["todo", "in_progress", "blocked", "done"] as const) {
      expect(checklistTaskStatusSchema.safeParse(status).success).toBe(true);
      expect(
        updateChecklistTaskInputSchema.safeParse({
          taskId: TASK_ID,
          status,
        }).success,
      ).toBe(true);
    }
    expect(checklistTaskStatusSchema.safeParse("Completed").success).toBe(false);
  });

  it("computes deterministic readiness status and explainable reasons across all gates", () => {
    const noApproved = evaluateStarterReadiness({
      projectId: PROJECT_ID,
      metrics: {
        totalRequirements: 3,
        confirmedRequirements: 2,
        unclearRequirements: 1,
        approvedRequirements: 0,
        openMissingInfoCount: 1,
        pendingClarificationReviewCount: 1,
        checklistTaskCount: 0,
      },
    });
    expect(noApproved.status).toBe("not_ready");
    expect(noApproved.isBriefReady).toBe(false);
    expect(noApproved.reasons.map((r) => r.code)).toEqual(
      expect.arrayContaining([
        "NO_APPROVED_REQUIREMENTS",
        "OPEN_MISSING_INFORMATION",
        "CLARIFICATIONS_PENDING_DEVELOPER_REVIEW",
      ]),
    );

    const needsClarification = evaluateStarterReadiness({
      projectId: PROJECT_ID,
      metrics: {
        totalRequirements: 4,
        confirmedRequirements: 3,
        unclearRequirements: 1,
        approvedRequirements: 2,
        openMissingInfoCount: 1,
        pendingClarificationReviewCount: 1,
        checklistTaskCount: 2,
      },
    });
    expect(needsClarification.status).toBe("needs_clarification");
    expect(needsClarification.isBriefReady).toBe(false);
    // (2/4 * 70) + 0 + 0 = 35
    expect(needsClarification.score).toBe(35);

    const partiallyReady = evaluateStarterReadiness({
      projectId: PROJECT_ID,
      metrics: {
        totalRequirements: 4,
        confirmedRequirements: 4,
        unclearRequirements: 0,
        approvedRequirements: 2,
        openMissingInfoCount: 0,
        pendingClarificationReviewCount: 0,
        checklistTaskCount: 2,
      },
    });
    expect(partiallyReady.status).toBe("partially_ready");
    expect(partiallyReady.isBriefReady).toBe(false);
    // (2/4 * 70) + 20 + 10 = 65
    expect(partiallyReady.score).toBe(65);
    expect(
      partiallyReady.reasons.some(
        (r) =>
          r.code === "UNAPPROVED_REQUIREMENTS_REMAIN" &&
          r.severity === "warning" &&
          r.affectedCount === 2,
      ),
    ).toBe(true);

    const ready = evaluateStarterReadiness({
      projectId: PROJECT_ID,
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
    expect(ready.status).toBe("ready");
    expect(ready.score).toBe(100);
    expect(ready.isBriefReady).toBe(true);
    expect(ready.reasons.every((r) => r.severity === "pass")).toBe(true);
  });
});
