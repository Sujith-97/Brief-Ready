import { describe, expect, it, vi } from "vitest";
import {
  AppError,
  ConflictError,
  NotFoundError,
  UnprocessableEntityError,
} from "@/backend/errors";
import { SupabaseMissingInfoRepository } from "@/backend/repositories/missing-info.repo";
import {
  buildPaginatedResult,
  buildPaginationMeta,
  DEFAULT_LIMIT,
  DEFAULT_PAGE,
  MAX_LIMIT,
  normalizePagination,
  requireExactCount,
} from "@/backend/repositories/pagination";
import { SupabaseProjectRepository } from "@/backend/repositories/project.repo";
import { SupabaseRequirementRepository } from "@/backend/repositories/requirement.repo";
import type { ServerDatabaseClient } from "@/backend/repositories/types";
import {
  asTestAdminClient,
  asTestUserScopedClient,
} from "../mocks/supabase-client";

interface QueryLogEntry {
  table: string;
  action: "select" | "insert" | "update" | "delete" | "rpc";
  rpcFn?: string;
  payload?: unknown;
  eqFilters: Array<[string, unknown]>;
  inFilters: Array<[string, unknown[]]>;
  orders: Array<{ column: string; ascending: boolean }>;
  range?: [number, number];
  cardinality: "many" | "single" | "maybeSingle";
}

interface MockStepResult {
  data?: unknown;
  count?: number | null;
  error?: unknown;
}

function createMockSupabase(
  handler: (entry: QueryLogEntry) => MockStepResult | Promise<MockStepResult>,
) {
  const logs: QueryLogEntry[] = [];

  const from = (table: string) => {
    const entry: QueryLogEntry = {
      table,
      action: "select",
      eqFilters: [],
      inFilters: [],
      orders: [],
      cardinality: "many",
    };

    const execute = async (): Promise<MockStepResult> => {
      logs.push(entry);
      return handler(entry);
    };

    const builder = {
      select() {
        return builder;
      },
      insert(payload: unknown) {
        entry.action = "insert";
        entry.payload = payload;
        return builder;
      },
      update(payload: unknown) {
        entry.action = "update";
        entry.payload = payload;
        return builder;
      },
      delete() {
        entry.action = "delete";
        return builder;
      },
      eq(column: string, value: unknown) {
        entry.eqFilters.push([column, value]);
        return builder;
      },
      in(column: string, values: unknown[]) {
        entry.inFilters.push([column, values]);
        return builder;
      },
      order(column: string, opts?: { ascending?: boolean }) {
        entry.orders.push({ column, ascending: opts?.ascending ?? true });
        return builder;
      },
      range(fromIdx: number, toIdx: number) {
        entry.range = [fromIdx, toIdx];
        return builder;
      },
      single() {
        entry.cardinality = "single";
        return execute();
      },
      maybeSingle() {
        entry.cardinality = "maybeSingle";
        return execute();
      },
      then<TResult1 = MockStepResult, TResult2 = never>(
        onfulfilled?:
          | ((value: MockStepResult) => TResult1 | PromiseLike<TResult1>)
          | null,
        onrejected?:
          | ((reason: unknown) => TResult2 | PromiseLike<TResult2>)
          | null,
      ) {
        return execute().then(onfulfilled, onrejected);
      },
    };

    return builder;
  };

  const rpc = (fn: string, payload: Record<string, unknown>) => {
    const entry: QueryLogEntry = {
      table: `rpc:${fn}`,
      action: "rpc",
      rpcFn: fn,
      payload,
      eqFilters: [],
      inFilters: [],
      orders: [],
      cardinality: "many",
    };

    const execute = async (): Promise<MockStepResult> => {
      logs.push(entry);
      return handler(entry);
    };

    const rpcBuilder = {
      select() {
        return rpcBuilder;
      },
      maybeSingle() {
        entry.cardinality = "maybeSingle";
        return execute();
      },
      then<TResult1 = MockStepResult, TResult2 = never>(
        onfulfilled?:
          | ((value: MockStepResult) => TResult1 | PromiseLike<TResult1>)
          | null,
        onrejected?:
          | ((reason: unknown) => TResult2 | PromiseLike<TResult2>)
          | null,
      ) {
        return execute().then(onfulfilled, onrejected);
      },
    };

    return rpcBuilder;
  };

  return {
    client: asTestUserScopedClient({ from, rpc }),
    logs,
  };
}

const USER_ID = "user-owner-1";
const PROJECT_ID = "11111111-1111-4111-8111-111111111111";
const REQ_ID_1 = "22222222-2222-4222-8222-222222222222";
const REQ_ID_2 = "33333333-3333-4333-8333-333333333333";
const MISSING_ID_1 = "44444444-4444-4444-8444-444444444444";
const QUESTION_LATEST = "55555555-5555-4555-8555-555555555555";
const QUESTION_OLDER = "66666666-6666-4666-8666-666666666666";

