import { z } from "zod";
import {
  CHECKLIST_TASK_PRIORITIES,
  CHECKLIST_TASK_STATUSES,
} from "@/types";
import { nonEmptyStringSchema, uuidSchema } from "./common";

const ISO_DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

function isValidCalendarDate(value: string): boolean {
  if (!ISO_DATE_PATTERN.test(value)) {
    return false;
  }

  const [yearStr, monthStr, dayStr] = value.split("-");
  const year = Number(yearStr);
  const month = Number(monthStr);
  const day = Number(dayStr);

  if (
    !Number.isInteger(year) ||
    !Number.isInteger(month) ||
    !Number.isInteger(day) ||
    year < 1000 ||
    year > 9999 ||
    month < 1 ||
    month > 12 ||
    day < 1 ||
    day > 31
  ) {
    return false;
  }

  const utcDate = new Date(Date.UTC(year, month - 1, day));
  return (
    utcDate.getUTCFullYear() === year &&
    utcDate.getUTCMonth() === month - 1 &&
    utcDate.getUTCDate() === day
  );
}

export const calendarDateSchema = z
  .string()
  .trim()
  .regex(ISO_DATE_PATTERN, "Due date must use YYYY-MM-DD format.")
  .refine(isValidCalendarDate, "Due date must be a valid calendar date.");

export const checklistTaskStatusSchema = z.enum(CHECKLIST_TASK_STATUSES);
export const checklistTaskPrioritySchema = z.enum(CHECKLIST_TASK_PRIORITIES);

export const createChecklistTaskInputSchema = z.object({
  projectId: uuidSchema,
  requirementId: uuidSchema,
  title: nonEmptyStringSchema.max(200),
  description: z.string().trim().max(4000).default(""),
  priority: checklistTaskPrioritySchema.optional(),
  assigneeName: z.string().trim().max(120).nullable().optional(),
  dueDate: calendarDateSchema.nullable().optional(),
});

export const updateChecklistTaskInputSchema = z.object({
  taskId: uuidSchema,
  status: checklistTaskStatusSchema.optional(),
  title: nonEmptyStringSchema.max(200).optional(),
  description: z.string().trim().max(4000).optional(),
  priority: checklistTaskPrioritySchema.optional(),
  assigneeName: z.string().trim().max(120).nullable().optional(),
  dueDate: calendarDateSchema.nullable().optional(),
});

export const generateChecklistFromApprovedInputSchema = z.object({
  projectId: uuidSchema,
});

export type CreateChecklistTaskInput = z.infer<
  typeof createChecklistTaskInputSchema
>;
export type UpdateChecklistTaskInput = z.infer<
  typeof updateChecklistTaskInputSchema
>;
export type GenerateChecklistFromApprovedInput = z.infer<
  typeof generateChecklistFromApprovedInputSchema
>;
