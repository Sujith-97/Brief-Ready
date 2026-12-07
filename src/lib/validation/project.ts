import { z } from "zod";
import { PROJECT_STATUSES } from "@/types";
import {
  MAX_AGGREGATE_SOURCE_TEXT_LENGTH,
  MAX_ANALYSIS_SOURCES,
  MAX_SOURCE_TEXT_LENGTH,
  MIN_SOURCE_TEXT_LENGTH,
} from "./ai-analysis";
import {
  nonEmptyStringSchema,
  paginationQuerySchema,
  uuidSchema,
} from "./common";

export const projectStatusSchema = z.enum(PROJECT_STATUSES);

export const CLIENT_EDITABLE_PROJECT_STATUSES = [
  "draft",
  "archived",
] as const;
export const clientEditableProjectStatusSchema = z.enum(
  CLIENT_EDITABLE_PROJECT_STATUSES,
);

export const CLIENT_INSTRUCTION_SOURCE_TYPES = [
  "transcript",
  "document",
  "email",
  "note",
] as const;
export const clientInstructionSourceTypeSchema = z.enum(
  CLIENT_INSTRUCTION_SOURCE_TYPES,
);

export const PROJECT_SOURCE_LABEL_MAX_LENGTH = 140;

/**
 * Validates raw submitted source text without rewriting internal whitespace or
 * line structure: length bounds apply cleanly to the submitted text and its trimmed content.
 */
export const projectSourceRawTextSchema = z
  .string()
  .superRefine((value, ctx) => {
    const trimmedLength = value.trim().length;
    if (trimmedLength < MIN_SOURCE_TEXT_LENGTH) {
      ctx.addIssue({
        code: z.ZodIssueCode.too_small,
        minimum: MIN_SOURCE_TEXT_LENGTH,
        type: "string",
        inclusive: true,
        message: `Provide at least ${MIN_SOURCE_TEXT_LENGTH} characters of source material.`,
      });
    }

    if (value.length > MAX_SOURCE_TEXT_LENGTH) {
      ctx.addIssue({
        code: z.ZodIssueCode.too_big,
        maximum: MAX_SOURCE_TEXT_LENGTH,
        type: "string",
        inclusive: true,
        message: `Source text must be at most ${MAX_SOURCE_TEXT_LENGTH} characters.`,
      });
    }
  });

export const createProjectInputSchema = z
  .object({
    name: nonEmptyStringSchema.max(140),
    clientName: z.string().trim().max(140).nullable().optional(),
    summary: z.string().trim().max(2000).default(""),
    rawInputText: z.string().trim().max(50000).default(""),
  })
  .strict();

export const updateProjectInputSchema = z
  .object({
    name: nonEmptyStringSchema.max(140).optional(),
    clientName: z.string().trim().max(140).nullable().optional(),
    summary: z.string().trim().max(2000).optional(),
    rawInputText: z.string().trim().max(50000).optional(),
    status: projectStatusSchema.optional(),
  })
  .strict()
  .refine(
    (value) =>
      value.name !== undefined ||
      value.clientName !== undefined ||
      value.summary !== undefined ||
      value.rawInputText !== undefined ||
      value.status !== undefined,
    { message: "Provide at least one project field to update." },
  );

export const projectQuerySchema = z
  .object({
    projectId: uuidSchema.optional(),
    status: projectStatusSchema.optional(),
  })
  .merge(paginationQuerySchema);

export const archiveProjectInputSchema = z.object({
  projectId: uuidSchema,
});

export const createProjectSourceBodySchema = z
  .object({
    sourceType: clientInstructionSourceTypeSchema,
    sourceLabel: nonEmptyStringSchema.max(PROJECT_SOURCE_LABEL_MAX_LENGTH),
    rawText: projectSourceRawTextSchema,
  })
  .strict();

