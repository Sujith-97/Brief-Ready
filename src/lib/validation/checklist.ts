import { z } from "zod";
import {
  CHECKLIST_TASK_PRIORITIES,
  CHECKLIST_TASK_STATUSES,
} from "@/types";
import { nonEmptyStringSchema, uuidSchema } from "./common";

export const checklistTaskStatusSchema = z.enum(CHECKLIST_TASK_STATUSES);
export const checklistTaskPrioritySchema = z.enum(CHECKLIST_TASK_PRIORITIES);

export const isoCalendarDateSchema = z
  .string()
  .trim()
  .regex(/^\d{4}-\d{2}-\d{2}$/, "dueDate must be formatted as YYYY-MM-DD.")
  .refine((value) => {
    const [yearText, monthText, dayText] = value.split("-");
    const year = Number(yearText);
    const month = Number(monthText);
    const day = Number(dayText);
    if (
      !Number.isInteger(year) ||
      !Number.isInteger(month) ||
      !Number.isInteger(day) ||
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
  }, "dueDate must be a valid calendar date (YYYY-MM-DD).");

export const checklistImportanceScoreSchema = z
  .number()
  .finite()
  .min(0)
  .max(100)
  .refine(
    (value) => Math.abs(Math.round(value * 100) - value * 100) < 1e-6,
    "importanceScore supports at most 2 decimal places.",
  );

const createChecklistTaskFields = {
  projectId: uuidSchema,
  requirementId: uuidSchema,
  title: nonEmptyStringSchema.max(200),
  description: z.string().trim().max(4000).default(""),
  priority: checklistTaskPrioritySchema.optional(),
  importanceScore: checklistImportanceScoreSchema.optional(),
  assigneeName: z.string().trim().max(120).nullable().optional(),
  dueDate: isoCalendarDateSchema.nullable().optional(),
};

export const createChecklistTaskInputSchema = z
  .object(createChecklistTaskFields)
  .strict();

export const generateChecklistTasksInputSchema = z
  .object({
    action: z.literal("generate_from_approved"),
    projectId: uuidSchema,
  })
  .strict();

export const checklistPostActionSchema = z.preprocess(
  (value) => {
    if (
      value &&
      typeof value === "object" &&
      !Array.isArray(value) &&
      !("action" in value)
    ) {
      return { ...(value as Record<string, unknown>), action: "create_task" };
    }
    return value;
  },
  z.discriminatedUnion("action", [
    z
      .object({
        action: z.literal("create_task"),
        ...createChecklistTaskFields,
      })
      .strict(),
    generateChecklistTasksInputSchema,
  ]),
);

export const updateChecklistTaskInputSchema = z
  .object({
    taskId: uuidSchema,
    status: checklistTaskStatusSchema.optional(),
    title: nonEmptyStringSchema.max(200).optional(),
    description: z.string().trim().max(4000).optional(),
    priority: checklistTaskPrioritySchema.optional(),
    importanceScore: checklistImportanceScoreSchema.optional(),
    assigneeName: z.string().trim().max(120).nullable().optional(),
    dueDate: isoCalendarDateSchema.nullable().optional(),
  })
  .strict()
  .superRefine((value, ctx) => {
    if (
      value.status === undefined &&
      value.title === undefined &&
      value.description === undefined &&
      value.priority === undefined &&
      value.importanceScore === undefined &&
      value.assigneeName === undefined &&
      value.dueDate === undefined
    ) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["status"],
        message:
          "Provide at least one updated task field (status, title, description, priority, importanceScore, assigneeName, or dueDate).",
      });
    }
  });

export const deleteChecklistTaskInputSchema = z
  .object({
    taskId: uuidSchema,
  })
  .strict();

export type CreateChecklistTaskInput = z.infer<
  typeof createChecklistTaskInputSchema
>;
export type GenerateChecklistTasksInput = z.infer<
  typeof generateChecklistTasksInputSchema
>;
export type ChecklistPostActionInput = z.infer<
  typeof checklistPostActionSchema
>;
export type UpdateChecklistTaskInput = z.infer<
  typeof updateChecklistTaskInputSchema
>;
export type DeleteChecklistTaskInput = z.infer<
  typeof deleteChecklistTaskInputSchema
>;
