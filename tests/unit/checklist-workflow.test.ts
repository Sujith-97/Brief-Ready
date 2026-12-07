import fs from "node:fs";
import path from "node:path";
import * as React from "react";
import { renderToStaticMarkup } from "react-dom/server";

// Vitest esbuild JSX transform emits React.createElement calls without automatic runtime.
(globalThis as { React?: typeof React }).React = React;

import { describe, expect, it, vi } from "vitest";
import { ZodError } from "zod";
import {
  ConflictAppError,
  NotFoundAppError,
  ServiceUnavailableAppError,
  UnprocessableAppError,
} from "@/lib/api/errors";
import type { AppSupabaseClient } from "@/lib/supabase/server";
import {
  checklistPostActionSchema,
  createChecklistTaskInputSchema,
  deleteChecklistTaskInputSchema,
  generateChecklistTasksInputSchema,
  isoCalendarDateSchema,
  updateChecklistTaskInputSchema,
} from "@/lib/validation";
import {
  assertChecklistRequirementEligible,
  DomainInvariantError,
  SupabaseChecklistService,
} from "@/services";
import type { Database, Requirement } from "@/types";
import { ChecklistTask } from "@/components/checklist/ChecklistTask";
import {
  buildChecklistSummary,
  filterChecklistTasks,
  getOriginatingRequirementWarning,
  isValidIsoCalendarDateString,
  removeChecklistTask,
  resolveEligibleTaskRequirements,
  upsertChecklistTask,
  validateChecklistTaskEditDraft,
} from "@/components/checklist/checklist-helpers";

const USER_A = "11111111-1111-4111-8111-111111111111";
const USER_B = "22222222-2222-4222-8222-222222222222";
const PROJ_A = "33333333-3333-4333-8333-333333333333";
const PROJ_OTHER = "33333333-3333-4333-8333-333333333339";
const REQ_APPROVED_1 = "44444444-4444-4444-8444-444444444441";
const REQ_APPROVED_2 = "44444444-4444-4444-8444-444444444442";
const REQ_PENDING = "44444444-4444-4444-8444-444444444443";
const REQ_NEEDS_REV = "44444444-4444-4444-8444-444444444444";
const REQ_REJECTED = "44444444-4444-4444-8444-444444444445";
const REQ_SUPERSEDED = "44444444-4444-4444-8444-444444444446";
const REQ_OTHER_PROJ = "44444444-4444-4444-8444-444444444449";

type ProjectRow = Database["public"]["Tables"]["projects"]["Row"];
type RequirementRow = Database["public"]["Tables"]["requirements"]["Row"];
type TaskRow = Database["public"]["Tables"]["checklist_tasks"]["Row"];

interface ChecklistStore {
  projects: ProjectRow[];
  requirements: RequirementRow[];
  tasks: TaskRow[];
  simulateOutage?: boolean;
}

function makeRequirement(
  overrides: Partial<RequirementRow> & {
    id: string;
    code: string;
    title: string;
    approval_status: RequirementRow["approval_status"];
  },
): RequirementRow {
  const now = "2026-12-08T10:00:00.000Z";
  return {
    project_id: PROJ_A,
    owner_id: USER_A,
    description: `${overrides.title} specification.`,
    category: "functional",
    classification: "confirmed",
    scope_impact: 8,
    time_cost_impact: 7,
    dependency_impact: 7,
    urgency: 8,
    weighted_importance_score: 7.55,
    priority_band: "high",
    importance_rationale: "Core deliverable",
    factor_rationales: null,
    reviewer_notes: null,
    approved_by: overrides.approval_status === "approved" ? USER_A : null,
    approved_at: overrides.approval_status === "approved" ? now : null,
    analysis_run_id: null,
    ambiguity_notes: null,
    superseded_by_run_id: null,
    superseded_at: null,
    conflicts_with_requirement_id: null,
    conflict_kind: null,
    conflict_note: null,
    created_at: now,
    updated_at: now,
    ...overrides,
  };
}

