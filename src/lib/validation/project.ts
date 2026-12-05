import { z } from "zod";
import { PROJECT_STATUSES } from "@/types";
import { nonEmptyStringSchema, uuidSchema } from "./common";

export const projectStatusSchema = z.enum(PROJECT_STATUSES);

export const createProjectInputSchema = z.object({
  name: nonEmptyStringSchema.max(140),
  clientName: z.string().trim().max(140).nullable().optional(),
  summary: z.string().trim().max(2000).default(""),
  rawInputText: z.string().trim().max(50000).default(""),
});

export const updateProjectInputSchema = createProjectInputSchema
  .partial()
  .extend({
    status: projectStatusSchema.optional(),
  });

export const projectQuerySchema = z.object({
  projectId: uuidSchema.optional(),
  status: projectStatusSchema.optional(),
});

export type CreateProjectInput = z.infer<typeof createProjectInputSchema>;
export type UpdateProjectInput = z.infer<typeof updateProjectInputSchema>;
