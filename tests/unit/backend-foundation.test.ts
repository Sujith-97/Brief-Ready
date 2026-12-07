import fs from "node:fs";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { mockCookies, mockCreateServerClient } = vi.hoisted(() => ({
  mockCookies: vi.fn(),
  mockCreateServerClient: vi.fn(),
}));

vi.mock("next/headers", () => ({
  cookies: () => mockCookies(),
}));

vi.mock("@supabase/ssr", () => ({
  createServerClient: (...args: unknown[]) => mockCreateServerClient(...args),
}));

import { translateDatabaseError } from "@/lib/api/db-errors";
import {
  AppError,
  ConfigurationAppError,
  ForbiddenAppError,
  NotFoundAppError,
  UnauthorizedAppError,
  sanitizeErrorForLog,
  sanitizeErrorMessage,
} from "@/lib/api/errors";
import { handleRouteError } from "@/lib/api/handler";
import { assertResourceOwnership, getAuthenticatedUser, requireAuthenticatedUser } from "@/lib/auth/session";
import type { AppSupabaseClient } from "@/lib/supabase/server";
import {
  SupabaseBriefService,
  SupabaseChecklistService,
  SupabaseClarificationService,
  SupabaseDomainService,
  SupabaseProjectService,
  SupabaseReadinessService,
  SupabaseRequirementService,
  briefService,
  checklistService,
  clarificationService,
  createServiceContext,
  projectService,
  readinessService,
  requireServiceSupabaseClient,
  requirementService,
  type ServiceContext,
} from "@/services";
import { GET as listProjectsRoute } from "@/app/api/projects/route";

class TestDomainService extends SupabaseDomainService {
  exposeClient(ctx: ServiceContext) {
    return this.getDatabaseClient(ctx);
  }

  exposeAuthContext(ctx: ServiceContext) {
    return this.getAuthenticatedContext(ctx);
  }

  exposeOwnership(ownerId: string | null | undefined, ctx: ServiceContext) {
    return this.assertOwnership(ownerId, ctx);
  }

  exposeUnwrapSingle<T>(
    result: { data: T | null; error: { code?: string; message?: string } | null },
    operation: string,
    requestId?: string,
  ) {
    return this.unwrapSingleResult(result, operation, requestId);
  }

  exposeUnwrapNullable<T>(
    result: { data: T | null; error: { code?: string; message?: string } | null },
    operation: string,
    requestId?: string,
  ) {
    return this.unwrapNullableResult(result, operation, requestId);
  }

  exposeUnwrapList<T>(
    result: { data: T[] | null; error: { code?: string; message?: string } | null },
    operation: string,
    requestId?: string,
  ) {
    return this.unwrapListResult(result, operation, requestId);
  }
}

