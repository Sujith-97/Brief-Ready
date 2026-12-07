import { afterEach, describe, expect, it, vi } from "vitest";
import nextConfig from "../../next.config";
import { handleRouteError } from "@/lib/api/handler";
import { MAX_JSON_BODY_BYTES, parseJsonBody } from "@/lib/api/response";
import { NotImplementedServiceError } from "@/services";

describe("production safety, payload limits, and security headers", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  it("rejects empty and oversized JSON request bodies", async () => {
    const emptyReq = new Request("http://localhost/api/projects", {
      method: "POST",
      body: "",
    });
    const emptyResult = await parseJsonBody(emptyReq);
    expect(emptyResult.ok).toBe(false);
    if (!emptyResult.ok) {
      expect(emptyResult.response.status).toBe(400);
    }

    const oversizedPayload = JSON.stringify({
      name: "Oversized",
      rawInputText: "a".repeat(MAX_JSON_BODY_BYTES + 100),
    });
    const largeReq = new Request("http://localhost/api/projects", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: oversizedPayload,
    });
    const largeResult = await parseJsonBody(largeReq);
    expect(largeResult.ok).toBe(false);
    if (!largeResult.ok) {
      expect(largeResult.response.status).toBe(413);
    }
  });

  it("redacts internal todo details in production NotImplemented responses", async () => {
    vi.stubEnv("NODE_ENV", "production");

    const err = new NotImplementedServiceError(
      "Project listing",
      "projects",
      "Internal query hint",
    );
    const res = handleRouteError(err);
    const body = (await res.json()) as {
      ok: boolean;
      error: { code: string; details?: unknown };
    };

    expect(res.status).toBe(501);
    expect(body.error.code).toBe("NOT_IMPLEMENTED");
    expect(body.error.details).toBeUndefined();
  });

  it("does not expose raw exception messages on unexpected 500 errors", async () => {
    const consoleSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    const res = handleRouteError(new Error("SENSITIVE_DB_CONNECTION_STRING"));
    const body = (await res.json()) as {
      ok: boolean;
      error: { code: string; message: string };
    };

    expect(res.status).toBe(500);
    expect(body.error.code).toBe("INTERNAL_ERROR");
    expect(body.error.message).not.toContain("SENSITIVE_DB_CONNECTION_STRING");
    expect(consoleSpy).toHaveBeenCalledOnce();
  });

  it("configures standard security response headers in next.config.ts", async () => {
    expect(nextConfig.poweredByHeader).toBe(false);
    const headerRules = await nextConfig.headers?.();
    expect(headerRules).toBeDefined();
    const keys = headerRules?.[0]?.headers.map((h) => h.key) ?? [];

    expect(keys).toContain("X-Content-Type-Options");
    expect(keys).toContain("X-Frame-Options");
    expect(keys).toContain("Referrer-Policy");
    expect(keys).toContain("Permissions-Policy");
  });
});
