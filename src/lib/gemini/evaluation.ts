import { aiAnalysisStructuredOutputSchema } from "@/lib/validation";
import type {
  AiAnalysisStructuredOutput,
  AiExtractedRequirement,
} from "@/types";
import {
  SYNTHETIC_SCENARIO_FIXTURES,
  type SyntheticScenarioFixture,
} from "./fixtures/synthetic-scenarios";

export interface ConsistencyIssue {
  code:
    | "MISSING_EVIDENCE_ON_CONFIRMED"
    | "MISSING_EVIDENCE_ON_UNCLEAR"
    | "UNGROUNDED_EVIDENCE_EXCERPT"
    | "FABRICATED_EVIDENCE_ON_MISSING_DECISION"
    | "MISSING_DECISION_DISGUISED_AS_CONFIRMED"
    | "NEGATION_NOT_PRESERVED"
    | "CONTRADICTION_MARKED_CONFIRMED"
    | "FORBIDDEN_AI_FIELD_INJECTED";
  severity: "error" | "warning";
  targetKey: string;
  message: string;
}

export interface HumanReviewFlag {
  type: "conditional_review" | "contradiction_review" | "negation_review";
  targetKey: string;
  reason: string;
}

export interface ConsistencyValidationResult {
  valid: boolean;
  issues: ConsistencyIssue[];
  humanReviewFlags: HumanReviewFlag[];
  groundedEvidenceCount: number;
  totalEvidenceCount: number;
  unsupportedItemCount: number;
}

export interface ScenarioEvaluationMetrics {
  scenarioId: string;
  scenarioType: SyntheticScenarioFixture["scenarioType"];
  label: string;
  isSynthetic: boolean;
  schemaValid: boolean;
  extractionCompleteness: number;
  evidenceCorrectness: number;
  unsupportedItemCount: number;
  classificationQuality: number;
  missingDecisionRelevance: number;
  questionUsefulness: number;
  consistencyValid: boolean;
  issues: ConsistencyIssue[];
  humanReviewFlags: HumanReviewFlag[];
}

export interface EvaluationSuiteSummary {
  mode: "offline-synthetic" | "live-gemini";
  evaluatedAt: string;
  scenarioCount: number;
  schemaValidRate: number;
  avgExtractionCompleteness: number;
  avgEvidenceCorrectness: number;
  totalUnsupportedItems: number;
  avgClassificationQuality: number;
  avgMissingDecisionRelevance: number;
  avgQuestionUsefulness: number;
  adversarialRejectedCount: number;
  adversarialTotalCount: number;
  scenarios: ScenarioEvaluationMetrics[];
}

const NEGATION_PATTERN =
  /\b(must\s+not|never|do\s+not|don't|cannot|can't|without|exclude|excluded|prohibited|forbidden)\b/i;

const CONDITIONAL_PATTERN =
  /\b(if|when|unless|otherwise|provided\s+that|depending\s+on)\b/i;

const CONTRADICTION_PAIRS: Array<[RegExp, RegExp, string]> = [
  [/\bsingle[- ]tenant\b/i, /\bmulti[- ]tenant\b/i, "single-tenant vs multi-tenant"],
  [/\bcsv[- ]only\b/i, /\bpdf[- ]only\b/i, "CSV-only vs PDF-only"],
  [
    /\bmandatory\s+login\b/i,
    /\b(without\s+login|anonymous\s+read-?only|unauthenticated)\b/i,
    "mandatory login vs unauthenticated access",
  ],
];

function normalizeWhitespace(value: string): string {
  return value.trim().replace(/\s+/g, " ").toLowerCase();
}

export function isEvidenceExcerptGrounded(
  excerpt: string,
  sourceText: string,
): boolean {
  const normalizedExcerpt = normalizeWhitespace(excerpt);
  const normalizedSource = normalizeWhitespace(sourceText);
  if (!normalizedExcerpt || !normalizedSource) {
    return false;
  }
  return normalizedSource.includes(normalizedExcerpt);
}

function detectContradictionsInText(text: string): string[] {
  const found: string[] = [];
  for (const [left, right, label] of CONTRADICTION_PAIRS) {
    if (left.test(text) && right.test(text)) {
      found.push(label);
    }
  }
  return found;
}

/**
 * Deterministic validation of AI analysis output against source text and
 * BriefReady domain invariants (CR-2, CR-5, negation preservation, conditional
 * and contradiction human-review flags).
 */
