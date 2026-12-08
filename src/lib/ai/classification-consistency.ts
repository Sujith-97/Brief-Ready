import "server-only";

import { z } from "zod";
import {
  GeminiGroundingError,
  type GeminiGroundingIssue,
} from "@/lib/gemini/errors";
import type { GeminiJsonSchema } from "@/lib/gemini/structured-output";
import {
  aiClarificationQuestionSchema,
  aiConfirmedRequirementSchema,
  aiMissingDecisionSchema,
  aiUnclearRequirementSchema,
  nonEmptyStringSchema,
} from "@/lib/validation";
import type {
  AiClarificationQuestion,
  AiExtractedRequirement,
  AiMissingDecision,
  RequirementClassification,
} from "@/types";
import {
  areMissingDecisionsEquivalent,
  extractSemanticConceptTokens,
} from "./missing-decisions";

export interface AiUnresolvedImplementationDetail {
  requirementTempKey: string;
  unresolvedDetail: string;
  whyMaterial: string;
}

export const aiUnresolvedImplementationDetailSchema = z
  .object({
    requirementTempKey: nonEmptyStringSchema.max(60),
    unresolvedDetail: nonEmptyStringSchema.max(500),
    whyMaterial: nonEmptyStringSchema.max(500),
  })
  .strict();

export const aiClassificationStageOutputSchema = z
  .object({
    analysisSummary: nonEmptyStringSchema.max(3000),
    confirmedRequirements: z.array(aiConfirmedRequirementSchema),
    unclearRequirements: z.array(aiUnclearRequirementSchema),
    unresolvedImplementationDetails: z.array(
      aiUnresolvedImplementationDetailSchema,
    ),
    missingDecisions: z.array(aiMissingDecisionSchema).default([]),
    clarificationQuestions: z
      .array(aiClarificationQuestionSchema)
      .default([]),
    modelMetadata: z
      .object({
        model: nonEmptyStringSchema,
        promptVersion: nonEmptyStringSchema,
      })
      .strict()
      .optional(),
  })
  .strict();

export type AiClassificationStageOutput = z.infer<
  typeof aiClassificationStageOutputSchema
>;

export const UNRESOLVED_IMPLEMENTATION_DETAILS_ARRAY_JSON_SCHEMA: GeminiJsonSchema =
  {
    type: "array",
    description:
      "Audit every requirement candidate before classifying into confirmedRequirements vs unclearRequirements. List every material unresolved implementation detail, missing format/workflow state/rule/channel, or assumed default tied to its exact requirementTempKey.",
    items: {
      type: "object",
      properties: {
        requirementTempKey: {
          type: "string",
          description: "Exact tempKey of the requirement candidate.",
        },
        unresolvedDetail: {
          type: "string",
          description:
            "Concise description of the unspecified or ambiguous implementation detail.",
        },
        whyMaterial: {
          type: "string",
          description:
            "Why an engineer or QA tester cannot implement and test the requirement as stated without assuming conventions or defaults.",
        },
      },
      required: ["requirementTempKey", "unresolvedDetail", "whyMaterial"],
      propertyOrdering: [
        "requirementTempKey",
        "unresolvedDetail",
        "whyMaterial",
      ],
      additionalProperties: false,
    },
  };

/**
 * Builds the strict Stage B Gemini JSON Schema from canonical analysis
 * property schemas while ordering `unresolvedImplementationDetails` first and
 * `analysisSummary` last so item audits govern classifications before the summary is written.
 */
export function createClassificationStageJsonSchema(baseProperties: {
  analysisSummary: GeminiJsonSchema;
  confirmedRequirements: GeminiJsonSchema;
  unclearRequirements: GeminiJsonSchema;
  missingDecisions: GeminiJsonSchema;
  clarificationQuestions: GeminiJsonSchema;
}): GeminiJsonSchema {
  return {
    type: "object",
    properties: {
      unresolvedImplementationDetails:
        UNRESOLVED_IMPLEMENTATION_DETAILS_ARRAY_JSON_SCHEMA,
      confirmedRequirements: {
        ...baseProperties.confirmedRequirements,
        description:
          "Only requirements with zero entries in unresolvedImplementationDetails and ambiguityNotes set to null.",
      },
      unclearRequirements: {
        ...baseProperties.unclearRequirements,
        description:
          "Every requirement with any entry in unresolvedImplementationDetails or non-empty ambiguityNotes.",
      },
      missingDecisions: baseProperties.missingDecisions,
      clarificationQuestions: baseProperties.clarificationQuestions,
      analysisSummary: {
        ...baseProperties.analysisSummary,
        description:
          "Final summary written strictly consistent with confirmedRequirements, unclearRequirements, and missingDecisions.",
      },
    },
    required: [
      "unresolvedImplementationDetails",
      "confirmedRequirements",
      "unclearRequirements",
      "missingDecisions",
      "clarificationQuestions",
      "analysisSummary",
    ],
    propertyOrdering: [
      "unresolvedImplementationDetails",
      "confirmedRequirements",
      "unclearRequirements",
      "missingDecisions",
      "clarificationQuestions",
      "analysisSummary",
    ],
    additionalProperties: false,
  };
}

