import { z } from "zod";
import { IMPORTANCE_FACTOR_MAX, IMPORTANCE_FACTOR_MIN } from "@/lib/scoring/importance";
import { API_ERROR_CODES, SOURCE_TYPES } from "@/types";

export const uuidSchema = z.string().uuid("Must be a valid UUID.");
export const nonEmptyStringSchema = z.string().trim().min(1, "Required.");
export const isoDateTimeSchema = z.string().datetime({ offset: true }).or(
  z.string().datetime(),
);

export const idempotencyKeySchema = z
  .string()
  .trim()
  .min(1, "Idempotency-Key header is required.")
  .max(128, "Idempotency-Key header must be at most 128 characters.")
  .regex(
    /^[!-~]{1,128}$/,
    "Idempotency-Key header must contain only printable non-whitespace ASCII characters.",
  );

export const paginationQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20),
});

export const paginationMetaSchema = z.object({
  page: z.number().int().min(1),
  pageSize: z.number().int().min(1),
  totalItems: z.number().int().min(0),
  totalPages: z.number().int().min(0),
  hasMore: z.boolean(),
});

export const sourceTypeSchema = z.enum(SOURCE_TYPES);

function hasNonEmptyValue(value: string | null | undefined): value is string {
  return typeof value === "string" && value.trim().length > 0;
}

function validateEvidenceOffsets(
  value: { startOffset?: number | null; endOffset?: number | null },
  ctx: z.RefinementCtx,
): void {
  if (
    value.startOffset !== undefined &&
    value.startOffset !== null &&
    value.endOffset !== undefined &&
    value.endOffset !== null &&
    value.endOffset < value.startOffset
  ) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: ["endOffset"],
      message: "endOffset must be greater than or equal to startOffset.",
    });
  }
}

const sourceEvidenceBaseShape = {
  id: uuidSchema,
  sourceType: sourceTypeSchema,
  sourceLabel: nonEmptyStringSchema.max(160),
  excerpt: nonEmptyStringSchema.max(2000),
  locationHint: z.string().trim().max(160).nullable(),
  confidenceNote: z.string().trim().max(500).nullable(),
  analysisRunId: uuidSchema.nullable().optional(),
  analysisRunSourceId: uuidSchema.nullable().optional(),
  sourceTempKey: nonEmptyStringSchema.max(60).nullable().optional(),
  projectSourceId: uuidSchema.nullable().optional(),
  clarificationResponseId: uuidSchema.nullable().optional(),
  startOffset: z.number().int().min(0).nullable().optional(),
  endOffset: z.number().int().min(0).nullable().optional(),
};

/**
 * Strict persistence contract for AI-generated requirement evidence from an analysis run.
 * Requires the full `(analysisRunId, analysisRunSourceId, sourceTempKey)` tuple.
 */
export const aiPersistedSourceEvidenceSchema = z
  .object({
    ...sourceEvidenceBaseShape,
    analysisRunId: uuidSchema,
    analysisRunSourceId: uuidSchema,
    sourceTempKey: nonEmptyStringSchema.max(60),
    clarificationResponseId: z.null().optional(),
  })
  .superRefine(validateEvidenceOffsets);

/**
 * Strict contract for developer-approved clarification-response evidence.
 * Must target `sourceType: "clarification"`, carry `clarificationResponseId`, and omit AI-run fields.
 */
export const clarificationSourceEvidenceSchema = z
  .object({
    ...sourceEvidenceBaseShape,
    sourceType: z.literal("clarification"),
    clarificationResponseId: uuidSchema,
    analysisRunId: z.null().optional(),
    analysisRunSourceId: z.null().optional(),
    sourceTempKey: z.null().optional(),
    projectSourceId: z.null().optional(),
  })
  .superRefine(validateEvidenceOffsets);

/**
 * Contract for legacy or manual non-AI client-instruction evidence prior to analysis runs.
 */
export const clientInstructionSourceEvidenceSchema = z
  .object({
    ...sourceEvidenceBaseShape,
    sourceType: z.enum(["transcript", "document", "email", "note"]),
    analysisRunId: z.null().optional(),
    analysisRunSourceId: z.null().optional(),
    sourceTempKey: z.null().optional(),
    projectSourceId: z.null().optional(),
    clarificationResponseId: z.null().optional(),
  })
  .superRefine(validateEvidenceOffsets);

export const sourceEvidenceSchema = z
  .object(sourceEvidenceBaseShape)
  .superRefine((value, ctx) => {
    const hasRunId = hasNonEmptyValue(value.analysisRunId);
    const hasRunSourceId = hasNonEmptyValue(value.analysisRunSourceId);
    const hasTempKey = hasNonEmptyValue(value.sourceTempKey);
    const hasProjectSourceId = hasNonEmptyValue(value.projectSourceId);
    const hasClarificationResponseId = hasNonEmptyValue(
      value.clarificationResponseId,
    );

    const hasAnyAiProvenance =
      hasRunId || hasRunSourceId || hasTempKey || hasProjectSourceId;
    const hasCompleteAiProvenance = hasRunId && hasRunSourceId && hasTempKey;

    if (hasClarificationResponseId && value.sourceType !== "clarification") {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["clarificationResponseId"],
        message:
          'clarificationResponseId may only be set when sourceType is "clarification".',
      });
    }

    if (hasClarificationResponseId && hasAnyAiProvenance) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["clarificationResponseId"],
        message:
          "Clarification evidence cannot simultaneously carry analysis-run source provenance IDs.",
      });
    }

    if (hasAnyAiProvenance && !hasCompleteAiProvenance) {
      if (!hasRunId) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["analysisRunId"],
          message:
            "AI-generated evidence requires analysisRunId alongside analysisRunSourceId and sourceTempKey.",
        });
      }
      if (!hasRunSourceId) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["analysisRunSourceId"],
          message:
            "AI-generated evidence requires analysisRunSourceId alongside analysisRunId and sourceTempKey.",
        });
      }
      if (!hasTempKey) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["sourceTempKey"],
          message:
            "AI-generated evidence requires sourceTempKey alongside analysisRunId and analysisRunSourceId.",
        });
      }
    }

    if (
      value.sourceType === "clarification" &&
      !hasCompleteAiProvenance &&
      !hasClarificationResponseId
    ) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["clarificationResponseId"],
        message:
          'Clarification evidence requires clarificationResponseId unless attributed to a complete analysis-run source.',
      });
    }

    validateEvidenceOffsets(value, ctx);
  });

export const importanceFactorScoresSchema = z.object({
  scopeImpact: z.number().min(IMPORTANCE_FACTOR_MIN).max(IMPORTANCE_FACTOR_MAX),
  timeCostImpact: z.number().min(IMPORTANCE_FACTOR_MIN).max(IMPORTANCE_FACTOR_MAX),
  dependencyImpact: z.number().min(IMPORTANCE_FACTOR_MIN).max(IMPORTANCE_FACTOR_MAX),
  urgency: z.number().min(IMPORTANCE_FACTOR_MIN).max(IMPORTANCE_FACTOR_MAX),
});

export const apiErrorCodeSchema = z.enum(API_ERROR_CODES);

export const apiResponseMetaSchema = z.object({
  requestId: z.string().optional(),
  timestamp: z.string(),
  replayed: z.boolean().optional(),
});