function createChecklistStore(
  initialRequirements?: RequirementRow[],
): ChecklistStore {
  const now = "2026-12-08T10:00:00.000Z";
  return {
    projects: [
      {
        id: PROJ_A,
        owner_id: USER_A,
        name: "Northstar Freight Portal",
        client_name: "Northstar Logistics",
        summary: "Dispatch workflow & customs notifications.",
        raw_input_text: "",
        status: "in_review",
        readiness_score: null,
        created_at: now,
        updated_at: now,
      },
      {
        id: PROJ_OTHER,
        owner_id: USER_A,
        name: "Separate Internal Project",
        client_name: "Internal",
        summary: "Isolated project.",
        raw_input_text: "",
        status: "draft",
        readiness_score: null,
        created_at: now,
        updated_at: now,
      },
    ],
    requirements: initialRequirements ?? [
      makeRequirement({
        id: REQ_APPROVED_1,
        code: "REQ-001",
        title: "Manifest Dual Approval Gate",
        approval_status: "approved",
        priority_band: "critical",
        weighted_importance_score: 9.2,
      }),
      makeRequirement({
        id: REQ_APPROVED_2,
        code: "REQ-002",
        title: "Customs Webhook Retry Policy",
        approval_status: "approved",
        priority_band: "high",
        weighted_importance_score: 7.8,
      }),
      makeRequirement({
        id: REQ_PENDING,
        code: "REQ-003",
        title: "Pending Billing Export",
        approval_status: "pending",
        weighted_importance_score: 6.4,
        priority_band: "medium",
      }),
      makeRequirement({
        id: REQ_NEEDS_REV,
        code: "REQ-004",
        title: "Needs Revision Audit Report",
        approval_status: "needs_revision",
        weighted_importance_score: 5.2,
        priority_band: "medium",
      }),
      makeRequirement({
        id: REQ_REJECTED,
        code: "REQ-005",
        title: "Rejected Legacy SOAP Sync",
        approval_status: "rejected",
        weighted_importance_score: 3.1,
        priority_band: "low",
      }),
      makeRequirement({
        id: REQ_SUPERSEDED,
        code: "REQ-006",
        title: "Superseded Draft Flow",
        approval_status: "superseded",
        weighted_importance_score: 2.5,
        priority_band: "low",
      }),
      makeRequirement({
        id: REQ_OTHER_PROJ,
        project_id: PROJ_OTHER,
        code: "REQ-099",
        title: "Other Project Approved Req",
        approval_status: "approved",
        weighted_importance_score: 8.5,
        priority_band: "high",
      }),
    ],
    tasks: [],
  };
}