export interface NormalizedClassificationStageResult {
  confirmedRequirements: AiExtractedRequirement[];
  unclearRequirements: AiExtractedRequirement[];
  unresolvedImplementationDetails: AiUnresolvedImplementationDetail[];
  downgradedRequirementTempKeys: string[];
  analysisSummary: string;
  missingDecisions: AiMissingDecision[];
  clarificationQuestions: AiClarificationQuestion[];
  modelMetadata?: {
    model: string;
    promptVersion: string;
  };
}

const MAX_AMBIGUITY_NOTES_LENGTH = 1000;
const MAX_ANALYSIS_SUMMARY_LENGTH = 3000;

function checkRequirementBucketConsistency(
  requirements: AiExtractedRequirement[],
  expectedClassification: RequirementClassification,
  seenKeys: Set<string>,
  issues: GeminiGroundingIssue[],
): void {
  for (const requirement of requirements) {
    if (requirement.classification !== expectedClassification) {
      issues.push({
        code: "CLASSIFICATION_BUCKET_MISMATCH",
        targetType: "requirement",
        tempKey: requirement.tempKey,
        message: `Requirement "${requirement.tempKey}" has classification "${requirement.classification}" inside "${expectedClassification}" list.`,
      });
    }

    if (seenKeys.has(requirement.tempKey)) {
      issues.push({
        code: "DUPLICATE_REQUIREMENT_TEMP_KEY",
        targetType: "requirement",
        tempKey: requirement.tempKey,
        message: `Duplicate requirement tempKey "${requirement.tempKey}" detected in classification output.`,
      });
    } else {
      seenKeys.add(requirement.tempKey);
    }
  }
}

function validateUnresolvedDetailReferences(
  details: AiUnresolvedImplementationDetail[],
  requirementTempKeys: Set<string>,
): GeminiGroundingIssue[] {
  const issues: GeminiGroundingIssue[] = [];
  for (const detail of details) {
    const trimmedKey = detail.requirementTempKey.trim();
    if (!trimmedKey || !requirementTempKeys.has(trimmedKey)) {
      issues.push({
        code: "INVALID_UNRESOLVED_DETAIL_REQUIREMENT_REF",
        targetType: "analysis",
        invalidReference: detail.requirementTempKey,
        message: `Unresolved implementation detail references unknown requirement tempKey "${detail.requirementTempKey}".`,
      });
    }
  }
  return issues;
}

function groupDetailsByRequirementKey(
  details: AiUnresolvedImplementationDetail[],
): Map<string, AiUnresolvedImplementationDetail[]> {
  const detailsByRequirementKey = new Map<
    string,
    AiUnresolvedImplementationDetail[]
  >();
  for (const detail of details) {
    const key = detail.requirementTempKey.trim();
    const list = detailsByRequirementKey.get(key);
    if (list) {
      list.push(detail);
    } else {
      detailsByRequirementKey.set(key, [detail]);
    }
  }
  return detailsByRequirementKey;
}

/**
 * Deterministically validates requirement tempKey uniqueness, bucket alignment,
 * and referential integrity of requirement-linked `unresolvedImplementationDetails`.
 */
export function validateClassificationStageReferences(
  stageBOutput: AiClassificationStageOutput,
): GeminiGroundingIssue[] {
  const issues: GeminiGroundingIssue[] = [];
  const requirementTempKeys = new Set<string>();

  checkRequirementBucketConsistency(
    stageBOutput.confirmedRequirements,
    "confirmed",
    requirementTempKeys,
    issues,
  );
  checkRequirementBucketConsistency(
    stageBOutput.unclearRequirements,
    "unclear",
    requirementTempKeys,
    issues,
  );

  issues.push(
    ...validateUnresolvedDetailReferences(
      stageBOutput.unresolvedImplementationDetails,
      requirementTempKeys,
    ),
  );

  return issues;
}

function computeTokenSetOverlap(
  a: Set<string>,
  b: Set<string>,
): { jaccard: number; overlapCoeff: number; intersectionSize: number } {
  if (a.size === 0 || b.size === 0) {
    return { jaccard: 0, overlapCoeff: 0, intersectionSize: 0 };
  }

  let intersectionSize = 0;
  for (const token of a) {
    if (b.has(token)) {
      intersectionSize += 1;
    }
  }

  const unionSize = a.size + b.size - intersectionSize;
  return {
    jaccard: unionSize === 0 ? 0 : intersectionSize / unionSize,
    overlapCoeff: intersectionSize / Math.min(a.size, b.size),
    intersectionSize,
  };
}

const AMBIGUITY_FILLER_TOKENS = new Set([
  "actual",
  "actually",
  "allowed",
  "another",
  "applicable",
  "appropriate",
  "appropriately",
  "available",
  "boundary",
  "capabilities",
  "capability",
  "chosen",
  "clarified",
  "clearly",
  "comprising",
  "concrete",
  "count",
  "current",
  "currently",
  "defined",
  "defining",
  "difference",
  "different",
  "distinction",
  "distinguish",
  "dropping",
  "encompass",
  "encompassed",
  "encompassing",
  "enumerate",
  "enumerated",
  "enumerating",
  "exact",
  "exactly",
  "expected",
  "explicit",
  "explicitly",
  "fair",
  "following",
  "formally",
  "grant",
  "granted",
  "granting",
  "here",
  "item",
  "items",
  "lack",
  "lacking",
  "lacks",
  "list",
  "mainly",
  "mentioned",
  "normal",
  "noted",
  "notes",
  "omitted",
  "option",
  "options",
  "part",
  "precisely",
  "prevent",
  "prevented",
  "preventing",
  "reference",
  "referenced",
  "referencing",
  "referred",
  "remain",
  "remaining",
  "requiring",
  "rule",
  "rules",
  "section",
  "separate",
  "separating",
  "set",
  "source",
  "specific",
  "specifics",
  "specification",
  "specifications",
  "stated",
  "statement",
  "term",
  "text",
  "type",
  "types",
  "unchosen",
  "underlying",
  "unknown",
  "unselected",
  "unstated",
  "untold",
  "valid",
  "value",
  "values",
]);

