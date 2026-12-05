import { z } from "zod";
import {
  CHECKLIST_TASK_PRIORITIES,
  CHECKLIST_TASK_STATUSES,
} from "@/types";
import { nonEmptyStringSchema, uuidSchema } from "./common";

export const checklistTaskStatusSchema = z.enum(CHECKLIST_TASK_STATUSES);
export const checklistTaskPrioritySchema = z.enum(CHECKLIST_TASK_PRIORITIES);

export const createChecklistTaskInputSchema = z.object({
  projectId: uuidSchema,
  requirementId: uuidSchema,
  title: nonEmptyStringSchema.max(200),
  description: z.string().trim().max(4000).default(""),
  priority: checklistTaskPrioritySchema.optional(),
  assigneeName: z.string().trim().max(120).nullable().optional(),
  dueDate: z.string().trim().max(40).nullable().optional(),
});

export const updateChecklistTaskInputSchema = z.object({
  taskId: uuidSchema,
  status: checklistTaskStatusSchema.optional(),
  title: nonEmptyStringSchema.max(200).optional(),
  description: z.string().trim().max(4000).optional(),
  priority: checklistTaskPrioritySchema.optional(),
  assigneeName: z.string().trim().max(120).nullable().optional(),
  dueDate: z.string().trim().max(40).nullable().optional(),
});

export type CreateChecklistTaskInput = z.infer<
  typeof createChecklistTaskInputSchema
>;
export type UpdateChecklistTaskInput = z.infer<
  typeof updateChecklistTaskInputSchema
>;