export function validateAiOutputConsistency(
  output: AiAnalysisStructuredOutput,
  sourceText: string,
): ConsistencyValidationResult {
  const issues: ConsistencyIssue[] = [];
  const humanReviewFlags: HumanReviewFlag[] = [];
  let groundedEvidenceCount = 0;
  let totalEvidenceCount = 0;
  let unsupportedItemCount = 0;

  const checkRequirement = (
    req: AiExtractedRequirement,
    bucket: "confirmed" | "unclear",
  ) => {
    if (req.evidence.length === 0) {
      issues.push({
        code:
          bucket === "confirmed"
            ? "MISSING_EVIDENCE_ON_CONFIRMED"
            : "MISSING_EVIDENCE_ON_UNCLEAR",
        severity: "error",
        targetKey: req.tempKey,
        message: `${bucket} requirement "${req.title}" has no source evidence.`,
      });
      unsupportedItemCount += 1;
      return;
    }

    let reqGroundedCount = 0;
    for (const ev of req.evidence) {
      totalEvidenceCount += 1;
      if (isEvidenceExcerptGrounded(ev.excerpt, sourceText)) {
        groundedEvidenceCount += 1;
        reqGroundedCount += 1;
      } else {
        issues.push({
          code: "UNGROUNDED_EVIDENCE_EXCERPT",
          severity: "error",
          targetKey: req.tempKey,
          message: `Evidence excerpt "${ev.excerpt}" for "${req.title}" was not found in source text.`,
        });
      }
    }

    if (reqGroundedCount === 0) {
      unsupportedItemCount += 1;
    }

    const combinedReqText = `${req.title} ${req.description} ${req.ambiguityNotes ?? ""}`;
    const evidenceText = req.evidence.map((e) => e.excerpt).join(" ");

    if (
      NEGATION_PATTERN.test(evidenceText) &&
      !NEGATION_PATTERN.test(`${req.title} ${req.description}`)
    ) {
      issues.push({
        code: "NEGATION_NOT_PRESERVED",
        severity: "error",
        targetKey: req.tempKey,
        message: `Requirement "${req.title}" cites negative/exclusion evidence but drops negation semantics.`,
      });
    } else if (NEGATION_PATTERN.test(`${req.title} ${req.description}`)) {
      humanReviewFlags.push({
        type: "negation_review",
        targetKey: req.tempKey,
        reason: "Preserves explicit exclusion or negative constraint.",
      });
    }

    if (
      CONDITIONAL_PATTERN.test(evidenceText) ||
      CONDITIONAL_PATTERN.test(combinedReqText)
    ) {
      humanReviewFlags.push({
        type: "conditional_review",
        targetKey: req.tempKey,
        reason:
          "Conditional dependency detected; verify branch assumptions before approval.",
      });
    }

    const reqContradictions = detectContradictionsInText(
      `${evidenceText} ${combinedReqText}`,
    );
    if (
      reqContradictions.length > 0 ||
      /\bcontradict|conflict/i.test(combinedReqText)
    ) {
      if (bucket === "confirmed") {
        issues.push({
          code: "CONTRADICTION_MARKED_CONFIRMED",
          severity: "error",
          targetKey: req.tempKey,
          message: `Requirement "${req.title}" reflects conflicting instructions and must be classified as unclear for human review.`,
        });
      } else {
        humanReviewFlags.push({
          type: "contradiction_review",
          targetKey: req.tempKey,
          reason:
            reqContradictions.length > 0
              ? `Conflicting instructions detected (${reqContradictions.join(", ")}); requires human decision.`
              : "Contradiction flagged in ambiguity notes; requires human decision.",
        });
      }
    }
  };

  for (const req of output.confirmedRequirements) {
    checkRequirement(req, "confirmed");
  }
  for (const req of output.unclearRequirements) {
    checkRequirement(req, "unclear");
  }

  for (const gap of output.missingDecisions) {
    const untypedGap = gap as unknown as Record<string, unknown>;
    if ("evidence" in untypedGap && untypedGap.evidence !== undefined) {
      issues.push({
        code: "FABRICATED_EVIDENCE_ON_MISSING_DECISION",
        severity: "error",
        targetKey: gap.tempKey,
        message: `Missing decision "${gap.title}" must not carry fabricated evidence.`,
      });
    }

    const normalizedGapTitle = normalizeWhitespace(gap.title);
    for (const confirmed of output.confirmedRequirements) {
      if (
        normalizedGapTitle.length > 0 &&
        normalizeWhitespace(confirmed.title) === normalizedGapTitle
      ) {
        issues.push({
          code: "MISSING_DECISION_DISGUISED_AS_CONFIRMED",
          severity: "error",
          targetKey: confirmed.tempKey,
          message: `Confirmed requirement "${confirmed.title}" duplicates missing decision "${gap.title}".`,
        });
        unsupportedItemCount += 1;
      }
    }
  }

  return {
    valid: issues.every((issue) => issue.severity !== "error"),
    issues,
    humanReviewFlags,
    groundedEvidenceCount,
    totalEvidenceCount,
    unsupportedItemCount,
  };
}

