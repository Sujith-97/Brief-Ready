import { describe, expect, it } from "vitest";
import {
  buildImportanceAssessment,
  calculateImportanceScore,
  formatImportanceRationale,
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

  it("maps weighted scores to priority bands across exact boundaries and builds full assessment", () => {
    expect(getImportanceBand(0)).toBe("low");
    expect(getImportanceBand(3.9)).toBe("low");
    expect(getImportanceBand(3.99)).toBe("low");
    expect(getImportanceBand(4.0)).toBe("medium");
    expect(getImportanceBand(5.9)).toBe("medium");
    expect(getImportanceBand(5.99)).toBe("medium");
    expect(getImportanceBand(6.0)).toBe("high");
    expect(getImportanceBand(7.9)).toBe("high");
    expect(getImportanceBand(7.99)).toBe("high");
    expect(getImportanceBand(8.0)).toBe("critical");
    expect(getImportanceBand(10.0)).toBe("critical");

    // Verify computed scores near boundaries do not cross bands due to floating-point drift
    expect(
      buildImportanceAssessment({
        scopeImpact: 6,
        timeCostImpact: 6,
        dependencyImpact: 0,
        urgency: 0,
      }),
    ).toMatchObject({
      weightedScore: 3.9,
      priorityBand: "low",
    });

    expect(
      buildImportanceAssessment({
        scopeImpact: 10,
        timeCostImpact: 0,
        dependencyImpact: 0,
        urgency: 0,
      }),
    ).toMatchObject({
      weightedScore: 4,
      priorityBand: "medium",
    });

    expect(
      buildImportanceAssessment({
        scopeImpact: 6,
        timeCostImpact: 6,
        dependencyImpact: 8,
        urgency: 0,
      }),
    ).toMatchObject({
      weightedScore: 5.9,
      priorityBand: "medium",
    });

    expect(
      buildImportanceAssessment({
        scopeImpact: 5,
        timeCostImpact: 6,
        dependencyImpact: 6,
        urgency: 10,
      }),
    ).toMatchObject({
      weightedScore: 6,
      priorityBand: "high",
    });

    expect(
      buildImportanceAssessment({
        scopeImpact: 8,
        timeCostImpact: 8,
        dependencyImpact: 8,
        urgency: 7,
      }),
    ).toMatchObject({
      weightedScore: 7.9,
      priorityBand: "high",
    });

    expect(
      buildImportanceAssessment({
        scopeImpact: 8,
        timeCostImpact: 8,
        dependencyImpact: 8,
        urgency: 8,
      }),
    ).toMatchObject({
      weightedScore: 8,
      priorityBand: "critical",
    });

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

  it("determines priority band from unrounded score before 2-decimal rounding", () => {
    // Raw: 9.99 * 0.40 = 3.996 (< 4 => low), rounded display: 4.00
    expect(
      buildImportanceAssessment({
        scopeImpact: 9.99,
        timeCostImpact: 0,
        dependencyImpact: 0,
        urgency: 0,
      }),
    ).toMatchObject({
      weightedScore: 4,
      priorityBand: "low",
    });

    // Raw: 9.99 * 0.40 + 8 * 0.25 = 5.996 (< 6 => medium), rounded display: 6.00
    expect(
      buildImportanceAssessment({
        scopeImpact: 9.99,
        timeCostImpact: 8,
        dependencyImpact: 0,
        urgency: 0,
      }),
    ).toMatchObject({
      weightedScore: 6,
      priorityBand: "medium",
    });

    // Raw: 9.99 * 0.40 + 8 * 0.25 + 8 * 0.25 = 7.996 (< 8 => high), rounded display: 8.00
    expect(
      buildImportanceAssessment({
        scopeImpact: 9.99,
        timeCostImpact: 8,
        dependencyImpact: 8,
        urgency: 0,
      }),
    ).toMatchObject({
      weightedScore: 8,
      priorityBand: "high",
    });
  });

  it("formats importance rationales from complete, partial, or missing factorRationales without ambiguity duplication", () => {
    const factors = {
      scopeImpact: 8,
      timeCostImpact: 5,
      dependencyImpact: 7,
      urgency: 8,
    };

    const full = formatImportanceRationale(factors, {
      scopeImpact: "Core customer authentication flow.",
      timeCostImpact: "Standard credential persistence.",
      dependencyImpact: "Prerequisite for order history.",
      urgency: "Needed for initial store launch.",
    });
    expect(full).toBe(
      "Scope (8/10): Core customer authentication flow. | Time/Cost (5/10): Standard credential persistence. | Dependency (7/10): Prerequisite for order history. | Urgency (8/10): Needed for initial store launch.",
    );

    const partial = formatImportanceRationale(factors, {
      scopeImpact: "Core customer authentication flow.",
      dependencyImpact: "Prerequisite for order history.",
    });
    expect(partial).toBe(
      "Scope (8/10): Core customer authentication flow. | Time/Cost: 5/10 | Dependency (7/10): Prerequisite for order history. | Urgency: 8/10",
    );

    const fallback = formatImportanceRationale(factors, {});
    expect(fallback).toBe(
      "Weighted score 7.00/10 (high): Scope 8/10, Time/Cost 5/10, Dependency 7/10, Urgency 8/10.",
    );

    expect(formatImportanceRationale(factors, undefined)).toBe(fallback);
  });
});
