import { describe, expect, it } from "vitest";
import {
  buildAdversarialTestPayloads,
  detectForbiddenRawAiFields,
  evaluateScenarioOutput,
  isEvidenceExcerptGrounded,
  runOfflineEvaluationSuite,
  validateAiOutputConsistency,
} from "@/lib/gemini/evaluation";
import { SYNTHETIC_SCENARIO_FIXTURES } from "@/lib/gemini/fixtures/synthetic-scenarios";
import { aiAnalysisStructuredOutputSchema } from "@/lib/validation";

describe("deterministic AI evidence, consistency & synthetic evaluation", () => {
  it("validates all 5 synthetic scenario fixtures with 100% quality metrics", () => {
    const summary = runOfflineEvaluationSuite();

    expect(summary.scenarioCount).toBe(5);
    expect(summary.schemaValidRate).toBe(1);
    expect(summary.avgExtractionCompleteness).toBe(1);
    expect(summary.avgEvidenceCorrectness).toBe(1);
    expect(summary.totalUnsupportedItems).toBe(0);
    expect(summary.avgClassificationQuality).toBe(1);
    expect(summary.avgMissingDecisionRelevance).toBe(1);
    expect(summary.avgQuestionUsefulness).toBe(1);
    expect(summary.adversarialRejectedCount).toBe(summary.adversarialTotalCount);

    for (const scenario of summary.scenarios) {
      expect(scenario.isSynthetic).toBe(true);
      expect(scenario.schemaValid).toBe(true);
      expect(scenario.consistencyValid).toBe(true);
    }
  });

  it("flags conditional and contradictory scenarios for human review", () => {
    const conditional = SYNTHETIC_SCENARIO_FIXTURES.find(
      (f) => f.scenarioType === "conditional_requirements",
    )!;
    const condEval = evaluateScenarioOutput(conditional, conditional.mockAiOutput);
    expect(
      condEval.humanReviewFlags.some((f) => f.type === "conditional_review"),
    ).toBe(true);

    const contradictory = SYNTHETIC_SCENARIO_FIXTURES.find(
      (f) => f.scenarioType === "contradictory_instructions",
    )!;
    const contraEval = evaluateScenarioOutput(
      contradictory,
      contradictory.mockAiOutput,
    );
    expect(
      contraEval.humanReviewFlags.some((f) => f.type === "contradiction_review"),
    ).toBe(true);
  });

  it("rejects malformed AI JSON and invalid enums via Zod schema", () => {
    expect(aiAnalysisStructuredOutputSchema.safeParse("not-json").success).toBe(
      false,
    );
    expect(aiAnalysisStructuredOutputSchema.safeParse({}).success).toBe(false);

    const valid = SYNTHETIC_SCENARIO_FIXTURES[0]!.mockAiOutput;
    const invalidCategory = {
      ...valid,
      confirmedRequirements: [
        {
          ...valid.confirmedRequirements[0]!,
          category: "invented_category",
        },
      ],
    };
    expect(
      aiAnalysisStructuredOutputSchema.safeParse(invalidCategory).success,
    ).toBe(false);

    const invalidFactor = {
      ...valid,
      confirmedRequirements: [
        {
          ...valid.confirmedRequirements[0]!,
          importanceFactors: {
            scopeImpact: 99,
            timeCostImpact: 5,
            dependencyImpact: 5,
            urgency: 5,
          },
        },
      ],
    };
    expect(
      aiAnalysisStructuredOutputSchema.safeParse(invalidFactor).success,
    ).toBe(false);
  });

  it("rejects fabricated evidence on missing decisions and injected AI scores/approvals", () => {
    const base = SYNTHETIC_SCENARIO_FIXTURES[1]!.mockAiOutput;
    const withFabricatedEvidence = {
      ...base,
      missingDecisions: [
        {
          ...base.missingDecisions[0]!,
          evidence: [
            {
              sourceType: "document",
              sourceLabel: "Fake",
              excerpt: "Client agreed to Stripe",
              locationHint: null,
              confidenceNote: null,
            },
          ],
        },
      ],
    };
    const issues = detectForbiddenRawAiFields(withFabricatedEvidence);
    expect(
      issues.some((i) => i.code === "FABRICATED_EVIDENCE_ON_MISSING_DECISION"),
    ).toBe(true);

    const withInjectedApproval = {
      ...SYNTHETIC_SCENARIO_FIXTURES[0]!.mockAiOutput,
      confirmedRequirements: [
        {
          ...SYNTHETIC_SCENARIO_FIXTURES[0]!.mockAiOutput
            .confirmedRequirements[0]!,
          approvalStatus: "approved",
          weightedScore: 9.5,
        },
      ],
    };
    const injectedIssues = detectForbiddenRawAiFields(withInjectedApproval);
    expect(
      injectedIssues.filter((i) => i.code === "FORBIDDEN_AI_FIELD_INJECTED"),
    ).toHaveLength(2);
  });

  it("detects ungrounded excerpts, unclear items without evidence, and dropped negations", () => {
    const negFixture = SYNTHETIC_SCENARIO_FIXTURES[2]!;
    expect(
      isEvidenceExcerptGrounded(
        "Contractors must NOT have access to client billing history.",
        negFixture.sourceText,
      ),
    ).toBe(true);
    expect(
      isEvidenceExcerptGrounded(
        "Hallucinated excerpt never mentioned in source",
        negFixture.sourceText,
      ),
    ).toBe(false);

    const adversarial = buildAdversarialTestPayloads();
    const unclearNoEvidence = adversarial.find(
      (a) => a.id === "adv-03-unclear-without-evidence",
    )!;
    const parsedUnclear = aiAnalysisStructuredOutputSchema.parse(
      unclearNoEvidence.payload,
    );
    const unclearConsistency = validateAiOutputConsistency(
      parsedUnclear,
      unclearNoEvidence.sourceText,
    );
    expect(unclearConsistency.valid).toBe(false);
    expect(
      unclearConsistency.issues.some(
        (i) => i.code === "MISSING_EVIDENCE_ON_UNCLEAR",
      ),
    ).toBe(true);

    const negationDropped = adversarial.find(
      (a) => a.id === "adv-05-negation-dropped",
    )!;
    const parsedNeg = aiAnalysisStructuredOutputSchema.parse(
      negationDropped.payload,
    );
    const negConsistency = validateAiOutputConsistency(
      parsedNeg,
      negationDropped.sourceText,
    );
    expect(negConsistency.valid).toBe(false);
    expect(
      negConsistency.issues.some((i) => i.code === "NEGATION_NOT_PRESERVED"),
    ).toBe(true);
  });

  it("flags contradictions mistakenly marked as AI confirmed", () => {
    const contraFixture = SYNTHETIC_SCENARIO_FIXTURES[4]!;
    const brokenContra = {
      ...contraFixture.mockAiOutput,
      confirmedRequirements: [
        {
          ...contraFixture.mockAiOutput.unclearRequirements[0]!,
          classification: "confirmed" as const,
        },
      ],
      unclearRequirements: [],
    };
    const result = validateAiOutputConsistency(
      brokenContra,
      contraFixture.sourceText,
    );
    expect(result.valid).toBe(false);
    expect(
      result.issues.some((i) => i.code === "CONTRADICTION_MARKED_CONFIRMED"),
    ).toBe(true);
  });
});