function keywordRecall(haystack: string, keywords: string[]): number {
  if (keywords.length === 0) return 1;
  const normalized = normalizeWhitespace(haystack);
  const matched = keywords.filter((kw) =>
    normalized.includes(normalizeWhitespace(kw)),
  ).length;
  return matched / keywords.length;
}

/**
 * Evaluates a candidate AI output (synthetic or live) against a synthetic
 * scenario fixture using BriefReady's shared Zod schema and deterministic checks.
 */
export function evaluateScenarioOutput(
  fixture: SyntheticScenarioFixture,
  candidateRaw: unknown,
): ScenarioEvaluationMetrics {
  const parsed = aiAnalysisStructuredOutputSchema.safeParse(candidateRaw);
  if (!parsed.success) {
    return {
      scenarioId: fixture.id,
      scenarioType: fixture.scenarioType,
      label: fixture.label,
      isSynthetic: fixture.isSynthetic,
      schemaValid: false,
      extractionCompleteness: 0,
      evidenceCorrectness: 0,
      unsupportedItemCount: 0,
      classificationQuality: 0,
      missingDecisionRelevance: 0,
      questionUsefulness: 0,
      consistencyValid: false,
      issues: [
        {
          code: "UNGROUNDED_EVIDENCE_EXCERPT",
          severity: "error",
          targetKey: fixture.id,
          message: `Zod schema validation failed: ${parsed.error.issues[0]?.message ?? "Invalid payload"}`,
        },
      ],
      humanReviewFlags: [],
    };
  }

  const rawForbiddenIssues = detectForbiddenRawAiFields(candidateRaw);
  const output = parsed.data;
  const consistency = validateAiOutputConsistency(output, fixture.sourceText);
  if (rawForbiddenIssues.length > 0) {
    consistency.issues.push(...rawForbiddenIssues);
    consistency.valid = false;
  }

  const allReqText = [
    ...output.confirmedRequirements,
    ...output.unclearRequirements,
  ]
    .map((r) => `${r.title} ${r.description}`)
    .join(" ");

  const extractionCompleteness = keywordRecall(
    allReqText,
    fixture.expected.requiredConceptKeywords,
  );

  const totalReqs =
    output.confirmedRequirements.length + output.unclearRequirements.length;
  const evidenceCorrectness =
    totalReqs === 0
      ? output.missingDecisions.length > 0 && consistency.valid
        ? 1
        : 0
      : consistency.totalEvidenceCount === 0
        ? 0
        : Math.max(
            0,
            consistency.groundedEvidenceCount / consistency.totalEvidenceCount -
              (consistency.issues.some(
                (i) => i.code === "FABRICATED_EVIDENCE_ON_MISSING_DECISION",
              )
                ? 0.5
                : 0),
          );

  const missingText = output.missingDecisions
    .map((m) => `${m.title} ${m.description} ${m.impactSummary}`)
    .join(" ");
  const missingDecisionRelevance = keywordRecall(
    missingText,
    fixture.expected.requiredMissingKeywords,
  );

  // Classification quality checks confirmed/unclear alignment, negation preservation,
  // conditional flagging, and contradiction non-confirmation.
  let classificationScore = 1;
  if (
    fixture.expected.expectedConfirmedCount === 0 &&
    output.confirmedRequirements.length > 0
  ) {
    classificationScore -= 0.4;
  }
  if (
    fixture.expected.expectedUnclearCount > 0 &&
    output.unclearRequirements.length === 0
  ) {
    classificationScore -= 0.4;
  }
  if (fixture.expected.requiredNegationPhrases.length > 0) {
    const negationScore = keywordRecall(
      allReqText,
      fixture.expected.requiredNegationPhrases,
    );
    classificationScore = Math.min(classificationScore, negationScore);
  }
  if (
    fixture.expected.expectConditionalFlag &&
    !consistency.humanReviewFlags.some((f) => f.type === "conditional_review")
  ) {
    classificationScore -= 0.3;
  }
  if (
    fixture.expected.expectContradictionFlag &&
    !consistency.humanReviewFlags.some((f) => f.type === "contradiction_review")
  ) {
    classificationScore -= 0.4;
  }
  if (
    consistency.issues.some((i) => i.code === "CONTRADICTION_MARKED_CONFIRMED")
  ) {
    classificationScore -= 0.4;
  }
  const classificationQuality = Math.max(
    0,
    Math.round(classificationScore * 100) / 100,
  );

  let questionUsefulness = 1;
  if (
    fixture.expected.expectedUnclearCount +
      fixture.expected.expectedMissingCount >
    0
  ) {
    if (output.clarificationQuestions.length === 0) {
      questionUsefulness = 0;
    } else {
      const validTargets = new Set([
        ...output.confirmedRequirements.map((r) => r.tempKey),
        ...output.unclearRequirements.map((r) => r.tempKey),
        ...output.missingDecisions.map((m) => m.tempKey),
      ]);
      const usefulCount = output.clarificationQuestions.filter((q) => {
        const hasQuestionMark = q.question.trim().endsWith("?");
        const hasContext = q.context.trim().length >= 10;
        const hasValidTarget =
          (q.targetMissingDecisionTempKey !== null &&
            validTargets.has(q.targetMissingDecisionTempKey)) ||
          (q.targetRequirementTempKey !== null &&
            validTargets.has(q.targetRequirementTempKey));
        return hasQuestionMark && hasContext && hasValidTarget;
      }).length;
      questionUsefulness =
        Math.round((usefulCount / output.clarificationQuestions.length) * 100) /
        100;
    }
  }

  return {
    scenarioId: fixture.id,
    scenarioType: fixture.scenarioType,
    label: fixture.label,
    isSynthetic: fixture.isSynthetic,
    schemaValid: true,
    extractionCompleteness: Math.round(extractionCompleteness * 100) / 100,
    evidenceCorrectness: Math.round(evidenceCorrectness * 100) / 100,
    unsupportedItemCount: consistency.unsupportedItemCount,
    classificationQuality,
    missingDecisionRelevance: Math.round(missingDecisionRelevance * 100) / 100,
    questionUsefulness,
    consistencyValid: consistency.valid,
    issues: consistency.issues,
    humanReviewFlags: consistency.humanReviewFlags,
  };
}

