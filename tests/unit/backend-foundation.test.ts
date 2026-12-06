import { afterEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { z } from "zod";
import {
  ConflictError,
  ConfigurationError,
  ExternalServiceError,
  ForbiddenError,
  isAppError,
  NotFoundError,
  UnauthorizedError,
  UnprocessableEntityError,
  ValidationError,
} from "@/backend/errors";
import { logger, redactSensitiveText, sanitizeLogValue } from "@/backend/logger";
import {
  handleRouteError,
  parseAndValidateBody,
  parseRequiredProjectIdQuery,
  resolveRequestId,
  validateOrGenerateRequestId,
} from "@/lib/api/handler";
import { requireGeminiClient } from "@/lib/gemini/client";
import { uuidSchema } from "@/lib/validation";
import { DomainInvariantError, NotImplementedServiceError } from "@/services";

const VALID_REQUEST_ID = "11111111-1111-4111-8111-111111111111";

describe("Version 0.1 backend foundation", () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
  });

  describe("AppError hierarchy", () => {
    it("assigns expected HTTP statuses and API error codes", () => {
      const cases = [
        [new ValidationError(), "VALIDATION_ERROR", 400],
        [new UnauthorizedError(), "UNAUTHORIZED", 401],
        [new ForbiddenError(), "FORBIDDEN", 403],
        [new NotFoundError(), "NOT_FOUND", 404],
        [new ConflictError(), "CONFLICT", 409],
        [new UnprocessableEntityError(), "UNPROCESSABLE_ENTITY", 422],
        [new ConfigurationError(), "CONFIGURATION_ERROR", 503],
        [new ExternalServiceError("Upstream failed", 502), "INTERNAL_ERROR", 502],
      ] as const;

      for (const [err, code, status] of cases) {
        expect(isAppError(err)).toBe(true);
        expect(err.code).toBe(code);
        expect(err.statusCode).toBe(status);
      }

      expect(isAppError(new Error("plain"))).toBe(false);
    });
  });

  describe("logger redaction security", () => {
    it("redacts nested sensitive fields, credential headers, cookies, and request payload fields", () => {
      const headers = new Headers({
        Authorization: "Bearer super-secret-jwt-token",
        "x-api-key": "header-secret-api-key",
        "x-auth-token": "header-auth-token",
        "proxy-authorization": "Basic dXNlcjpwYXNz",
        Cookie: "sb-access-token=secret-cookie-value",
        "x-request-id": VALID_REQUEST_ID,
      });

      const sanitized = sanitizeLogValue({
        requestId: VALID_REQUEST_ID,
        headers,
        requestUrl: new URL(
          "https://example.supabase.co/rest/v1/projects?apikey=urlSecret123&projectId=42",
        ),
        queryParams: new URLSearchParams({
          access_token: "qs-access-token",
          refresh_token: "qs-refresh-token",
          status: "draft",
        }),
        nested: {
          password: "my-password",
          serviceRoleKey: "service-role-secret",
          apiKey: "AIzaSyFakeKey12345678901234567890",
          xApiKey: "camel-case-api-key",
          rawBody: { sensitive: "user text" },
          body: "raw payload",
          rawInput: "Client email notes with secrets",
          rawInputText: "Full discovery transcript",
          payload: { name: "Secret project" },
          requestPayload: { step: 1 },
          sourceText: "Transcript text",
          safeField: "project-123",
        },
      }) as Record<string, unknown>;

      const sanitizedHeaders = sanitized.headers as Record<string, string>;
      expect(sanitizedHeaders.authorization).toBe("[REDACTED]");
      expect(sanitizedHeaders["x-api-key"]).toBe("[REDACTED]");
      expect(sanitizedHeaders["x-auth-token"]).toBe("[REDACTED]");
      expect(sanitizedHeaders["proxy-authorization"]).toBe("[REDACTED]");
      expect(sanitizedHeaders.cookie).toBe("[REDACTED]");
      expect(sanitizedHeaders["x-request-id"]).toBe(VALID_REQUEST_ID);

      expect(sanitized.requestUrl).toBe(
        "https://example.supabase.co/rest/v1/projects?apikey=[REDACTED]&projectId=42",
      );
      expect(sanitized.queryParams).toEqual({
        access_token: "[REDACTED]",
        refresh_token: "[REDACTED]",
        status: "draft",
      });

      const nested = sanitized.nested as Record<string, unknown>;
      expect(nested.password).toBe("[REDACTED]");
      expect(nested.serviceRoleKey).toBe("[REDACTED]");
      expect(nested.apiKey).toBe("[REDACTED]");
      expect(nested.xApiKey).toBe("[REDACTED]");
      expect(nested.rawBody).toBe("[REDACTED]");
      expect(nested.body).toBe("[REDACTED]");
      expect(nested.rawInput).toBe("[REDACTED]");
      expect(nested.rawInputText).toBe("[REDACTED]");
      expect(nested.payload).toBe("[REDACTED]");
      expect(nested.requestPayload).toBe("[REDACTED]");
      expect(nested.sourceText).toBe("[REDACTED]");
      expect(nested.safeField).toBe("project-123");
    });

    it("redacts bearer tokens, URL query params, DB URIs, JWTs, API keys, and env secrets inside text", () => {
      vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", "super_service_secret_987654");
      vi.stubEnv("GEMINI_API_KEY", "AIzaSyTestSecretKey123456789012345");

      const message = redactSensitiveText(
        [
          "Auth failed: Bearer abc.def.ghi",
          "x-api-key: hdr_secret_value_123",
          "jwt=eyJhbGciOiJIUzI1NiJ9.eyJzIjoiMSJ9.sig12",
          "url=https://api.example.com/v1?apikey=qs_key_999&access_token=qs_tok_888&page=2",
          "db=postgresql://postgres:db_secret_pass@db.example.com:5432/postgres",
          "gh=ghp_1234567890abcdef1234567890",
          "key=AIzaSyTestSecretKey123456789012345",
          "role=super_service_secret_987654",
        ].join(" | "),
      );

      expect(message).not.toContain("abc.def.ghi");
      expect(message).not.toContain("hdr_secret_value_123");
      expect(message).not.toContain("eyJhbGciOiJIUzI1NiJ9");
      expect(message).not.toContain("qs_key_999");
      expect(message).not.toContain("qs_tok_888");
      expect(message).not.toContain("db_secret_pass");
      expect(message).not.toContain("ghp_1234567890abcdef1234567890");
      expect(message).not.toContain("AIzaSyTestSecretKey123456789012345");
      expect(message).not.toContain("super_service_secret_987654");
      expect(message).toContain("Bearer [REDACTED]");
      expect(message).toContain("[REDACTED_JWT]");
      expect(message).toContain("page=2");
      expect(message).toContain("postgresql://postgres:[REDACTED]@db.example.com:5432/postgres");
    });

    it("handles circular references and logs redacted JSON via logger.error", () => {
      const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
      const circular: Record<string, unknown> = { token: "secret-val" };
      circular.self = circular;

      logger.error("Failure with Bearer tok12345", {
        requestId: VALID_REQUEST_ID,
        metadata: circular,
        error: new Error("Failed using apikey=secretKeyValue"),
      });

      expect(errorSpy).toHaveBeenCalledTimes(1);
      const loggedLine = errorSpy.mock.calls[0]?.[0] as string;
      expect(loggedLine).not.toContain("tok12345");
      expect(loggedLine).not.toContain("secret-val");
      expect(loggedLine).not.toContain("secretKeyValue");

      const parsed = JSON.parse(loggedLine) as Record<string, unknown>;
      expect(parsed.requestId).toBe(VALID_REQUEST_ID);
      expect((parsed.metadata as Record<string, unknown>).token).toBe("[REDACTED]");
      expect((parsed.metadata as Record<string, unknown>).self).toBe("[Circular]");
    });

    it("scrubs Postgres row dumps, Key values, invalid syntax inputs, and nested error causes", () => {
      const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});

      const rootCause = {
        code: "23505",
        message: 'invalid input syntax for type uuid: "raw-user-uuid-input"',
        details: 'Key (project_id, code)=(1111, USER-CODE-999) already exists.',
      };
      const midError = new Error(
        'Failing row contains (id-1, "Confidential Client Brief", "Bearer tok_nested_123")',
        { cause: rootCause },
      );
      const topError = new Error(
        "Database write failed with password=db_pass_abc and apiKey=AIzaSyNestedFakeKey1234567890123",
        { cause: midError },
      );

      logger.error("Nested failure", {
        requestId: VALID_REQUEST_ID,
        error: topError,
      });

      expect(errorSpy).toHaveBeenCalledTimes(1);
      const logged = errorSpy.mock.calls[0]?.[0] as string;
      expect(logged).not.toContain("raw-user-uuid-input");
      expect(logged).not.toContain("USER-CODE-999");
      expect(logged).not.toContain("Confidential Client Brief");
      expect(logged).not.toContain("tok_nested_123");
      expect(logged).not.toContain("db_pass_abc");
      expect(logged).not.toContain("AIzaSyNestedFakeKey1234567890123");
      expect(logged).toContain("Key (project_id, code)=([REDACTED])");
      expect(logged).toContain("Failing row contains ([REDACTED])");
    });
  });

  describe("Gemini configuration error handling", () => {
    it("throws ConfigurationError from requireGeminiClient when GEMINI_API_KEY is missing and maps to 503", async () => {
      vi.stubEnv("GEMINI_API_KEY", "");
      vi.spyOn(console, "error").mockImplementation(() => {});

      let caught: unknown;
      try {
        requireGeminiClient();
      } catch (err) {
        caught = err;
      }

      expect(caught).toBeInstanceOf(ConfigurationError);
      const res = handleRouteError(caught, new Request("http://localhost/api/analysis", {
        headers: { "x-request-id": VALID_REQUEST_ID },
      }));
      const body = (await res.json()) as {
        ok: boolean;
        error: { code: string; message: string; details?: unknown };
        meta: { requestId?: string };
      };

      expect(res.status).toBe(503);
      expect(body.ok).toBe(false);
      expect(body.error.code).toBe("CONFIGURATION_ERROR");
      expect(body.error.message).not.toContain("GEMINI_API_KEY");
      expect(body.error.details).toBeUndefined();
      expect(body.meta.requestId).toBe(VALID_REQUEST_ID);
    });
  });

  describe("Supabase SSR middleware cookie and cache header forwarding", () => {
    it("forwards @supabase/ssr setAll cache-prevention headers alongside refreshed cookies", async () => {
      vi.resetModules();
      vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "https://example.supabase.co");
      vi.stubEnv("NEXT_PUBLIC_SUPABASE_ANON_KEY", "test-anon-key");

      vi.doMock("@supabase/ssr", () => ({
        createServerClient: (
          _url: string,
          _key: string,
          options: {
            cookies: {
              getAll: () => Array<{ name: string; value: string }>;
              setAll: (
                cookies: Array<{
                  name: string;
                  value: string;
                  options: Record<string, unknown>;
                }>,
                headers: Record<string, string>,
              ) => void;
            };
          },
        ) => ({
          auth: {
            getUser: async () => {
              options.cookies.setAll(
                [
                  {
                    name: "sb-access-token",
                    value: "refreshed-token",
                    options: { path: "/", httpOnly: true },
                  },
                ],
                {
                  "Cache-Control":
                    "private, no-cache, no-store, must-revalidate, max-age=0",
                  Expires: "0",
                  Pragma: "no-cache",
                },
              );
              return { data: { user: null }, error: null };
            },
          },
        }),
      }));

      const { updateSupabaseSession } = await import("@/lib/supabase/middleware");
      const req = new NextRequest("http://localhost/dashboard");
      const res = await updateSupabaseSession(req);

      expect(res.cookies.get("sb-access-token")?.value).toBe("refreshed-token");
      expect(res.headers.get("Cache-Control")).toBe(
        "private, no-cache, no-store, must-revalidate, max-age=0",
      );
      expect(res.headers.get("Expires")).toBe("0");
      expect(res.headers.get("Pragma")).toBe("no-cache");

      vi.doUnmock("@supabase/ssr");
    });
  });

  describe("request ID validation and error handler", () => {
    it("accepts a valid x-request-id UUID and replaces missing or invalid ones", () => {
      const validReq = new Request("http://localhost/api/health", {
        headers: { "x-request-id": VALID_REQUEST_ID },
      });
      expect(resolveRequestId(validReq)).toBe(VALID_REQUEST_ID);

      const invalidReq = new Request("http://localhost/api/health", {
        headers: { "x-request-id": "invalid-header-value" },
      });
      const generatedFromInvalid = resolveRequestId(invalidReq);
      expect(generatedFromInvalid).not.toBe("invalid-header-value");
      expect(uuidSchema.safeParse(generatedFromInvalid).success).toBe(true);

      const generatedFromMissing = validateOrGenerateRequestId(null);
      expect(uuidSchema.safeParse(generatedFromMissing).success).toBe(true);
    });

    it("maps AppError, DomainInvariantError, NotImplementedServiceError, ZodError, and unknown errors with requestId", async () => {
      vi.spyOn(console, "error").mockImplementation(() => {});
      const req = new Request("http://localhost/api/test", {
        headers: { "x-request-id": VALID_REQUEST_ID },
      });

      const notFoundRes = handleRouteError(new NotFoundError("Project missing."), req);
      const notFoundBody = (await notFoundRes.json()) as {
        ok: boolean;
        error: { code: string; message: string };
        meta: { requestId?: string };
      };
      expect(notFoundRes.status).toBe(404);
      expect(notFoundBody.error.code).toBe("NOT_FOUND");
      expect(notFoundBody.meta.requestId).toBe(VALID_REQUEST_ID);

      const conflictRes = handleRouteError(new ConflictError("Duplicate code."), req);
      expect(conflictRes.status).toBe(409);

      const invariantRes = handleRouteError(
        new DomainInvariantError("Approval required."),
        req,
      );
      expect(invariantRes.status).toBe(422);

      const stubRes = handleRouteError(
        new NotImplementedServiceError("Demo", "demo", "todo"),
        req,
      );
      expect(stubRes.status).toBe(501);

      const zodResult = z.object({ name: z.string() }).safeParse({ name: 123 });
      expect(zodResult.success).toBe(false);
      if (!zodResult.success) {
        const zodRes = handleRouteError(zodResult.error, req);
        expect(zodRes.status).toBe(400);
      }

      const unknownRes = handleRouteError(
        new Error("Sensitive internal DB password=xyz"),
      );
      const unknownBody = (await unknownRes.json()) as {
        error: { code: string; message: string; details?: unknown };
        meta: { requestId?: string };
      };
      expect(unknownRes.status).toBe(500);
      expect(unknownBody.error.code).toBe("INTERNAL_ERROR");
      expect(unknownBody.error.message).toBe("An unexpected server error occurred.");
      expect(unknownBody.error.details).toBeUndefined();
      expect(uuidSchema.safeParse(unknownBody.meta.requestId).success).toBe(true);
    });

    it("never exposes AppError.details to clients and returns generic messages for all 5xx AppErrors", async () => {
      const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});
      const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
      const req = new Request("http://localhost/api/test", {
        headers: { "x-request-id": VALID_REQUEST_ID },
      });

      // 4xx with internal details only -> client must not see details; server logs sanitized details
      const notFoundRes = handleRouteError(
        new NotFoundError("Project not found.", {
          details: { sql: "SELECT * FROM projects", apiKey: "secret-should-redact" },
        }),
        req,
      );
      const notFoundBody = (await notFoundRes.json()) as {
        error: { code: string; message: string; details?: unknown };
      };
      expect(notFoundRes.status).toBe(404);
      expect(notFoundBody.error.message).toBe("Project not found.");
      expect(notFoundBody.error.details).toBeUndefined();
      expect(warnSpy).toHaveBeenCalledTimes(1);
      const warnLine = warnSpy.mock.calls[0]?.[0] as string;
      expect(warnLine).toContain("SELECT * FROM projects");
      expect(warnLine).not.toContain("secret-should-redact");

      // 4xx with explicit publicDetails -> only publicDetails exposed to client
      const conflictRes = handleRouteError(
        new ConflictError("Requirement code already exists.", {
          details: { constraint: "requirements_project_id_code_key" },
          publicDetails: { field: "code" },
        }),
        req,
      );
      const conflictBody = (await conflictRes.json()) as {
        error: { details?: unknown };
      };
      expect(conflictRes.status).toBe(409);
      expect(conflictBody.error.details).toEqual({ field: "code" });

      // 5xx ConfigurationError -> generic message, NO details or publicDetails
      const configRes = handleRouteError(
        new ConfigurationError("Missing SUPABASE_SERVICE_ROLE_KEY=supersecret", {
          details: { envVar: "SUPABASE_SERVICE_ROLE_KEY" },
          publicDetails: { shouldNeverAppear: true },
        }),
        req,
      );
      const configBody = (await configRes.json()) as {
        error: { code: string; message: string; details?: unknown };
      };
      expect(configRes.status).toBe(503);
      expect(configBody.error.code).toBe("CONFIGURATION_ERROR");
      expect(configBody.error.message).not.toContain("SUPABASE_SERVICE_ROLE_KEY");
      expect(configBody.error.message).not.toContain("supersecret");
      expect(configBody.error.details).toBeUndefined();

      // 5xx ExternalServiceError -> generic message, NO details or publicDetails
      const upstreamRes = handleRouteError(
        new ExternalServiceError("Gemini returned Bearer secret-token-abc", 502, {
          details: { upstreamStatus: 401, rawInput: "secret client text" },
          publicDetails: { leaked: true },
        }),
        req,
      );
      const upstreamBody = (await upstreamRes.json()) as {
        error: { code: string; message: string; details?: unknown };
      };
      expect(upstreamRes.status).toBe(502);
      expect(upstreamBody.error.message).not.toContain("Gemini");
      expect(upstreamBody.error.message).not.toContain("secret-token-abc");
      expect(upstreamBody.error.details).toBeUndefined();

      expect(errorSpy).toHaveBeenCalledTimes(2);
      const upstreamLogLine = errorSpy.mock.calls[1]?.[0] as string;
      expect(upstreamLogLine).not.toContain("secret-token-abc");
      expect(upstreamLogLine).not.toContain("secret client text");
      expect(upstreamLogLine).toContain("upstreamStatus");
    });

    it("propagates validated requestId in parseAndValidateBody and parseRequiredProjectIdQuery", async () => {
      const badJsonReq = new Request("http://localhost/api/projects", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-request-id": VALID_REQUEST_ID,
        },
        body: "{bad json",
      });

      const bodyResult = await parseAndValidateBody(
        badJsonReq,
        z.object({ name: z.string() }),
      );
      expect(bodyResult.ok).toBe(false);
      if (!bodyResult.ok) {
        const json = (await bodyResult.response.json()) as {
          meta: { requestId?: string };
        };
        expect(bodyResult.response.status).toBe(400);
        expect(json.meta.requestId).toBe(VALID_REQUEST_ID);
      }

      const missingQueryReq = new Request("http://localhost/api/requirements", {
        headers: { "x-request-id": "not-a-uuid" },
      });
      const queryResult = parseRequiredProjectIdQuery(missingQueryReq);
      expect(queryResult.ok).toBe(false);
      if (!queryResult.ok) {
        const json = (await queryResult.response.json()) as {
          meta: { requestId?: string };
        };
        expect(queryResult.response.status).toBe(400);
        expect(uuidSchema.safeParse(json.meta.requestId).success).toBe(true);
        expect(queryResult.response.headers.get("x-request-id")).toBe(
          json.meta.requestId,
        );
      }
    });

    it("preserves requestId and x-request-id header in requireAuthenticatedUser on 401 and 503", async () => {
      vi.resetModules();
      const createServerClientMock = vi.fn().mockResolvedValue(null);
      vi.doMock("@/lib/supabase/server", () => ({
        createSupabaseServerClient: () => createServerClientMock(),
      }));

      const { requireAuthenticatedUser } = await import("@/lib/auth/session");

      const unconfigured = await requireAuthenticatedUser(VALID_REQUEST_ID);
      expect(unconfigured.ok).toBe(false);
      if (!unconfigured.ok) {
        const json = (await unconfigured.response.json()) as {
          meta: { requestId?: string };
          error: { code: string };
        };
        expect(unconfigured.response.status).toBe(503);
        expect(json.error.code).toBe("CONFIGURATION_ERROR");
        expect(json.meta.requestId).toBe(VALID_REQUEST_ID);
        expect(unconfigured.response.headers.get("x-request-id")).toBe(
          VALID_REQUEST_ID,
        );
      }

      createServerClientMock.mockResolvedValueOnce({
        auth: {
          getUser: async () => ({ data: { user: null }, error: null }),
        },
      });
      const unauthorized = await requireAuthenticatedUser(VALID_REQUEST_ID);
      expect(unauthorized.ok).toBe(false);
      if (!unauthorized.ok) {
        const json = (await unauthorized.response.json()) as {
          meta: { requestId?: string };
          error: { code: string };
        };
        expect(unauthorized.response.status).toBe(401);
        expect(json.error.code).toBe("UNAUTHORIZED");
        expect(json.meta.requestId).toBe(VALID_REQUEST_ID);
        expect(unauthorized.response.headers.get("x-request-id")).toBe(
          VALID_REQUEST_ID,
        );
      }

      vi.doUnmock("@/lib/supabase/server");
    });
  });
});
