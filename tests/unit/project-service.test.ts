import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  GET as getProjectDetailRoute,
  PATCH as patchProjectRoute,
} from "@/app/api/projects/[projectId]/route";
import * as projectByIdRouteModule from "@/app/api/projects/[projectId]/route";
import {
  GET as listSourcesRoute,
  PATCH as patchSourceRoute,
  POST as postSourceRoute,
} from "@/app/api/projects/[projectId]/sources/route";
import {
  GET as listProjectsRoute,
  POST as createProjectRoute,
} from "@/app/api/projects/route";
import {
  buildPartialSourceUpdatePayload,
  findMatchingExistingSource,
  formatProvenanceImmutabilityNotice,
  isProvenanceImmutabilityError,
  upsertProjectSource,
} from "@/components/projects/source-helpers";
import {
  AppError,
  ConflictAppError,
  ForbiddenAppError,
  NotFoundAppError,
  ServiceUnavailableAppError,
  UnprocessableAppError,
  ValidationAppError,
} from "@/lib/api/errors";
import { apiUnauthorized } from "@/lib/api/response";
import type { AppSupabaseClient } from "@/lib/supabase/server";
import {
  MAX_AGGREGATE_SOURCE_TEXT_LENGTH,
  MAX_ANALYSIS_SOURCES,
  MAX_SOURCE_TEXT_LENGTH,
  checkProjectSourceLimits,
  createProjectInputSchema,
  createProjectSourceInputSchema,
  normalizeSourceLabel,
  normalizeSourceText,
  projectQuerySchema,
  updateProjectInputSchema,
  updateProjectSourceInputSchema,
} from "@/lib/validation";
import { SupabaseProjectService } from "@/services";
import type { Database } from "@/types";

const { mockRequireAuthenticatedUser } = vi.hoisted(() => ({
  mockRequireAuthenticatedUser: vi.fn(),
}));

vi.mock("@/lib/auth/session", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/auth/session")>();
  return {
    ...actual,
    requireAuthenticatedUser: (requestId?: string) =>
      mockRequireAuthenticatedUser(requestId),
  };
});

type ProjectRow = Database["public"]["Tables"]["projects"]["Row"];
type ProjectSourceRow = Database["public"]["Tables"]["project_sources"]["Row"];

interface RpcCallRecord {
  fn: string;
  params: Record<string, unknown>;
}

interface InMemoryStore {
  projects: ProjectRow[];
  sources: ProjectSourceRow[];
  analyzedSourceIds: Set<string>;
  projectQueries: Array<{ columns: string; filters: Record<string, unknown> }>;
  sourceQueries: Array<{ columns: string; filters: Record<string, unknown> }>;
  sourceMutations: Array<{ table: string; operation: string }>;
  rpcCalls: RpcCallRecord[];
  forcedError: { table: string; error: { code: string; message: string } } | null;
  forcedRpcError: {
    fn: string;
    error: { code: string; message: string; details?: string };
  } | null;
  forcedRpcData: { fn: string; data: unknown } | null;
  nextSourceCounter: number;
}

function md5Hex(value: string): string {
  return createHash("md5").update(value, "utf8").digest("hex");
}

