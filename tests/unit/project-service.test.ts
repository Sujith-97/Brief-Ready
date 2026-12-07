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
  ConflictAppError,
  ForbiddenAppError,
  NotFoundAppError,
  ServiceUnavailableAppError,
  UnprocessableAppError,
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
  projectQuerySchema,
  updateProjectInputSchema,
  updateProjectSourceInputSchema,
} from "@/lib/validation";
import { NotImplementedServiceError, SupabaseProjectService } from "@/services";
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

interface InMemoryStore {
  projects: ProjectRow[];
  sources: ProjectSourceRow[];
  projectQueries: Array<{ columns: string; filters: Record<string, unknown> }>;
  sourceQueries: Array<{ columns: string; filters: Record<string, unknown> }>;
  forcedError: { table: string; error: { code: string; message: string } } | null;
}

function createFakeSupabase(
  activeUserId: string,
  store: InMemoryStore,
): AppSupabaseClient {
  return {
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
        content_hash: "hash-a1",
        raw_text: "  Client transcript line 1\n  Line 2 with exact formatting preserved. ",
        char_count: 72,
        created_at: "2026-12-07T11:00:00.000Z",
        updated_at: "2026-12-07T11:00:00.000Z",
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
    projectQueries: [],
    sourceQueries: [],
    forcedError: null,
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
      "  Client transcript line 1\n  Line 2 with exact formatting preserved. ",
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

  it("validates source types, length limits, and aggregate project caps, stopping before unsupported source DML", async () => {
    const supabase = createFakeSupabase(USER_A, store);

    // Disallows clarification type in standalone source schema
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

    // Too short (< 20 trimmed chars) / too long (> 50,000 chars)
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

    expect(updateProjectSourceInputSchema.safeParse({
      projectId: PROJ_A1,
      sourceId: SRC_A1,
    }).success).toBe(false);

    // Aggregate limit (180,000) & 10-source cap
    const nineLargeSources = Array.from({ length: MAX_ANALYSIS_SOURCES - 1 }, (_, i) => ({
      id: `s-${i}`,
      charCount: 18_000,
    }));
    const underCap = checkProjectSourceLimits(nineLargeSources, "A".repeat(18_000));
    expect(underCap.ok).toBe(true);

    const overAggregate = checkProjectSourceLimits(
      [{ id: "s-1", charCount: MAX_AGGREGATE_SOURCE_TEXT_LENGTH - 10 }],
      "A".repeat(25),
    );
    expect(overAggregate.ok).toBe(false);

    const tenExisting = Array.from({ length: MAX_ANALYSIS_SOURCES }, (_, i) => ({
      id: `s-${i}`,
      charCount: 100,
    }));
    expect(checkProjectSourceLimits(tenExisting, "A".repeat(30)).ok).toBe(false);
    // Updating one of the 10 existing sources stays within 10 count
    expect(
      checkProjectSourceLimits(tenExisting, "A".repeat(30), "s-0").ok,
    ).toBe(true);

    // Service stops standalone source write per Section 10 with NotImplementedServiceError (501)
    await expect(
      service.createProjectSource(
        { userId: USER_A, supabase },
        {
          projectId: PROJ_A1,
          sourceType: "document",
          sourceLabel: "PRD v1",
          rawText: "Detailed product requirements covering authentication and RBAC.",
        },
      ),
    ).rejects.toThrowError(NotImplementedServiceError);

    // Archived project blocks source write upfront (409)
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

    // Cross-user project source access rejected with 404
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
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          sourceType: "document",
          sourceLabel: "Spec Doc",
          rawText: "System requires single sign-on for workspace members.",
        }),
      }),
      { params: Promise.resolve({ projectId: PROJ_A1 }) },
    );
    expect(srcPostRes.status).toBe(501);

    const srcPatchRes = await patchSourceRoute(
      new Request(`http://localhost/api/projects/${PROJ_A1}/sources`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          sourceId: SRC_A1,
          sourceLabel: "Updated label",
        }),
      }),
      { params: Promise.resolve({ projectId: PROJ_A1 }) },
    );
    expect(srcPatchRes.status).toBe(501);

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