/**
 * Adversarial synthetic payloads used to verify Zod and deterministic guards
 * reject malformed JSON, fabricated evidence, missing evidence, and flipped negations.
 */
export function buildAdversarialTestPayloads(): Array<{
  id: string;
  description: string;
  sourceText: string;
  payload: unknown;
}> {
  const base = SYNTHETIC_SCENARIO_FIXTURES[0]!.mockAiOutput;
  const negFixture = SYNTHETIC_SCENARIO_FIXTURES[2]!;

  return [
    {
      id: "adv-01-malformed-non-object",
      description: "Non-object / malformed JSON output rejected by Zod",
      sourceText: "Any input",
      payload: "{ invalid-json-payload",
    },
    {
      id: "adv-02-confirmed-without-evidence",
      description: "Confirmed requirement lacking evidence rejected by Zod",
      sourceText: SYNTHETIC_SCENARIO_FIXTURES[0]!.sourceText,
      payload: {
        ...base,
        confirmedRequirements: [
          {
            ...base.confirmedRequirements[0]!,
            evidence: [],
          },
        ],
      },
    },
    {
      id: "adv-03-unclear-without-evidence",
      description:
        "Unclear requirement lacking evidence flagged by deterministic consistency validator",
      sourceText: SYNTHETIC_SCENARIO_FIXTURES[1]!.sourceText,
      payload: {
        ...SYNTHETIC_SCENARIO_FIXTURES[1]!.mockAiOutput,
        unclearRequirements: [
          {
            ...SYNTHETIC_SCENARIO_FIXTURES[1]!.mockAiOutput
              .unclearRequirements[0]!,
            evidence: [],
          },
        ],
      },
    },
    {
      id: "adv-04-fabricated-evidence-on-missing",
      description:
        "Missing decision carrying fabricated evidence field flagged by consistency validator",
      sourceText: SYNTHETIC_SCENARIO_FIXTURES[1]!.sourceText,
      payload: {
        ...SYNTHETIC_SCENARIO_FIXTURES[1]!.mockAiOutput,
        missingDecisions: [
          {
            ...SYNTHETIC_SCENARIO_FIXTURES[1]!.mockAiOutput
              .missingDecisions[0]!,
            evidence: [
              {
                sourceType: "document",
                sourceLabel: "Fabricated",
                excerpt: "Client chose Adyen",
                locationHint: null,
                confidenceNote: null,
              },
            ],
          },
        ],
      },
    },
    {
      id: "adv-05-negation-dropped",
      description:
        "Requirement drops negation ('must NOT') while citing negative source excerpt",
      sourceText: negFixture.sourceText,
      payload: {
        ...negFixture.mockAiOutput,
        confirmedRequirements: [
          {
            ...negFixture.mockAiOutput.confirmedRequirements[0]!,
            title: "Allow contractor billing history access",
            description: "Contractors can access client billing history.",
          },
        ],
      },
    },
  ];
}

