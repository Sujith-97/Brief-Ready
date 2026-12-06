import { z } from "zod";
import { IMPORTANCE_FACTOR_MAX, IMPORTANCE_FACTOR_MIN } from "@/lib/scoring/importance";
import { API_ERROR_CODES, SOURCE_TYPES } from "@/types";

export const uuidSchema = z.string().uuid("Must be a valid UUID.");
export const nonEmptyStringSchema = z.string().trim().min(1, "Required.");
export const isoDateTimeSchema = z.string().datetime({ offset: true }).or(
  z.string().datetime(),
);

export const sourceTypeSchema = z.enum(SOURCE_TYPES);

export const sourceEvidenceSchema = z.object({
  id: uuidSchema,
  sourceType: sourceTypeSchema,
  sourceLabel: nonEmptyStringSchema.max(160),
  excerpt: nonEmptyStringSchema.max(2000),
  locationHint: z.string().trim().max(160).nullable(),
  confidenceNote: z.string().trim().max(500).nullable(),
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
});

export const paginationQuerySchema = z.object({
  page: z.coerce.number().int().min(1).max(10000).optional(),
  limit: z.coerce.number().int().min(1).max(100).optional(),
});
