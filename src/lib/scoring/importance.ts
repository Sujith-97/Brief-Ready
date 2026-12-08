import type {
  ImportanceAssessment,
  ImportanceBand,
  ImportanceFactorScores,
} from "@/types";

export const IMPORTANCE_FACTOR_MIN = 0;
export const IMPORTANCE_FACTOR_MAX = 100;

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

function calculateRawImportanceScore(factors: ImportanceFactorScores): number {
  validateFactorScore("scopeImpact", factors.scopeImpact);
  validateFactorScore("timeCostImpact", factors.timeCostImpact);
  validateFactorScore("dependencyImpact", factors.dependencyImpact);
  validateFactorScore("urgency", factors.urgency);

  return (
    factors.scopeImpact * IMPORTANCE_WEIGHTS.scopeImpact +
    factors.timeCostImpact * IMPORTANCE_WEIGHTS.timeCostImpact +
    factors.dependencyImpact * IMPORTANCE_WEIGHTS.dependencyImpact +
    factors.urgency * IMPORTANCE_WEIGHTS.urgency
  );
}

/**
 * Computes the weighted requirement importance score in the application layer:
 * (scopeImpact × 0.40) + (timeCostImpact × 0.25) + (dependencyImpact × 0.25) + (urgency × 0.10)
 */
export function calculateImportanceScore(
  factors: ImportanceFactorScores,
): number {
  const rawScore = calculateRawImportanceScore(factors);
  return Math.round(rawScore * 100) / 100;
}

export function getImportanceBand(weightedScore: number): ImportanceBand {
  if (weightedScore >= 80) return "critical";
  if (weightedScore >= 60) return "high";
  if (weightedScore >= 40) return "medium";
  return "low";
}

export function buildImportanceAssessment(
  factors: ImportanceFactorScores,
  rationale: string | null = null,
): ImportanceAssessment {
  const rawScore = calculateRawImportanceScore(factors);
  // Determine priority band using the unrounded weighted score before 2-decimal rounding.
  const priorityBand = getImportanceBand(rawScore);
  const weightedScore = Math.round(rawScore * 100) / 100;

  return {
    factors,
    weightedScore,
    priorityBand,
    rationale,
  };
}

const IMPORTANCE_FACTOR_LABELS: ReadonlyArray<{
  key: keyof ImportanceFactorScores;
  label: string;
}> = [
  { key: "scopeImpact", label: "Scope" },
  { key: "timeCostImpact", label: "Time/Cost" },
  { key: "dependencyImpact", label: "Dependency" },
  { key: "urgency", label: "Urgency" },
];

/**
 * Formats a deterministic importance rationale from model-supplied per-factor
 * rationales, falling back to deterministic score breakdown if rationales are
 * omitted or incomplete. Never injects classification ambiguity notes.
 */
export function formatImportanceRationale(
  factors: ImportanceFactorScores,
  factorRationales?: Partial<Record<keyof ImportanceFactorScores, string>>,
): string {
  const rawScore = calculateRawImportanceScore(factors);
  const priorityBand = getImportanceBand(rawScore);
  const weightedScore = Math.round(rawScore * 100) / 100;

  const trimmedEntries = IMPORTANCE_FACTOR_LABELS.map(({ key, label }) => {
    const note = factorRationales?.[key]?.trim() || null;
    return {
      key,
      label,
      score: factors[key],
      note,
    };
  });

  const hasAnyFactorRationale = trimmedEntries.some(
    (entry) => entry.note !== null,
  );

  if (!hasAnyFactorRationale) {
    const scoreBreakdown = trimmedEntries
      .map((entry) => `${entry.label} ${entry.score}/100`)
      .join(", ");
    return `Weighted score ${weightedScore.toFixed(2)}/100 (${priorityBand}): ${scoreBreakdown}.`;
  }

  return trimmedEntries
    .map((entry) =>
      entry.note
        ? `${entry.label} (${entry.score}/100): ${entry.note}`
        : `${entry.label}: ${entry.score}/100`,
    )
    .join(" | ");
}