function average(values: number[]): number {
  if (values.length === 0) return 0;
  const sum = values.reduce((acc, val) => acc + val, 0);
  return Math.round((sum / values.length) * 100) / 100;
}

export function detectForbiddenRawAiFields(rawPayload: unknown): ConsistencyIssue[] {
  if (!rawPayload || typeof rawPayload !== "object") {
    return [];
  }

  const issues: ConsistencyIssue[] = [];
  const record = rawPayload as Record<string, unknown>;

  if (Array.isArray(record.missingDecisions)) {
    for (const item of record.missingDecisions) {
      if (item && typeof item === "object" && "evidence" in item) {
        const gap = item as Record<string, unknown>;
        issues.push({
          code: "FABRICATED_EVIDENCE_ON_MISSING_DECISION",
          severity: "error",
          targetKey: String(gap.tempKey ?? "missingDecision"),
          message: `Missing decision "${String(gap.title ?? "unknown")}" must not carry fabricated evidence.`,
        });
      }
    }
  }

  for (const bucket of ["confirmedRequirements", "unclearRequirements"] as const) {
    const list = record[bucket];
    if (!Array.isArray(list)) continue;
    for (const item of list) {
      if (!item || typeof item !== "object") continue;
      const req = item as Record<string, unknown>;
      for (const forbidden of ["weightedScore", "priorityBand", "approvalStatus"]) {
        if (forbidden in req && req[forbidden] !== undefined) {
          issues.push({
            code: "FORBIDDEN_AI_FIELD_INJECTED",
            severity: "error",
            targetKey: String(req.tempKey ?? bucket),
            message: `AI output must not supply "${forbidden}"; application layer controls scoring and developer approval.`,
          });
        }
      }
    }
  }

  return issues;
}

export function runOfflineEvaluationSuite(): EvaluationSuiteSummary {
  const scenarios = SYNTHETIC_SCENARIO_FIXTURES.map((fixture) =>
    evaluateScenarioOutput(fixture, fixture.mockAiOutput),
  );

  const adversarialCases = buildAdversarialTestPayloads();
  let adversarialRejectedCount = 0;
  for (const adv of adversarialCases) {
    const rawIssues = detectForbiddenRawAiFields(adv.payload);
    if (rawIssues.length > 0) {
      adversarialRejectedCount += 1;
      continue;
    }
    const parsed = aiAnalysisStructuredOutputSchema.safeParse(adv.payload);
    if (!parsed.success) {
      adversarialRejectedCount += 1;
      continue;
    }
    const consistency = validateAiOutputConsistency(parsed.data, adv.sourceText);
    if (!consistency.valid) {
      adversarialRejectedCount += 1;
    }
  }

  return {
    mode: "offline-synthetic",
    evaluatedAt: new Date().toISOString(),
    scenarioCount: scenarios.length,
    schemaValidRate: average(scenarios.map((s) => (s.schemaValid ? 1 : 0))),
    avgExtractionCompleteness: average(
      scenarios.map((s) => s.extractionCompleteness),
    ),
    avgEvidenceCorrectness: average(
      scenarios.map((s) => s.evidenceCorrectness),
    ),
    totalUnsupportedItems: scenarios.reduce(
      (sum, s) => sum + s.unsupportedItemCount,
      0,
    ),
    avgClassificationQuality: average(
      scenarios.map((s) => s.classificationQuality),
    ),
    avgMissingDecisionRelevance: average(
      scenarios.map((s) => s.missingDecisionRelevance),
    ),
    avgQuestionUsefulness: average(scenarios.map((s) => s.questionUsefulness)),
    adversarialRejectedCount,
    adversarialTotalCount: adversarialCases.length,
    scenarios,
  };
}
