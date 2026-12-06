import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { GET as getHealth } from "@/app/api/health/route";
import { uuidSchema } from "@/lib/validation";

const mockGetAuthenticatedUser = vi.fn();
const mockGetPublicEnv = vi.fn();
const mockGetServerEnv = vi.fn();
const mockCreateSupabaseAdminClient = vi.fn();
const mockCreateSupabaseServerClient = vi.fn();

vi.mock("@/lib/auth/session", () => ({
  getAuthenticatedUser: () => mockGetAuthenticatedUser(),
}));

vi.mock("@/lib/env", () => ({
  getPublicEnv: () => mockGetPublicEnv(),
}));

vi.mock("@/lib/env.server", () => ({
  getServerEnv: () => mockGetServerEnv(),
}));

vi.mock("@/lib/supabase/server", () => ({
  createSupabaseAdminClient: () => mockCreateSupabaseAdminClient(),
  createSupabaseServerClient: () => mockCreateSupabaseServerClient(),
}));

function buildMockSupabaseClient(
  handler: (table: string) => Promise<{ error: unknown }> | { error: unknown },
) {
  return {
    from: (table: string) => ({
      select: () => ({
        limit: () => handler(table),
      }),
    }),
  };
}

describe("GET /api/health", () => {
  beforeEach(() => {
    mockGetAuthenticatedUser.mockReset();
    mockGetPublicEnv.mockReset();
    mockGetServerEnv.mockReset();
    mockCreateSupabaseAdminClient.mockReset();
    mockCreateSupabaseServerClient.mockReset();

    mockGetAuthenticatedUser.mockResolvedValue({ status: "unauthenticated" });
    mockGetPublicEnv.mockReturnValue({
      appUrl: "http://localhost:3000",
      supabaseUrl: "https://example.supabase.co",
      supabaseAnonKey: "anon-key",
      isSupabaseConfigured: true,
    });
    mockGetServerEnv.mockReturnValue({
      supabaseServiceRoleKey: "service-role-key",
      geminiApiKey: "gemini-key",
      geminiModel: "gemini-2.5-flash",
      isGeminiConfigured: true,
      isSupabaseAdminConfigured: true,
    });
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("returns minimal public health info in production when unauthenticated", async () => {
    vi.stubEnv("NODE_ENV", "production");

    const res = await getHealth(
      new Request("http://localhost/api/health", {
        headers: { "x-request-id": "bad-id" },
      }),
    );
    const body = (await res.json()) as {
      ok: boolean;
      data: Record<string, unknown>;
      meta: { requestId?: string };
    };

    expect(res.status).toBe(200);
    expect(body.ok).toBe(true);
    expect(body.data).toEqual({ status: "ok" });
    expect(body.data.env).toBeUndefined();
    expect(body.data.database).toBeUndefined();
    expect(uuidSchema.safeParse(body.meta.requestId).success).toBe(true);
  });

  it("returns minimal public health info in production for non-admin users", async () => {
    vi.stubEnv("NODE_ENV", "production");
    mockGetAuthenticatedUser.mockResolvedValue({
      status: "authenticated",
      user: { id: "user-1", app_metadata: { role: "developer" } },
    });

    const res = await getHealth(new Request("http://localhost/api/health"));
    const body = (await res.json()) as {
      ok: boolean;
      data: Record<string, unknown>;
    };

    expect(res.status).toBe(200);
    expect(body.data).toEqual({ status: "ok" });
  });

  it("returns detailed diagnostics in production only for authenticated admins", async () => {
    vi.stubEnv("NODE_ENV", "production");
    mockGetAuthenticatedUser.mockResolvedValue({
      status: "authenticated",
      user: { id: "admin-1", app_metadata: { role: "admin" } },
    });
    mockCreateSupabaseAdminClient.mockReturnValue(
      buildMockSupabaseClient(async () => ({ error: null })),
    );

    const validId = "22222222-2222-4222-8222-222222222222";
    const res = await getHealth(
      new Request("http://localhost/api/health", {
        headers: { "x-request-id": validId },
      }),
    );
    const body = (await res.json()) as {
      ok: boolean;
      data: {
        status: string;
        env: { supabasePublicConfigured: boolean };
        database: { status: string; checkedTables: number; missingTables: string[] };
      };
      meta: { requestId?: string };
    };

    expect(res.status).toBe(200);
    expect(body.data.status).toBe("ok");
    expect(body.data.env.supabasePublicConfigured).toBe(true);
    expect(body.data.database).toEqual({
      status: "reachable",
      checkedTables: 10,
      missingTables: [],
    });
    expect(body.meta.requestId).toBe(validId);
  });

  it("distinguishes missing tables from permission errors, network failures, and other DB errors in development", async () => {
    vi.stubEnv("NODE_ENV", "development");

    // 1. Partial missing tables (PGRST205 / 42P01 on 3 of 10 tables) -> migration_pending
    mockCreateSupabaseAdminClient.mockReturnValue(
      buildMockSupabaseClient(async (table) => {
        if (table === "requirements") {
          return { error: { code: "PGRST205", message: "Could not find the table" } };
        }
        if (table === "analysis_runs") {
          return { error: { code: "PGRST205", message: "Could not find the table" } };
        }
        if (table === "checklist_tasks") {
          return { error: { code: "42P01", message: 'relation "public.checklist_tasks" does not exist' } };
        }
        return { error: null };
      }),
    );
    let res = await getHealth(new Request("http://localhost/api/health"));
    let body = (await res.json()) as {
      data: {
        status: string;
        database: { status: string; checkedTables: number; missingTables: string[] };
      };
    };
    expect(body.data.status).toBe("degraded");
    expect(body.data.database.status).toBe("migration_pending");
    expect(body.data.database.checkedTables).toBe(10);
    expect(body.data.database.missingTables).toEqual([
      "requirements",
      "analysis_runs",
      "checklist_tasks",
    ]);

    // 2. Early termination on permission error (42501 on table #2) -> checkedTables === 2
    const permissionProbeSpy = vi.fn(async (table: string) =>
      table === "requirements"
        ? { error: { code: "42501", message: "permission denied for table requirements" } }
        : { error: null },
    );
    mockCreateSupabaseAdminClient.mockReturnValue(
      buildMockSupabaseClient(permissionProbeSpy),
    );
    res = await getHealth(new Request("http://localhost/api/health"));
    body = (await res.json()) as typeof body;
    expect(permissionProbeSpy).toHaveBeenCalledTimes(2);
    expect(body.data.database.status).toBe("permission_denied");
    expect(body.data.database.checkedTables).toBe(2);
    expect(body.data.database.missingTables).toEqual([]);

    // 3. Early termination on network failure after 1 missing table -> checkedTables === 2
    const networkProbeSpy = vi.fn(async (table: string) => {
      if (table === "projects") {
        return { error: { code: "PGRST205", message: "Could not find the table" } };
      }
      throw new TypeError("fetch failed");
    });
    mockCreateSupabaseAdminClient.mockReturnValue(
      buildMockSupabaseClient(networkProbeSpy),
    );
    res = await getHealth(new Request("http://localhost/api/health"));
    body = (await res.json()) as typeof body;
    expect(networkProbeSpy).toHaveBeenCalledTimes(2);
    expect(body.data.database.status).toBe("network_error");
    expect(body.data.database.checkedTables).toBe(2);
    expect(body.data.database.missingTables).toEqual(["projects"]);

    // 4. Early termination on other DB error on table #1 -> checkedTables === 1
    const dbErrorProbeSpy = vi.fn(async () => ({
      error: { code: "08006", message: "connection failure" },
    }));
    mockCreateSupabaseAdminClient.mockReturnValue(
      buildMockSupabaseClient(dbErrorProbeSpy),
    );
    res = await getHealth(new Request("http://localhost/api/health"));
    body = (await res.json()) as typeof body;
    expect(dbErrorProbeSpy).toHaveBeenCalledTimes(1);
    expect(body.data.database.status).toBe("database_error");
    expect(body.data.database.checkedTables).toBe(1);
    expect(body.data.database.missingTables).toEqual([]);
  });

  it("reports not_configured in development when Supabase env vars are missing", async () => {
    vi.stubEnv("NODE_ENV", "development");
    mockGetPublicEnv.mockReturnValue({
      appUrl: "http://localhost:3000",
      supabaseUrl: null,
      supabaseAnonKey: null,
      isSupabaseConfigured: false,
    });
    mockGetServerEnv.mockReturnValue({
      supabaseServiceRoleKey: null,
      geminiApiKey: null,
      geminiModel: "gemini-2.5-flash",
      isGeminiConfigured: false,
      isSupabaseAdminConfigured: false,
    });

    const res = await getHealth(new Request("http://localhost/api/health"));
    const body = (await res.json()) as {
      data: {
        status: string;
        env: {
          supabasePublicConfigured: boolean;
          supabaseAdminConfigured: boolean;
          geminiConfigured: boolean;
        };
        database: { status: string };
      };
    };

    expect(res.status).toBe(200);
    expect(body.data.status).toBe("degraded");
    expect(body.data.env).toEqual({
      supabasePublicConfigured: false,
      supabaseAdminConfigured: false,
      geminiConfigured: false,
    });
    expect(body.data.database.status).toBe("not_configured");
  });
});