function createChecklistMockSupabase(
  store: ChecklistStore,
  actingUserId: string,
): AppSupabaseClient {
  let taskSeq = 1;

  const client = {
    from(table: string) {
      const filters: Array<(row: Record<string, unknown>) => boolean> = [];
      const orderings: Array<{ column: string; ascending: boolean }> = [];
      let pendingInsert: Array<Record<string, unknown>> | null = null;
      let pendingUpdate: Record<string, unknown> | null = null;
      let isDelete = false;
      let limitCount: number | null = null;

      const execRead = async (mode: "list" | "single" | "maybeSingle") => {
        if (store.simulateOutage) {
          return {
            data: null,
            error: {
              code: "PGRST001",
              message: "relation public.checklist_tasks failed internal socket check",
            },
          };
        }

        const sourceRows =
          table === "projects"
            ? store.projects
            : table === "requirements"
              ? store.requirements
              : table === "checklist_tasks"
                ? store.tasks
                : [];

        const matched = (sourceRows as unknown as Array<Record<string, unknown>>)
          .filter((r) => r.owner_id === actingUserId && filters.every((f) => f(r)));

        const sorted = [...matched];
        for (let i = orderings.length - 1; i >= 0; i--) {
          const { column, ascending } = orderings[i]!;
          sorted.sort((a, b) => {
            const av = a[column] as number | string | null;
            const bv = b[column] as number | string | null;
            if (av === bv) return 0;
            if (av === null) return 1;
            if (bv === null) return -1;
            const cmp = av < bv ? -1 : 1;
            return ascending ? cmp : -cmp;
          });
        }

        const limited =
          limitCount === null ? sorted : sorted.slice(0, limitCount);

        if (mode === "maybeSingle") {
          return { data: limited[0] ?? null, error: null };
        }
        if (mode === "single") {
          if (limited.length !== 1) {
            return {
              data: null,
              error: { code: "PGRST116", message: "Row not found" },
            };
          }
          return { data: limited[0], error: null };
        }
        return { data: limited, error: null };
      };

      const execWrite = async (mode: "list" | "single" | "maybeSingle") => {
        if (store.simulateOutage) {
          return {
            data: null,
            error: {
              code: "PGRST001",
              message: "relation public.checklist_tasks write error",
            },
          };
        }

        const now = new Date(
          Date.UTC(2026, 11, 8, 12, 0, taskSeq),
        ).toISOString();

        if (pendingInsert) {
          const createdRows: TaskRow[] = [];
          for (const raw of pendingInsert) {
            if (table !== "checklist_tasks") {
              return {
                data: null,
                error: { code: "42501", message: "permission denied for table" },
              };
            }
            const reqRow = store.requirements.find(
              (r) =>
                r.id === raw.requirement_id &&
                r.project_id === raw.project_id &&
                r.owner_id === actingUserId,
            );
            // Mirrors RLS + trg_checklist_tasks_require_approved trigger
            if (!reqRow) {
              return {
                data: null,
                error: {
                  code: "42501",
                  message: "new row violates row-level security policy",
                },
              };
            }
            if (reqRow.approval_status !== "approved") {
              return {
                data: null,
                error: {
                  code: "P0001",
                  message:
                    "Checklist tasks may only reference approved requirements within the same owned project.",
                },
              };
            }
            const row: TaskRow = {
              id: `77777777-7777-4777-8777-${String(taskSeq++).padStart(12, "0")}`,
              project_id: String(raw.project_id),
              requirement_id: String(raw.requirement_id),
              owner_id: actingUserId,
              title: String(raw.title),
              description: String(raw.description ?? ""),
              status: (raw.status as TaskRow["status"]) ?? "todo",
              priority: (raw.priority as TaskRow["priority"]) ?? "medium",
              importance_score: Number(raw.importance_score ?? 5),
              assignee_name: (raw.assignee_name as string | null) ?? null,
              due_date: (raw.due_date as string | null) ?? null,
              creation_mode:
                (raw.creation_mode as TaskRow["creation_mode"]) ?? "manual",
              created_at: now,
              updated_at: now,
            };
            store.tasks.push(row);
            createdRows.push(row);
          }

          if (mode === "single") {
            return { data: createdRows[0] ?? null, error: null };
          }
          return { data: createdRows, error: null };
        }

        if (pendingUpdate) {
          const targets = store.tasks.filter(
            (r) =>
              r.owner_id === actingUserId &&
              filters.every((f) => f(r as unknown as Record<string, unknown>)),
          );
          for (const target of targets) {
            Object.assign(target, pendingUpdate, { updated_at: now });
          }
          if (mode === "single") {
            if (targets.length !== 1) {
              return {
                data: null,
                error: { code: "PGRST116", message: "Row not found" },
              };
            }
            return { data: targets[0], error: null };
          }
          return { data: targets, error: null };
        }

        if (isDelete) {
          const deleted: TaskRow[] = [];
          store.tasks = store.tasks.filter((r) => {
            const match =
              r.owner_id === actingUserId &&
              filters.every((f) => f(r as unknown as Record<string, unknown>));
            if (match) deleted.push(r);
            return !match;
          });
          return { data: deleted, error: null };
        }

        return execRead(mode);
      };

      const builder = {
        select() {
          return builder;
        },
        insert(payload: Record<string, unknown> | Array<Record<string, unknown>>) {
          pendingInsert = Array.isArray(payload) ? payload : [payload];
          return builder;
        },
        update(patch: Record<string, unknown>) {
          pendingUpdate = patch;
          return builder;
        },
        delete() {
          isDelete = true;
          return builder;
        },
        eq(column: string, value: unknown) {
          filters.push((row) => row[column] === value);
          return builder;
        },
        in(column: string, values: unknown[]) {
          const set = new Set(values);
          filters.push((row) => set.has(row[column]));
          return builder;
        },
        order(column: string, options?: { ascending?: boolean }) {
          orderings.push({ column, ascending: options?.ascending ?? true });
          return builder;
        },
        limit(count: number) {
          limitCount = count;
          return builder;
        },
        maybeSingle: () => execWrite("maybeSingle"),
        single: () => execWrite("single"),
        then(
          onFulfilled?: (val: unknown) => unknown,
          onRejected?: (err: unknown) => unknown,
        ) {
          return execWrite("list").then(onFulfilled, onRejected);
        },
      };

      return builder;
    },

    async rpc(fnName: string, args: Record<string, unknown>) {
      if (store.simulateOutage) {
        return {
          data: null,
          error: {
            code: "PGRST001",
            message: "postgres rpc timeout on internal host",
          },
        };
      }

      if (fnName !== "generate_checklist_tasks_from_approved") {
        throw new Error(`Unexpected RPC: ${fnName}`);
      }

      const projectId = String(args.p_project_id);
      const project = store.projects.find(
        (p) => p.id === projectId && p.owner_id === actingUserId,
      );
      if (!project) {
        return {
          data: null,
          error: { code: "P0002", message: "[NOT_FOUND] Project was not found." },
        };
      }
      if (project.status === "archived") {
        return {
          data: null,
          error: {
            code: "P0001",
            message:
              "[CONFLICT] Cannot generate checklist tasks for an archived project.",
          },
        };
      }

      const eligible = store.requirements
        .filter(
          (r) =>
            r.project_id === projectId &&
            r.owner_id === actingUserId &&
            r.approval_status === "approved",
        )
        .sort((a, b) => {
          if (b.weighted_importance_score !== a.weighted_importance_score) {
            return b.weighted_importance_score - a.weighted_importance_score;
          }
          return a.code.localeCompare(b.code);
        });

      if (eligible.length === 0) {
        return {
          data: null,
          error: {
            code: "P0001",
            message:
              "[UNPROCESSABLE_ENTITY] Approve at least one requirement before generating checklist tasks.",
          },
        };
      }

      const createdTaskIds: string[] = [];
      for (const req of eligible) {
        const exists = store.tasks.some(
          (t) =>
            t.project_id === projectId &&
            t.requirement_id === req.id &&
            t.creation_mode === "generated",
        );
        if (exists) continue;

        const now = new Date(
          Date.UTC(2026, 11, 8, 12, 5, taskSeq),
        ).toISOString();
        const id = `88888888-8888-4888-8888-${String(taskSeq++).padStart(12, "0")}`;
        store.tasks.push({
          id,
          project_id: projectId,
          requirement_id: req.id,
          owner_id: actingUserId,
          title: `${req.code}: ${req.title}`.slice(0, 200),
          description: req.description.slice(0, 4000),
          status: "todo",
          priority: req.priority_band,
          importance_score: req.weighted_importance_score,
          assignee_name: null,
          due_date: null,
          creation_mode: "generated",
          created_at: now,
          updated_at: now,
        });
        createdTaskIds.push(id);
      }

      return {
        data: {
          eligibleApprovedCount: eligible.length,
          createdCount: createdTaskIds.length,
          skippedExistingCount: eligible.length - createdTaskIds.length,
          createdTaskIds,
        },
        error: null,
      };
    },
  };

  return client as unknown as AppSupabaseClient;
}