describe("P4.1 authentication and ServiceContext foundation", () => {
  const envSnapshot = {
    NEXT_PUBLIC_SUPABASE_URL: process.env.NEXT_PUBLIC_SUPABASE_URL,
    NEXT_PUBLIC_SUPABASE_ANON_KEY: process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY,
  };

  beforeEach(() => {
    vi.clearAllMocks();
    process.env.NEXT_PUBLIC_SUPABASE_URL = "https://example-project.supabase.co";
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = "anon-public-test-key";
    mockCookies.mockResolvedValue({
      getAll: () => [{ name: "sb-access-token", value: "token-abc" }],
      set: vi.fn(),
    });
  });

  afterEach(() => {
    if (envSnapshot.NEXT_PUBLIC_SUPABASE_URL === undefined) {
      delete process.env.NEXT_PUBLIC_SUPABASE_URL;
    } else {
      process.env.NEXT_PUBLIC_SUPABASE_URL = envSnapshot.NEXT_PUBLIC_SUPABASE_URL;
    }
    if (envSnapshot.NEXT_PUBLIC_SUPABASE_ANON_KEY === undefined) {
      delete process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
    } else {
      process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = envSnapshot.NEXT_PUBLIC_SUPABASE_ANON_KEY;
    }
  });

  it("creates a fresh per-request SSR Supabase client and injects user + client into ServiceContext", async () => {
    const client1 = {
      auth: {
        getUser: vi.fn().mockResolvedValue({
          data: { user: { id: "user-1" } },
          error: null,
        }),
      },
    };
    const client2 = {
      auth: {
        getUser: vi.fn().mockResolvedValue({
          data: { user: { id: "user-2" } },
          error: null,
        }),
      },
    };

    mockCreateServerClient
      .mockReturnValueOnce(client1)
      .mockReturnValueOnce(client2);

    const auth1 = await requireAuthenticatedUser("req-auth-1");
    const auth2 = await requireAuthenticatedUser("req-auth-2");

    expect(auth1.ok).toBe(true);
    expect(auth2.ok).toBe(true);
    if (!auth1.ok || !auth2.ok) return;

    expect(auth1.supabase).toBe(client1);
    expect(auth2.supabase).toBe(client2);
    expect(auth1.supabase).not.toBe(auth2.supabase);

    const ctx = createServiceContext(auth1, "req-auth-1");
    expect(ctx).toEqual({
      userId: "user-1",
      supabase: client1,
      requestId: "req-auth-1",
    });
  });

  it("rejects unauthenticated and unconfigured requests cleanly while preserving requestId", async () => {
    mockCreateServerClient.mockReturnValue({
      auth: {
        getUser: vi.fn().mockResolvedValue({
          data: { user: null },
          error: { message: "JWT expired" },
        }),
      },
    });

    const unauthState = await getAuthenticatedUser();
    expect(unauthState).toEqual({ status: "unauthenticated" });

    const unauthRes = await requireAuthenticatedUser("req-unauth-401");
    expect(unauthRes.ok).toBe(false);
    if (!unauthRes.ok) {
      expect(unauthRes.response.status).toBe(401);
      expect(unauthRes.response.headers.get("x-request-id")).toBe("req-unauth-401");
      const body = (await unauthRes.response.json()) as {
        ok: boolean;
        error: { code: string };
        meta: { requestId?: string };
      };
      expect(body.ok).toBe(false);
      expect(body.error.code).toBe("UNAUTHORIZED");
      expect(body.meta.requestId).toBe("req-unauth-401");
    }

    delete process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
    const unconfigured = await requireAuthenticatedUser("req-unconf-503");
    expect(unconfigured.ok).toBe(false);
    if (!unconfigured.ok) {
      expect(unconfigured.response.status).toBe(503);
      expect(unconfigured.response.headers.get("x-request-id")).toBe("req-unconf-503");
    }
  });

  it("enforces fail-closed ServiceContext guard and never accesses createSupabaseAdminClient", () => {
    expect(() =>
      requireServiceSupabaseClient({
        userId: "",
        supabase: {} as AppSupabaseClient,
      }),
    ).toThrowError(UnauthorizedAppError);

    expect(() =>
      requireServiceSupabaseClient({
        userId: "user-123",
        supabase: undefined as unknown as AppSupabaseClient,
      }),
    ).toThrowError(ConfigurationAppError);

    const ownershipFail = assertResourceOwnership("owner-a", "owner-b", "req-own");
    expect(ownershipFail.ok).toBe(false);
    if (!ownershipFail.ok) {
      expect(ownershipFail.response.status).toBe(404);
      expect(ownershipFail.response.headers.get("x-request-id")).toBe("req-own");
    }

    const srcRoot = path.resolve(process.cwd(), "src");
    const routeAndServiceFiles = [
      ...walkTsFiles(path.join(srcRoot, "services")),
      ...walkTsFiles(path.join(srcRoot, "app/api")),
    ];
    for (const filePath of routeAndServiceFiles) {
      const content = fs.readFileSync(filePath, "utf8");
      expect(content).not.toContain("createSupabaseAdminClient");
      expect(content).not.toContain("SUPABASE_SERVICE_ROLE_KEY");
    }

    const browserClient = fs.readFileSync(
      path.join(srcRoot, "lib/supabase/client.ts"),
      "utf8",
    );
    const publicEnv = fs.readFileSync(path.join(srcRoot, "lib/env.ts"), "utf8");
    expect(browserClient).not.toContain("SERVICE_ROLE");
    expect(publicEnv).not.toContain("SERVICE_ROLE");
    expect(publicEnv).not.toContain("GEMINI_API_KEY");
  });
});

