import type {
  ImportanceAssessment,
  ImportanceBand,
  ImportanceFactorScores,
} from "@/types";

export const IMPORTANCE_FACTOR_MIN = 0;
export const IMPORTANCE_FACTOR_MAX = 10;

export const IMPORTANCE_WEIGHTS = {
  scopeImpact: 0.4,
  timeCostImpact: 0.25,
  dependencyImpact: 0.25,
  urgency: 0.1,
} as const;

function validateFactorScore(name: keyof ImportanceFactorScores, value: number) {
  if (!Number.isFinite(value)) {
    throw new RangeError(
      `Importance factor "${name}" must be a finite number.`,
    );
  }
  if (value < IMPORTANCE_FACTOR_MIN || value > IMPORTANCE_FACTOR_MAX) {
    throw new RangeError(
      `Importance factor "${name}" must be between ${IMPORTANCE_FACTOR_MIN} and ${IMPORTANCE_FACTOR_MAX}. Received ${value}.`,
    );
  }
}

/**
 * Computes the weighted requirement importance score in the application layer:
 * (scopeImpact × 0.40) + (timeCostImpact × 0.25) + (dependencyImpact × 0.25) + (urgency × 0.10)
 */
export function calculateImportanceScore(
  factors: ImportanceFactorScores,
): number {
  validateFactorScore("scopeImpact", factors.scopeImpact);
  validateFactorScore("timeCostImpact", factors.timeCostImpact);
  validateFactorScore("dependencyImpact", factors.dependencyImpact);
  validateFactorScore("urgency", factors.urgency);

  const weighted =
    factors.scopeImpact * IMPORTANCE_WEIGHTS.scopeImpact +
    factors.timeCostImpact * IMPORTANCE_WEIGHTS.timeCostImpact +
    factors.dependencyImpact * IMPORTANCE_WEIGHTS.dependencyImpact +
    factors.urgency * IMPORTANCE_WEIGHTS.urgency;

  return Math.round(weighted * 100) / 100;
}

export function calculateImportancePercentage(weightedScore: number): number {
  if (!Number.isFinite(weightedScore)) {
    throw new RangeError("Weighted importance score must be a finite number.");
  }
  if (
    weightedScore < IMPORTANCE_FACTOR_MIN ||
    weightedScore > IMPORTANCE_FACTOR_MAX
  ) {
    throw new RangeError(
      `Weighted importance score must be between ${IMPORTANCE_FACTOR_MIN} and ${IMPORTANCE_FACTOR_MAX}. Received ${weightedScore}.`,
    );
  }
  return Math.round((weightedScore / IMPORTANCE_FACTOR_MAX) * 100);
}

export function getImportanceBand(weightedScore: number): ImportanceBand {
  if (weightedScore >= 8) return "critical";
  if (weightedScore >= 6) return "high";
  if (weightedScore >= 3.5) return "medium";
  return "low";
}

export function buildImportanceAssessment(
  factors: ImportanceFactorScores,
  rationale: string | null = null,
): ImportanceAssessment {
  const weightedScore = calculateImportanceScore(factors);
  return {
    factors,
    weightedScore,
    importancePercentage: calculateImportancePercentage(weightedScore),
    priorityBand: getImportanceBand(weightedScore),
    rationale,
  };
}