describe("P4.9 checklist validation schemas", () => {
  it("validates ISO calendar due dates strictly and rejects impossible calendar dates", () => {
    expect(isoCalendarDateSchema.safeParse("2024-02-29").success).toBe(true);
    expect(isoCalendarDateSchema.safeParse("2026-12-31").success).toBe(true);

    for (const bad of [
      "2026-02-30",
      "2025-02-29",
      "2026-13-01",
      "2026/12/08",
      "12-08-2026",
      "2026-12-08T10:00:00Z",
    ]) {
      expect(isoCalendarDateSchema.safeParse(bad).success, bad).toBe(false);
    }
  });

  it("enforces strict schemas, forbids requirement reassignment on update, and rejects unknown fields", () => {
    expect(
      createChecklistTaskInputSchema.safeParse({
        projectId: PROJ_A,
        requirementId: REQ_APPROVED_1,
        title: "  Implement dual-approval API guard  ",
        assigneeName: "  Alice  ",
        dueDate: "2026-12-20",
      }).success,
    ).toBe(true);

    expect(
      createChecklistTaskInputSchema.safeParse({
        projectId: PROJ_A,
        requirementId: REQ_APPROVED_1,
        title: "   ",
      }).success,
    ).toBe(false);

    expect(
      createChecklistTaskInputSchema.safeParse({
        projectId: PROJ_A,
        requirementId: REQ_APPROVED_1,
        title: "Valid",
        creationMode: "generated",
      }).success,
    ).toBe(false);

    expect(
      checklistPostActionSchema.parse({
        projectId: PROJ_A,
        action: "generate_from_approved",
      }),
    ).toEqual({
      projectId: PROJ_A,
      action: "generate_from_approved",
    });

    expect(
      generateChecklistTasksInputSchema.safeParse({
        projectId: PROJ_A,
        extra: true,
      }).success,
    ).toBe(false);

    expect(
      updateChecklistTaskInputSchema.safeParse({
        taskId: REQ_APPROVED_1,
        requirementId: REQ_APPROVED_2,
        status: "done",
      }).success,
    ).toBe(false);

    expect(
      updateChecklistTaskInputSchema.safeParse({
        taskId: REQ_APPROVED_1,
      }).success,
    ).toBe(false);

    expect(
      updateChecklistTaskInputSchema.safeParse({
        taskId: REQ_APPROVED_1,
        importanceScore: 10.5,
      }).success,
    ).toBe(false);

    expect(
      deleteChecklistTaskInputSchema.safeParse({
        taskId: REQ_APPROVED_1,
      }).success,
    ).toBe(true);
  });
});

