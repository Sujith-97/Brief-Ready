import { z } from "zod";
import { BRIEF_SECTION_KEYS, BRIEF_STATUSES } from "@/types";
import { nonEmptyStringSchema, uuidSchema } from "./common";

export const briefStatusSchema = z.enum(BRIEF_STATUSES);
export const briefSectionKeySchema = z.enum(BRIEF_SECTION_KEYS);

export const briefSectionSchema = z.object({
  id: uuidSchema,
  key: briefSectionKeySchema,
  title: nonEmptyStringSchema.max(160),
  content: z.string(),
  order: z.number().int().min(0),
  sourceRequirementIds: z.array(uuidSchema),
});

export const generateBriefInputSchema = z
  .object({
    projectId: uuidSchema,
    title: nonEmptyStringSchema.max(180).optional(),
    includeUnresolvedBlockers: z.boolean().default(true),
    confirmRegenerate: z.boolean().optional(),
  })
  .strict();

export const updateBriefSectionInputSchema = z
  .object({
    briefId: uuidSchema,
    sectionId: uuidSchema,
    title: nonEmptyStringSchema.max(160).optional(),
    content: z.string().max(20000).optional(),
    status: briefStatusSchema.optional(),
  })
  .strict()
  .superRefine((value, ctx) => {
    if (
      value.title === undefined &&
      value.content === undefined &&
      value.status === undefined
    ) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["content"],
        message:
          "Provide at least one updated brief field (title, content, or status).",
      });
    }
  });

export type GenerateBriefInput = z.infer<typeof generateBriefInputSchema>;
export type UpdateBriefSectionInput = z.infer<
  typeof updateBriefSectionInputSchema
>;
