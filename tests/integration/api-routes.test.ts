import { beforeEach, describe, expect, it, vi } from "vitest";
import { apiUnauthorized } from "@/lib/api/response";
import { POST as runAnalysis } from "@/app/api/analysis/route";
import { POST as generateBrief } from "@/app/api/brief/route";
import {
  PATCH as reviewClarification,
  POST as createClarification,
} from "@/app/api/clarifications/route";
import { GET as listProjects, POST as createProject } from "@/app/api/projects/route";
import { GET as getReadiness } from "@/app/api/readiness/route";
import { GET as listRequirements, PATCH as approveRequirement } from "@/app/api/requirements/route";
import { POST as createTask } from "@/app/api/tasks/route";

const mockRequireAuthenticatedUser = vi.fn();

vi.mock("@/lib/auth/session", () => ({
  requireAuthenticatedUser: () => mockRequireAuthenticatedUser(),
}));

const VALID_UUID = "11111111-1111-4111-8111-111111111111";

describe("starter API route handlers", () => {
  beforeEach(() => {
    mockRequireAuthenticatedUser.mockReset();
    mockRequireAuthenticatedUser.mockResolvedValue({
      ok: true,
      user: { id: "user-123" },
    });
  });

  it("returns 400 VALIDATION_ERROR on invalid POST payloads", async () => {
    const req = new Request("http://localhost/api/projects", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name: "" }),
    });

    const res = await createProject(req);
    const body = (await res.json()) as {
      ok: boolean;
      error: { code: string };
    };

    expect(res.status).toBe(400);
    expect(body.ok).toBe(false);
    expect(body.error.code).toBe("VALIDATION_ERROR");
  });

  it("returns 400 VALIDATION_ERROR on missing projectId query parameter", async () => {
    const req = new Request("http://localhost/api/requirements");
    const res = await listRequirements(req);
    const body = (await res.json()) as {
      ok: boolean;
      error: { code: string };
    };

    expect(res.status).toBe(400);
    expect(body.ok).toBe(false);
    expect(body.error.code).toBe("VALIDATION_ERROR");
  });

  it("returns 401 UNAUTHORIZED when auth check fails", async () => {
    mockRequireAuthenticatedUser.mockResolvedValue({
      ok: false,
      response: apiUnauthorized(),
    });

    const req = new Request("http://localhost/api/projects");
    const res = await listProjects(req);
    const body = (await res.json()) as {
      ok: boolean;
      error: { code: string };
    };

    expect(res.status).toBe(401);
    expect(body.ok).toBe(false);
    expect(body.error.code).toBe("UNAUTHORIZED");
  });

  it("returns explicit 501 NOT_IMPLEMENTED for all scaffolded starter endpoints", async () => {
    const cases: Array<() => Promise<Response>> = [
      () =>
        listProjects(new Request("http://localhost/api/projects")),
      () =>
        runAnalysis(
          new Request("http://localhost/api/analysis", {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              "Idempotency-Key": "test-idem-key-001",
            },
            body: JSON.stringify({
              projectId: VALID_UUID,
              sourceText:
                "Client requires single-tenant onboarding with role-based permissions.",
            }),
          }),
        ),
      () =>
        approveRequirement(
          new Request("http://localhost/api/requirements", {
            method: "PATCH",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              requirementId: VALID_UUID,
              approvalStatus: "approved",
            }),
          }),
        ),
      () =>
        createClarification(
          new Request("http://localhost/api/clarifications", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              action: "create_question",
              projectId: VALID_UUID,
              question: "Which identity provider protocol is required?",
            }),
          }),
        ),
      () =>
        generateBrief(
          new Request("http://localhost/api/brief", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ projectId: VALID_UUID }),
          }),
        ),
      () =>
        createTask(
          new Request("http://localhost/api/tasks", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              projectId: VALID_UUID,
              requirementId: VALID_UUID,
              title: "Implement role permissions guard",
            }),
          }),
        ),
      () =>
        getReadiness(
          new Request(`http://localhost/api/readiness?projectId=${VALID_UUID}`),
        ),
    ];

    for (const invoke of cases) {
      const res = await invoke();
      const body = (await res.json()) as {
        ok: boolean;
        error: { code: string };
        meta: { timestamp: string };
      };

      expect(res.status).toBe(501);
      expect(body.ok).toBe(false);
      expect(body.error.code).toBe("NOT_IMPLEMENTED");
      expect(typeof body.meta.timestamp).toBe("string");
    }
  });

  it("requires Idempotency-Key on POST /api/analysis and propagates x-request-id", async () => {
    const req = new Request("http://localhost/api/analysis", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-request-id": "req-analysis-missing-key",
      },
      body: JSON.stringify({
        projectId: VALID_UUID,
        sourceText:
          "Client requires single-tenant onboarding with role-based permissions.",
      }),
    });

    const res = await runAnalysis(req);
    const body = (await res.json()) as {
      ok: boolean;
      error: { code: string; details?: { issues?: Array<{ path: string }> } };
      meta: { requestId?: string };
    };

    expect(res.status).toBe(400);
    expect(body.ok).toBe(false);
    expect(body.error.code).toBe("VALIDATION_ERROR");
    expect(body.error.details?.issues?.[0]?.path).toBe(
      "headers.idempotency-key",
    );
    expect(body.meta.requestId).toBe("req-analysis-missing-key");
    expect(res.headers.get("x-request-id")).toBe("req-analysis-missing-key");
  });

  it("accepts valid multi-source analysis requests up to stub execution", async () => {
    const req = new Request("http://localhost/api/analysis", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "Idempotency-Key": "multi-source-key-001",
      },
      body: JSON.stringify({
        projectId: VALID_UUID,
        reanalysisMode: "supersede_pending",
        sources: [
          {
            sourceTempKey: "src-1",
            sourceType: "document",
            sourceLabel: "Product Brief",
            sourceText:
              "Users authenticate with email and password and manage team workspaces.",
          },
          {
            sourceTempKey: "src-2",
            sourceType: "email",
            sourceLabel: "Client Clarification Email",
            sourceText:
              "Audit trail exports must be downloadable by organization owners only.",
          },
        ],
      }),
    });

    const res = await runAnalysis(req);
    const body = (await res.json()) as { ok: boolean; error: { code: string } };
    expect(res.status).toBe(501);
    expect(body.error.code).toBe("NOT_IMPLEMENTED");
  });

  it("rejects request JSON bodies larger than 256 KiB with 413 PAYLOAD_TOO_LARGE", async () => {
    const hugeBody = JSON.stringify({
      projectId: VALID_UUID,
      sourceText: "a".repeat(270_000),
    });
    const req = new Request("http://localhost/api/analysis", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "Idempotency-Key": "oversized-body-key-001",
      },
      body: hugeBody,
    });

    const res = await runAnalysis(req);
    const body = (await res.json()) as { ok: boolean; error: { code: string } };

    expect(res.status).toBe(413);
    expect(body.ok).toBe(false);
    expect(body.error.code).toBe("PAYLOAD_TOO_LARGE");
  });

  it("rejects client attempts to patch a requirement directly to superseded", async () => {
    const req = new Request("http://localhost/api/requirements", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        requirementId: VALID_UUID,
        approvalStatus: "superseded",
      }),
    });

    const res = await approveRequirement(req);
    const body = (await res.json()) as { ok: boolean; error: { code: string } };

    expect(res.status).toBe(400);
    expect(body.ok).toBe(false);
    expect(body.error.code).toBe("VALIDATION_ERROR");
  });

  it("rejects clarification evidence target selection unless reviewStatus is approved", async () => {
    const req = new Request("http://localhost/api/clarifications", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        responseId: VALID_UUID,
        reviewStatus: "rejected",
        evidenceTargetRequirementIds: [
          "22222222-2222-4222-8222-222222222222",
        ],
      }),
    });

    const res = await reviewClarification(req);
    const body = (await res.json()) as {
      ok: boolean;
      error: { code: string; details?: { issues?: Array<{ path: string }> } };
    };

    expect(res.status).toBe(400);
    expect(body.ok).toBe(false);
    expect(body.error.code).toBe("VALIDATION_ERROR");
    expect(body.error.details?.issues?.[0]?.path).toBe(
      "evidenceTargetRequirementIds",
    );
  });
});
