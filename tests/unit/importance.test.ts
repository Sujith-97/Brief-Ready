import { describe, expect, it } from "vitest";
import {
  buildImportanceAssessment,
  calculateImportancePercentage,
  calculateImportanceScore,
  getImportanceBand,
  IMPORTANCE_WEIGHTS,
} from "@/lib/scoring/importance";

describe("importance scoring formula", () => {
  it("uses exact weights summing to 1.00", () => {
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
  });

  it("maps weighted scores to priority bands and builds full assessment", () => {
    expect(getImportanceBand(8.5)).toBe("critical");
    expect(getImportanceBand(6.6)).toBe("high");
    expect(getImportanceBand(4.2)).toBe("medium");
    expect(getImportanceBand(2.0)).toBe("low");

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
    expect(assessment.importancePercentage).toBe(83);
    expect(assessment.priorityBand).toBe("critical");
    expect(assessment.rationale).toBe("Core billing dependency");
  });

  it("computes deterministic importance percentages at boundaries and rejects out-of-range inputs", () => {
    expect(calculateImportancePercentage(0)).toBe(0);
    expect(calculateImportancePercentage(6.6)).toBe(66);
    expect(calculateImportancePercentage(7.75)).toBe(78);
    expect(calculateImportancePercentage(10)).toBe(100);

    expect(() => calculateImportancePercentage(-0.1)).toThrow(RangeError);
    expect(() => calculateImportancePercentage(10.1)).toThrow(RangeError);
    expect(() => calculateImportancePercentage(Number.NaN)).toThrow(RangeError);
  });
});
