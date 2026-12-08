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

  it("computes weighted importance score deterministically on 0-100 scale including 90/80/100/70 = 88", () => {
    const score = calculateImportanceScore({
      scopeImpact: 80,
      timeCostImpact: 60,
      dependencyImpact: 40,
      urgency: 90,
    });

    // (80 * 0.40) + (60 * 0.25) + (40 * 0.25) + (90 * 0.10) = 32 + 15 + 10 + 9 = 66
    expect(score).toBe(66);

    const sanity = buildImportanceAssessment({
      scopeImpact: 90,
      timeCostImpact: 80,
      dependencyImpact: 100,
      urgency: 70,
    });
    // (90 * 0.40) + (80 * 0.25) + (100 * 0.25) + (70 * 0.10) = 36 + 20 + 25 + 7 = 88
    expect(sanity.weightedScore).toBe(88);
    expect(sanity.priorityBand).toBe("critical");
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
        scopeImpact: 100,
        timeCostImpact: 100,
        dependencyImpact: 100,
        urgency: 100,
      }),
    ).toBe(100);
  });

  it("rejects out-of-range or non-finite factor scores", () => {
    expect(() =>
      calculateImportanceScore({
        scopeImpact: 101,
        timeCostImpact: 50,
        dependencyImpact: 50,
        urgency: 50,
      }),
    ).toThrow(RangeError);

    expect(() =>
      calculateImportanceScore({
        scopeImpact: 50,
        timeCostImpact: -1,
        dependencyImpact: 50,
        urgency: 50,
      }),
    ).toThrow(RangeError);

    expect(() =>
      calculateImportanceScore({
        scopeImpact: Number.NaN,
        timeCostImpact: 50,
        dependencyImpact: 50,
        urgency: 50,
      }),
    ).toThrow(RangeError);
  });

  it("maps weighted scores to priority bands across exact boundaries and builds full assessment", () => {
    expect(getImportanceBand(0)).toBe("low");
    expect(getImportanceBand(39)).toBe("low");
    expect(getImportanceBand(39.99)).toBe("low");
    expect(getImportanceBand(40)).toBe("medium");
    expect(getImportanceBand(59)).toBe("medium");
    expect(getImportanceBand(59.99)).toBe("medium");
    expect(getImportanceBand(60)).toBe("high");
    expect(getImportanceBand(79)).toBe("high");
    expect(getImportanceBand(79.99)).toBe("high");
    expect(getImportanceBand(80)).toBe("critical");
    expect(getImportanceBand(100)).toBe("critical");

    // Verify computed scores near boundaries do not cross bands due to floating-point drift
    expect(
      buildImportanceAssessment({
        scopeImpact: 60,
        timeCostImpact: 60,
        dependencyImpact: 0,
        urgency: 0,
      }),
    ).toMatchObject({
      weightedScore: 39,
      priorityBand: "low",
    });

    expect(
      buildImportanceAssessment({
        scopeImpact: 100,
        timeCostImpact: 0,
        dependencyImpact: 0,
        urgency: 0,
      }),
    ).toMatchObject({
      weightedScore: 40,
      priorityBand: "medium",
    });

    expect(
      buildImportanceAssessment({
        scopeImpact: 60,
        timeCostImpact: 60,
        dependencyImpact: 80,
        urgency: 0,
      }),
    ).toMatchObject({
      weightedScore: 59,
      priorityBand: "medium",
    });

    expect(
      buildImportanceAssessment({
        scopeImpact: 50,
        timeCostImpact: 60,
        dependencyImpact: 60,
        urgency: 100,
      }),
    ).toMatchObject({
      weightedScore: 60,
      priorityBand: "high",
    });

    expect(
      buildImportanceAssessment({
        scopeImpact: 80,
        timeCostImpact: 80,
        dependencyImpact: 80,
        urgency: 70,
      }),
    ).toMatchObject({
      weightedScore: 79,
      priorityBand: "high",
    });

    expect(
      buildImportanceAssessment({
        scopeImpact: 80,
        timeCostImpact: 80,
        dependencyImpact: 80,
        urgency: 80,
      }),
    ).toMatchObject({
      weightedScore: 80,
      priorityBand: "critical",
    });

    const assessment = buildImportanceAssessment(
      {
        scopeImpact: 90,
        timeCostImpact: 80,
        dependencyImpact: 80,
        urgency: 70,
      },
      "Core billing dependency",
    );

    expect(assessment.weightedScore).toBe(83);
    expect(assessment.priorityBand).toBe("critical");
    expect(assessment.rationale).toBe("Core billing dependency");
  });

  it("determines priority band from unrounded score before 2-decimal rounding", () => {
    // Raw: 99.99 * 0.40 = 39.996 (< 40 => low), rounded display: 40.00
    expect(
      buildImportanceAssessment({
        scopeImpact: 99.99,
        timeCostImpact: 0,
        dependencyImpact: 0,
        urgency: 0,
      }),
    ).toMatchObject({
      weightedScore: 40,
      priorityBand: "low",
    });

    // Raw: 99.99 * 0.40 + 80 * 0.25 = 59.996 (< 60 => medium), rounded display: 60.00
    expect(
      buildImportanceAssessment({
        scopeImpact: 99.99,
        timeCostImpact: 80,
        dependencyImpact: 0,
        urgency: 0,
      }),
    ).toMatchObject({
      weightedScore: 60,
      priorityBand: "medium",
    });

    // Raw: 99.99 * 0.40 + 80 * 0.25 + 80 * 0.25 = 79.996 (< 80 => high), rounded display: 80.00
    expect(
      buildImportanceAssessment({
        scopeImpact: 99.99,
        timeCostImpact: 80,
        dependencyImpact: 80,
        urgency: 0,
      }),
    ).toMatchObject({
      weightedScore: 80,
      priorityBand: "high",
    });
  });

  it("formats importance rationales from complete, partial, or missing factorRationales without ambiguity duplication", () => {
    const factors = {
      scopeImpact: 80,
      timeCostImpact: 50,
      dependencyImpact: 70,
      urgency: 80,
    };

    const full = formatImportanceRationale(factors, {
      scopeImpact: "Core customer authentication flow.",
      timeCostImpact: "Standard credential persistence.",
      dependencyImpact: "Prerequisite for order history.",
      urgency: "Needed for initial store launch.",
    });
    expect(full).toBe(
      "Scope (80/100): Core customer authentication flow. | Time/Cost (50/100): Standard credential persistence. | Dependency (70/100): Prerequisite for order history. | Urgency (80/100): Needed for initial store launch.",
    );

    const partial = formatImportanceRationale(factors, {
      scopeImpact: "Core customer authentication flow.",
      dependencyImpact: "Prerequisite for order history.",
    });
    expect(partial).toBe(
      "Scope (80/100): Core customer authentication flow. | Time/Cost: 50/100 | Dependency (70/100): Prerequisite for order history. | Urgency: 80/100",
    );

    const fallback = formatImportanceRationale(factors, {});
    expect(fallback).toBe(
      "Weighted score 70.00/100 (high): Scope 80/100, Time/Cost 50/100, Dependency 70/100, Urgency 80/100.",
    );

    expect(formatImportanceRationale(factors, undefined)).toBe(fallback);
  });
});