function toCamelRpcSource(row: ProjectSourceRow) {
  return {
    id: row.id,
    projectId: row.project_id,
    sourceType: row.source_type,
    sourceLabel: row.source_label,
    contentHash: row.content_hash,
    rawText: row.raw_text,
    charCount: row.char_count,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function createFakeSupabase(
  activeUserId: string,
  store: InMemoryStore,
): AppSupabaseClient {
  return {
    async rpc(fn: string, params: Record<string, unknown> = {}) {
      store.rpcCalls.push({ fn, params: { ...params } });

      if (store.forcedRpcError && store.forcedRpcError.fn === fn) {
        return { data: null, error: store.forcedRpcError.error };
      }

      if (store.forcedRpcData && store.forcedRpcData.fn === fn) {
        return { data: store.forcedRpcData.data, error: null };
      }

      if (fn === "create_project_source") {
        const projectId = String(params.p_project_id ?? "");
        const sourceType = normalizeSourceLabel(
          String(params.p_source_type ?? ""),
        );
        const sourceLabel = normalizeSourceLabel(
          String(params.p_source_label ?? ""),
        );
        const rawText = normalizeSourceText(String(params.p_raw_text ?? ""));

        if (
          !["transcript", "document", "email", "note"].includes(sourceType)
        ) {
          return {
            data: null,
            error: {
              code: "P0001",
              message:
                "[VALIDATION_ERROR] Source type must be one of transcript, document, email, or note.",
            },
          };
        }

        if (sourceLabel.length < 1 || sourceLabel.length > 140) {
          return {
            data: null,
            error: {
              code: "P0001",
              message:
                "[VALIDATION_ERROR] Source label must be between 1 and 140 characters.",
            },
          };
        }

        if (rawText.length < 20 || rawText.length > 50_000) {
          return {
            data: null,
            error: {
              code: "P0001",
              message:
                "[VALIDATION_ERROR] Source text must be between 20 and 50000 characters.",
            },
          };
        }

        const project = store.projects.find(
          (p) => p.id === projectId && p.owner_id === activeUserId,
        );
        if (!project) {
          return {
            data: null,
            error: {
              code: "P0002",
              message: "[NOT_FOUND] Requested project was not found.",
            },
          };
        }

        if (project.status === "archived") {
          return {
            data: null,
            error: {
              code: "P0001",
              message:
                "[CONFLICT] Archived projects cannot add new client instruction sources.",
            },
          };
        }

        const contentHash = md5Hex(rawText);
        const existing = store.sources.find(
          (s) =>
            s.project_id === projectId &&
            s.owner_id === activeUserId &&
            s.source_type === sourceType &&
            s.source_label === sourceLabel &&
            s.content_hash === contentHash,
        );

        if (existing) {
          return {
            data: {
              replayed: true,
              source: toCamelRpcSource(existing),
            },
            error: null,
          };
        }

        const projectSources = store.sources.filter(
          (s) => s.project_id === projectId && s.owner_id === activeUserId,
        );
        if (projectSources.length >= 10) {
          return {
            data: null,
            error: {
              code: "P0001",
              message:
                "[UNPROCESSABLE_ENTITY] Projects may contain at most 10 sources.",
            },
          };
        }

        const existingChars = projectSources.reduce(
          (sum, s) => sum + s.char_count,
          0,
        );
        if (existingChars + rawText.length > 180_000) {
          return {
            data: null,
            error: {
              code: "P0001",
              message:
                "[UNPROCESSABLE_ENTITY] Aggregate source character count exceeds the 180000 character limit.",
            },
          };
        }

        const now = new Date().toISOString();
        store.nextSourceCounter += 1;
        const suffix = String(store.nextSourceCounter).padStart(12, "0");
        const created: ProjectSourceRow = {
          id: `77777777-7777-4777-8777-${suffix}`,
          project_id: projectId,
          owner_id: activeUserId,
          source_type: sourceType as ProjectSourceRow["source_type"],
          source_label: sourceLabel,
          content_hash: contentHash,
          raw_text: rawText,
          char_count: rawText.length,
          created_at: now,
          updated_at: now,
        };
        store.sources.unshift(created);

        return {
          data: {
            replayed: false,
            source: toCamelRpcSource(created),
          },
          error: null,
        };
      }

      if (fn === "update_project_source") {
        const sourceId = String(params.p_source_id ?? "");
        const hasType = params.p_source_type !== undefined && params.p_source_type !== null;
        const hasLabel = params.p_source_label !== undefined && params.p_source_label !== null;
        const hasText = params.p_raw_text !== undefined && params.p_raw_text !== null;

        if (!hasType && !hasLabel && !hasText) {
          return {
            data: null,
            error: {
              code: "P0001",
              message:
                "[VALIDATION_ERROR] Provide at least one source field to update.",
            },
          };
        }

        const idx = store.sources.findIndex(
          (s) => s.id === sourceId && s.owner_id === activeUserId,
        );
        if (idx === -1) {
          return {
            data: null,
            error: {
              code: "P0002",
              message: "[NOT_FOUND] Project source was not found.",
            },
          };
        }

        const current = store.sources[idx]!;
        const project = store.projects.find(
          (p) => p.id === current.project_id && p.owner_id === activeUserId,
        );
        if (!project) {
          return {
            data: null,
            error: {
              code: "P0002",
              message: "[NOT_FOUND] Project was not found.",
            },
          };
        }

        if (project.status === "archived") {
          return {
            data: null,
            error: {
              code: "P0001",
              message:
                "[CONFLICT] Archived projects cannot modify client instruction sources.",
            },
          };
        }

        if (store.analyzedSourceIds.has(current.id)) {
          return {
            data: null,
            error: {
              code: "P0001",
              message:
                "[CONFLICT] Sources already referenced by analysis runs or requirement evidence cannot be modified.",
            },
          };
        }

        const nextType = hasType
          ? normalizeSourceLabel(String(params.p_source_type))
          : current.source_type;
        if (!["transcript", "document", "email", "note"].includes(nextType)) {
          return {
            data: null,
            error: {
              code: "P0001",
              message:
                "[VALIDATION_ERROR] Source type must be one of transcript, document, email, or note.",
            },
          };
        }

        const nextLabel = hasLabel
          ? normalizeSourceLabel(String(params.p_source_label))
          : current.source_label;
        if (nextLabel.length < 1 || nextLabel.length > 140) {
          return {
            data: null,
            error: {
              code: "P0001",
              message:
                "[VALIDATION_ERROR] Source label must be between 1 and 140 characters.",
            },
          };
        }

        const nextText = hasText
          ? normalizeSourceText(String(params.p_raw_text))
          : current.raw_text;
        if (nextText.length < 20 || nextText.length > 50_000) {
          return {
            data: null,
            error: {
              code: "P0001",
              message:
                "[VALIDATION_ERROR] Source text must be between 20 and 50000 characters.",
            },
          };
        }

        const nextHash = md5Hex(nextText);
        const otherChars = store.sources
          .filter(
            (s) =>
              s.project_id === project.id &&
              s.owner_id === activeUserId &&
              s.id !== current.id,
          )
          .reduce((sum, s) => sum + s.char_count, 0);

        if (otherChars + nextText.length > 180_000) {
          return {
            data: null,
            error: {
              code: "P0001",
              message:
                "[UNPROCESSABLE_ENTITY] Aggregate source character count exceeds the 180000 character limit.",
            },
          };
        }

        const dupSibling = store.sources.some(
          (s) =>
            s.project_id === project.id &&
            s.owner_id === activeUserId &&
            s.id !== current.id &&
            s.source_type === nextType &&
            s.source_label === nextLabel &&
            s.content_hash === nextHash,
        );
        if (dupSibling) {
          return {
            data: null,
            error: {
              code: "P0001",
              message:
                "[CONFLICT] Another source with the same type, label, and content already exists in this project.",
            },
          };
        }

        const updated: ProjectSourceRow = {
          ...current,
          source_type: nextType as ProjectSourceRow["source_type"],
          source_label: nextLabel,
          content_hash: nextHash,
          raw_text: nextText,
          char_count: nextText.length,
          updated_at: new Date().toISOString(),
        };
        store.sources[idx] = updated;
        return { data: updated, error: null };
      }

      return { data: null, error: null };
    },
    from(table: string) {
      let selectedColumns = "";
      let countMode: string | undefined;
      let operation: "select" | "insert" | "update" = "select";
      let insertData: Record<string, unknown> | null = null;
      let updateData: Record<string, unknown> | null = null;
      const eqFilters: Record<string, unknown> = {};
      const orderSpecs: Array<{ col: string; ascending: boolean }> = [];
      let rangeSpec: { from: number; to: number } | null = null;

      const execute = async (): Promise<{
        data: unknown;
        error: { code: string; message: string } | null;
        count?: number;
      }> => {
        if (store.forcedError && store.forcedError.table === table) {
          return { data: null, error: store.forcedError.error };
        }

        if (table === "projects") {
          if (operation === "insert" && insertData) {
            // Enforce RLS check: owner_id must equal auth.uid()
            if (insertData.owner_id !== activeUserId) {
              return {
                data: null,
                error: {
                  code: "42501",
                  message: 'new row violates row-level security policy for table "projects"',
                },
              };
            }
            const now = new Date().toISOString();
            const row: ProjectRow = {
              id:
                (insertData.id as string | undefined) ??
                "99999999-9999-4999-8999-999999999991",
              owner_id: activeUserId,
              name: String(insertData.name),
              client_name: (insertData.client_name as string | null) ?? null,
              summary: String(insertData.summary ?? ""),
              raw_input_text: String(insertData.raw_input_text ?? ""),
              status: (insertData.status as ProjectRow["status"]) ?? "draft",
              readiness_score:
                (insertData.readiness_score as number | null) ?? null,
              created_at: now,
              updated_at: now,
            };
            store.projects.push(row);
            return { data: row, error: null };
          }

          if (operation === "update" && updateData) {
            const idx = store.projects.findIndex(
              (r) =>
                r.owner_id === activeUserId &&
                Object.entries(eqFilters).every(
                  ([k, v]) => r[k as keyof ProjectRow] === v,
                ),
            );
            if (idx === -1) {
              return { data: null, error: null };
            }
            const current = store.projects[idx]!;
            const next: ProjectRow = {
              ...current,
              ...(updateData as Partial<ProjectRow>),
              updated_at: new Date().toISOString(),
            };
            store.projects[idx] = next;
            return { data: next, error: null };
          }

          store.projectQueries.push({
            columns: selectedColumns,
            filters: { ...eqFilters },
          });

          // Enforce RLS owner_id = activeUserId
          let rows = store.projects.filter(
            (r) =>
              r.owner_id === activeUserId &&
              Object.entries(eqFilters).every(
                ([k, v]) => r[k as keyof ProjectRow] === v,
              ),
          );

          if (orderSpecs.length > 0) {
            rows = [...rows].sort((a, b) => {
              for (const spec of orderSpecs) {
                const av = String(a[spec.col as keyof ProjectRow] ?? "");
                const bv = String(b[spec.col as keyof ProjectRow] ?? "");
                if (av !== bv) {
                  return spec.ascending
                    ? av.localeCompare(bv)
                    : bv.localeCompare(av);
                }
              }
              return 0;
            });
          }

          const total = rows.length;
          if (rangeSpec) {
            rows = rows.slice(rangeSpec.from, rangeSpec.to + 1);
          }

          // Project column filtering when omitting raw_input_text
          const projectColumns = selectedColumns
            .split(",")
            .map((s) => s.trim())
            .filter(Boolean);
          const mappedRows = rows.map((row) => {
            if (projectColumns.length === 0) return row;
            const out: Record<string, unknown> = {};
            for (const col of projectColumns) {
              out[col] = row[col as keyof ProjectRow];
            }
            return out;
          });

          return {
            data: mappedRows,
            error: null,
            ...(countMode === "exact" ? { count: total } : {}),
          };
        }

        if (table === "project_sources") {
          if (operation !== "select") {
            store.sourceMutations.push({ table, operation });
            return {
              data: null,
              error: {
                code: "42501",
                message: 'permission denied for table "project_sources"',
              },
            };
          }

          store.sourceQueries.push({
            columns: selectedColumns,
            filters: { ...eqFilters },
          });

          let rows = store.sources.filter(
            (r) =>
              r.owner_id === activeUserId &&
              Object.entries(eqFilters).every(
                ([k, v]) => r[k as keyof ProjectSourceRow] === v,
              ),
          );

          if (orderSpecs.length > 0) {
            rows = [...rows].sort((a, b) => {
              for (const spec of orderSpecs) {
                const av = String(a[spec.col as keyof ProjectSourceRow] ?? "");
                const bv = String(b[spec.col as keyof ProjectSourceRow] ?? "");
                if (av !== bv) {
                  return spec.ascending
                    ? av.localeCompare(bv)
                    : bv.localeCompare(av);
                }
              }
              return 0;
            });
          }

          return { data: rows, error: null };
        }

        return { data: [], error: null };
      };

      const chain = {
        select(columns: string, options?: { count?: string }) {
          selectedColumns = columns;
          countMode = options?.count;
          return chain;
        },
        insert(payload: Record<string, unknown>) {
          operation = "insert";
          insertData = payload;
          return chain;
        },
        update(payload: Record<string, unknown>) {
          operation = "update";
          updateData = payload;
          return chain;
        },
        eq(col: string, val: unknown) {
          eqFilters[col] = val;
          return chain;
        },
        order(col: string, opts?: { ascending?: boolean }) {
          orderSpecs.push({ col, ascending: opts?.ascending ?? true });
          return chain;
        },
        range(from: number, to: number) {
          rangeSpec = { from, to };
          return chain;
        },
        async single() {
          const res = await execute();
          if (res.error) return res;
          const item = Array.isArray(res.data) ? res.data[0] : res.data;
          if (!item) {
            return {
              data: null,
              error: {
                code: "PGRST116",
                message: "The result contains 0 rows",
              },
            };
          }
          return { data: item, error: null };
        },
        async maybeSingle() {
          const res = await execute();
          if (res.error) return res;
          const item = Array.isArray(res.data) ? res.data[0] ?? null : res.data;
          return { data: item, error: null };
        },
        then<TResult1 = unknown, TResult2 = never>(
          onfulfilled?:
            | ((value: {
                data: unknown;
                error: { code: string; message: string } | null;
                count?: number;
              }) => TResult1 | PromiseLike<TResult1>)
            | null,
          onrejected?: ((reason: unknown) => TResult2 | PromiseLike<TResult2>) | null,
        ) {
          return execute().then(onfulfilled, onrejected);
        },
      };

      return chain;
    },
  } as unknown as AppSupabaseClient;
}

const USER_A = "aaaa1111-1111-4111-8111-111111111111";
const USER_B = "bbbb2222-2222-4222-8222-222222222222";
const PROJ_A1 = "11111111-1111-4111-8111-111111111111";
const PROJ_A2 = "11111111-1111-4111-8111-222222222222";
const PROJ_A3 = "11111111-1111-4111-8111-333333333333";
const PROJ_B1 = "22222222-2222-4222-8222-111111111111";
const SRC_A1 = "33333333-3333-4333-8333-111111111111";
const SRC_A2 = "33333333-3333-4333-8333-222222222222";
const SRC_B1 = "44444444-4444-4444-8444-111111111111";

function createSeedStore(): InMemoryStore {
  return {
    projects: [
      {
        id: PROJ_A1,
        owner_id: USER_A,
        name: "Alpha Portal",
        client_name: "Acme Corp",
        summary: "Customer onboarding portal",
        raw_input_text: "SECRET RAW BRIEF MATERIAL FOR DETAIL ONLY",
        status: "draft",
        readiness_score: null,
        created_at: "2026-12-07T10:00:00.000Z",
        updated_at: "2026-12-07T12:00:00.000Z",
      },
      {
        id: PROJ_A2,
        owner_id: USER_A,
        name: "Beta Billing",
        client_name: null,
        summary: "Invoicing scope",
        raw_input_text: "Beta raw text",
        status: "in_review",
        readiness_score: 75,
        created_at: "2026-12-07T09:00:00.000Z",
        updated_at: "2026-12-07T11:00:00.000Z",
      },
      {
        id: PROJ_A3,
        owner_id: USER_A,
        name: "Legacy Archived",
        client_name: "Old Client",
        summary: "Retired",
        raw_input_text: "Archived raw text",
        status: "archived",
        readiness_score: 50,
        created_at: "2026-12-07T08:00:00.000Z",
        updated_at: "2026-12-07T10:00:00.000Z",
      },
      {
        id: PROJ_B1,
        owner_id: USER_B,
        name: "Tenant B Secret Project",
        client_name: "Competitor Inc",
        summary: "Confidential",
        raw_input_text: "CONFIDENTIAL TENANT B TEXT",
        status: "draft",
        readiness_score: null,
        created_at: "2026-12-07T12:30:00.000Z",
        updated_at: "2026-12-07T12:30:00.000Z",
      },
    ],
    sources: [
      {
        id: SRC_A1,
        project_id: PROJ_A1,
        owner_id: USER_A,
        source_type: "transcript",
        source_label: "Kickoff Call",
        content_hash: md5Hex(
          "Client transcript line 1\n  Line 2 with exact formatting preserved.",
        ),
        raw_text:
          "Client transcript line 1\n  Line 2 with exact formatting preserved.",
        char_count: 69,
        created_at: "2026-12-07T11:00:00.000Z",
        updated_at: "2026-12-07T11:00:00.000Z",
      },
      {
        id: SRC_A2,
        project_id: PROJ_A2,
        owner_id: USER_A,
        source_type: "document",
        source_label: "Billing Spec",
        content_hash: md5Hex(
          "Automated PDF invoices must include tax breakdowns per jurisdiction.",
        ),
        raw_text:
          "Automated PDF invoices must include tax breakdowns per jurisdiction.",
        char_count: 68,
        created_at: "2026-12-07T11:30:00.000Z",
        updated_at: "2026-12-07T11:30:00.000Z",
      },
      {
        id: SRC_B1,
        project_id: PROJ_B1,
        owner_id: USER_B,
        source_type: "email",
        source_label: "Tenant B Email",
        content_hash: "hash-b1",
        raw_text: "Secret Tenant B source email body content.",
        char_count: 42,
        created_at: "2026-12-07T12:00:00.000Z",
        updated_at: "2026-12-07T12:00:00.000Z",
      },
    ],
    analyzedSourceIds: new Set(),
    projectQueries: [],
    sourceQueries: [],
    sourceMutations: [],
    rpcCalls: [],
    forcedError: null,
    forcedRpcError: null,
    forcedRpcData: null,
    nextSourceCounter: 10,
  };
}

describe("P4.2 project & source management service and contracts", () => {
  let store: InMemoryStore;
  let service: SupabaseProjectService;

  beforeEach(() => {
    store = createSeedStore();
    service = new SupabaseProjectService();
    mockRequireAuthenticatedUser.mockReset();
  });

  it("creates projects under authenticated ctx.userId in draft status", async () => {
    const supabase = createFakeSupabase(USER_A, store);
    const created = await service.createProject(
      { userId: USER_A, supabase, requestId: "req-create-1" },
      {
        name: "New SaaS Intake",
        clientName: "Northwind",
        summary: "Initial scope",
        rawInputText: "Discovery notes from stakeholder workshop.",
      },
    );

    expect(created.ownerId).toBe(USER_A);
    expect(created.status).toBe("draft");
    expect(created.readinessScore).toBeNull();
    expect(created.name).toBe("New SaaS Intake");
    expect(created.rawInputText).toBe("Discovery notes from stakeholder workshop.");
  });

  it("rejects untrusted ownerId, readinessScore, and status spoofing in create/update schemas", () => {
    expect(
      createProjectInputSchema.safeParse({
        name: "Test",
        ownerId: USER_B,
      }).success,
    ).toBe(false);

    expect(
      createProjectInputSchema.safeParse({
        name: "Test",
        status: "ready",
      }).success,
    ).toBe(false);

    expect(
      updateProjectInputSchema.safeParse({
        readinessScore: 100,
      }).success,
    ).toBe(false);

    expect(
      updateProjectInputSchema.safeParse({
        ownerId: USER_B,
      }).success,
    ).toBe(false);

    expect(updateProjectInputSchema.safeParse({}).success).toBe(false);
  });

  it("lists projects scoped to owner without N+1 queries or source text leakage", async () => {
    const supabase = createFakeSupabase(USER_A, store);
    const page1 = await service.listProjectsPaginated(
      { userId: USER_A, supabase },
      projectQuerySchema.parse({ page: 1, pageSize: 2 }),
    );

    expect(page1.projects.map((p) => p.id)).toEqual([PROJ_A1, PROJ_A2]);
    expect(page1.pagination).toEqual({
      page: 1,
      pageSize: 2,
      totalItems: 3,
      totalPages: 2,
      hasMore: true,
    });
    // Ensures list response omits raw_input_text and never queries project_sources
    expect(store.sourceQueries).toHaveLength(0);
    expect(store.projectQueries[0]?.columns).not.toContain("raw_input_text");
    expect(page1.projects.every((p) => p.rawInputText === "")).toBe(true);
    expect(page1.projects.every((p) => p.ownerId === USER_A)).toBe(true);

    const archivedOnly = await service.listProjectsPaginated(
      { userId: USER_A, supabase },
      projectQuerySchema.parse({ status: "archived" }),
    );
    expect(archivedOnly.projects.map((p) => p.id)).toEqual([PROJ_A3]);
  });

  it("hydrates project detail and saved sources only on detail/source endpoints with 404 isolation", async () => {
    const supabaseA = createFakeSupabase(USER_A, store);

    const detail = await service.getProjectDetail(
      { userId: USER_A, supabase: supabaseA },
      PROJ_A1,
    );
    expect(detail).not.toBeNull();
    expect(detail?.project.id).toBe(PROJ_A1);
    expect(detail?.project.rawInputText).toBe(
      "SECRET RAW BRIEF MATERIAL FOR DETAIL ONLY",
    );
    expect(detail?.sources).toHaveLength(1);
    expect(detail?.sources[0]?.rawText).toBe(
      "Client transcript line 1\n  Line 2 with exact formatting preserved.",
    );

    // Cross-user access returns null / 404 NOT_FOUND
    const crossDetail = await service.getProjectDetail(
      { userId: USER_A, supabase: supabaseA },
      PROJ_B1,
    );
    expect(crossDetail).toBeNull();

    await expect(
      service.listProjectSources({ userId: USER_A, supabase: supabaseA }, PROJ_B1),
    ).rejects.toThrowError(NotFoundAppError);
  });

  it("enforces update lifecycle guards, archival lockouts, and archive-only policy", async () => {
    const supabase = createFakeSupabase(USER_A, store);

    // Disallows setting system-managed status directly
    await expect(
      service.updateProject(
        { userId: USER_A, supabase },
        PROJ_A1,
        { status: "ready" },
      ),
    ).rejects.toThrowError(UnprocessableAppError);

    // Allows archiving active non-analyzing project
    const archived = await service.updateProject(
      { userId: USER_A, supabase },
      PROJ_A1,
      { name: "Alpha Archived", status: "archived" },
    );
    expect(archived.status).toBe("archived");
    expect(archived.name).toBe("Alpha Archived");

    // Archived projects cannot be updated or reactivated
    await expect(
      service.updateProject(
        { userId: USER_A, supabase },
        PROJ_A1,
        { summary: "Attempting edit after archive" },
      ),
    ).rejects.toThrowError(ConflictAppError);

    await expect(
      service.updateProject(
        { userId: USER_A, supabase },
        PROJ_A1,
        { status: "draft" },
      ),
    ).rejects.toThrowError(ConflictAppError);

    // Cross-user update returns 404
    await expect(
      service.updateProject(
        { userId: USER_A, supabase },
        PROJ_B1,
        { name: "Hijacked" },
      ),
    ).rejects.toThrowError(NotFoundAppError);

    // Hard delete handler does not exist on projects/[projectId]/route.ts
    expect("DELETE" in projectByIdRouteModule).toBe(false);
  });

  it("creates, replays, and updates project sources via Migration 000009 RPCs without direct table DML", async () => {
    const supabase = createFakeSupabase(USER_A, store);

    // 1. Zod schema boundary checks still apply
    expect(
      createProjectSourceInputSchema.safeParse({
        projectId: PROJ_A1,
        sourceType: "clarification",
        sourceLabel: "Test",
        rawText: "A".repeat(30),
      }).success,
    ).toBe(false);

    for (const validType of ["transcript", "document", "email", "note"] as const) {
      expect(
        createProjectSourceInputSchema.safeParse({
          projectId: PROJ_A1,
          sourceType: validType,
          sourceLabel: `Source (${validType})`,
          rawText: "Valid source content with over twenty chars.",
        }).success,
      ).toBe(true);
    }

    expect(
      createProjectSourceInputSchema.safeParse({
        projectId: PROJ_A1,
        sourceType: "note",
        sourceLabel: "Too short",
        rawText: "   short text   ",
      }).success,
    ).toBe(false);

    expect(
      createProjectSourceInputSchema.safeParse({
        projectId: PROJ_A1,
        sourceType: "document",
        sourceLabel: "Too long",
        rawText: "X".repeat(MAX_SOURCE_TEXT_LENGTH + 1),
      }).success,
    ).toBe(false);

    // Empty update rejection
    expect(
      updateProjectSourceInputSchema.safeParse({
        projectId: PROJ_A1,
        sourceId: SRC_A1,
      }).success,
    ).toBe(false);

    await expect(
      service.updateProjectSource(
        { userId: USER_A, supabase },
        {
          projectId: PROJ_A1,
          sourceId: SRC_A1,
        },
      ),
    ).rejects.toThrow();

    // 2. Successful source creation returns replayed=false and invokes create_project_source RPC
    const created = await service.createProjectSource(
      { userId: USER_A, supabase, requestId: "req-src-create" },
      {
        projectId: PROJ_A1,
        sourceType: "document",
        sourceLabel: "  PRD v1  ",
        rawText:
          "\r\nDetailed product requirements covering authentication and RBAC.\t\r\n",
      },
    );
    expect(created.replayed).toBe(false);
    expect(created.source.sourceLabel).toBe("PRD v1");
    expect(created.source.rawText).toBe(
      "Detailed product requirements covering authentication and RBAC.",
    );
    expect(store.rpcCalls[0]).toEqual({
      fn: "create_project_source",
      params: {
        p_project_id: PROJ_A1,
        p_source_type: "document",
        p_source_label: "PRD v1",
        p_raw_text:
          "Detailed product requirements covering authentication and RBAC.",
      },
    });

    // 3. Idempotent replay with outer whitespace variants returns replayed=true & identical DB id
    const replayed = await service.createProjectSource(
      { userId: USER_A, supabase, requestId: "req-src-replay" },
      {
        projectId: PROJ_A1,
        sourceType: "document",
        sourceLabel: "\tPRD v1\n",
        rawText:
          "   Detailed product requirements covering authentication and RBAC.   ",
      },
    );
    expect(replayed.replayed).toBe(true);
    expect(replayed.source.id).toBe(created.source.id);

    // 4. Partial updates send only changed fields and preserve untouched fields
    const updatedLabel = await service.updateProjectSource(
      { userId: USER_A, supabase, requestId: "req-src-partial-label" },
      {
        projectId: PROJ_A1,
        sourceId: created.source.id,
        sourceLabel: "  PRD v1 Final  ",
      },
    );
    expect(updatedLabel.sourceLabel).toBe("PRD v1 Final");
    expect(updatedLabel.sourceType).toBe("document");
    expect(updatedLabel.rawText).toBe(created.source.rawText);

    const lastRpc = store.rpcCalls[store.rpcCalls.length - 1];
    expect(lastRpc).toEqual({
      fn: "update_project_source",
      params: {
        p_source_id: created.source.id,
        p_source_label: "PRD v1 Final",
      },
    });

    const updatedType = await service.updateProjectSource(
      { userId: USER_A, supabase, requestId: "req-src-partial-type" },
      {
        projectId: PROJ_A1,
        sourceId: created.source.id,
        sourceType: "email",
      },
    );
    expect(updatedType.sourceType).toBe("email");
    expect(updatedType.sourceLabel).toBe("PRD v1 Final");

    // Zero direct table INSERT/UPDATE performed on project_sources
    expect(store.sourceMutations).toHaveLength(0);
  });

  it("delegates capacity enforcement to Postgres so full-capacity duplicate retries replay cleanly", async () => {
    const supabase = createFakeSupabase(USER_A, store);

    // Fill PROJ_A1 up to 10/10 sources (SRC_A1 already exists -> add 9 more)
    const firstBatch: string[] = [];
    for (let i = 1; i <= MAX_ANALYSIS_SOURCES - 1; i++) {
      const res = await service.createProjectSource(
        { userId: USER_A, supabase },
        {
          projectId: PROJ_A1,
          sourceType: "note",
          sourceLabel: `Capacity Note #${i}`,
          rawText: `Requirement note ${i} with sufficient length for cap test.`,
        },
      );
      firstBatch.push(res.source.id);
    }

    // Retrying duplicate #1 at 10/10 capacity succeeds via idempotent replay
    const fullCountReplay = await service.createProjectSource(
      { userId: USER_A, supabase },
      {
        projectId: PROJ_A1,
        sourceType: "note",
        sourceLabel: "Capacity Note #1",
        rawText: "Requirement note 1 with sufficient length for cap test.",
      },
    );
    expect(fullCountReplay.replayed).toBe(true);
    expect(fullCountReplay.source.id).toBe(firstBatch[0]);

    // Attempting an 11th distinct source hits authoritative Postgres 422 cap
    await expect(
      service.createProjectSource(
        { userId: USER_A, supabase },
        {
          projectId: PROJ_A1,
          sourceType: "note",
          sourceLabel: "Eleventh Distinct Note",
          rawText: "Eleventh distinct source must fail 10-source cap.",
        },
      ),
    ).rejects.toThrowError(UnprocessableAppError);

    // Also test 180,000 aggregate character full-capacity duplicate replay
    store.sources = [
      {
        id: "55555555-5555-4555-8555-000000000001",
        project_id: PROJ_A1,
        owner_id: USER_A,
        source_type: "document",
        source_label: "Chunk 1",
        content_hash: md5Hex("a".repeat(45_000)),
        raw_text: "a".repeat(45_000),
        char_count: 45_000,
        created_at: "2026-12-07T10:00:00.000Z",
        updated_at: "2026-12-07T10:00:00.000Z",
      },
      {
        id: "55555555-5555-4555-8555-000000000002",
        project_id: PROJ_A1,
        owner_id: USER_A,
        source_type: "document",
        source_label: "Chunk 2",
        content_hash: md5Hex("b".repeat(45_000)),
        raw_text: "b".repeat(45_000),
        char_count: 45_000,
        created_at: "2026-12-07T10:01:00.000Z",
        updated_at: "2026-12-07T10:01:00.000Z",
      },
      {
        id: "55555555-5555-4555-8555-000000000003",
        project_id: PROJ_A1,
        owner_id: USER_A,
        source_type: "document",
        source_label: "Chunk 3",
        content_hash: md5Hex("c".repeat(45_000)),
        raw_text: "c".repeat(45_000),
        char_count: 45_000,
        created_at: "2026-12-07T10:02:00.000Z",
        updated_at: "2026-12-07T10:02:00.000Z",
      },
      {
        id: "55555555-5555-4555-8555-000000000004",
        project_id: PROJ_A1,
        owner_id: USER_A,
        source_type: "document",
        source_label: "Chunk 4",
        content_hash: md5Hex("d".repeat(45_000)),
        raw_text: "d".repeat(45_000),
        char_count: 45_000,
        created_at: "2026-12-07T10:03:00.000Z",
        updated_at: "2026-12-07T10:03:00.000Z",
      },
    ];

    const fullCharReplay = await service.createProjectSource(
      { userId: USER_A, supabase },
      {
        projectId: PROJ_A1,
        sourceType: "document",
        sourceLabel: "Chunk 1",
        rawText: "a".repeat(45_000),
      },
    );
    expect(fullCharReplay.replayed).toBe(true);
    expect(fullCharReplay.source.id).toBe(
      "55555555-5555-4555-8555-000000000001",
    );

    // Helper boundary check remains accurate for unrelated additions
    expect(
      checkProjectSourceLimits(
        [{ id: "s-1", charCount: MAX_AGGREGATE_SOURCE_TEXT_LENGTH - 10 }],
        "A".repeat(25),
      ).ok,
    ).toBe(false);
  });

  it("enforces archived lockouts, cross-project scoping, provenance immutability, DB errors, and RPC outage handling", async () => {
    const supabase = createFakeSupabase(USER_A, store);
    const consoleSpy = vi.spyOn(console, "error").mockImplementation(() => {});

    try {
      // Archived project rejects create & update (409)
      await expect(
        service.createProjectSource(
          { userId: USER_A, supabase },
          {
            projectId: PROJ_A3,
            sourceType: "note",
            sourceLabel: "Archived attempt",
            rawText: "Cannot attach source text to an archived workspace project.",
          },
        ),
      ).rejects.toThrowError(ConflictAppError);

      store.sources.push({
        id: "33333333-3333-4333-8333-999999999999",
        project_id: PROJ_A3,
        owner_id: USER_A,
        source_type: "note",
        source_label: "Pre-archive note",
        content_hash: md5Hex("Historical note prior to archiving project."),
        raw_text: "Historical note prior to archiving project.",
        char_count: 43,
        created_at: "2026-12-07T09:00:00.000Z",
        updated_at: "2026-12-07T09:00:00.000Z",
      });
      await expect(
        service.updateProjectSource(
          { userId: USER_A, supabase },
          {
            projectId: PROJ_A3,
            sourceId: "33333333-3333-4333-8333-999999999999",
            sourceLabel: "Updated after archive",
          },
        ),
      ).rejects.toThrowError(ConflictAppError);

      // Cross-user access rejects with 404 NOT_FOUND
      await expect(
        service.createProjectSource(
          { userId: USER_A, supabase },
          {
            projectId: PROJ_B1,
            sourceType: "note",
            sourceLabel: "Cross-user probe",
            rawText: "Should reject access to another user workspace cleanly.",
          },
        ),
      ).rejects.toThrowError(NotFoundAppError);

      await expect(
        service.updateProjectSource(
          { userId: USER_A, supabase },
          {
            projectId: PROJ_B1,
            sourceId: SRC_B1,
            sourceLabel: "Tampered",
          },
        ),
      ).rejects.toThrowError(NotFoundAppError);

      // Same-user cross-project sourceId mismatch MUST reject with 404 BEFORE calling update_project_source RPC
      const callsBeforeMismatch = store.rpcCalls.length;
      await expect(
        service.updateProjectSource(
          { userId: USER_A, supabase },
          {
            projectId: PROJ_A1,
            sourceId: SRC_A2,
            sourceLabel: "Cross-project source hijack attempt",
          },
        ),
      ).rejects.toThrowError(NotFoundAppError);
      expect(store.rpcCalls.length).toBe(callsBeforeMismatch);

      // Provenance immutability rejects updates to analyzed sources with 409 CONFLICT
      store.analyzedSourceIds.add(SRC_A1);
      await expect(
        service.updateProjectSource(
          { userId: USER_A, supabase },
          {
            projectId: PROJ_A1,
            sourceId: SRC_A1,
            sourceLabel: "Attempt edit after analysis",
          },
        ),
      ).rejects.toThrowError(ConflictAppError);

      // Database validation error translation ([VALIDATION_ERROR] -> 400)
      store.forcedRpcError = {
        fn: "create_project_source",
        error: {
          code: "P0001",
          message:
            "[VALIDATION_ERROR] Source label must be between 1 and 140 characters.",
        },
      };
      await expect(
        service.createProjectSource(
          { userId: USER_A, supabase },
          {
            projectId: PROJ_A1,
            sourceType: "note",
            sourceLabel: "Valid Label",
            rawText: "Valid text over twenty characters for testing RPC error.",
          },
        ),
      ).rejects.toThrowError(ValidationAppError);

      // Database unavailable (PGRST002 -> 503)
      store.forcedRpcError = {
        fn: "create_project_source",
        error: {
          code: "PGRST002",
          message: "Could not query the database for the schema cache",
        },
      };
      await expect(
        service.createProjectSource(
          { userId: USER_A, supabase },
          {
            projectId: PROJ_A1,
            sourceType: "note",
            sourceLabel: "Outage probe",
            rawText: "Valid text over twenty characters for testing 503.",
          },
        ),
      ).rejects.toThrowError(ServiceUnavailableAppError);

      // Missing/unavailable RPC function (PGRST202 -> opaque 500 AppError)
      store.forcedRpcError = {
        fn: "create_project_source",
        error: {
          code: "PGRST202",
          message:
            "Could not find the function public.create_project_source in schema cache",
        },
      };
      await expect(
        service.createProjectSource(
          { userId: USER_A, supabase },
          {
            projectId: PROJ_A1,
            sourceType: "note",
            sourceLabel: "Missing RPC probe",
            rawText: "Valid text over twenty characters for testing PGRST202.",
          },
        ),
      ).rejects.toThrowError(AppError);

      store.forcedRpcError = null;

      // Unexpected / malformed RPC payload -> safe 500 AppError
      store.forcedRpcData = {
        fn: "create_project_source",
        data: { unexpectedShape: true },
      };
      await expect(
        service.createProjectSource(
          { userId: USER_A, supabase },
          {
            projectId: PROJ_A1,
            sourceType: "note",
            sourceLabel: "Malformed create probe",
            rawText: "Valid text over twenty characters for malformed response.",
          },
        ),
      ).rejects.toThrowError(AppError);

      // Wrong projectId returned inside create_project_source payload -> 500 AppError
      store.forcedRpcData = {
        fn: "create_project_source",
        data: {
          replayed: false,
          source: {
            id: "88888888-8888-4888-8888-888888888888",
            projectId: PROJ_B1,
            sourceType: "note",
            sourceLabel: "Mismatch",
            contentHash: "abc",
            rawText: "Mismatched project returned in JSONB payload test.",
            charCount: 50,
            createdAt: "2026-12-07T12:00:00.000Z",
            updatedAt: "2026-12-07T12:00:00.000Z",
          },
        },
      };
      await expect(
        service.createProjectSource(
          { userId: USER_A, supabase },
          {
            projectId: PROJ_A1,
            sourceType: "note",
            sourceLabel: "Mismatch probe",
            rawText: "Valid text over twenty characters for project mismatch.",
          },
        ),
      ).rejects.toThrowError(AppError);

      // Unexpected update_project_source response (null) -> 500 AppError
      store.forcedRpcData = {
        fn: "update_project_source",
        data: null,
      };
      await expect(
        service.updateProjectSource(
          { userId: USER_A, supabase },
          {
            projectId: PROJ_A2,
            sourceId: SRC_A2,
            sourceLabel: "Malformed update",
          },
        ),
      ).rejects.toThrowError(AppError);
    } finally {
      consoleSpy.mockRestore();
    }

    // Confirm project service and source route never import or call service_role / createSupabaseAdminClient
    const serviceCode = fs.readFileSync(
      path.resolve(process.cwd(), "src/services/project.service.ts"),
      "utf8",
    );
    const routeCode = fs.readFileSync(
      path.resolve(
        process.cwd(),
        "src/app/api/projects/[projectId]/sources/route.ts",
      ),
      "utf8",
    );
    expect(serviceCode).not.toContain("createSupabaseAdminClient");
    expect(serviceCode).not.toContain("SUPABASE_SERVICE_ROLE_KEY");
    expect(routeCode).not.toContain("createSupabaseAdminClient");
    expect(routeCode).not.toContain("SUPABASE_SERVICE_ROLE_KEY");
  });

  it("handles UI source upsert without duplicates on replay, partial update diffs, and provenance notices", () => {
    const existing = [toCamelRpcSource(store.sources[0]!), toCamelRpcSource(store.sources[1]!)];

    // Replay matching SRC_A1 upserts in place with zero duplicate rows
    const replayed = {
      ...existing[0]!,
      updatedAt: "2026-12-07T14:00:00.000Z",
    };
    const afterReplay = upsertProjectSource(existing, replayed);
    expect(afterReplay).toHaveLength(existing.length);
    expect(afterReplay.filter((s) => s.id === SRC_A1)).toHaveLength(1);
    expect(afterReplay[0]?.updatedAt).toBe("2026-12-07T14:00:00.000Z");

    // New source prepends cleanly
    const brandNew = {
      ...existing[0]!,
      id: "99999999-9999-4999-8999-999999999999",
      sourceLabel: "Brand New",
    };
    const afterCreate = upsertProjectSource(afterReplay, brandNew);
    expect(afterCreate).toHaveLength(existing.length + 1);
    expect(afterCreate[0]?.id).toBe(brandNew.id);

    // Matching candidate detected even with leading/trailing whitespace
    const match = findMatchingExistingSource(afterCreate, {
      sourceType: "transcript",
      sourceLabel: "  Kickoff Call  ",
      rawText: `\r\n${existing[0]!.rawText}\t`,
    });
    expect(match?.id).toBe(SRC_A1);

    // Partial update helper skips no-op edits & emits only modified normalized fields
    expect(
      buildPartialSourceUpdatePayload(existing[0]!, {
        sourceType: "transcript",
        sourceLabel: "  Kickoff Call  ",
        rawText: `\t${existing[0]!.rawText}\n`,
      }),
    ).toEqual({ hasChanges: false });

    expect(
      buildPartialSourceUpdatePayload(existing[0]!, {
        sourceType: "email",
        sourceLabel: "  Kickoff Call  ",
        rawText: existing[0]!.rawText,
      }),
    ).toEqual({
      hasChanges: true,
      payload: {
        sourceId: SRC_A1,
        sourceType: "email",
      },
    });

    // Provenance immutability error helper detection & clear developer messaging
    expect(
      isProvenanceImmutabilityError(
        409,
        "Sources already referenced by analysis runs or requirement evidence cannot be modified.",
      ),
    ).toBe(true);
    expect(
      isProvenanceImmutabilityError(
        409,
        "Archived projects cannot modify client instruction sources.",
      ),
    ).toBe(false);
    expect(
      formatProvenanceImmutabilityNotice(
        "Sources already referenced by analysis runs or requirement evidence cannot be modified.",
      ),
    ).toContain("Add a new source entry");
  });

  it("translates database failures cleanly through handleDatabaseError", async () => {
    const supabase = createFakeSupabase(USER_A, store);
    const consoleSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      store.forcedError = {
        table: "projects",
        error: { code: "42501", message: "permission denied for table projects" },
      };
      await expect(
        service.createProject(
          { userId: USER_A, supabase, requestId: "req-db-403" },
          { name: "Fail 403", summary: "", rawInputText: "" },
        ),
      ).rejects.toThrowError(ForbiddenAppError);

      store.forcedError = {
        table: "projects",
        error: { code: "08006", message: "connection failure" },
      };
      await expect(
        service.listProjectsPaginated(
          { userId: USER_A, supabase, requestId: "req-db-503" },
          projectQuerySchema.parse({}),
        ),
      ).rejects.toThrowError(ServiceUnavailableAppError);
    } finally {
      consoleSpy.mockRestore();
    }
  });

  it("handles route authentication, CRUD, source endpoints, and errors end-to-end", async () => {
    // 1. Unauthenticated rejection
    mockRequireAuthenticatedUser.mockResolvedValue({
      ok: false,
      response: apiUnauthorized("Sign in required.", "req-unauth"),
    });

    const unauthPost = await createProjectRoute(
      new Request("http://localhost/api/projects", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-request-id": "req-unauth",
        },
        body: JSON.stringify({ name: "Blocked Project" }),
      }),
    );
    expect(unauthPost.status).toBe(401);

    // 2. Authenticated project create, list, detail, update, archive, and source read/blocked write
    const supabaseA = createFakeSupabase(USER_A, store);
    mockRequireAuthenticatedUser.mockResolvedValue({
      ok: true,
      user: { id: USER_A },
      supabase: supabaseA,
    });

    const createRes = await createProjectRoute(
      new Request("http://localhost/api/projects", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-request-id": "req-create",
        },
        body: JSON.stringify({
          name: "Route Created Project",
          clientName: "Route Client",
          summary: "Summary text",
          rawInputText: "Raw text body",
        }),
      }),
    );
    expect(createRes.status).toBe(201);
    const createBody = (await createRes.json()) as {
      ok: boolean;
      data: { project: { id: string; ownerId: string; status: string } };
      meta: { requestId?: string };
    };
    expect(createBody.ok).toBe(true);
    expect(createBody.data.project.ownerId).toBe(USER_A);
    expect(createBody.data.project.status).toBe("draft");
    expect(createBody.meta.requestId).toBe("req-create");

    const listRes = await listProjectsRoute(
      new Request("http://localhost/api/projects?status=draft&page=1&pageSize=10"),
    );
    expect(listRes.status).toBe(200);
    const listBody = (await listRes.json()) as {
      ok: boolean;
      data: {
        projects: Array<{ id: string; rawInputText: string }>;
        pagination: { totalItems: number };
      };
    };
    expect(listBody.ok).toBe(true);
    expect(listBody.data.projects.every((p) => p.rawInputText === "")).toBe(true);
    expect(listBody.data.pagination.totalItems).toBe(2);

    const detailRes = await getProjectDetailRoute(
      new Request(`http://localhost/api/projects/${PROJ_A1}`),
      { params: Promise.resolve({ projectId: PROJ_A1 }) },
    );
    expect(detailRes.status).toBe(200);
    const detailBody = (await detailRes.json()) as {
      ok: boolean;
      data: { project: { id: string }; sources: Array<{ id: string }> };
    };
    expect(detailBody.data.project.id).toBe(PROJ_A1);
    expect(detailBody.data.sources.map((s) => s.id)).toEqual([SRC_A1]);

    // Cross-user detail returns 404
    const crossDetailRes = await getProjectDetailRoute(
      new Request(`http://localhost/api/projects/${PROJ_B1}`),
      { params: Promise.resolve({ projectId: PROJ_B1 }) },
    );
    expect(crossDetailRes.status).toBe(404);

    // Sources GET returns saved sources cleanly; cross-user returns 404; POST stops cleanly with 501
    const srcGetRes = await listSourcesRoute(
      new Request(`http://localhost/api/projects/${PROJ_A1}/sources`),
      { params: Promise.resolve({ projectId: PROJ_A1 }) },
    );
    expect(srcGetRes.status).toBe(200);

    const crossSrcRes = await listSourcesRoute(
      new Request(`http://localhost/api/projects/${PROJ_B1}/sources`),
      { params: Promise.resolve({ projectId: PROJ_B1 }) },
    );
    expect(crossSrcRes.status).toBe(404);

    const srcPostRes = await postSourceRoute(
      new Request(`http://localhost/api/projects/${PROJ_A1}/sources`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-request-id": "req-src-post",
        },
        body: JSON.stringify({
          sourceType: "document",
          sourceLabel: "Spec Doc",
          rawText: "System requires single sign-on for workspace members.",
        }),
      }),
      { params: Promise.resolve({ projectId: PROJ_A1 }) },
    );
    expect(srcPostRes.status).toBe(201);
    const srcPostBody = (await srcPostRes.json()) as {
      ok: boolean;
      data: { source: { id: string; sourceLabel: string } };
      meta: { requestId?: string; replayed?: boolean };
    };
    expect(srcPostBody.ok).toBe(true);
    expect(srcPostBody.meta.replayed).toBe(false);
    expect(srcPostBody.meta.requestId).toBe("req-src-post");

    // Duplicate POST replays HTTP 200 + meta.replayed: true with identical source id
    const srcReplayRes = await postSourceRoute(
      new Request(`http://localhost/api/projects/${PROJ_A1}/sources`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-request-id": "req-src-replay-http",
        },
        body: JSON.stringify({
          sourceType: "document",
          sourceLabel: "  Spec Doc  ",
          rawText: "\r\nSystem requires single sign-on for workspace members.\t",
        }),
      }),
      { params: Promise.resolve({ projectId: PROJ_A1 }) },
    );
    expect(srcReplayRes.status).toBe(200);
    const srcReplayBody = (await srcReplayRes.json()) as {
      ok: boolean;
      data: { source: { id: string } };
      meta: { requestId?: string; replayed?: boolean };
    };
    expect(srcReplayBody.data.source.id).toBe(srcPostBody.data.source.id);
    expect(srcReplayBody.meta.replayed).toBe(true);
    expect(srcReplayBody.meta.requestId).toBe("req-src-replay-http");

    const srcPatchRes = await patchSourceRoute(
      new Request(`http://localhost/api/projects/${PROJ_A1}/sources`, {
        method: "PATCH",
        headers: {
          "Content-Type": "application/json",
          "x-request-id": "req-src-patch",
        },
        body: JSON.stringify({
          sourceId: SRC_A1,
          sourceLabel: "Updated label",
        }),
      }),
      { params: Promise.resolve({ projectId: PROJ_A1 }) },
    );
    expect(srcPatchRes.status).toBe(200);
    const srcPatchBody = (await srcPatchRes.json()) as {
      ok: boolean;
      data: { source: { id: string; sourceLabel: string } };
      meta: { requestId?: string };
    };
    expect(srcPatchBody.data.source.id).toBe(SRC_A1);
    expect(srcPatchBody.data.source.sourceLabel).toBe("Updated label");
    expect(srcPatchBody.meta.requestId).toBe("req-src-patch");

    // Cross-project sourceId in PATCH returns 404
    const crossProjPatchRes = await patchSourceRoute(
      new Request(`http://localhost/api/projects/${PROJ_A1}/sources`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          sourceId: SRC_A2,
          sourceLabel: "Wrong project",
        }),
      }),
      { params: Promise.resolve({ projectId: PROJ_A1 }) },
    );
    expect(crossProjPatchRes.status).toBe(404);

    // Provenance immutability error on PATCH returns 409 CONFLICT
    store.analyzedSourceIds.add(SRC_A1);
    const lockedPatchRes = await patchSourceRoute(
      new Request(`http://localhost/api/projects/${PROJ_A1}/sources`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          sourceId: SRC_A1,
          sourceLabel: "Edit locked source",
        }),
      }),
      { params: Promise.resolve({ projectId: PROJ_A1 }) },
    );
    expect(lockedPatchRes.status).toBe(409);

    // Archive route test
    const archiveRes = await patchProjectRoute(
      new Request(`http://localhost/api/projects/${PROJ_A1}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ status: "archived" }),
      }),
      { params: Promise.resolve({ projectId: PROJ_A1 }) },
    );
    expect(archiveRes.status).toBe(200);
    const archiveBody = (await archiveRes.json()) as {
      data: { project: { status: string } };
    };
    expect(archiveBody.data.project.status).toBe("archived");
  });
});
