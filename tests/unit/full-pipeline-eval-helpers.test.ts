import { describe, expect, it } from "vitest";
import { SAMPLE_AI_ANALYSIS_FIXTURE } from "@/lib/gemini/fixtures/sample-analysis";
import { mapAiRequirementToDraft } from "@/services";
import {
  computeCategoryDistribution,
  determineTokenUsageAvailability,
  sumStageTokenField,
  verifyDeterministicScoringForDrafts,
  type PipelineStageCallMetrics,
} from "../../scripts/evaluate-full-pipeline";

describe("full-pipeline evaluation audit helpers", () => {
  it("reports null and unavailable/partial availability when SDK usageMetadata is missing instead of estimating tokens", () => {
    const unavailableStages: PipelineStageCallMetrics[] = [
      {
        promptVersion: "v1",
        requestOutcome: "success",
        latencyMs: 500,
        tokenUsage: null,
        errorCategory: null,
        errorDetail: null,
      },
      {
        promptVersion: "v4",
        requestOutcome: "success",
        latencyMs: 600,
        tokenUsage: null,
        errorCategory: null,
        errorDetail: null,
      },
    ];
    expect(determineTokenUsageAvailability(unavailableStages)).toBe(
      "unavailable",
    );
    expect(sumStageTokenField([null, null], "totalTokenCount")).toBeNull();

    const partialStages: PipelineStageCallMetrics[] = [
      {
        promptVersion: "v1",
        requestOutcome: "success",
        latencyMs: 500,
        tokenUsage: {
          promptTokenCount: 100,
          candidatesTokenCount: 200,
          thoughtsTokenCount: null,
          totalTokenCount: 300,
        },
        errorCategory: null,
        errorDetail: null,
      },
      {
        promptVersion: "v4",
        requestOutcome: "success",
        latencyMs: 600,
        tokenUsage: null,
        errorCategory: null,
        errorDetail: null,
      },
    ];
    expect(determineTokenUsageAvailability(partialStages)).toBe("partial");
    expect(
      sumStageTokenField(
        partialStages.map((s) => s.tokenUsage),
        "totalTokenCount",
      ),
    ).toBeNull();

    expect(
      sumStageTokenField(
        [
          partialStages[0]!.tokenUsage,
          {
            promptTokenCount: 50,
            candidatesTokenCount: 75,
            thoughtsTokenCount: null,
            totalTokenCount: 125,
          },
        ],
        "totalTokenCount",
      ),
    ).toBe(425);
  });

  it("independently verifies deterministic 40/25/25/10 scoring and rejects tampered scores or priority bands", () => {
    const projectId = "11111111-1111-4111-8111-111111111111";
    const sourceReqs = [
      ...SAMPLE_AI_ANALYSIS_FIXTURE.confirmedRequirements,
      ...SAMPLE_AI_ANALYSIS_FIXTURE.unclearRequirements,
    ];
    const drafts = sourceReqs.map((req, idx) => ({
      tempKey: req.tempKey,
      requirement: mapAiRequirementToDraft(
        projectId,
        `REQ-00${idx + 1}`,
        req,
      ),
    }));

    expect(verifyDeterministicScoringForDrafts(drafts, sourceReqs)).toBe(true);

    const tamperedScore = structuredClone(drafts);
    tamperedScore[0]!.requirement.importance.weightedScore = 9.99;
    expect(
      verifyDeterministicScoringForDrafts(tamperedScore, sourceReqs),
    ).toBe(false);

    const tamperedBand = structuredClone(drafts);
    tamperedBand[0]!.requirement.importance.priorityBand = "critical";
    expect(verifyDeterministicScoringForDrafts(tamperedBand, sourceReqs)).toBe(
      false,
    );
  });

  it("computes category distributions accurately", () => {
    expect(
      computeCategoryDistribution([
        { category: "functional" },
        { category: "functional" },
        { category: "technical" },
      ]),
    ).toEqual({ functional: 2, technical: 1 });
  });
});