const AMBIGUITY_CONCEPT_SYNONYMS: Record<string, string> = {
  access: "permission",
  authorization: "permission",
  authorize: "permission",
  authorized: "permission",
  privilege: "permission",
  privileges: "permission",
  permission: "permission",
  permissions: "permission",
  rbac: "permission",
  role: "permission",
  roles: "permission",
  period: "time_window",
  periods: "time_window",
  timeframe: "time_window",
  timeframes: "time_window",
  communication: "notification",
  communications: "notification",
  dispatch: "notification",
  dispatching: "notification",
  messaging: "notification",
  calc: "metric_calculation",
  calculate: "metric_calculation",
  calculation: "metric_calculation",
  calculations: "metric_calculation",
  formula: "metric_calculation",
  formulas: "metric_calculation",
  metric: "metric_calculation",
  metrics: "metric_calculation",
  configuration: "configuration",
  configurations: "configuration",
  configure: "configuration",
  configurable: "configuration",
  parameter: "configuration",
  parameters: "configuration",
};

const AMBIGUITY_ASPECT_BUCKETS: Array<{
  aspect: string;
  tokens: ReadonlySet<string>;
}> = [
  {
    aspect: "file_format",
    tokens: new Set(["format", "csv", "pdf", "excel", "xlsx", "json"]),
  },
  {
    aspect: "file_size",
    tokens: new Set(["size"]),
  },
  {
    aspect: "storage_quota",
    tokens: new Set(["quota", "storage"]),
  },
  {
    aspect: "retention",
    tokens: new Set(["retention"]),
  },
  {
    aspect: "status_workflow",
    tokens: new Set(["status"]),
  },
  {
    aspect: "revision_policy",
    tokens: new Set(["revision"]),
  },
  {
    aspect: "role_permission",
    tokens: new Set([
      "permission",
      "role",
      "rbac",
      "staff",
      "coordinator",
      "coordinators",
    ]),
  },
  {
    aspect: "notification_channel",
    tokens: new Set(["channel", "email", "sms", "push", "slack"]),
  },
  {
    aspect: "threshold",
    tokens: new Set(["threshold"]),
  },
  {
    aspect: "approval",
    tokens: new Set(["approval"]),
  },
  {
    aspect: "time_window",
    tokens: new Set(["time_window", "deadline"]),
  },
  {
    aspect: "shipping_region",
    tokens: new Set(["region"]),
  },
  {
    aspect: "shipping_rate",
    tokens: new Set(["rate", "tier", "tiers", "pricing"]),
  },
  {
    aspect: "carrier",
    tokens: new Set(["carrier"]),
  },
  {
    aspect: "payment_provider",
    tokens: new Set(["provider", "payment"]),
  },
  {
    aspect: "admin_settings_scope",
    tokens: new Set(["campus", "configuration"]),
  },
  {
    aspect: "report_layout",
    tokens: new Set(["layout", "pagination"]),
  },
  {
    aspect: "report_metrics",
    tokens: new Set(["metric_calculation"]),
  },
];

function stripAmbiguityComparisonTail(text: string): string {
  return text
    .replace(
      /,\s+(?:preventing|blocking|making|leaving|which\s+(?:prevents|blocks))\b[^.!?]*/gi,
      "",
    )
    .replace(/\s+/g, " ")
    .trim();
}

function hasTrailingConsequenceTail(text: string): boolean {
  return /,\s+(?:preventing|blocking|making|leaving|which\s+(?:prevents|blocks))\b/i.test(
    text,
  );
}

function extractAmbiguityConcepts(text: string): Set<string> {
  const baseTokens = extractSemanticConceptTokens(text);
  const refined = new Set<string>();

  for (const token of baseTokens) {
    if (AMBIGUITY_FILLER_TOKENS.has(token)) {
      continue;
    }
    refined.add(AMBIGUITY_CONCEPT_SYNONYMS[token] ?? token);
  }

  return refined;
}

function extractAmbiguityAspects(concepts: Set<string>): Set<string> {
  const aspects = new Set<string>();
  for (const bucket of AMBIGUITY_ASPECT_BUCKETS) {
    for (const token of concepts) {
      if (bucket.tokens.has(token)) {
        aspects.add(bucket.aspect);
        break;
      }
    }
  }
  return aspects;
}

function isSubsetSet(subset: Set<string>, superset: Set<string>): boolean {
  for (const item of subset) {
    if (!superset.has(item)) {
      return false;
    }
  }
  return true;
}

function areSetsEqual(a: Set<string>, b: Set<string>): boolean {
  return a.size === b.size && isSubsetSet(a, b);
}

