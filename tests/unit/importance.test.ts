import { describe, expect, it } from "vitest";
import {
  buildImportanceAssessment,
  calculateImportanceScore,
  getImportanceBand,
  IMPORTANCE_FACTOR_MAX,
  IMPORTANCE_FACTOR_MIN,
  IMPORTANCE_WEIGHTS,
} from "@/lib/scoring/importance";

describe("importance scoring formula", () => {
  it("uses exact weights summing to 1.00 (40/25/25/10) and 0-10 foundation bounds", () => {
    expect(IMPORTANCE_WEIGHTS.scopeImpact).toBe(0.4);
    expect(IMPORTANCE_WEIGHTS.timeCostImpact).toBe(0.25);
    expect(IMPORTANCE_WEIGHTS.dependencyImpact).toBe(0.25);
    expect(IMPORTANCE_WEIGHTS.urgency).toBe(0.1);
    expect(IMPORTANCE_FACTOR_MIN).toBe(0);
    expect(IMPORTANCE_FACTOR_MAX).toBe(10);

    const weightSum =
      IMPORTANCE_WEIGHTS.scopeImpact +
      IMPORTANCE_WEIGHTS.timeCostImpact +
      IMPORTANCE_WEIGHTS.dependencyImpact +
      IMPORTANCE_WEIGHTS.urgency;

    expect(weightSum).toBeCloseTo(1.0, 6);
  });

  it("computes weighted importance score deterministically", () => {
    const score = calculateImportanceScore({
      scopeImpact: 8,
      timeCostImpact: 6,
      dependencyImpact: 4,
      urgency: 9,
    });

    // (8 * 0.40) + (6 * 0.25) + (4 * 0.25) + (9 * 0.10) = 3.2 + 1.5 + 1.0 + 0.9 = 6.6
    expect(score).toBe(6.6);

    // Equivalent of PRD 90/80/100/70 -> 88 on the foundation's 0-10 scale:
    // (9 * 0.40) + (8 * 0.25) + (10 * 0.25) + (7 * 0.10) = 3.6 + 2.0 + 2.5 + 0.7 = 8.8
    const prdScaled = calculateImportanceScore({
      scopeImpact: 9,
      timeCostImpact: 8,
      dependencyImpact: 10,
      urgency: 7,
    });
    expect(prdScaled).toBe(8.8);
    expect(getImportanceBand(prdScaled)).toBe("critical");
  });

  it("handles minimum and maximum boundary factor scores", () => {
    expect(
      calculateImportanceScore({
        scopeImpact: 0,
        timeCostImpact: 0,
        dependencyImpact: 0,
        urgency: 0,
      }),
    ).toBe(0);

    expect(
      calculateImportanceScore({
        scopeImpact: 10,
        timeCostImpact: 10,
        dependencyImpact: 10,
        urgency: 10,
      }),
    ).toBe(10);
  });

  it("rejects out-of-range or non-finite factor scores", () => {
    expect(() =>
      calculateImportanceScore({
        scopeImpact: 11,
        timeCostImpact: 5,
        dependencyImpact: 5,
        urgency: 5,
      }),
    ).toThrow(RangeError);

    expect(() =>
      calculateImportanceScore({
        scopeImpact: 5,
        timeCostImpact: -1,
        dependencyImpact: 5,
        urgency: 5,
      }),
    ).toThrow(RangeError);

    expect(() =>
      calculateImportanceScore({
        scopeImpact: Number.NaN,
        timeCostImpact: 5,
        dependencyImpact: 5,
        urgency: 5,
      }),
    ).toThrow(RangeError);

    expect(() =>
      calculateImportanceScore({
        scopeImpact: 5,
        timeCostImpact: Number.POSITIVE_INFINITY,
        dependencyImpact: 5,
        urgency: 5,
      }),
    ).toThrow(RangeError);
  });

  it("maps exact band thresholds and builds full assessment", () => {
    expect(getImportanceBand(0)).toBe("low");
    expect(getImportanceBand(2.0)).toBe("low");
    expect(getImportanceBand(3.49)).toBe("low");
    expect(getImportanceBand(3.5)).toBe("medium");
    expect(getImportanceBand(4.2)).toBe("medium");
    expect(getImportanceBand(5.99)).toBe("medium");
    expect(getImportanceBand(6)).toBe("high");
    expect(getImportanceBand(6.6)).toBe("high");
    expect(getImportanceBand(7.99)).toBe("high");
    expect(getImportanceBand(8)).toBe("critical");
    expect(getImportanceBand(8.5)).toBe("critical");
    expect(getImportanceBand(10)).toBe("critical");

    const assessment = buildImportanceAssessment(
      {
        scopeImpact: 9,
        timeCostImpact: 8,
        dependencyImpact: 8,
        urgency: 7,
      },
      "Core billing dependency",
    );

    expect(assessment.weightedScore).toBe(8.3);
    expect(assessment.priorityBand).toBe("critical");
    expect(assessment.rationale).toBe("Core billing dependency");
  });
});