describe("P4.1 centralized PostgreSQL and PostgREST error translation", () => {
  it("translates every documented SQLSTATE and RPC tag with safe client messages and requestId", async () => {
    const cases: Array<{
      name: string;
      input: unknown;
      expectedStatus: number;
      expectedCode: string;
      forbiddenSubstrings?: string[];
    }> = [
      {
        name: "P0002",
        input: { code: "P0002", message: "Row not found in table secret_tbl" },
        expectedStatus: 404,
        expectedCode: "NOT_FOUND",
        forbiddenSubstrings: ["secret_tbl"],
      },
      {
        name: "[NOT_FOUND] tag over P0001",
        input: { code: "P0001", message: "[NOT_FOUND] Requested project was not found." },
        expectedStatus: 404,
        expectedCode: "NOT_FOUND",
      },
      {
        name: "P0001 untagged conflict",
        input: { code: "P0001", message: "Conflict on analysis_run_sources internal row" },
        expectedStatus: 409,
        expectedCode: "CONFLICT",
        forbiddenSubstrings: ["analysis_run_sources"],
      },
      {
        name: "[CONFLICT] tag",
        input: {
          code: "P0001",
          message: "[CONFLICT] Archived projects cannot start new analysis runs.",
        },
        expectedStatus: 409,
        expectedCode: "CONFLICT",
      },
      {
        name: "[VALIDATION_ERROR] tag over P0001",
        input: {
          code: "P0001",
          message: "[VALIDATION_ERROR] Analysis runs require between 1 and 10 sources.",
        },
        expectedStatus: 400,
        expectedCode: "VALIDATION_ERROR",
      },
      {
        name: "[UNPROCESSABLE_ENTITY] tag over P0001",
        input: {
          code: "P0001",
          message:
            "[UNPROCESSABLE_ENTITY] Only approved requirements may appear in brief.",
        },
        expectedStatus: 422,
        expectedCode: "UNPROCESSABLE_ENTITY",
      },
      {
        name: "[UNAUTHORIZED] tag over P0001",
        input: { code: "P0001", message: "[UNAUTHORIZED] Authentication required." },
        expectedStatus: 401,
        expectedCode: "UNAUTHORIZED",
      },
      {
        name: "23505 unique violation",
        input: {
          code: "23505",
          message: 'duplicate key value violates unique constraint "projects_pkey"',
          details: "Key (id)=(uuid) already exists.",
        },
        expectedStatus: 409,
        expectedCode: "CONFLICT",
        forbiddenSubstrings: ["projects_pkey", "duplicate key", "Key (id)"],
      },
      {
        name: "23503 foreign-key violation",
        input: {
          code: "23503",
          message:
            'update or delete on table "projects" violates foreign key constraint "analysis_runs_project_id_fkey"',
          details: 'Key (id)=(uuid) is still referenced from table "analysis_runs".',
        },
        expectedStatus: 409,
        expectedCode: "CONFLICT",
        forbiddenSubstrings: ["analysis_runs_project_id_fkey", "still referenced"],
      },
      {
        name: "23514 check violation",
        input: {
          code: "23514",
          message:
            'new row for relation "requirements" violates check constraint "chk_requirements_title_nonempty"',
        },
        expectedStatus: 422,
        expectedCode: "UNPROCESSABLE_ENTITY",
        forbiddenSubstrings: ["chk_requirements_title_nonempty", "requirements"],
      },
      {
        name: "22P02 invalid text representation",
        input: {
          code: "22P02",
          message: 'invalid input syntax for type uuid: "not-a-uuid"',
        },
        expectedStatus: 400,
        expectedCode: "VALIDATION_ERROR",
        forbiddenSubstrings: ["invalid input syntax", "not-a-uuid"],
      },
      {
        name: "42501 insufficient privilege / RLS denial",
        input: {
          code: "42501",
          message: 'new row violates row-level security policy for table "requirements"',
        },
        expectedStatus: 403,
        expectedCode: "FORBIDDEN",
        forbiddenSubstrings: ["row-level security", "requirements"],
      },
      {
        name: "PGRST116 zero rows",
        input: {
          code: "PGRST116",
          message: "JSON object requested, multiple (or no) rows returned",
          details: "The result contains 0 rows",
        },
        expectedStatus: 404,
        expectedCode: "NOT_FOUND",
      },
      {
        name: "08006 infrastructure outage does not become validation error",
        input: {
          code: "08006",
          message: "connection failed postgres://admin:supersecret@db.internal:5432/postgres",
        },
        expectedStatus: 503,
        expectedCode: "SERVICE_UNAVAILABLE",
        forbiddenSubstrings: ["supersecret", "db.internal", "postgres://"],
      },
    ];

    const consoleSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      for (const tc of cases) {
        const res = handleRouteError(tc.input, `req-${tc.name}`);
        expect(res.status, tc.name).toBe(tc.expectedStatus);
        expect(res.headers.get("x-request-id"), tc.name).toBe(`req-${tc.name}`);

        const body = (await res.json()) as {
          ok: boolean;
          error: { code: string; message: string; details?: unknown };
          meta: { requestId?: string };
        };
        expect(body.ok, tc.name).toBe(false);
        expect(body.error.code, tc.name).toBe(tc.expectedCode);
        expect(body.meta.requestId, tc.name).toBe(`req-${tc.name}`);
        expect(body.error.details, tc.name).toBeUndefined();

        for (const forbidden of tc.forbiddenSubstrings ?? []) {
          expect(JSON.stringify(body), tc.name).not.toContain(forbidden);
        }
      }
    } finally {
      consoleSpy.mockRestore();
    }
  });

  it("keeps unknown errors opaque (500 INTERNAL_ERROR), strips leaked SQL in tags, and redacts log secrets", async () => {
    const taggedLeak = translateDatabaseError({
      code: "P0001",
      message: '[CONFLICT] relation "private_table" violates constraint "uq_x" DETAIL: secret',
    });
    expect(taggedLeak).not.toBeNull();
    expect(taggedLeak?.status).toBe(409);
    expect(taggedLeak?.message).not.toContain("private_table");
    expect(taggedLeak?.message).not.toContain("DETAIL:");

    const consoleSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      const unknownPg = {
        code: "XX000",
        message:
          "unexpected corruption postgresql://dbuser:topsecret@10.0.0.1:5432/db?key=AIzaLeak999999999",
        details: "DETAIL: secret row contents",
      };
      const unknownRes = handleRouteError(unknownPg, "req-unknown-pg");
      const unknownBody = (await unknownRes.json()) as {
        error: { code: string; message: string; details?: unknown };
        meta: { requestId?: string };
      };
      expect(unknownRes.status).toBe(500);
      expect(unknownBody.error.code).toBe("INTERNAL_ERROR");
      expect(unknownBody.error.message).toBe("An unexpected server error occurred.");
      expect(unknownBody.error.details).toBeUndefined();
      expect(unknownBody.meta.requestId).toBe("req-unknown-pg");

      const serializedLogs = JSON.stringify(consoleSpy.mock.calls);
      expect(serializedLogs).not.toContain("topsecret");
      expect(serializedLogs).not.toContain("AIzaLeak999999999");

      const multiRowPgrst = handleRouteError(
        {
          code: "PGRST116",
          message: "JSON object requested, multiple (or no) rows returned",
          details: "The result contains 2 rows",
        },
        "req-multi-row",
      );
      expect(multiRowPgrst.status).toBe(500);
    } finally {
      consoleSpy.mockRestore();
    }

    expect(
      sanitizeErrorMessage("Error connecting to postgresql://user:pass@host:5432/db"),
    ).toBe("Error connecting to postgresql://[REDACTED]");

    const plainDbLog = sanitizeErrorForLog({
      code: "23505",
      message: "duplicate key Bearer tok_secret DETAIL: secret key",
    });
    expect(plainDbLog.code).toBe("23505");
    expect(plainDbLog.message).not.toContain("tok_secret");
    expect(plainDbLog.message).not.toContain("secret key");
  });
});