describe("Version 0.2 Step 2 — core repositories & pagination", () => {
  describe("pagination helpers", () => {
    it("normalizes invalid, negative, floating, and oversized inputs cleanly", () => {
      expect(normalizePagination()).toEqual({
        page: DEFAULT_PAGE,
        limit: DEFAULT_LIMIT,
        from: 0,
        to: DEFAULT_LIMIT - 1,
      });

      expect(normalizePagination({ page: 0, limit: 500 })).toEqual({
        page: 1,
        limit: MAX_LIMIT,
        from: 0,
        to: MAX_LIMIT - 1,
      });

      expect(normalizePagination({ page: 3.9, limit: 10.7 })).toEqual({
        page: 3,
        limit: 10,
        from: 20,
        to: 29,
      });

      expect(normalizePagination({ page: Number.NaN, limit: -5 })).toEqual({
        page: 1,
        limit: 1,
        from: 0,
        to: 0,
      });
    });

    it("computes pagination metadata including zero total and hasMore", () => {
      expect(buildPaginationMeta(1, 20, 0)).toEqual({
        page: 1,
        limit: 20,
        total: 0,
        totalPages: 0,
        hasMore: false,
      });

      expect(buildPaginatedResult(["a", "b"], 2, 2, 5)).toEqual({
        items: ["a", "b"],
        pagination: {
          page: 2,
          limit: 2,
          total: 5,
          totalPages: 3,
          hasMore: true,
        },
      });
    });

    it("normalizes invalid page, limit, and total inputs inside buildPaginationMeta", () => {
      expect(buildPaginationMeta(0, -5, -10)).toEqual({
        page: 1,
        limit: 1,
        total: 0,
        totalPages: 0,
        hasMore: false,
      });

      expect(buildPaginationMeta(Number.NaN, Number.POSITIVE_INFINITY, Number.NaN)).toEqual({
        page: DEFAULT_PAGE,
        limit: DEFAULT_LIMIT,
        total: 0,
        totalPages: 0,
        hasMore: false,
      });

      expect(buildPaginationMeta(2.8, 0, 10.9)).toEqual({
        page: 2,
        limit: 1,
        total: 10,
        totalPages: 10,
        hasMore: true,
      });

      expect(buildPaginationMeta(2, 500, 150)).toEqual({
        page: 2,
        limit: MAX_LIMIT,
        total: 150,
        totalPages: 2,
        hasMore: false,
      });
    });

    it("requireExactCount validates exact counts and rejects missing or invalid counts", () => {
      expect(requireExactCount(0, "projects")).toBe(0);
      expect(requireExactCount(42.9, "projects")).toBe(42);

      for (const badCount of [null, undefined, -1, Number.NaN, Number.POSITIVE_INFINITY]) {
        expect(() => requireExactCount(badCount, "missing_information")).toThrow(AppError);
      }
    });
  });

  describe("SupabaseProjectRepository", () => {
    const repo = new SupabaseProjectRepository();

    it("rejects admin clients before any project query executes", async () => {
      const querySpy = vi.fn();
      const adminClient = asTestAdminClient({ from: querySpy });

      await expect(
        repo.list({
          userId: USER_ID,
          client: adminClient as unknown as ServerDatabaseClient,
        }),
      ).rejects.toThrow(
        "Service-role admin clients cannot be used for user-scoped repository operations.",
      );
      expect(querySpy).not.toHaveBeenCalled();
    });

    it("lists projects scoped to owner_id with filters, range, and normalized readinessScore", async () => {
      const { client, logs } = createMockSupabase(() => ({
        data: [
          {
            id: PROJECT_ID,
            owner_id: USER_ID,
            name: "Acme Portal",
            client_name: "Acme",
            summary: "Scope",
            raw_input_text: "Notes",
            status: "in_review",
            readiness_score: "82.50",
            created_at: "2026-12-06T00:00:00Z",
            updated_at: "2026-12-06T01:00:00Z",
          },
        ],
        count: 1,
        error: null,
      }));

      const result = await repo.list(
        { userId: USER_ID, client },
        { status: "in_review" },
        { page: 2, limit: 5 },
      );

      expect(result.items).toHaveLength(1);
      expect(result.items[0]?.readinessScore).toBe(82.5);
      expect(result.pagination).toEqual({
        page: 2,
        limit: 5,
        total: 1,
        totalPages: 1,
        hasMore: false,
      });
      expect(logs[0]?.eqFilters).toContainEqual(["owner_id", USER_ID]);
      expect(logs[0]?.eqFilters).toContainEqual(["status", "in_review"]);
      expect(logs[0]?.range).toEqual([5, 9]);
    });

    it("returns null when getById is filtered out by RLS or absent and asserts owner_id filter", async () => {
      const { client, logs } = createMockSupabase(() => ({ data: null, error: null }));
      const project = await repo.getById({ userId: USER_ID, client }, PROJECT_ID);
      expect(project).toBeNull();
      expect(logs[0]?.eqFilters).toContainEqual(["id", PROJECT_ID]);
      expect(logs[0]?.eqFilters).toContainEqual(["owner_id", USER_ID]);
    });

    it("creates a project with owner_id derived from ctx.userId", async () => {
      const { client, logs } = createMockSupabase(() => ({
        data: {
          id: PROJECT_ID,
          owner_id: USER_ID,
          name: "New Project",
          client_name: null,
          summary: "",
          raw_input_text: "Client instructions",
          status: "draft",
          readiness_score: null,
          created_at: "2026-12-06T00:00:00Z",
          updated_at: "2026-12-06T00:00:00Z",
        },
        error: null,
      }));

      const created = await repo.create(
        { userId: USER_ID, client },
        {
          name: "New Project",
          clientName: null,
          summary: "",
          rawInputText: "Client instructions",
        },
      );

      expect(created.ownerId).toBe(USER_ID);
      expect(created.status).toBe("draft");
      expect(logs[0]?.payload).toMatchObject({
        owner_id: USER_ID,
        status: "draft",
      });
    });

    it("throws NotFoundError when update or delete affects zero rows, and maps 23503 delete to ConflictError", async () => {
      const { client: emptyClient, logs: emptyLogs } = createMockSupabase(() => ({
        data: null,
        error: null,
      }));

      await expect(
        repo.update(
          { userId: USER_ID, client: emptyClient },
          PROJECT_ID,
          { name: "Updated" },
        ),
      ).rejects.toBeInstanceOf(NotFoundError);

      await expect(
        repo.delete({ userId: USER_ID, client: emptyClient }, PROJECT_ID),
      ).rejects.toBeInstanceOf(NotFoundError);

      expect(emptyLogs[0]?.eqFilters).toContainEqual(["id", PROJECT_ID]);
      expect(emptyLogs[0]?.eqFilters).toContainEqual(["owner_id", USER_ID]);
      expect(emptyLogs[1]?.eqFilters).toContainEqual(["id", PROJECT_ID]);
      expect(emptyLogs[1]?.eqFilters).toContainEqual(["owner_id", USER_ID]);

      const { client: fkClient } = createMockSupabase(() => ({
        data: null,
        error: { code: "23503", message: "violates foreign key constraint" },
      }));

      await expect(
        repo.delete({ userId: USER_ID, client: fkClient }, PROJECT_ID),
      ).rejects.toBeInstanceOf(ConflictError);
    });

    it("updates project fields scoped to owner_id and handles empty update payloads via getById", async () => {
      const { client: updateClient, logs: updateLogs } = createMockSupabase(() => ({
        data: {
          id: PROJECT_ID,
          owner_id: USER_ID,
          name: "Renamed Portal",
          client_name: "Acme",
          summary: "Updated summary",
          raw_input_text: "Notes",
          status: "ready",
          readiness_score: "91.25",
          created_at: "2026-12-06T00:00:00Z",
          updated_at: "2026-12-06T02:00:00Z",
        },
        error: null,
      }));

      const updated = await repo.update(
        { userId: USER_ID, client: updateClient },
        PROJECT_ID,
        { name: "Renamed Portal", status: "ready", readinessScore: 91.25 },
      );

      expect(updated.name).toBe("Renamed Portal");
      expect(updated.readinessScore).toBe(91.25);
      expect(updateLogs[0]?.action).toBe("update");
      expect(updateLogs[0]?.eqFilters).toContainEqual(["id", PROJECT_ID]);
      expect(updateLogs[0]?.eqFilters).toContainEqual(["owner_id", USER_ID]);

      const { client: emptyPatchClient, logs: emptyPatchLogs } = createMockSupabase(() => ({
        data: null,
        error: null,
      }));

      await expect(
        repo.update({ userId: USER_ID, client: emptyPatchClient }, PROJECT_ID, {}),
      ).rejects.toBeInstanceOf(NotFoundError);
      expect(emptyPatchLogs).toHaveLength(1);
      expect(emptyPatchLogs[0]?.action).toBe("select");
      expect(emptyPatchLogs[0]?.eqFilters).toContainEqual(["owner_id", USER_ID]);
    });

    it("lists projects with projectId filter and empty result metadata", async () => {
      const { client, logs } = createMockSupabase(() => ({
        data: [],
        count: 0,
        error: null,
      }));

      const result = await repo.list(
        { userId: USER_ID, client },
        { projectId: PROJECT_ID },
      );

      expect(result.items).toEqual([]);
      expect(result.pagination).toEqual({
        page: 1,
        limit: 20,
        total: 0,
        totalPages: 0,
        hasMore: false,
      });
      expect(logs[0]?.eqFilters).toContainEqual(["owner_id", USER_ID]);
      expect(logs[0]?.eqFilters).toContainEqual(["id", PROJECT_ID]);
    });
  });

  describe("SupabaseRequirementRepository", () => {
    const repo = new SupabaseRequirementRepository();

    it("batch-loads evidence and clarificationIds without N+1 queries and normalizes numbers", async () => {
      const { client, logs } = createMockSupabase((entry) => {
        if (entry.table === "requirements") {
          return {
            data: [
              {
                id: REQ_ID_1,
                project_id: PROJECT_ID,
                owner_id: USER_ID,
                code: "REQ-001",
                title: "Role-based auth",
                description: "Support Admin and Viewer",
                category: "functional",
                classification: "confirmed",
                approval_status: "pending",
                scope_impact: "8.00",
                time_cost_impact: "6.00",
                dependency_impact: "9.00",
                urgency: "8.00",
                weighted_importance_score: "7.75",
                importance_rationale: "Core access control",
                reviewer_notes: null,
                approved_by: null,
                approved_at: null,
                created_at: "2026-12-06T00:00:00Z",
                updated_at: "2026-12-06T00:00:00Z",
              },
              {
                id: REQ_ID_2,
                project_id: PROJECT_ID,
                owner_id: USER_ID,
                code: "REQ-002",
                title: "Billing export",
                description: "Export CSV",
                category: "functional",
                classification: "unclear",
                approval_status: "approved",
                scope_impact: "5.00",
                time_cost_impact: "4.00",
                dependency_impact: "3.00",
                urgency: "5.00",
                weighted_importance_score: "4.25",
                importance_rationale: null,
                reviewer_notes: "Approved",
                approved_by: USER_ID,
                approved_at: "2026-12-06T01:00:00Z",
                created_at: "2026-12-06T00:00:00Z",
                updated_at: "2026-12-06T01:00:00Z",
              },
            ],
            count: 2,
            error: null,
          };
        }
        if (entry.table === "requirement_evidence") {
          return {
            data: [
              {
                id: "ev-1",
                requirement_id: REQ_ID_1,
                project_id: PROJECT_ID,
                owner_id: USER_ID,
                source_type: "transcript",
                source_label: "Call",
                excerpt: "Need Admin and Viewer",
                location_hint: "Line 4",
                confidence_note: null,
                created_at: "2026-12-06T00:00:00Z",
              },
            ],
            error: null,
          };
        }
        return {
          data: [{ id: QUESTION_LATEST, requirement_id: REQ_ID_2 }],
          error: null,
        };
      });

      const page = await repo.listByProject({ userId: USER_ID, client }, PROJECT_ID);

      // 1 query for requirements + 1 batched evidence + 1 batched clarifications = 3 total
      expect(logs).toHaveLength(3);
      for (const entry of logs) {
        expect(entry.eqFilters).toContainEqual(["project_id", PROJECT_ID]);
        expect(entry.eqFilters).toContainEqual(["owner_id", USER_ID]);
      }
      expect(logs[1]?.inFilters).toContainEqual([
        "requirement_id",
        [REQ_ID_1, REQ_ID_2],
      ]);
      expect(page.items[0]?.importance.weightedScore).toBe(7.75);
      expect(page.items[0]?.importance.priorityBand).toBe("high");
      expect(page.items[0]?.evidence).toHaveLength(1);
      expect(page.items[1]?.clarificationIds).toEqual([QUESTION_LATEST]);
    });

    it("short-circuits evidence and clarification queries when listByProject returns empty rows", async () => {
      const { client, logs } = createMockSupabase(() => ({
        data: [],
        count: 0,
        error: null,
      }));

      const page = await repo.listByProject(
        { userId: USER_ID, client },
        PROJECT_ID,
        { approvalStatus: "approved", classification: "confirmed" },
      );

      expect(page.items).toEqual([]);
      expect(page.pagination.total).toBe(0);
      expect(logs).toHaveLength(1);
      expect(logs[0]?.eqFilters).toContainEqual(["project_id", PROJECT_ID]);
      expect(logs[0]?.eqFilters).toContainEqual(["owner_id", USER_ID]);
      expect(logs[0]?.eqFilters).toContainEqual(["approval_status", "approved"]);
      expect(logs[0]?.eqFilters).toContainEqual(["classification", "confirmed"]);
    });

    it("getById hydrates evidence and clarifications on match and short-circuits on null", async () => {
      const { client: nullClient, logs: nullLogs } = createMockSupabase(() => ({
        data: null,
        error: null,
      }));
      expect(await repo.getById({ userId: USER_ID, client: nullClient }, REQ_ID_1)).toBeNull();
      expect(nullLogs).toHaveLength(1);
      expect(nullLogs[0]?.eqFilters).toContainEqual(["id", REQ_ID_1]);
      expect(nullLogs[0]?.eqFilters).toContainEqual(["owner_id", USER_ID]);

      const { client, logs } = createMockSupabase((entry) => {
        if (entry.table === "requirements") {
          return {
            data: {
              id: REQ_ID_1,
              project_id: PROJECT_ID,
              owner_id: USER_ID,
              code: "REQ-001",
              title: "Role-based auth",
              description: "Support Admin and Viewer",
              category: "functional",
              classification: "confirmed",
              approval_status: "pending",
              scope_impact: 8,
              time_cost_impact: 6,
              dependency_impact: 9,
              urgency: 8,
              weighted_importance_score: 7.75,
              importance_rationale: null,
              reviewer_notes: null,
              approved_by: null,
              approved_at: null,
              created_at: "2026-12-06T00:00:00Z",
              updated_at: "2026-12-06T00:00:00Z",
            },
            error: null,
          };
        }
        if (entry.table === "requirement_evidence") {
          return {
            data: [
              {
                id: "ev-1",
                requirement_id: REQ_ID_1,
                project_id: PROJECT_ID,
                owner_id: USER_ID,
                source_type: "transcript",
                source_label: "Call",
                excerpt: "Need Admin",
                location_hint: null,
                confidence_note: null,
                created_at: "2026-12-06T00:00:00Z",
              },
            ],
            error: null,
          };
        }
        return {
          data: [{ id: QUESTION_LATEST, requirement_id: REQ_ID_1 }],
          error: null,
        };
      });

      const found = await repo.getById({ userId: USER_ID, client }, REQ_ID_1);
      expect(found?.id).toBe(REQ_ID_1);
      expect(found?.evidence).toHaveLength(1);
      expect(found?.clarificationIds).toEqual([QUESTION_LATEST]);
      expect(logs).toHaveLength(3);
      expect(logs[1]?.eqFilters).toContainEqual(["project_id", PROJECT_ID]);
      expect(logs[1]?.eqFilters).toContainEqual(["owner_id", USER_ID]);
      expect(logs[2]?.eqFilters).toContainEqual(["project_id", PROJECT_ID]);
      expect(logs[2]?.eqFilters).toContainEqual(["owner_id", USER_ID]);
    });

    it("createManyWithEvidence uses atomic RPC only after verifying project ownership and never exposes direct createMany bypass", async () => {
      expect((repo as unknown as Record<string, unknown>).createMany).toBeUndefined();

      const { client, logs } = createMockSupabase((entry) => {
        if (entry.table === "projects") {
          return { data: { id: PROJECT_ID }, error: null };
        }
        if (entry.action === "rpc") {
          return {
            data: [{ requirement_id: REQ_ID_1, code: "REQ-001" }],
            error: null,
          };
        }
        if (entry.table === "requirements") {
          return {
            data: [
              {
                id: REQ_ID_1,
                project_id: PROJECT_ID,
                owner_id: USER_ID,
                code: "REQ-001",
                title: "Auth",
                description: "Desc",
                category: "functional",
                classification: "confirmed",
                approval_status: "pending",
                scope_impact: 8,
                time_cost_impact: 6,
                dependency_impact: 9,
                urgency: 8,
                weighted_importance_score: 7.75,
                importance_rationale: null,
                reviewer_notes: null,
                approved_by: null,
                approved_at: null,
                created_at: "2026-12-06T00:00:00Z",
                updated_at: "2026-12-06T00:00:00Z",
              },
            ],
            error: null,
          };
        }
        return { data: [], error: null };
      });

      const created = await repo.createManyWithEvidence({ userId: USER_ID, client }, PROJECT_ID, [
        {
          code: "REQ-001",
          title: "Auth",
          description: "Desc",
          category: "functional",
          classification: "confirmed",
          scopeImpact: 8,
          timeCostImpact: 6,
          dependencyImpact: 9,
          urgency: 8,
          weightedImportanceScore: 7.75,
          evidence: [],
        },
      ]);

      expect(created).toHaveLength(1);
      expect(created[0]?.evidence).toEqual([]);
      expect(logs[0]?.table).toBe("projects");
      expect(logs[0]?.eqFilters).toContainEqual(["id", PROJECT_ID]);
      expect(logs[0]?.eqFilters).toContainEqual(["owner_id", USER_ID]);
      expect(logs[1]?.action).toBe("rpc");
      expect(logs[1]?.rpcFn).toBe("create_requirements_with_evidence");
      expect(logs.some((l) => l.table === "requirements" && l.action === "insert")).toBe(false);
    });

    it("createManyWithEvidence verifies project ownership on empty input, throws NotFoundError for unowned project, and maps 23505 to ConflictError", async () => {
      const { client: ownedEmptyClient, logs: ownedEmptyLogs } = createMockSupabase(() => ({
        data: { id: PROJECT_ID },
        error: null,
      }));
      expect(
        await repo.createManyWithEvidence({ userId: USER_ID, client: ownedEmptyClient }, PROJECT_ID, []),
      ).toEqual([]);
      expect(ownedEmptyLogs).toHaveLength(1);
      expect(ownedEmptyLogs[0]?.table).toBe("projects");
      expect(ownedEmptyLogs[0]?.eqFilters).toContainEqual(["owner_id", USER_ID]);

      const { client: unownedClient, logs: unownedLogs } = createMockSupabase(() => ({
        data: null,
        error: null,
      }));
      await expect(
        repo.createManyWithEvidence({ userId: USER_ID, client: unownedClient }, PROJECT_ID, [
          {
            code: "REQ-001",
            title: "Auth",
            description: "Desc",
            category: "functional",
            classification: "confirmed",
            scopeImpact: 8,
            timeCostImpact: 6,
            dependencyImpact: 9,
            urgency: 8,
            weightedImportanceScore: 7.75,
            evidence: [],
          },
        ]),
      ).rejects.toBeInstanceOf(NotFoundError);
      expect(unownedLogs).toHaveLength(1);

      const { client: dupClient } = createMockSupabase((entry) => {
        if (entry.table === "projects") {
          return { data: { id: PROJECT_ID }, error: null };
        }
        return {
          data: null,
          error: { code: "23505", message: "duplicate key value violates unique constraint" },
        };
      });
      await expect(
        repo.createManyWithEvidence({ userId: USER_ID, client: dupClient }, PROJECT_ID, [
          {
            code: "REQ-001",
            title: "Auth",
            description: "Desc",
            category: "functional",
            classification: "confirmed",
            scopeImpact: 8,
            timeCostImpact: 6,
            dependencyImpact: 9,
            urgency: 8,
            weightedImportanceScore: 7.75,
            evidence: [],
          },
        ]),
      ).rejects.toBeInstanceOf(ConflictError);
    });

    it("addEvidence independently verifies requirement ownership before invoking add_requirement_evidence RPC", async () => {
      const { client: missingClient } = createMockSupabase(() => ({
        data: null,
        error: null,
      }));
      await expect(
        repo.addEvidence(
          { userId: USER_ID, client: missingClient },
          PROJECT_ID,
          REQ_ID_1,
          [
            {
              sourceType: "note",
              sourceLabel: "Note",
              excerpt: "Must support SSO",
            },
          ],
        ),
      ).rejects.toBeInstanceOf(NotFoundError);

      const { client, logs } = createMockSupabase((entry) => {
        if (entry.table === "requirements") {
          return { data: { id: REQ_ID_1 }, error: null };
        }
        return {
          data: [
            {
              id: "ev-1",
              requirement_id: REQ_ID_1,
              project_id: PROJECT_ID,
              owner_id: USER_ID,
              source_type: "note",
              source_label: "Note",
              excerpt: "Must support SSO",
              location_hint: null,
              confidence_note: null,
              created_at: "2026-12-06T00:00:00Z",
            },
          ],
          error: null,
        };
      });

      const inserted = await repo.addEvidence(
        { userId: USER_ID, client },
        PROJECT_ID,
        REQ_ID_1,
        [
          {
            sourceType: "note",
            sourceLabel: "Note",
            excerpt: "Must support SSO",
          },
        ],
      );

      expect(inserted).toHaveLength(1);
      expect(logs[0]?.eqFilters).toContainEqual(["project_id", PROJECT_ID]);
      expect(logs[0]?.eqFilters).toContainEqual(["owner_id", USER_ID]);
      expect(logs[1]?.action).toBe("rpc");
      expect(logs[1]?.rpcFn).toBe("add_requirement_evidence");
      expect(logs.some((l) => l.table === "requirement_evidence" && l.action === "insert")).toBe(false);

      const { client: emptyEvClient, logs: emptyEvLogs } = createMockSupabase(() => ({
        data: { id: REQ_ID_1 },
        error: null,
      }));
      expect(
        await repo.addEvidence(
          { userId: USER_ID, client: emptyEvClient },
          PROJECT_ID,
          REQ_ID_1,
          [],
        ),
      ).toEqual([]);
      expect(emptyEvLogs).toHaveLength(1);
      expect(emptyEvLogs[0]?.table).toBe("requirements");
      expect(emptyEvLogs[0]?.eqFilters).toContainEqual(["project_id", PROJECT_ID]);
      expect(emptyEvLogs[0]?.eqFilters).toContainEqual(["owner_id", USER_ID]);
    });

    it("throws NotFoundError when updateDetails or updateApproval RPC matches zero rows", async () => {
      const { client, logs } = createMockSupabase(() => ({ data: null, error: null }));

      await expect(
        repo.updateDetails({ userId: USER_ID, client }, REQ_ID_1, {
          title: "Edited",
        }),
      ).rejects.toBeInstanceOf(NotFoundError);

      await expect(
        repo.updateApproval({ userId: USER_ID, client }, REQ_ID_1, {
          approvalStatus: "approved",
          approvedBy: USER_ID,
          approvedAt: "2026-12-06T00:00:00Z",
        }),
      ).rejects.toBeInstanceOf(NotFoundError);

      expect(logs[0]?.action).toBe("rpc");
      expect(logs[0]?.rpcFn).toBe("update_requirement_details");
      expect(logs[1]?.action).toBe("rpc");
      expect(logs[1]?.rpcFn).toBe("review_requirement_approval");
    });

    it("updateDetails and updateApproval delegate to dedicated RPCs with empty patch fallback", async () => {
      const makeRow = (overrides?: Record<string, unknown>) => ({
        id: REQ_ID_1,
        project_id: PROJECT_ID,
        owner_id: USER_ID,
        code: "REQ-001",
        title: "Updated Title",
        description: "Desc",
        category: "functional",
        classification: "confirmed",
        approval_status: "approved",
        scope_impact: 8,
        time_cost_impact: 6,
        dependency_impact: 9,
        urgency: 8,
        weighted_importance_score: 7.75,
        importance_rationale: null,
        reviewer_notes: "LGTM",
        approved_by: USER_ID,
        approved_at: "2026-12-06T02:00:00Z",
        created_at: "2026-12-06T00:00:00Z",
        updated_at: "2026-12-06T02:00:00Z",
        ...overrides,
      });

      const { client, logs } = createMockSupabase((entry) => {
        if (
          entry.rpcFn === "update_requirement_details" ||
          entry.rpcFn === "review_requirement_approval"
        ) {
          const patch = (entry.payload as { p_patch?: Record<string, unknown> })?.p_patch;
          const isMaterial = Boolean(patch && patch.title !== undefined);
          return {
            data: isMaterial
              ? makeRow({ approval_status: "pending", approved_by: null, approved_at: null })
              : makeRow(),
            error: null,
          };
        }
        return { data: [], error: null };
      });

      const updatedDetails = await repo.updateDetails(
        { userId: USER_ID, client },
        REQ_ID_1,
        { title: "Updated Title" },
      );
      expect(updatedDetails.title).toBe("Updated Title");
      expect(updatedDetails.approvalStatus).toBe("pending");
      expect(updatedDetails.approvedBy).toBeNull();
      expect(logs[0]?.action).toBe("rpc");
      expect(logs[0]?.rpcFn).toBe("update_requirement_details");
      expect(logs[0]?.payload).toEqual({
        p_requirement_id: REQ_ID_1,
        p_patch: { title: "Updated Title" },
      });

      const updatedNonMaterial = await repo.updateDetails(
        { userId: USER_ID, client },
        REQ_ID_1,
        { importanceRationale: "Reprioritized" },
      );
      expect(updatedNonMaterial.approvalStatus).toBe("approved");
      expect(logs[3]?.action).toBe("rpc");
      expect(logs[3]?.rpcFn).toBe("update_requirement_details");
      expect(logs[3]?.payload).toEqual({
        p_requirement_id: REQ_ID_1,
        p_patch: { importance_rationale: "Reprioritized" },
      });

      const updatedApproval = await repo.updateApproval(
        { userId: USER_ID, client },
        REQ_ID_1,
        {
          approvalStatus: "approved",
          reviewerNotes: "LGTM",
          approvedBy: USER_ID,
          approvedAt: "2026-12-06T02:00:00Z",
        },
      );
      expect(updatedApproval.approvalStatus).toBe("approved");
      expect(updatedApproval.approvedBy).toBe(USER_ID);
      expect(logs[6]?.action).toBe("rpc");
      expect(logs[6]?.rpcFn).toBe("review_requirement_approval");
      expect(logs[6]?.payload).toEqual({
        p_requirement_id: REQ_ID_1,
        p_approval_status: "approved",
        p_reviewer_notes: "LGTM",
      });

      const { client: emptyPatchClient, logs: emptyPatchLogs } = createMockSupabase(() => ({
        data: null,
        error: null,
      }));
      await expect(
        repo.updateDetails({ userId: USER_ID, client: emptyPatchClient }, REQ_ID_1, {}),
      ).rejects.toBeInstanceOf(NotFoundError);
      expect(emptyPatchLogs).toHaveLength(1);
      expect(emptyPatchLogs[0]?.action).toBe("select");
    });
  });

  describe("SupabaseMissingInfoRepository", () => {
    const repo = new SupabaseMissingInfoRepository();

    it("preserves all clarification rows and maps the latest (created_at DESC, id DESC) question ID", async () => {
      const { client, logs } = createMockSupabase((entry) => {
        if (entry.table === "missing_information") {
          return {
            data: [
              {
                id: MISSING_ID_1,
                project_id: PROJECT_ID,
                owner_id: USER_ID,
                title: "SSO Provider",
                description: "SAML or OIDC?",
                impact_summary: "Impacts auth architecture",
                severity: "high",
                status: "clarification_requested",
                related_requirement_ids: [REQ_ID_1],
                created_at: "2026-12-06T00:00:00Z",
                updated_at: "2026-12-06T00:00:00Z",
              },
            ],
            count: 1,
            error: null,
          };
        }
        return {
          data: [
            {
              id: QUESTION_LATEST,
              missing_info_id: MISSING_ID_1,
              created_at: "2026-12-06T02:00:00Z",
            },
            {
              id: QUESTION_OLDER,
              missing_info_id: MISSING_ID_1,
              created_at: "2026-12-06T01:00:00Z",
            },
          ],
          error: null,
        };
      });

      const page = await repo.listByProject({ userId: USER_ID, client }, PROJECT_ID);

      expect(page.items[0]?.clarificationQuestionId).toBe(QUESTION_LATEST);
      expect(logs[0]?.eqFilters).toContainEqual(["project_id", PROJECT_ID]);
      expect(logs[0]?.eqFilters).toContainEqual(["owner_id", USER_ID]);
      expect(logs[1]?.eqFilters).toContainEqual(["project_id", PROJECT_ID]);
      expect(logs[1]?.eqFilters).toContainEqual(["owner_id", USER_ID]);
      expect(logs[1]?.orders).toEqual([
        { column: "created_at", ascending: false },
        { column: "id", ascending: false },
      ]);
      expect(logs.some((l) => l.action === "delete")).toBe(false);
    });

    it("breaks equal created_at ties deterministically by id DESC and short-circuits empty listByProject", async () => {
      const { client: tieClient, logs: tieLogs } = createMockSupabase((entry) => {
        if (entry.table === "missing_information") {
          return {
            data: [
              {
                id: MISSING_ID_1,
                project_id: PROJECT_ID,
                owner_id: USER_ID,
                title: "SSO Provider",
                description: "SAML or OIDC?",
                impact_summary: "Impacts auth architecture",
                severity: "high",
                status: "clarification_requested",
                related_requirement_ids: [REQ_ID_1],
                created_at: "2026-12-06T00:00:00Z",
                updated_at: "2026-12-06T00:00:00Z",
              },
            ],
            count: 1,
            error: null,
          };
        }
        // Equal created_at timestamps; database returns ordered by (created_at DESC, id DESC)
        return {
          data: [
            {
              id: QUESTION_OLDER, // "6666..." > "5555..."
              missing_info_id: MISSING_ID_1,
              created_at: "2026-12-06T02:00:00Z",
            },
            {
              id: QUESTION_LATEST, // "5555..."
              missing_info_id: MISSING_ID_1,
              created_at: "2026-12-06T02:00:00Z",
            },
          ],
          error: null,
        };
      });

      const tiedPage = await repo.listByProject(
        { userId: USER_ID, client: tieClient },
        PROJECT_ID,
      );
      expect(tiedPage.items[0]?.clarificationQuestionId).toBe(QUESTION_OLDER);
      expect(tieLogs[1]?.orders).toEqual([
        { column: "created_at", ascending: false },
        { column: "id", ascending: false },
      ]);

      const { client: emptyClient, logs: emptyLogs } = createMockSupabase(() => ({
        data: [],
        count: 0,
        error: null,
      }));
      const emptyPage = await repo.listByProject(
        { userId: USER_ID, client: emptyClient },
        PROJECT_ID,
        { status: "open", severity: "critical" },
      );
      expect(emptyPage.items).toEqual([]);
      expect(emptyPage.pagination.total).toBe(0);
      expect(emptyLogs).toHaveLength(1);
      expect(emptyLogs[0]?.eqFilters).toContainEqual(["status", "open"]);
      expect(emptyLogs[0]?.eqFilters).toContainEqual(["severity", "critical"]);
    });

    it("throws AppError when listByProject receives null count instead of inventing an inaccurate total", async () => {
      const { client } = createMockSupabase(() => ({
        data: [],
        count: null,
        error: null,
      }));

      await expect(
        repo.listByProject({ userId: USER_ID, client }, PROJECT_ID, undefined, {
          page: 2,
          limit: 10,
        }),
      ).rejects.toBeInstanceOf(AppError);
    });

    it("getById hydrates clarificationQuestionId with owner_id and project_id filters and short-circuits on null", async () => {
      const { client: nullClient, logs: nullLogs } = createMockSupabase(() => ({
        data: null,
        error: null,
      }));
      expect(await repo.getById({ userId: USER_ID, client: nullClient }, MISSING_ID_1)).toBeNull();
      expect(nullLogs).toHaveLength(1);
      expect(nullLogs[0]?.eqFilters).toContainEqual(["id", MISSING_ID_1]);
      expect(nullLogs[0]?.eqFilters).toContainEqual(["owner_id", USER_ID]);

      const { client, logs } = createMockSupabase((entry) => {
        if (entry.table === "missing_information") {
          return {
            data: {
              id: MISSING_ID_1,
              project_id: PROJECT_ID,
              owner_id: USER_ID,
              title: "Gap",
              description: "Desc",
              impact_summary: "Impact",
              severity: "medium",
              status: "open",
              related_requirement_ids: [],
              created_at: "2026-12-06T00:00:00Z",
              updated_at: "2026-12-06T00:00:00Z",
            },
            error: null,
          };
        }
        return {
          data: [
            {
              id: QUESTION_LATEST,
              missing_info_id: MISSING_ID_1,
              created_at: "2026-12-06T02:00:00Z",
            },
          ],
          error: null,
        };
      });

      const found = await repo.getById({ userId: USER_ID, client }, MISSING_ID_1);
      expect(found?.clarificationQuestionId).toBe(QUESTION_LATEST);
      expect(logs).toHaveLength(2);
      expect(logs[1]?.eqFilters).toContainEqual(["project_id", PROJECT_ID]);
      expect(logs[1]?.eqFilters).toContainEqual(["owner_id", USER_ID]);
    });

    it("createMany validates project ownership, deduplicates relatedRequirementIds, and handles empty input", async () => {
      const { client: emptyClient, logs: emptyLogs } = createMockSupabase(() => ({
        data: { id: PROJECT_ID },
        error: null,
      }));
      expect(
        await repo.createMany({ userId: USER_ID, client: emptyClient }, PROJECT_ID, []),
      ).toEqual([]);
      expect(emptyLogs).toHaveLength(1);
      expect(emptyLogs[0]?.table).toBe("projects");
      expect(emptyLogs[0]?.eqFilters).toContainEqual(["owner_id", USER_ID]);

      const { client: unownedClient } = createMockSupabase(() => ({
        data: null,
        error: null,
      }));
      await expect(
        repo.createMany({ userId: USER_ID, client: unownedClient }, PROJECT_ID, [
          {
            title: "Gap",
            description: "Desc",
            impactSummary: "Impact",
            severity: "high",
          },
        ]),
      ).rejects.toBeInstanceOf(NotFoundError);

      const { client, logs } = createMockSupabase((entry) => {
        if (entry.table === "projects") {
          return { data: { id: PROJECT_ID }, error: null };
        }
        if (entry.table === "requirements") {
          return { data: [{ id: REQ_ID_1 }], error: null };
        }
        return {
          data: [
            {
              id: MISSING_ID_1,
              project_id: PROJECT_ID,
              owner_id: USER_ID,
              title: "Gap",
              description: "Desc",
              impact_summary: "Impact",
              severity: "high",
              status: "open",
              related_requirement_ids: [REQ_ID_1],
              created_at: "2026-12-06T00:00:00Z",
              updated_at: "2026-12-06T00:00:00Z",
            },
          ],
          error: null,
        };
      });

      const created = await repo.createMany({ userId: USER_ID, client }, PROJECT_ID, [
        {
          title: "Gap",
          description: "Desc",
          impactSummary: "Impact",
          severity: "high",
          relatedRequirementIds: [REQ_ID_1, REQ_ID_1],
        },
      ]);

      expect(created).toHaveLength(1);
      expect(created[0]?.clarificationQuestionId).toBeNull();
      expect(logs[1]?.eqFilters).toContainEqual(["project_id", PROJECT_ID]);
      expect(logs[1]?.eqFilters).toContainEqual(["owner_id", USER_ID]);
      expect(logs[1]?.inFilters).toContainEqual(["id", [REQ_ID_1]]);
      expect(logs[2]?.payload).toEqual([
        expect.objectContaining({
          project_id: PROJECT_ID,
          owner_id: USER_ID,
          related_requirement_ids: [REQ_ID_1],
        }),
      ]);
    });

    it("rejects relatedRequirementIds that do not belong to the same project and owner", async () => {
      const { client } = createMockSupabase((entry) => {
        if (entry.table === "projects") {
          return { data: { id: PROJECT_ID }, error: null };
        }
        // Only REQ_ID_1 returned, REQ_ID_2 belongs to another project or owner
        return { data: [{ id: REQ_ID_1 }], error: null };
      });

      await expect(
        repo.createMany({ userId: USER_ID, client }, PROJECT_ID, [
          {
            title: "Gap",
            description: "Missing detail",
            impactSummary: "Blocks launch",
            severity: "critical",
            relatedRequirementIds: [REQ_ID_1, REQ_ID_2],
          },
        ]),
      ).rejects.toBeInstanceOf(UnprocessableEntityError);
    });

    it("throws NotFoundError when updateStatus matches zero rows and hydrates clarificationQuestionId on success", async () => {
      const { client: emptyClient } = createMockSupabase(() => ({ data: null, error: null }));

      await expect(
        repo.updateStatus(
          { userId: USER_ID, client: emptyClient },
          MISSING_ID_1,
          "resolved",
        ),
      ).rejects.toBeInstanceOf(NotFoundError);

      const { client, logs } = createMockSupabase((entry) => {
        if (entry.table === "missing_information") {
          return {
            data: {
              id: MISSING_ID_1,
              project_id: PROJECT_ID,
              owner_id: USER_ID,
              title: "Gap",
              description: "Desc",
              impact_summary: "Impact",
              severity: "high",
              status: "resolved",
              related_requirement_ids: [],
              created_at: "2026-12-06T00:00:00Z",
              updated_at: "2026-12-06T01:00:00Z",
            },
            error: null,
          };
        }
        return {
          data: [
            {
              id: QUESTION_LATEST,
              missing_info_id: MISSING_ID_1,
              created_at: "2026-12-06T01:00:00Z",
            },
          ],
          error: null,
        };
      });

      const updated = await repo.updateStatus(
        { userId: USER_ID, client },
        MISSING_ID_1,
        "resolved",
      );
      expect(updated.status).toBe("resolved");
      expect(updated.clarificationQuestionId).toBe(QUESTION_LATEST);
      expect(logs[0]?.eqFilters).toContainEqual(["id", MISSING_ID_1]);
      expect(logs[0]?.eqFilters).toContainEqual(["owner_id", USER_ID]);
      expect(logs[1]?.eqFilters).toContainEqual(["project_id", PROJECT_ID]);
      expect(logs[1]?.eqFilters).toContainEqual(["owner_id", USER_ID]);
    });

    it("updateRelatedRequirements validates ownership, rejects cross-project IDs, and re-hydrates clarificationQuestionId after update", async () => {
      const { client: missingClient } = createMockSupabase(() => ({ data: null, error: null }));
      await expect(
        repo.updateRelatedRequirements(
          { userId: USER_ID, client: missingClient },
          MISSING_ID_1,
          [REQ_ID_1],
        ),
      ).rejects.toBeInstanceOf(NotFoundError);

      const { client: crossProjectClient, logs: crossLogs } = createMockSupabase((entry) => {
        if (entry.table === "missing_information") {
          return { data: { id: MISSING_ID_1, project_id: PROJECT_ID }, error: null };
        }
        return { data: [{ id: REQ_ID_1 }], error: null };
      });
      await expect(
        repo.updateRelatedRequirements(
          { userId: USER_ID, client: crossProjectClient },
          MISSING_ID_1,
          [REQ_ID_1, REQ_ID_2],
        ),
      ).rejects.toBeInstanceOf(UnprocessableEntityError);
      expect(crossLogs.some((l) => l.action === "update")).toBe(false);

      const { client, logs } = createMockSupabase((entry) => {
        if (entry.table === "missing_information" && entry.action === "select") {
          return { data: { id: MISSING_ID_1, project_id: PROJECT_ID }, error: null };
        }
        if (entry.table === "requirements") {
          return { data: [{ id: REQ_ID_1 }, { id: REQ_ID_2 }], error: null };
        }
        if (entry.table === "missing_information" && entry.action === "update") {
          return {
            data: {
              id: MISSING_ID_1,
              project_id: PROJECT_ID,
              owner_id: USER_ID,
              title: "Gap",
              description: "Desc",
              impact_summary: "Impact",
              severity: "high",
              status: "clarification_requested",
              related_requirement_ids: [REQ_ID_1, REQ_ID_2],
              created_at: "2026-12-06T00:00:00Z",
              updated_at: "2026-12-06T03:00:00Z",
            },
            error: null,
          };
        }
        return {
          data: [
            {
              id: QUESTION_LATEST,
              missing_info_id: MISSING_ID_1,
              created_at: "2026-12-06T03:00:00Z",
            },
          ],
          error: null,
        };
      });

      const updated = await repo.updateRelatedRequirements(
        { userId: USER_ID, client },
        MISSING_ID_1,
        [REQ_ID_1, REQ_ID_2, REQ_ID_1],
      );

      expect(updated.relatedRequirementIds).toEqual([REQ_ID_1, REQ_ID_2]);
      expect(updated.clarificationQuestionId).toBe(QUESTION_LATEST);
      expect(logs.map((l) => `${l.table}:${l.action}`)).toEqual([
        "missing_information:select",
        "requirements:select",
        "missing_information:update",
        "clarification_questions:select",
      ]);
      expect(logs[0]?.eqFilters).toContainEqual(["owner_id", USER_ID]);
      expect(logs[1]?.eqFilters).toContainEqual(["project_id", PROJECT_ID]);
      expect(logs[1]?.eqFilters).toContainEqual(["owner_id", USER_ID]);
      expect(logs[2]?.eqFilters).toContainEqual(["owner_id", USER_ID]);
      expect(logs[2]?.payload).toEqual({
        related_requirement_ids: [REQ_ID_1, REQ_ID_2],
      });
      expect(logs[3]?.eqFilters).toContainEqual(["project_id", PROJECT_ID]);
      expect(logs[3]?.eqFilters).toContainEqual(["owner_id", USER_ID]);
    });
  });
});