export const createProjectSourceInputSchema = createProjectSourceBodySchema
  .extend({
    projectId: uuidSchema,
  })
  .strict();

const updateProjectSourceBaseShape = {
  sourceId: uuidSchema,
  sourceType: clientInstructionSourceTypeSchema.optional(),
  sourceLabel: nonEmptyStringSchema
    .max(PROJECT_SOURCE_LABEL_MAX_LENGTH)
    .optional(),
  rawText: projectSourceRawTextSchema.optional(),
};

export const updateProjectSourceBodySchema = z
  .object(updateProjectSourceBaseShape)
  .strict()
  .refine(
    (value) =>
      value.sourceType !== undefined ||
      value.sourceLabel !== undefined ||
      value.rawText !== undefined,
    { message: "Provide at least one source field to update." },
  );

export const updateProjectSourceInputSchema = z
  .object({
    ...updateProjectSourceBaseShape,
    projectId: uuidSchema,
  })
  .strict()
  .refine(
    (value) =>
      value.sourceType !== undefined ||
      value.sourceLabel !== undefined ||
      value.rawText !== undefined,
    { message: "Provide at least one source field to update." },
  );

export interface ProjectSourceLimitCheckResult {
  ok: true;
  totalSourcesAfter: number;
  aggregateCharsAfter: number;
}

export interface ProjectSourceLimitViolation {
  ok: false;
  reason: string;
}

/**
 * Enforces BriefReady source count (`<= 10`), per-source length (`20..50,000`),
 * and project aggregate character count (`<= 180,000`) consistent with AI analysis limits.
 */
export function checkProjectSourceLimits(
  existingSources: ReadonlyArray<{ id: string; charCount: number }>,
  candidateRawText: string,
  excludeSourceId?: string,
): ProjectSourceLimitCheckResult | ProjectSourceLimitViolation {
  const remainingSources = excludeSourceId
    ? existingSources.filter((src) => src.id !== excludeSourceId)
    : existingSources;

  const isAddingNew = !excludeSourceId;
  const totalSourcesAfter = remainingSources.length + (isAddingNew ? 1 : 0);
  if (totalSourcesAfter > MAX_ANALYSIS_SOURCES) {
    return {
      ok: false,
      reason: `Projects may contain at most ${MAX_ANALYSIS_SOURCES} sources.`,
    };
  }

  const trimmedLength = candidateRawText.trim().length;
  if (trimmedLength < MIN_SOURCE_TEXT_LENGTH) {
    return {
      ok: false,
      reason: `Provide at least ${MIN_SOURCE_TEXT_LENGTH} characters of source material.`,
    };
  }

  if (candidateRawText.length > MAX_SOURCE_TEXT_LENGTH) {
    return {
      ok: false,
      reason: `Each source may be at most ${MAX_SOURCE_TEXT_LENGTH} characters.`,
    };
  }

  const existingAggregate = remainingSources.reduce(
    (sum, src) => sum + Math.max(0, src.charCount),
    0,
  );
  const aggregateCharsAfter = existingAggregate + candidateRawText.length;

  if (aggregateCharsAfter > MAX_AGGREGATE_SOURCE_TEXT_LENGTH) {
    return {
      ok: false,
      reason: `Aggregate source character count (${aggregateCharsAfter}) exceeds the ${MAX_AGGREGATE_SOURCE_TEXT_LENGTH} character limit.`,
    };
  }

  return {
    ok: true,
    totalSourcesAfter,
    aggregateCharsAfter,
  };
}

export type CreateProjectInput = z.infer<typeof createProjectInputSchema>;
export type UpdateProjectInput = z.infer<typeof updateProjectInputSchema>;
export type ProjectQueryInput = z.infer<typeof projectQuerySchema>;
export type CreateProjectSourceInput = z.infer<
  typeof createProjectSourceInputSchema
>;
export type UpdateProjectSourceInput = z.infer<
  typeof updateProjectSourceInputSchema
>;
