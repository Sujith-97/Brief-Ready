import { afterEach, beforeEach, describe, expect, expectTypeOf, it, vi } from "vitest";
import {
  AppError,
  ConfigurationError,
  ConflictError,
  ForbiddenError,
  NotFoundError,
  UnauthorizedError,
  UnprocessableEntityError,
  ValidationError,
} from "@/backend/errors";
import {
  assertUserScopedDbClient,
  requireServerDbClient,
  resolveServerDbClient,
} from "@/backend/repositories/db-client";
import { mapPostgresError } from "@/backend/repositories/db-errors";
import type { ServerDatabaseClient } from "@/backend/repositories/types";
import { handleRouteError } from "@/lib/api/handler";
import type { AdminSupabaseClient } from "@/lib/supabase/server";
import {
  asTestAdminClient,
  asTestUserScopedClient,
} from "../mocks/supabase-client";

const mockCreateSupabaseServerClient = vi.fn();
const mockCreateSupabaseAdminClient = vi.fn();

vi.mock("@/lib/supabase/server", () => ({
  createSupabaseServerClient: () => mockCreateSupabaseServerClient(),
  createSupabaseAdminClient: () => mockCreateSupabaseAdminClient(),
}));

describe("Version 0.2 Step 1 — database client & error mapping", () => {
  beforeEach(() => {
    mockCreateSupabaseServerClient.mockReset();
    mockCreateSupabaseAdminClient.mockReset();
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
  });

  describe("requireServerDbClient & resolveServerDbClient", () => {
    it("enforces compile-time incompatibility between AdminSupabaseClient and ServerDatabaseClient", () => {
      expectTypeOf<AdminSupabaseClient>().not.toExtend<ServerDatabaseClient>();
    });

    it("returns the cookie-backed server client without touching admin client", async () => {
      const fakeServerClient = asTestUserScopedClient({ from: vi.fn() });
      mockCreateSupabaseServerClient.mockResolvedValue(fakeServerClient);

      const client = await requireServerDbClient();
      expect(client).toBe(fakeServerClient);
      expect(mockCreateSupabaseServerClient).toHaveBeenCalledTimes(1);
      expect(mockCreateSupabaseAdminClient).not.toHaveBeenCalled();
    });

    it("throws ConfigurationError when Supabase is unconfigured and never falls back to admin", async () => {
      mockCreateSupabaseServerClient.mockResolvedValue(null);
      mockCreateSupabaseAdminClient.mockReturnValue({ from: vi.fn() });

      await expect(requireServerDbClient()).rejects.toBeInstanceOf(
        ConfigurationError,
      );
      expect(mockCreateSupabaseAdminClient).not.toHaveBeenCalled();
    });

    it("reuses a provided ServerDatabaseClient in resolveServerDbClient", async () => {
      const provided = asTestUserScopedClient({ from: vi.fn() });
      const resolved = await resolveServerDbClient(provided);

      expect(resolved).toBe(provided);
      expect(mockCreateSupabaseServerClient).not.toHaveBeenCalled();
    });

    it("rejects admin-marked and unmarked clients at runtime even if type branding is bypassed", async () => {
      const fakeAdmin = asTestAdminClient({ from: vi.fn() });
      expect(() => assertUserScopedDbClient(fakeAdmin)).toThrow(
        "Service-role admin clients cannot be used for user-scoped repository operations.",
      );
      await expect(
        resolveServerDbClient(fakeAdmin as unknown as ServerDatabaseClient),
      ).rejects.toBeInstanceOf(AppError);

      const unmarkedClient = { from: vi.fn() };
      expect(() => assertUserScopedDbClient(unmarkedClient)).toThrow(
        "Repository operations require a verified user-scoped server database client.",
      );
      await expect(
        resolveServerDbClient(unmarkedClient as unknown as ServerDatabaseClient),
      ).rejects.toBeInstanceOf(AppError);

      mockCreateSupabaseServerClient.mockResolvedValue(fakeAdmin);
      await expect(requireServerDbClient()).rejects.toBeInstanceOf(AppError);

      vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "https://example.supabase.co");
      vi.stubEnv("NEXT_PUBLIC_SUPABASE_ANON_KEY", "test-anon-key");
      vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", "test-service-role-key");
      const actualServerModule =
        await vi.importActual<typeof import("@/lib/supabase/server")>(
          "@/lib/supabase/server",
        );
      const realAdminClient = actualServerModule.createSupabaseAdminClient();
      expect(realAdminClient).not.toBeNull();
      expect(() => assertUserScopedDbClient(realAdminClient)).toThrow(
        "Service-role admin clients cannot be used for user-scoped repository operations.",
      );
    });
  });

  describe("mapPostgresError", () => {
    it("maps 23505 unique violation to ConflictError without exposing constraint details", async () => {
      const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});

      const mapped = mapPostgresError(
        {
          code: "23505",
          message:
            'duplicate key value violates unique constraint "requirements_project_id_code_key"',
          details: "Key (project_id, code)=(abc, REQ-001) already exists.",
        },
        {
          operation: "insert",
          resource: "requirement",
          conflictMessage: "A requirement with that code already exists.",
        },
      );

      expect(mapped).toBeInstanceOf(ConflictError);
      expect(mapped.statusCode).toBe(409);
      expect(mapped.message).toBe("A requirement with that code already exists.");
      expect(mapped.publicDetails).toBeUndefined();

      const res = handleRouteError(mapped);
      const body = (await res.json()) as {
        error: { code: string; message: string; details?: unknown };
      };
      expect(res.status).toBe(409);
      expect(body.error.message).not.toContain("requirements_project_id_code_key");
      expect(body.error.details).toBeUndefined();
      expect(warnSpy).toHaveBeenCalledTimes(1);
      const loggedWarn = warnSpy.mock.calls[0]?.[0] as string;
      expect(loggedWarn).toContain("23505");
      expect(loggedWarn).toContain("requirements_project_id_code_key");
      expect(loggedWarn).not.toContain("REQ-001");
      expect(loggedWarn).not.toContain("(abc, REQ-001)");
    });

    it("maps 23503 foreign-key violations by operation context instead of blindly returning 404", () => {
      const insertFkError = mapPostgresError(
        {
          code: "23503",
          message:
            'insert or update on table "checklist_tasks" violates foreign key constraint "checklist_tasks_requirement_id_fkey"',
        },
        { operation: "insert", resource: "checklist_task" },
      );
      expect(insertFkError).toBeInstanceOf(UnprocessableEntityError);
      expect(insertFkError.statusCode).toBe(422);
      expect(insertFkError.message).not.toContain("checklist_tasks_requirement_id_fkey");

      const deleteFkError = mapPostgresError(
        {
          code: "23503",
          message: "update or delete on table projects violates foreign key constraint",
        },
        { operation: "delete", resource: "project" },
      );
      expect(deleteFkError).toBeInstanceOf(ConflictError);
      expect(deleteFkError.statusCode).toBe(409);

      const missingParentError = mapPostgresError(
        {
          code: "23503",
          message: "violates foreign key constraint",
        },
        {
          operation: "insert",
          resource: "requirement",
          missingReferenceAsNotFound: true,
          notFoundMessage: "Parent project was not found.",
        },
      );
      expect(missingParentError).toBeInstanceOf(NotFoundError);
      expect(missingParentError.statusCode).toBe(404);
      expect(missingParentError.message).toBe("Parent project was not found.");
    });

    it("maps 23514 check violation to UnprocessableEntityError with safe message", () => {
      const mapped = mapPostgresError(
        {
          code: "23514",
          message:
            'new row for relation "requirements" violates check constraint "requirements_scope_impact_check"',
        },
        { operation: "insert", resource: "requirement" },
      );

      expect(mapped).toBeInstanceOf(UnprocessableEntityError);
      expect(mapped.statusCode).toBe(422);
      expect(mapped.message).not.toContain("requirements_scope_impact_check");
      expect(mapped.publicDetails).toBeUndefined();
    });

    it("maps 22P02, 22007, and 22008 invalid syntax/date errors to ValidationError without leaking input", () => {
      const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});

      const uuidErr = mapPostgresError(
        {
          code: "22P02",
          message: 'invalid input syntax for type uuid: "not-a-uuid-secret"',
        },
        { operation: "select_single", resource: "project" },
      );

      expect(uuidErr).toBeInstanceOf(ValidationError);
      expect(uuidErr.statusCode).toBe(400);
      expect(uuidErr.message).not.toContain("uuid");
      expect(uuidErr.message).not.toContain("not-a-uuid-secret");

      handleRouteError(uuidErr);
      const loggedUuid = warnSpy.mock.calls[0]?.[0] as string;
      expect(loggedUuid).toContain("22P02");
      expect(loggedUuid).not.toContain("not-a-uuid-secret");

      for (const formatError of [
        {
          code: "22007",
          message: 'invalid input syntax for type date: "not-a-date-payload"',
        },
        {
          code: "22008",
          message: 'date/time field value out of range: "2026-02-30"',
        },
        {
          code: "22003",
          message: 'numeric field overflow: "999.99"',
        },
        {
          code: "22023",
          message: 'Duplicate requirement temp_key: "req-secret".',
        },
      ]) {
        const mappedFormat = mapPostgresError(formatError, {
          operation: "insert",
          resource: "project_analysis",
        });
        expect(mappedFormat).toBeInstanceOf(ValidationError);
        expect(mappedFormat.statusCode).toBe(400);
        expect(mappedFormat.message).not.toContain("2026-02-30");
        expect(mappedFormat.message).not.toContain("not-a-date-payload");
        expect(mappedFormat.message).not.toContain("999.99");
        expect(mappedFormat.message).not.toContain("req-secret");
      }
    });

    it("maps 42501 permission denied to ForbiddenError and PGRST301 to UnauthorizedError", () => {
      const rlsErr = mapPostgresError(
        {
          code: "42501",
          message: 'new row violates row-level security policy for table "projects"',
        },
        { operation: "insert", resource: "project" },
      );
      expect(rlsErr).toBeInstanceOf(ForbiddenError);
      expect(rlsErr.statusCode).toBe(403);
      expect(rlsErr.message).not.toContain("row-level security");

      const jwtErr = mapPostgresError(
        {
          code: "PGRST301",
          message: "JWT expired",
        },
        { operation: "select_many", resource: "project" },
      );
      expect(jwtErr).toBeInstanceOf(UnauthorizedError);
      expect(jwtErr.statusCode).toBe(401);
    });

    it("handles PGRST116 based on query context and row-count details", () => {
      const missingSingle = mapPostgresError(
        {
          code: "PGRST116",
          message: "Cannot coerce the result to a single JSON object",
          details: "The result contains 0 rows",
        },
        {
          operation: "select_single",
          resource: "project",
          notFoundMessage: "Project not found.",
        },
      );
      expect(missingSingle).toBeInstanceOf(NotFoundError);
      expect(missingSingle.statusCode).toBe(404);
      expect(missingSingle.message).toBe("Project not found.");

      const multipleRows = mapPostgresError(
        {
          code: "PGRST116",
          message: "Cannot coerce the result to a single JSON object",
          details: "The result contains 2 rows",
        },
        { operation: "select_single", resource: "project" },
      );
      expect(multipleRows).toBeInstanceOf(AppError);
      expect(multipleRows.statusCode).toBe(500);
      expect(multipleRows.code).toBe("INTERNAL_ERROR");

      const ambiguousPgrst116 = mapPostgresError(
        {
          code: "PGRST116",
          message: "Cannot coerce the result to a single JSON object",
        },
        { operation: "select_single", resource: "project" },
      );
      expect(ambiguousPgrst116).toBeInstanceOf(AppError);
      expect(ambiguousPgrst116.statusCode).toBe(500);
      expect(ambiguousPgrst116.code).toBe("INTERNAL_ERROR");

      const unexpectedInsertCardinality = mapPostgresError(
        {
          code: "PGRST116",
          message: "Cannot coerce the result to a single JSON object",
          details: "The result contains 0 rows",
        },
        { operation: "insert", resource: "project" },
      );
      expect(unexpectedInsertCardinality.statusCode).toBe(500);
      expect(unexpectedInsertCardinality.code).toBe("INTERNAL_ERROR");
    });

    it("maps P0001 trigger exception generically without coupling to trigger message text", () => {
      const mapped = mapPostgresError(
        {
          code: "P0001",
          message:
            "Only developer-approved requirements may generate checklist tasks (current status: pending).",
        },
        { operation: "insert", resource: "checklist_task" },
      );

      expect(mapped).toBeInstanceOf(UnprocessableEntityError);
      expect(mapped.statusCode).toBe(422);
      expect(mapped.message).toBe("The operation violates a database business rule.");
      expect(mapped.message).not.toContain("current status: pending");
    });

    it("maps unknown database errors to safe 500 errors and sanitizes internal logs", async () => {
      const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});

      const mapped = mapPostgresError(
        {
          code: "XX000",
          message:
            "SELECT * FROM projects failed with postgresql://postgres:super_secret_pass@db.host/app",
          details: "Bearer secret_token_xyz",
        },
        { operation: "select_many", resource: "project" },
      );

      expect(mapped).toBeInstanceOf(AppError);
      expect(mapped.statusCode).toBe(500);
      expect(mapped.code).toBe("INTERNAL_ERROR");

      const res = handleRouteError(mapped);
      const body = (await res.json()) as {
        error: { code: string; message: string; details?: unknown };
      };
      expect(res.status).toBe(500);
      expect(body.error.code).toBe("INTERNAL_ERROR");
      expect(body.error.message).toBe("An unexpected server error occurred.");
      expect(body.error.details).toBeUndefined();

      expect(errorSpy).toHaveBeenCalledTimes(1);
      const logged = errorSpy.mock.calls[0]?.[0] as string;
      expect(logged).toContain("XX000");
      expect(logged).toContain("project");
      expect(logged).toContain("select_many");
      expect(logged).not.toContain("super_secret_pass");
      expect(logged).not.toContain("secret_token_xyz");
      expect(logged).not.toContain("SELECT * FROM projects");
    });

    it("strips failing row dumps and user values from mapped DB errors and logs", () => {
      const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});

      const mapped = mapPostgresError(
        {
          code: "23514",
          message:
            'new row for relation "projects" violates check constraint "projects_readiness_score_check"',
          details:
            'Failing row contains (1111, user-1, "Secret Client Name", "Confidential raw brief text", 150.00).',
          hint: 'Column "raw_input_text" failed validation.',
        },
        { operation: "insert", resource: "project" },
      );

      expect(mapped).toBeInstanceOf(UnprocessableEntityError);
      expect(mapped.cause).toBeUndefined();

      handleRouteError(mapped);
      const logged = warnSpy.mock.calls[0]?.[0] as string;
      expect(logged).toContain("23514");
      expect(logged).toContain("projects_readiness_score_check");
      expect(logged).not.toContain("Secret Client Name");
      expect(logged).not.toContain("Confidential raw brief text");
      expect(logged).not.toContain("Failing row contains");
    });

    it("returns an already-typed AppError unchanged", () => {
      const existing = new ConfigurationError("Not configured.");
      expect(
        mapPostgresError(existing, { operation: "select_many", resource: "project" }),
      ).toBe(existing);
    });
  });
});