describe("P4.9 SupabaseChecklistService deterministic generation, CRUD & lifecycle", () => {
  it("throws 422 UnprocessableAppError when generating tasks with zero approved requirements", async () => {
    const store = createChecklistStore([
      makeRequirement({
        id: REQ_PENDING,
        code: "REQ-003",
        title: "Pending Req",
        approval_status: "pending",
      }),
      makeRequirement({
        id: REQ_REJECTED,
        code: "REQ-005",
        title: "Rejected Req",
        approval_status: "rejected",
      }),
    ]);
    const service = new SupabaseChecklistService();
    const ctx = {
      userId: USER_A,
      supabase: createChecklistMockSupabase(store, USER_A),
    };

    await expect(service.generateFromApproved(ctx, PROJ_A)).rejects.toThrow(
      UnprocessableAppError,
    );
    expect(store.tasks).toHaveLength(0);
  });

  it("generates one traceable task per approved requirement only, skips duplicates on retry even after edits, and generates newly approved requirements cleanly", async () => {
    const store = createChecklistStore();
    const service = new SupabaseChecklistService();
    const ctx = {
      userId: USER_A,
      supabase: createChecklistMockSupabase(store, USER_A),
    };

    const firstGen = await service.generateFromApproved(ctx, PROJ_A);
    expect(firstGen.eligibleApprovedCount).toBe(2);
    expect(firstGen.createdCount).toBe(2);
    expect(firstGen.skippedExistingCount).toBe(0);
    expect(firstGen.tasks).toHaveLength(2);
    expect(
      firstGen.tasks.every(
        (t) =>
          t.creationMode === "generated" &&
          [REQ_APPROVED_1, REQ_APPROVED_2].includes(t.requirementId),
      ),
    ).toBe(true);

    // Edit generated task title/status/assignee/dueDate and verify retry does not duplicate or overwrite edits
    const target = firstGen.tasks[0]!;
    const edited = await service.updateTask(ctx, {
      taskId: target.id,
      title: "Developer Edited Dual-Approval Gate",
      status: "done",
      assigneeName: "Sujith",
      dueDate: "2026-12-22",
      priority: "critical",
    });
    expect(edited.title).toBe("Developer Edited Dual-Approval Gate");
    expect(edited.status).toBe("done");
    expect(edited.assigneeName).toBe("Sujith");
    expect(edited.dueDate).toBe("2026-12-22");

    // Retrying generation skips both existing tasks and keeps edited title/status intact
    const secondGen = await service.generateFromApproved(ctx, PROJ_A);
    expect(secondGen.eligibleApprovedCount).toBe(2);
    expect(secondGen.createdCount).toBe(0);
    expect(secondGen.skippedExistingCount).toBe(2);
    expect(secondGen.tasks).toHaveLength(2);
    const preserved = secondGen.tasks.find((t) => t.id === target.id)!;
    expect(preserved.title).toBe("Developer Edited Dual-Approval Gate");
    expect(preserved.status).toBe("done");

    // Completing/editing task must not mutate requirement status or copy
    const req1 = store.requirements.find((r) => r.id === REQ_APPROVED_1)!;
    expect(req1.approval_status).toBe("approved");
    expect(req1.title).toBe("Manifest Dual Approval Gate");

    // Approving a third requirement allows incremental generation without touching existing generated tasks
    const reqPending = store.requirements.find((r) => r.id === REQ_PENDING)!;
    reqPending.approval_status = "approved";

    const thirdGen = await service.generateFromApproved(ctx, PROJ_A);
    expect(thirdGen.eligibleApprovedCount).toBe(3);
    expect(thirdGen.createdCount).toBe(1);
    expect(thirdGen.skippedExistingCount).toBe(2);
    expect(thirdGen.tasks).toHaveLength(3);
  });

  it("supports developer-created manual tasks alongside generated tasks and rejects non-approved or cross-project requirements", async () => {
    const store = createChecklistStore();
    const service = new SupabaseChecklistService();
    const ctx = {
      userId: USER_A,
      supabase: createChecklistMockSupabase(store, USER_A),
    };

    await service.generateFromApproved(ctx, PROJ_A);

    const manual = await service.createTask(ctx, {
      projectId: PROJ_A,
      requirementId: REQ_APPROVED_1,
      title: "Add end-to-end test for manifest dual approval",
      description: "Verify dual approval rule above threshold.",
      assigneeName: "QA Lead",
      dueDate: "2026-12-28",
    });

    expect(manual.creationMode).toBe("manual");
    expect(manual.requirementId).toBe(REQ_APPROVED_1);
    expect(manual.requirementCode).toBe("REQ-001");
    expect(manual.importanceScore).toBe(9.2);
    expect(manual.priority).toBe("critical");

    for (const ineligibleId of [
      REQ_PENDING,
      REQ_NEEDS_REV,
      REQ_REJECTED,
      REQ_SUPERSEDED,
    ]) {
      await expect(
        service.createTask(ctx, {
          projectId: PROJ_A,
          requirementId: ineligibleId,
          title: "Should fail",
          description: "",
        }),
      ).rejects.toThrow(DomainInvariantError);
    }

    await expect(
      service.createTask(ctx, {
        projectId: PROJ_A,
        requirementId: REQ_OTHER_PROJ,
        title: "Cross-project link should fail",
        description: "",
      }),
    ).rejects.toThrow(NotFoundAppError);

    const helperRejected = store.requirements.find(
      (r) => r.id === REQ_REJECTED,
    )!;
    expect(() =>
      assertChecklistRequirementEligible({
        id: helperRejected.id,
        approvalStatus: helperRejected.approval_status,
      }),
    ).toThrow(DomainInvariantError);
  });

  it("preserves existing tasks cleanly when originating requirement is later edited or rejected and allows updating/deleting them", async () => {
    const store = createChecklistStore();
    const service = new SupabaseChecklistService();
    const ctx = {
      userId: USER_A,
      supabase: createChecklistMockSupabase(store, USER_A),
    };

    const gen = await service.generateFromApproved(ctx, PROJ_A);
    const linkedTask = gen.tasks.find(
      (t) => t.requirementId === REQ_APPROVED_1,
    )!;

    // Originating requirement undergoes material edit (reset to pending) or gets rejected
    const req = store.requirements.find((r) => r.id === REQ_APPROVED_1)!;
    req.approval_status = "pending";

    const listed = await service.listByProject(ctx, PROJ_A);
    const flagged = listed.find((t) => t.id === linkedTask.id)!;
    expect(flagged).toBeDefined();
    expect(flagged.requirementApprovalStatus).toBe("pending");
    expect(flagged.requirementCode).toBe("REQ-001");

    // Existing task can still progress or be cleared/deleted without failing trigger
    const updated = await service.updateTask(ctx, {
      taskId: linkedTask.id,
      status: "blocked",
      assigneeName: null,
      dueDate: null,
    });
    expect(updated.status).toBe("blocked");
    expect(updated.assigneeName).toBeNull();
    expect(updated.dueDate).toBeNull();

    const deleted = await service.deleteTask(ctx, linkedTask.id);
    expect(deleted).toEqual({
      deletedTaskId: linkedTask.id,
      projectId: PROJ_A,
    });
    const afterDelete = await service.listByProject(ctx, PROJ_A);
    expect(afterDelete.some((t) => t.id === linkedTask.id)).toBe(false);
  });

  it("enforces cross-user 404 isolation, archived 409 conflict, invalid updates 400, and sanitized 503 outage", async () => {
    const store = createChecklistStore();
    const service = new SupabaseChecklistService();
    const ownerCtx = {
      userId: USER_A,
      supabase: createChecklistMockSupabase(store, USER_A),
    };
    const otherCtx = {
      userId: USER_B,
      supabase: createChecklistMockSupabase(store, USER_B),
    };

    const task = await service.createTask(ownerCtx, {
      projectId: PROJ_A,
      requirementId: REQ_APPROVED_1,
      title: "Owner task",
      description: "",
    });

    await expect(service.listByProject(otherCtx, PROJ_A)).rejects.toThrow(
      NotFoundAppError,
    );
    await expect(
      service.generateFromApproved(otherCtx, PROJ_A),
    ).rejects.toThrow(NotFoundAppError);
    await expect(
      service.createTask(otherCtx, {
        projectId: PROJ_A,
        requirementId: REQ_APPROVED_1,
        title: "Cross-tenant hijack",
        description: "",
      }),
    ).rejects.toThrow(NotFoundAppError);
    await expect(
      service.updateTask(otherCtx, { taskId: task.id, status: "done" }),
    ).rejects.toThrow(NotFoundAppError);
    await expect(service.deleteTask(otherCtx, task.id)).rejects.toThrow(
      NotFoundAppError,
    );

    await expect(
      service.updateTask(ownerCtx, { taskId: task.id }),
    ).rejects.toThrow(ZodError);

    // Archive project -> 409 CONFLICT for all mutations
    store.projects[0]!.status = "archived";
    await expect(
      service.createTask(ownerCtx, {
        projectId: PROJ_A,
        requirementId: REQ_APPROVED_1,
        title: "Archived create",
        description: "",
      }),
    ).rejects.toThrow(ConflictAppError);
    await expect(
      service.generateFromApproved(ownerCtx, PROJ_A),
    ).rejects.toThrow(ConflictAppError);
    await expect(
      service.updateTask(ownerCtx, { taskId: task.id, status: "done" }),
    ).rejects.toThrow(ConflictAppError);
    await expect(service.deleteTask(ownerCtx, task.id)).rejects.toThrow(
      ConflictAppError,
    );

    // DB outage -> sanitized 503 ServiceUnavailableAppError
    const consoleSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      store.simulateOutage = true;
      let err: unknown;
      try {
        await service.listByProject(ownerCtx, PROJ_A);
      } catch (caught) {
        err = caught;
      }
      expect(err).toBeInstanceOf(ServiceUnavailableAppError);
      expect((err as Error).message).not.toContain("public.checklist_tasks");
      expect((err as Error).message).not.toContain("socket");
    } finally {
      consoleSpy.mockRestore();
    }
  });

  it("contains zero admin/service_role clients and zero AI/Gemini calls in checklist service and route", () => {
    const repoRoot = process.cwd();
    for (const rel of [
      "src/services/checklist.service.ts",
      "src/app/api/tasks/route.ts",
    ]) {
      const src = fs.readFileSync(path.join(repoRoot, rel), "utf8");
      expect(src).not.toMatch(/createSupabaseAdminClient/);
      expect(src).not.toMatch(/service_role/i);
      expect(src).not.toMatch(/analyzeRequirements|@google\/genai|gemini/i);
    }
  });
});