describe("P4.1 service foundation conventions and route injection", () => {
  it("provides uniform SupabaseDomainService helpers, ownership masking, and DI error translation", () => {
    const fakeSupabase = { from: vi.fn(), rpc: vi.fn() } as unknown as AppSupabaseClient;
    const ctx = createServiceContext(
      { user: { id: "user-abc" }, supabase: fakeSupabase },
      "req-svc-1",
    );

    const svc = new TestDomainService();
    expect(svc.exposeClient(ctx)).toBe(fakeSupabase);
    expect(svc.exposeAuthContext(ctx)).toEqual({
      userId: "user-abc",
      supabase: fakeSupabase,
      requestId: "req-svc-1",
    });

    expect(() => svc.exposeOwnership("user-abc", ctx)).not.toThrow();
    expect(() => svc.exposeOwnership("other-user", ctx)).toThrowError(
      NotFoundAppError,
    );
    expect(() => svc.exposeOwnership(null, ctx)).toThrowError(NotFoundAppError);

    expect(
      svc.exposeUnwrapSingle({ data: { id: "1" }, error: null }, "load item", "req-svc-1"),
    ).toEqual({ id: "1" });
    expect(() =>
      svc.exposeUnwrapSingle({ data: null, error: null }, "load missing item", "req-svc-1"),
    ).toThrowError(NotFoundAppError);
    expect(
      svc.exposeUnwrapNullable({ data: null, error: null }, "maybe item", "req-svc-1"),
    ).toBeNull();
    expect(
      svc.exposeUnwrapList({ data: null, error: null }, "list items", "req-svc-1"),
    ).toEqual([]);

    const consoleSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      expect(() =>
        svc.exposeUnwrapSingle(
          {
            data: null,
            error: { code: "42501", message: "permission denied for table requirements" },
          },
          "insert item",
          "req-svc-403",
        ),
      ).toThrowError(ForbiddenAppError);

      expect(() =>
        svc.exposeUnwrapSingle(
          { data: null, error: { code: "XX000", message: "boom" } },
          "unknown query",
          "req-svc-500",
        ),
      ).toThrowError(AppError);

      const customDiService = new TestDomainService({
        translateError: () => new NotFoundAppError("Custom translated not found"),
      });
      expect(() =>
        customDiService.exposeUnwrapSingle(
          { data: null, error: { code: "23505", message: "dup" } },
          "di op",
        ),
      ).toThrowError(NotFoundAppError);
    } finally {
      consoleSpy.mockRestore();
    }
  });

  it("ensures all concrete domain services extend SupabaseDomainService cleanly", () => {
    expect(projectService).toBeInstanceOf(SupabaseDomainService);
    expect(projectService).toBeInstanceOf(SupabaseProjectService);
    expect(requirementService).toBeInstanceOf(SupabaseDomainService);
    expect(requirementService).toBeInstanceOf(SupabaseRequirementService);
    expect(clarificationService).toBeInstanceOf(SupabaseDomainService);
    expect(clarificationService).toBeInstanceOf(SupabaseClarificationService);
    expect(briefService).toBeInstanceOf(SupabaseDomainService);
    expect(briefService).toBeInstanceOf(SupabaseBriefService);
    expect(checklistService).toBeInstanceOf(SupabaseDomainService);
    expect(checklistService).toBeInstanceOf(SupabaseChecklistService);
    expect(readinessService).toBeInstanceOf(SupabaseDomainService);
    expect(readinessService).toBeInstanceOf(SupabaseReadinessService);
  });

  it("propagates authenticated SSR supabase client and requestId through API routes into services", async () => {
    const prevUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
    const prevKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
    const fakeSupabase = {
      auth: {
        getUser: vi.fn().mockResolvedValue({
          data: { user: { id: "user-route-1" } },
          error: null,
        }),
      },
    };
    process.env.NEXT_PUBLIC_SUPABASE_URL = "https://example-project.supabase.co";
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = "anon-public-test-key";
    mockCookies.mockResolvedValue({ getAll: () => [] });
    mockCreateServerClient.mockReturnValueOnce(fakeSupabase);

    const listSpy = vi
      .spyOn(projectService, "listProjectsPaginated")
      .mockResolvedValueOnce({
        projects: [],
        pagination: {
          page: 1,
          pageSize: 20,
          totalItems: 0,
          totalPages: 0,
          hasMore: false,
        },
      });

    try {
      const req = new Request("http://localhost/api/projects", {
        headers: { "x-request-id": "req-di-check-1" },
      });
      const res = await listProjectsRoute(req);
      expect(res.status).toBe(200);
      expect(res.headers.get("x-request-id")).toBe("req-di-check-1");

      expect(listSpy).toHaveBeenCalledTimes(1);
      expect(listSpy).toHaveBeenCalledWith(
        {
          userId: "user-route-1",
          supabase: fakeSupabase,
          requestId: "req-di-check-1",
        },
        { page: 1, pageSize: 20 },
      );
    } finally {
      listSpy.mockRestore();
      if (prevUrl === undefined) {
        delete process.env.NEXT_PUBLIC_SUPABASE_URL;
      } else {
        process.env.NEXT_PUBLIC_SUPABASE_URL = prevUrl;
      }
      if (prevKey === undefined) {
        delete process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
      } else {
        process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = prevKey;
      }
    }
  });
});

function walkTsFiles(dir: string): string[] {
  const entries = fs.readdirSync(dir, { withFileTypes: true });
  const files: string[] = [];
  for (const entry of entries) {
    const fullPath = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      files.push(...walkTsFiles(fullPath));
    } else if (entry.isFile() && /\.(ts|tsx)$/.test(entry.name)) {
      files.push(fullPath);
    }
  }
  return files;
}
