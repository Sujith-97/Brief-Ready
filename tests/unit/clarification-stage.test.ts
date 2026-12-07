import { describe, expect, it } from "vitest";
import { getClarificationStage } from "@/components/clarifications/clarification-status-badge";
import type { ClarificationQuestion } from "@/types";

function makeClarification(
  overrides: Partial<ClarificationQuestion> = {},
): ClarificationQuestion {
  return {
    id: "11111111-1111-4111-8111-111111111111",
    projectId: "22222222-2222-4222-8222-222222222222",
    missingInfoId: null,
    requirementId: null,
    question: "Which identity provider is required?",
    context: "Determines auth implementation.",
    recipientRole: "Product Lead",
    status: "sent",
    responses: [],
    createdAt: "2026-12-06T00:00:00.000Z",
    updatedAt: "2026-12-06T00:00:00.000Z",
    ...overrides,
  };
}

describe("getClarificationStage", () => {
  it("treats draft and sent questions without responses as pending", () => {
    expect(getClarificationStage(makeClarification({ status: "draft" }))).toBe(
      "pending",
    );
    expect(getClarificationStage(makeClarification({ status: "sent" }))).toBe(
      "pending",
    );
  });

  it("keeps answered clarifications awaiting developer review distinct from resolved", () => {
    expect(
      getClarificationStage(
        makeClarification({
          status: "answered_pending_review",
          responses: [
            {
              id: "33333333-3333-4333-8333-333333333333",
              questionId: "11111111-1111-4111-8111-111111111111",
              responderName: "Client",
              responseText: "Use OIDC.",
              submittedAt: "2026-12-06T01:00:00.000Z",
              reviewStatus: "pending_review",
              reviewedBy: null,
              reviewedAt: null,
              reviewNotes: null,
            },
          ],
        }),
      ),
    ).toBe("answered");

    expect(
      getClarificationStage(
        makeClarification({
          status: "sent",
          responses: [
            {
              id: "33333333-3333-4333-8333-333333333333",
              questionId: "11111111-1111-4111-8111-111111111111",
              responderName: "Client",
              responseText: "Use OIDC.",
              submittedAt: "2026-12-06T01:00:00.000Z",
              reviewStatus: "needs_followup",
              reviewedBy: null,
              reviewedAt: null,
              reviewNotes: "Confirm tenant URL",
            },
          ],
        }),
      ),
    ).toBe("answered");
  });

  it("marks accepted and rejected clarifications as resolved", () => {
    expect(
      getClarificationStage(makeClarification({ status: "accepted" })),
    ).toBe("resolved");
    expect(
      getClarificationStage(makeClarification({ status: "rejected" })),
    ).toBe("resolved");
  });
});