describe("P4.9 checklist UI helpers and ChecklistTask SSR rendering", () => {
  it("computes progress summary, filters, immutable upserts/removals, calendar dates, and edit validation", () => {
    const reqs: Requirement[] = [
      {
        id: REQ_APPROVED_1,
        projectId: PROJ_A,
        code: "REQ-001",
        title: "Dual approval",
        description: "",
        category: "functional",
        classification: "confirmed",
        approvalStatus: "approved",
        importance: {
          factors: {
            scopeImpact: 8,
            timeCostImpact: 8,
            dependencyImpact: 8,
            urgency: 8,
          },
          weightedScore: 8,
          priorityBand: "high",
          rationale: null,
        },
        evidence: [],
        clarificationIds: [],
        reviewerNotes: null,
        approvedBy: USER_A,
        approvedAt: "2026-12-08T10:00:00.000Z",
        createdAt: "2026-12-08T10:00:00.000Z",
        updatedAt: "2026-12-08T10:00:00.000Z",
      },
      {
        id: REQ_PENDING,
        projectId: PROJ_A,
        code: "REQ-002",
        title: "Pending rule",
        description: "",
        category: "functional",
        classification: "unclear",
        approvalStatus: "pending",
        importance: {
          factors: {
            scopeImpact: 5,
            timeCostImpact: 5,
            dependencyImpact: 5,
            urgency: 5,
          },
          weightedScore: 5,
          priorityBand: "medium",
          rationale: null,
        },
        evidence: [],
        clarificationIds: [],
        reviewerNotes: null,
        approvedBy: null,
        approvedAt: null,
        createdAt: "2026-12-08T10:00:00.000Z",
        updatedAt: "2026-12-08T10:00:00.000Z",
      },
    ];

    expect(resolveEligibleTaskRequirements(reqs).map((r) => r.id)).toEqual([
      REQ_APPROVED_1,
    ]);

    const taskDone = {
      id: "t-1",
      projectId: PROJ_A,
      requirementId: REQ_APPROVED_1,
      title: "Task 1",
      description: "Desc 1",
      status: "done" as const,
      priority: "high" as const,
      importanceScore: 8,
      assigneeName: "Alice",
      dueDate: "2026-12-20",
      creationMode: "generated" as const,
      requirementCode: "REQ-001",
      requirementTitle: "Dual approval",
      requirementApprovalStatus: "approved" as const,
      createdAt: "2026-12-08T10:00:00.000Z",
      updatedAt: "2026-12-08T10:00:00.000Z",
    };
    const taskBlocked = {
      ...taskDone,
      id: "t-2",
      requirementId: REQ_PENDING,
      title: "Task 2",
      status: "blocked" as const,
      creationMode: "manual" as const,
      requirementCode: "REQ-002",
      requirementApprovalStatus: "pending" as const,
    };

    const reqMap = new Map(
      reqs.map((r) => [r.id, { approvalStatus: r.approvalStatus }]),
    );
    const summary = buildChecklistSummary([taskDone, taskBlocked], reqMap);
    expect(summary).toEqual({
      total: 2,
      todoCount: 0,
      inProgressCount: 0,
      blockedCount: 1,
      doneCount: 1,
      completionPercent: 50,
      generatedCount: 1,
      manualCount: 1,
      staleOriginCount: 1,
    });

    expect(filterChecklistTasks([taskDone, taskBlocked], "all")).toHaveLength(2);
    expect(
      filterChecklistTasks([taskDone, taskBlocked], "blocked").map((t) => t.id),
    ).toEqual(["t-2"]);
    expect(
      upsertChecklistTask([taskDone], taskBlocked).map((t) => t.id),
    ).toEqual(["t-2", "t-1"]);
    expect(
      upsertChecklistTask([taskDone, taskBlocked], {
        ...taskDone,
        status: "todo",
      })[0]?.status,
    ).toBe("todo");
    expect(
      removeChecklistTask([taskDone, taskBlocked], "t-1").map((t) => t.id),
    ).toEqual(["t-2"]);

    expect(isValidIsoCalendarDateString("2024-02-29")).toBe(true);
    expect(isValidIsoCalendarDateString("2026-02-30")).toBe(false);

    expect(getOriginatingRequirementWarning("approved")).toBeNull();
    expect(getOriginatingRequirementWarning("rejected")).toContain("rejected");
    expect(getOriginatingRequirementWarning("pending")).toContain("pending");
    expect(getOriginatingRequirementWarning("superseded")).toContain(
      "superseded",
    );

    const invalidDraft = validateChecklistTaskEditDraft({
      title: "Valid title",
      description: "",
      priority: "high",
      assigneeName: "",
      dueDate: "2026-02-30",
      current: taskDone,
    });
    expect(invalidDraft.ok).toBe(false);

    const unchangedDraft = validateChecklistTaskEditDraft({
      title: " Task 1 ",
      description: "Desc 1",
      priority: "high",
      assigneeName: "Alice",
      dueDate: "2026-12-20",
      current: taskDone,
    });
    expect(unchangedDraft).toMatchObject({ ok: true, hasChanges: false });
  });

  it("renders generated vs manual provenance badges and non-approved warning state in ChecklistTask SSR", () => {
    const generatedHtml = renderToStaticMarkup(
      React.createElement(ChecklistTask, {
        task: {
          id: "t-gen",
          projectId: PROJ_A,
          requirementId: REQ_APPROVED_1,
          title: "REQ-001: Implement gate",
          description: "Implement dual approval threshold check.",
          status: "in_progress",
          priority: "critical",
          importanceScore: 9.2,
          assigneeName: "Sujith",
          dueDate: "2026-12-24",
          creationMode: "generated",
          requirementCode: "REQ-001",
          requirementTitle: "Manifest Dual Approval Gate",
          requirementApprovalStatus: "approved",
          createdAt: "2026-12-08T10:00:00.000Z",
          updatedAt: "2026-12-08T10:00:00.000Z",
        },
        originatingRequirement: {
          code: "REQ-001",
          title: "Manifest Dual Approval Gate",
          approvalStatus: "approved",
        },
        onStatusChange: () => {},
        onEditTask: () => {},
        onDeleteTask: () => {},
      }),
    );

    expect(generatedHtml).toContain("Generated");
    expect(generatedHtml).toContain("Derived from:");
    expect(generatedHtml).toContain("REQ-001");
    expect(generatedHtml).toContain("Manifest Dual Approval Gate");
    expect(generatedHtml).toContain("Sujith");
    expect(generatedHtml).toContain("2026-12-24");

    const manualStaleHtml = renderToStaticMarkup(
      React.createElement(ChecklistTask, {
        task: {
          id: "t-man",
          projectId: PROJ_A,
          requirementId: REQ_REJECTED,
          title: "Legacy SOAP adapter cleanup",
          description: "Developer follow-up task",
          status: "todo",
          priority: "medium",
          importanceScore: 3.1,
          assigneeName: null,
          dueDate: null,
          creationMode: "manual",
          requirementCode: "REQ-005",
          requirementTitle: "Legacy SOAP Sync",
          requirementApprovalStatus: "rejected",
          createdAt: "2026-12-08T10:00:00.000Z",
          updatedAt: "2026-12-08T10:00:00.000Z",
        },
        originatingRequirement: {
          code: "REQ-005",
          title: "Legacy SOAP Sync",
          approvalStatus: "rejected",
        },
        actionsDisabled: true,
        onStatusChange: () => {},
        onEditTask: () => {},
        onDeleteTask: () => {},
      }),
    );

    expect(manualStaleHtml).toContain("Developer-Created");
    expect(manualStaleHtml).toContain("Linked requirement:");
    expect(manualStaleHtml).toContain("Originating requirement was rejected");
    expect(manualStaleHtml).toContain("disabled");
  });
});