function splitCandidateAmbiguitySentences(text: string): string[] {
  const trimmed = text.trim();
  if (!trimmed) {
    return [];
  }

  // Split multi-sentence ambiguity notes while preserving abbreviations like "e.g., ".
  return trimmed
    .split(/(?<=[.!?])\s+(?=[A-Z0-9"'])/)
    .map((part) => part.trim())
    .filter(Boolean);
}

function mergeAmbiguityNotes(
  existingNotes: string | null,
  linkedDetails: AiUnresolvedImplementationDetail[],
): string | null {
  const segments: Array<{
    text: string;
    normalized: string;
    concepts: Set<string>;
    aspects: Set<string>;
  }> = [];

  const pushSegment = (candidate: string | null | undefined) => {
    const trimmed = candidate?.trim();
    if (!trimmed) {
      return;
    }
    const normalized = trimmed.toLowerCase();
    const comparisonCoreText = stripAmbiguityComparisonTail(trimmed);
    const concepts = extractAmbiguityConcepts(comparisonCoreText);
    const fullConcepts = extractAmbiguityConcepts(trimmed);
    const aspects = extractAmbiguityAspects(concepts);
    const hasConsequenceTail = hasTrailingConsequenceTail(trimmed);

    for (let index = 0; index < segments.length; index += 1) {
      const existing = segments[index]!;
      const existingHasConsequenceTail = hasTrailingConsequenceTail(existing.text);
      if (
        existing.normalized === normalized ||
        existing.normalized.includes(normalized)
      ) {
        return;
      }
      // Prefer the more informative restatement when an added detail subsumes an earlier note.
      if (normalized.includes(existing.normalized)) {
        segments[index] = { text: trimmed, normalized, concepts, aspects };
        return;
      }

      const overlap = computeTokenSetOverlap(existing.concepts, concepts);
      const bothHaveAspects = existing.aspects.size > 0 && aspects.size > 0;

      if (bothHaveAspects) {
        const sameAspects = areSetsEqual(existing.aspects, aspects);
        const existingSubsumed =
          !sameAspects && isSubsetSet(existing.aspects, aspects);
        const candidateSubsumed =
          !sameAspects && isSubsetSet(aspects, existing.aspects);

        if (!sameAspects && !existingSubsumed && !candidateSubsumed) {
          // Distinct decision aspects (e.g., shipping rates vs carrier integration, or file format vs size) never collapse.
          continue;
        }

        if (sameAspects) {
          const isSingleSharedAspectRestatement =
            existing.aspects.size === 1 &&
            overlap.overlapCoeff >= 0.8 &&
            overlap.intersectionSize >= 1;
          const isMultiConceptParaphrase =
            overlap.jaccard >= 0.5 ||
            (overlap.overlapCoeff >= 0.8 && overlap.intersectionSize >= 2);

          if (isSingleSharedAspectRestatement || isMultiConceptParaphrase) {
            const candidateMoreInformative =
              (!hasConsequenceTail && existingHasConsequenceTail) ||
              (hasConsequenceTail === existingHasConsequenceTail &&
                (concepts.size > existing.concepts.size ||
                  (concepts.size === existing.concepts.size &&
                    fullConcepts.size > extractAmbiguityConcepts(existing.text).size) ||
                  (concepts.size === existing.concepts.size &&
                    trimmed.length > existing.text.length)));

            if (candidateMoreInformative) {
              segments[index] = { text: trimmed, normalized, concepts, aspects };
            }
            return;
          }
        } else if (
          overlap.overlapCoeff >= 0.8 &&
          overlap.intersectionSize >= 2
        ) {
          if (existingSubsumed) {
            segments[index] = { text: trimmed, normalized, concepts, aspects };
          }
          return;
        }
      } else if (
        overlap.jaccard >= 0.65 ||
        (overlap.overlapCoeff >= 0.85 && overlap.intersectionSize >= 2)
      ) {
        if (
          (!hasConsequenceTail && existingHasConsequenceTail) ||
          trimmed.length > existing.text.length
        ) {
          segments[index] = { text: trimmed, normalized, concepts, aspects };
        }
        return;
      }
    }

    segments.push({ text: trimmed, normalized, concepts, aspects });
  };

  for (const sentence of splitCandidateAmbiguitySentences(existingNotes ?? "")) {
    pushSegment(sentence);
  }
  for (const detail of linkedDetails) {
    pushSegment(detail.unresolvedDetail);
  }

  if (segments.length === 0) {
    return null;
  }

  const combined = segments.map((segment) => segment.text).join(" ");
  if (combined.length <= MAX_AMBIGUITY_NOTES_LENGTH) {
    return combined;
  }

  return `${combined.slice(0, MAX_AMBIGUITY_NOTES_LENGTH - 3)}...`;
}

/**
 * Validates Stage B references and deterministically enforces structured
 * consistency between requirement-linked unresolved details / ambiguityNotes
 * and confirmed vs unclear classification buckets without inferring downgrades
 * from unrelated free-text `analysisSummary` prose or mutating evidence/scores.
 */
export function validateAndNormalizeStageBClassification(
  stageBOutput: AiClassificationStageOutput,
): NormalizedClassificationStageResult {
  const issues = validateClassificationStageReferences(stageBOutput);
  if (issues.length > 0) {
    throw new GeminiGroundingError(issues);
  }

  const detailsByRequirementKey = groupDetailsByRequirementKey(
    stageBOutput.unresolvedImplementationDetails,
  );

  const normalizedConfirmed: AiExtractedRequirement[] = [];
  const downgradedToUnclear: AiExtractedRequirement[] = [];
  const downgradedRequirementTempKeys: string[] = [];

  for (const req of stageBOutput.confirmedRequirements) {
    const linkedDetails = detailsByRequirementKey.get(req.tempKey) ?? [];
    const existingNotes = req.ambiguityNotes?.trim() || null;

    if (linkedDetails.length === 0 && existingNotes === null) {
      normalizedConfirmed.push({
        ...req,
        ambiguityNotes: null,
      });
      continue;
    }

    downgradedRequirementTempKeys.push(req.tempKey);
    downgradedToUnclear.push({
      ...req,
      classification: "unclear",
      ambiguityNotes: mergeAmbiguityNotes(existingNotes, linkedDetails),
    });
  }

  const normalizedOriginalUnclear: AiExtractedRequirement[] =
    stageBOutput.unclearRequirements.map((req) => {
      const linkedDetails = detailsByRequirementKey.get(req.tempKey) ?? [];
      if (linkedDetails.length === 0) {
        return req;
      }

      return {
        ...req,
        ambiguityNotes: mergeAmbiguityNotes(req.ambiguityNotes, linkedDetails),
      };
    });

  return {
    confirmedRequirements: normalizedConfirmed,
    unclearRequirements: [...downgradedToUnclear, ...normalizedOriginalUnclear],
    unresolvedImplementationDetails:
      stageBOutput.unresolvedImplementationDetails,
    downgradedRequirementTempKeys,
    analysisSummary: stageBOutput.analysisSummary,
    missingDecisions: stageBOutput.missingDecisions,
    clarificationQuestions: stageBOutput.clarificationQuestions,
    ...(stageBOutput.modelMetadata
      ? { modelMetadata: stageBOutput.modelMetadata }
      : {}),
  };
}

/**
 * Reconciles contradictory final states when Stage C identifies a material
 * `unresolvedImplementationDetails` entry linked to a requirement still marked
 * `confirmed` in Stage B, downgrading only those explicitly flagged items to
 * `unclear` without relying on brittle keyword heuristics or altering unrelated
 * adjacent missing-decision references.
 */
export function reconcileStageCConflictsWithConfirmedRequirements(
  stageBResult: NormalizedClassificationStageResult,
  stageCUnresolvedDetails: AiUnresolvedImplementationDetail[] = [],
): NormalizedClassificationStageResult {
  if (stageCUnresolvedDetails.length === 0) {
    return stageBResult;
  }

  const knownRequirementTempKeys = new Set<string>([
    ...stageBResult.confirmedRequirements.map((req) => req.tempKey),
    ...stageBResult.unclearRequirements.map((req) => req.tempKey),
  ]);
  const issues = validateUnresolvedDetailReferences(
    stageCUnresolvedDetails,
    knownRequirementTempKeys,
  );
  if (issues.length > 0) {
    throw new GeminiGroundingError(issues);
  }

  const detailsByKey = groupDetailsByRequirementKey(stageCUnresolvedDetails);
  const stillConfirmed: AiExtractedRequirement[] = [];
  const newlyDowngraded: AiExtractedRequirement[] = [];
  const reconciledKeys: string[] = [];

  for (const req of stageBResult.confirmedRequirements) {
    const linked = detailsByKey.get(req.tempKey);
    if (!linked || linked.length === 0) {
      stillConfirmed.push(req);
      continue;
    }

    reconciledKeys.push(req.tempKey);
    newlyDowngraded.push({
      ...req,
      classification: "unclear",
      ambiguityNotes: mergeAmbiguityNotes(req.ambiguityNotes, linked),
    });
  }

  if (reconciledKeys.length === 0) {
    return stageBResult;
  }

  return {
    ...stageBResult,
    confirmedRequirements: stillConfirmed,
    unclearRequirements: [...stageBResult.unclearRequirements, ...newlyDowngraded],
    unresolvedImplementationDetails: [
      ...stageBResult.unresolvedImplementationDetails,
      ...stageCUnresolvedDetails,
    ],
    downgradedRequirementTempKeys: [
      ...stageBResult.downgradedRequirementTempKeys,
      ...reconciledKeys,
    ],
  };
}

function formatQuestionForSummary(question: AiClarificationQuestion): string {
  const trimmed = question.question.trim();
  if (!trimmed) {
    return "";
  }
  return /[.?!]$/.test(trimmed) ? trimmed : `${trimmed}?`;
}

function buildReconciledSummary(
  confirmedRequirements: AiExtractedRequirement[],
  unclearRequirements: AiExtractedRequirement[],
  missingDecisions: AiMissingDecision[],
  clarificationQuestions: AiClarificationQuestion[],
): string {
  const parts: string[] = [];

  if (confirmedRequirements.length > 0) {
    parts.push(
      `Confirmed requirements (${confirmedRequirements.length}): ${confirmedRequirements.map((r) => r.title).join("; ")}.`,
    );
  } else {
    parts.push("No requirements were confirmed without unresolved details.");
  }

  if (unclearRequirements.length > 0) {
    parts.push(
      `Requirements needing clarification (${unclearRequirements.length}): ${unclearRequirements.map((r) => r.title).join("; ")}.`,
    );
  } else {
    parts.push("Requirements needing clarification (0): none.");
  }

  if (missingDecisions.length > 0) {
    parts.push(
      `Missing decisions (${missingDecisions.length}): ${missingDecisions.map((d) => d.title).join("; ")}.`,
    );
  } else {
    parts.push("Missing decisions (0): none.");
  }

  if (clarificationQuestions.length > 0) {
    const formattedQuestions = clarificationQuestions
      .map(formatQuestionForSummary)
      .filter(Boolean);
    parts.push(
      `Clarification questions (${clarificationQuestions.length}): ${formattedQuestions.join(" ")}`,
    );
  } else {
    parts.push("Clarification questions (0): none.");
  }

  const combined = parts.join(" ");
  if (combined.length <= MAX_ANALYSIS_SUMMARY_LENGTH) {
    return combined;
  }

  const compactParts = [
    parts[0]!,
    parts[1]!,
    parts[2]!,
    clarificationQuestions.length > 0
      ? `Clarification questions (${clarificationQuestions.length}): ${clarificationQuestions
          .map((q) => {
            const text = formatQuestionForSummary(q);
            return text.length > 100 ? `${text.slice(0, 97)}...` : text;
          })
          .join(" ")}`
      : "Clarification questions (0): none.",
  ];
  const compactCombined = compactParts.join(" ");
  if (compactCombined.length <= MAX_ANALYSIS_SUMMARY_LENGTH) {
    return compactCombined;
  }

  return `${compactCombined.slice(0, MAX_ANALYSIS_SUMMARY_LENGTH - 3)}...`;
}

function normalizeSortedStrings(values: string[]): string[] {
  return [...new Set(values)].sort();
}

function areSortedArraysEqual(a: string[], b: string[]): boolean {
  if (a.length !== b.length) {
    return false;
  }
  return a.every((value, index) => value === b[index]);
}

function matchStageBDecisionsToFinal(
  stageBDecisions: AiMissingDecision[],
  finalDecisions: AiMissingDecision[],
): Map<string, string> | null {
  if (stageBDecisions.length !== finalDecisions.length) {
    return null;
  }

  const matchedFinalIndices = new Set<number>();
  const keyMap = new Map<string, string>();

  for (const stageBDecision of stageBDecisions) {
    const stageBRelated = normalizeSortedStrings(
      stageBDecision.relatedRequirementTempKeys,
    );
    const stageBContext = extractSemanticConceptTokens(
      `${stageBDecision.title} ${stageBDecision.description}`,
    );

    const matchIndex = finalDecisions.findIndex((finalDecision, index) => {
      if (matchedFinalIndices.has(index)) {
        return false;
      }
      if (stageBDecision.severity !== finalDecision.severity) {
        return false;
      }

      const finalRelated = normalizeSortedStrings(
        finalDecision.relatedRequirementTempKeys,
      );
      if (!areSortedArraysEqual(stageBRelated, finalRelated)) {
        return false;
      }

      if (!areMissingDecisionsEquivalent(stageBDecision, finalDecision)) {
        return false;
      }

      const normalizedTitleB = stageBDecision.title.trim().toLowerCase();
      const normalizedTitleF = finalDecision.title.trim().toLowerCase();
      if (normalizedTitleB === normalizedTitleF) {
        const descOverlap = computeTokenSetOverlap(
          extractSemanticConceptTokens(stageBDecision.description),
          extractSemanticConceptTokens(finalDecision.description),
        );
        return (
          stageBDecision.description.trim().toLowerCase() ===
            finalDecision.description.trim().toLowerCase() ||
          descOverlap.jaccard >= 0.7
        );
      }

      const finalContext = extractSemanticConceptTokens(
        `${finalDecision.title} ${finalDecision.description}`,
      );
      const contextOverlap = computeTokenSetOverlap(
        stageBContext,
        finalContext,
      );
      return contextOverlap.jaccard >= 0.75;
    });

    if (matchIndex === -1) {
      return null;
    }

    matchedFinalIndices.add(matchIndex);
    keyMap.set(stageBDecision.tempKey, finalDecisions[matchIndex]!.tempKey);
  }

  return keyMap;
}

function areStageBQuestionsAlignedWithFinal(
  stageBQuestions: AiClarificationQuestion[],
  finalQuestions: AiClarificationQuestion[],
  decisionKeyMap: Map<string, string>,
): boolean {
  if (stageBQuestions.length !== finalQuestions.length) {
    return false;
  }

  const matchedFinalIndices = new Set<number>();

  for (const stageBQuestion of stageBQuestions) {
    const expectedMissingKey =
      stageBQuestion.targetMissingDecisionTempKey !== null
        ? (decisionKeyMap.get(stageBQuestion.targetMissingDecisionTempKey) ??
          null)
        : null;
    if (
      stageBQuestion.targetMissingDecisionTempKey !== null &&
      expectedMissingKey === null
    ) {
      return false;
    }

    const stageBText = stageBQuestion.question.trim().toLowerCase();
    const stageBTokens = extractSemanticConceptTokens(stageBQuestion.question);

    const matchIndex = finalQuestions.findIndex((finalQuestion, index) => {
      if (matchedFinalIndices.has(index)) {
        return false;
      }
      if (
        stageBQuestion.targetRequirementTempKey !==
        finalQuestion.targetRequirementTempKey
      ) {
        return false;
      }
      if (expectedMissingKey !== finalQuestion.targetMissingDecisionTempKey) {
        return false;
      }
      if (
        (stageBQuestion.recipientRole ?? "").trim().toLowerCase() !==
        (finalQuestion.recipientRole ?? "").trim().toLowerCase()
      ) {
        return false;
      }

      const finalText = finalQuestion.question.trim().toLowerCase();
      if (stageBText === finalText) {
        return true;
      }

      const finalTokens = extractSemanticConceptTokens(finalQuestion.question);
      const overlap = computeTokenSetOverlap(stageBTokens, finalTokens);
      return overlap.jaccard >= 0.75 && overlap.intersectionSize >= 2;
    });

    if (matchIndex === -1) {
      return false;
    }

    matchedFinalIndices.add(matchIndex);
  }

  return true;
}

const COUNT_WORD_TO_NUMBER: Record<string, number> = {
  zero: 0,
  one: 1,
  two: 2,
  three: 3,
  four: 4,
  five: 5,
  six: 6,
  seven: 7,
  eight: 8,
  nine: 9,
  ten: 10,
};

function parseCountToken(token: string): number | null {
  const lower = token.toLowerCase();
  if (lower in COUNT_WORD_TO_NUMBER) {
    return COUNT_WORD_TO_NUMBER[lower]!;
  }
  const parsed = Number.parseInt(lower, 10);
  return Number.isNaN(parsed) ? null : parsed;
}

function applyExplicitCountCheck(
  phrase: string,
  numericCount: number,
  expectedCounts: {
    confirmed: number;
    unclear: number;
    missingDecisions: number;
    clarificationQuestions: number;
  },
): boolean {
  if (phrase.startsWith("confirmed")) {
    return numericCount !== expectedCounts.confirmed;
  }
  if (phrase.startsWith("unclear") || phrase.includes("needing clarification")) {
    return numericCount !== expectedCounts.unclear;
  }
  if (phrase.startsWith("missing")) {
    return numericCount !== expectedCounts.missingDecisions;
  }
  if (phrase.startsWith("clarification")) {
    return numericCount !== expectedCounts.clarificationQuestions;
  }
  return false;
}

function hasExplicitCountMismatch(
  summaryText: string,
  expectedCounts: {
    confirmed: number;
    unclear: number;
    missingDecisions: number;
    clarificationQuestions: number;
  },
): boolean {
  const beforeNounPattern =
    /\b(zero|one|two|three|four|five|six|seven|eight|nine|ten|\d+)\s+(?:open\s+|unresolved\s+|remaining\s+)?(confirmed requirements?|unclear requirements?|requirements? needing clarification|missing decisions?|clarification questions?)\b/gi;

  for (const match of summaryText.matchAll(beforeNounPattern)) {
    const rawCount = match[1];
    const phrase = match[2]?.toLowerCase() ?? "";
    if (!rawCount) continue;
    const numericCount = parseCountToken(rawCount);
    if (
      numericCount !== null &&
      applyExplicitCountCheck(phrase, numericCount, expectedCounts)
    ) {
      return true;
    }
  }

  const parentheticalPattern =
    /\b(confirmed requirements?|unclear requirements?|requirements? needing clarification|missing decisions?|clarification questions?)\s*\(\s*(\d+)\s*\)/gi;

  for (const match of summaryText.matchAll(parentheticalPattern)) {
    const phrase = match[1]?.toLowerCase() ?? "";
    const rawCount = match[2];
    if (!rawCount) continue;
    const numericCount = parseCountToken(rawCount);
    if (
      numericCount !== null &&
      applyExplicitCountCheck(phrase, numericCount, expectedCounts)
    ) {
      return true;
    }
  }

  return false;
}

function summaryCoversEveryConceptTitle(
  summaryConceptTokens: Set<string>,
  titles: string[],
): boolean {
  for (const title of titles) {
    const titleTokens = extractSemanticConceptTokens(title);
    if (titleTokens.size === 0) {
      continue;
    }
    let matchCount = 0;
    for (const token of titleTokens) {
      if (summaryConceptTokens.has(token)) {
        matchCount += 1;
      }
    }
    const requiredMatches = Math.min(2, titleTokens.size);
    if (matchCount < requiredMatches) {
      return false;
    }
  }
  return true;
}

function isStageBSummaryConsistentWithFinalOutput(params: {
  stageBAnalysisSummary: string;
  confirmedRequirements: AiExtractedRequirement[];
  unclearRequirements: AiExtractedRequirement[];
  missingDecisions: AiMissingDecision[];
  clarificationQuestions: AiClarificationQuestion[];
  stageBMissingDecisions?: AiMissingDecision[];
  stageBClarificationQuestions?: AiClarificationQuestion[];
}): boolean {
  const summary = params.stageBAnalysisSummary.trim();
  if (!summary) {
    return false;
  }

  // Provenance check: if Stage B provisional decisions/questions were omitted,
  // Stage C alignment can only be treated as unchanged when none exist.
  if (
    params.stageBMissingDecisions === undefined ||
    params.stageBClarificationQuestions === undefined
  ) {
    if (
      params.missingDecisions.length > 0 ||
      params.clarificationQuestions.length > 0
    ) {
      return false;
    }
  } else {
    const decisionKeyMap = matchStageBDecisionsToFinal(
      params.stageBMissingDecisions,
      params.missingDecisions,
    );
    if (!decisionKeyMap) {
      return false;
    }

    if (
      !areStageBQuestionsAlignedWithFinal(
        params.stageBClarificationQuestions,
        params.clarificationQuestions,
        decisionKeyMap,
      )
    ) {
      return false;
    }
  }

  const lower = summary.toLowerCase();

  if (
    params.unclearRequirements.length > 0 &&
    /\b(all requirements (?:are |were )?confirmed|no unclear requirements|no ambiguities remain|fully specified and confirmed)\b/i.test(
      lower,
    )
  ) {
    return false;
  }

  if (
    params.confirmedRequirements.length === 0 &&
    params.unclearRequirements.length > 0 &&
    /\bconfirmed\b/i.test(lower) &&
    !/\b(no|zero|0|none)\s+(?:\w+\s+){0,2}confirmed\b/i.test(lower)
  ) {
    return false;
  }

  if (
    params.missingDecisions.length > 0 &&
    /\b(no|zero|0|without any|none)\s+(?:open\s+|unresolved\s+)?missing\s+decisions?\b/i.test(
      lower,
    )
  ) {
    return false;
  }

  if (
    params.missingDecisions.length === 0 &&
    /\bmissing\s+decisions?\b/i.test(lower) &&
    !/\b(no|zero|0|none|without)\b.{0,20}\bmissing\s+decisions?\b/i.test(lower)
  ) {
    return false;
  }

  if (
    params.clarificationQuestions.length > 0 &&
    /\b(no|zero|0|without any|none)\s+clarification\s+questions?\b/i.test(lower)
  ) {
    return false;
  }

  if (
    params.clarificationQuestions.length === 0 &&
    /\bclarification\s+questions?\b/i.test(lower) &&
    !/\b(no|zero|0|none|without)\b.{0,20}\bclarification\s+questions?\b/i.test(
      lower,
    )
  ) {
    return false;
  }

  if (
    hasExplicitCountMismatch(summary, {
      confirmed: params.confirmedRequirements.length,
      unclear: params.unclearRequirements.length,
      missingDecisions: params.missingDecisions.length,
      clarificationQuestions: params.clarificationQuestions.length,
    })
  ) {
    return false;
  }

  const summaryConcepts = extractSemanticConceptTokens(summary);

  if (params.confirmedRequirements.length > 0) {
    if (
      !/\bconfirmed\b/i.test(lower) ||
      !summaryCoversEveryConceptTitle(
        summaryConcepts,
        params.confirmedRequirements.map((r) => r.title),
      )
    ) {
      return false;
    }
  }

  if (params.unclearRequirements.length > 0) {
    if (
      !/\b(unclear|ambigu|clarification|unresolved)\b/i.test(lower) ||
      !summaryCoversEveryConceptTitle(
        summaryConcepts,
        params.unclearRequirements.map((r) => r.title),
      )
    ) {
      return false;
    }
  }

  if (params.missingDecisions.length > 0) {
    if (
      !/\bmissing\s+decisions?\b/i.test(lower) ||
      !summaryCoversEveryConceptTitle(
        summaryConcepts,
        params.missingDecisions.map((d) => d.title),
      )
    ) {
      return false;
    }
  }

  if (params.clarificationQuestions.length > 0) {
    if (
      !/\bclarification\s+questions?\b/i.test(lower) ||
      !summaryCoversEveryConceptTitle(
        summaryConcepts,
        params.clarificationQuestions.map((q) => q.question),
      )
    ) {
      return false;
    }
  }

  return true;
}

/**
 * Reconciles the final `analysisSummary` after Stage B normalization and
 * Stage C missing-information deduplication, regenerating a deterministic
 * summary from final canonical entities whenever Stage C changes decisions
 * or questions, normalization downgrades items, or Stage B summary consistency
 * cannot be reliably established.
 */
export function resolveFinalAnalysisSummary(params: {
  stageBAnalysisSummary: string;
  stageASummaries: string[];
  stageCAnalysisSummary: string;
  confirmedRequirements: AiExtractedRequirement[];
  unclearRequirements: AiExtractedRequirement[];
  missingDecisions: AiMissingDecision[];
  clarificationQuestions?: AiClarificationQuestion[];
  stageBMissingDecisions?: AiMissingDecision[];
  stageBClarificationQuestions?: AiClarificationQuestion[];
  downgradedRequirementTempKeys: string[];
}): string {
  const clarificationQuestions = params.clarificationQuestions ?? [];

  if (
    params.downgradedRequirementTempKeys.length === 0 &&
    isStageBSummaryConsistentWithFinalOutput({
      stageBAnalysisSummary: params.stageBAnalysisSummary,
      confirmedRequirements: params.confirmedRequirements,
      unclearRequirements: params.unclearRequirements,
      missingDecisions: params.missingDecisions,
      clarificationQuestions,
      stageBMissingDecisions: params.stageBMissingDecisions,
      stageBClarificationQuestions: params.stageBClarificationQuestions,
    })
  ) {
    return params.stageBAnalysisSummary.trim();
  }

  return buildReconciledSummary(
    params.confirmedRequirements,
    params.unclearRequirements,
    params.missingDecisions,
    clarificationQuestions,
  );
}
