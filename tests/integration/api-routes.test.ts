import { describe, expect, it, vi } from "vitest";
import { beforeEach } from "vitest";
import { apiUnauthorized } from "@/lib/api/response";
import { POST as runAnalysis } from "@/app/api/analysis/route";
import { POST as generateBrief } from "@/app/api/brief/route";
import {
  PATCH as reviewClarification,
  POST as createClarification,
} from "@/app/api/clarifications/route";
import { GET as listProjects, POST as createProject } from "@/app/api/projects/route";
import {
  PATCH as patchProjectSource,
  POST as createProjectSourceRoute,
} from "@/app/api/projects/[projectId]/sources/route";
import { GET as getReadiness } from "@/app/api/readiness/route";
import { GET as listRequirements, PATCH as approveRequirement } from "@/app/api/requirements/route";
import { POST as createTask } from "@/app/api/tasks/route";
import type { AppSupabaseClient } from "@/lib/supabase/server";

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

  it("returns explicit 501 NOT_IMPLEMENTED for remaining unimplemented endpoints", async () => {
    const cases: Array<() => Promise<Response>> = [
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

  it("claims valid multi-source analysis requests via claim_analysis_run RPC without running Gemini", async () => {
    const runId = "77777777-7777-4777-8777-111111111111";
    const claimToken = "88888888-8888-4888-8888-111111111111";
    const capturedRpc: Array<{ fn: string; params: Record<string, unknown> }> = [];

    mockRequireAuthenticatedUser.mockResolvedValue({
      ok: true,
      user: { id: "user-123" },
      supabase: {
        async rpc(fn: string, params: Record<string, unknown>) {
          capturedRpc.push({ fn, params });
          return {
            data: {
              replayed: false,
              runId,
              projectId: VALID_UUID,
              status: "running",
              reanalysisMode: "supersede_pending",
              attemptNumber: 1,
              claimToken,
              leaseExpiresAt: "2026-12-07T16:05:00.000Z",
              projectName: "Alpha Portal",
              projectSummary: "Portal scope",
              sources: [
                {
                  id: "99999999-9999-4999-8999-111111111111",
                  analysisRunId: runId,
                  projectSourceId: "aaaaaaaa-aaaa-4aaa-8aaa-111111111111",
                  sourceTempKey: "src-1",
                  sourceLabel: "Product Brief",
                  sourceType: "document",
                  characterCount: 69,
                  orderIndex: 0,
                  createdAt: "2026-12-07T16:00:00.000Z",
                },
                {
                  id: "99999999-9999-4999-8999-222222222222",
                  analysisRunId: runId,
                  projectSourceId: "aaaaaaaa-aaaa-4aaa-8aaa-222222222222",
                  sourceTempKey: "src-2",
                  sourceLabel: "Client Clarification Email",
                  sourceType: "email",
                  characterCount: 66,
                  orderIndex: 1,
                  createdAt: "2026-12-07T16:00:00.000Z",
                },
              ],
            },
            error: null,
          };
        },
      } as unknown as AppSupabaseClient,
    });

    const req = new Request("http://localhost/api/analysis", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "Idempotency-Key": "multi-source-key-001",
        "x-request-id": "req-multi-claim",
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
    const body = (await res.json()) as {
      ok: boolean;
      data: {
        outcome: string;
        run: Record<string, unknown> & {
          runId: string;
          status: string;
          reanalysisMode: string;
          sources: unknown[];
        };
      };
      meta: { requestId?: string; replayed?: boolean };
    };
    expect(res.status).toBe(201);
    expect(body.ok).toBe(true);
    expect(body.data.outcome).toBe("claimed");
    expect(body.data.run.runId).toBe(runId);
    expect(body.data.run.status).toBe("running");
    expect(body.data.run.reanalysisMode).toBe("supersede_pending");
    expect(body.data.run.sources).toHaveLength(2);
    expect("claimToken" in body.data.run).toBe(false);
    expect(body.meta.replayed).toBe(false);
    expect(body.meta.requestId).toBe("req-multi-claim");
    expect(capturedRpc).toHaveLength(1);
    expect(capturedRpc[0]?.fn).toBe("claim_analysis_run");
  });

  it("propagates safe DB unavailability errors on POST /api/analysis without exposing internal SQL details", async () => {
    mockRequireAuthenticatedUser.mockResolvedValue({
      ok: true,
      user: { id: "user-123" },
      supabase: {
        async rpc() {
          return {
            data: null,
            error: {
              code: "57P01",
              message: 'relation "public.analysis_runs" terminating connection',
            },
          };
        },
      } as unknown as AppSupabaseClient,
    });

    const consoleSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      const res = await runAnalysis(
        new Request("http://localhost/api/analysis", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "Idempotency-Key": "outage-key-001",
          },
          body: JSON.stringify({
            projectId: VALID_UUID,
            sourceText:
              "Client requires single-tenant onboarding with role-based permissions.",
          }),
        }),
      );
      const body = (await res.json()) as {
        ok: boolean;
        error: { code: string; message: string };
      };
      expect(res.status).toBe(503);
      expect(body.ok).toBe(false);
      expect(body.error.code).toBe("SERVICE_UNAVAILABLE");
      expect(body.error.message).not.toContain("analysis_runs");
    } finally {
      consoleSpy.mockRestore();
    }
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

describe("project source write API routes (POST & PATCH RPC integration)", () => {
  const USER_ID = "aaaa1111-1111-4111-8111-111111111111";
  const PROJECT_ID = "11111111-1111-4111-8111-111111111111";
  const OTHER_PROJECT_ID = "11111111-1111-4111-8111-222222222222";
  const SOURCE_ID = "33333333-3333-4333-8333-111111111111";

  it("handles 201 create, 200 replay with meta.replayed, 200 partial PATCH, 400/404/409/503/500 errors safely", async () => {
    let nextRpcResponse: { data: unknown; error: unknown } = {
      data: null,
      error: null,
    };
    let scopedLookupRow: { id: string; project_id: string; owner_id: string } | null =
      {
        id: SOURCE_ID,
        project_id: PROJECT_ID,
        owner_id: USER_ID,
      };
    const recordedRpcs: Array<{ fn: string; params: Record<string, unknown> }> = [];

    const mockSupabase = {
      async rpc(fn: string, params: Record<string, unknown>) {
        recordedRpcs.push({ fn, params });
        return nextRpcResponse;
      },
      from() {
        const chain = {
          select() {
            return chain;
          },
          eq() {
            return chain;
          },
          async maybeSingle() {
            return { data: scopedLookupRow, error: null };
          },
        };
        return chain;
      },
    } as unknown as AppSupabaseClient;

    mockRequireAuthenticatedUser.mockResolvedValue({
      ok: true,
      user: { id: USER_ID },
      supabase: mockSupabase,
    });

    // 1. Newly created source -> HTTP 201 + meta.replayed = false
    nextRpcResponse = {
      data: {
        replayed: false,
        source: {
          id: SOURCE_ID,
          projectId: PROJECT_ID,
          sourceType: "document",
          sourceLabel: "PRD",
          contentHash: "hash-prd",
          rawText: "Users must confirm changes before publishing artifacts.",
          charCount: 55,
          createdAt: "2026-12-07T15:00:00.000Z",
          updatedAt: "2026-12-07T15:00:00.000Z",
        },
      },
      error: null,
    };

    const createRes = await createProjectSourceRoute(
      new Request(`http://localhost/api/projects/${PROJECT_ID}/sources`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-request-id": "req-int-create",
        },
        body: JSON.stringify({
          sourceType: "document",
          sourceLabel: "  PRD  ",
          rawText: "\r\nUsers must confirm changes before publishing artifacts.\t",
        }),
      }),
      { params: Promise.resolve({ projectId: PROJECT_ID }) },
    );
    expect(createRes.status).toBe(201);
    const createBody = (await createRes.json()) as {
      ok: boolean;
      data: { source: { id: string; sourceLabel: string } };
      meta: { requestId?: string; replayed?: boolean };
    };
    expect(createBody.ok).toBe(true);
    expect(createBody.data.source.id).toBe(SOURCE_ID);
    expect(createBody.meta.replayed).toBe(false);
    expect(createBody.meta.requestId).toBe("req-int-create");
    expect(createRes.headers.get("x-request-id")).toBe("req-int-create");

    // 2. Idempotent replay -> HTTP 200 + meta.replayed = true
    nextRpcResponse = {
      data: {
        replayed: true,
        source: {
          id: SOURCE_ID,
          projectId: PROJECT_ID,
          sourceType: "document",
          sourceLabel: "PRD",
          contentHash: "hash-prd",
          rawText: "Users must confirm changes before publishing artifacts.",
          charCount: 55,
          createdAt: "2026-12-07T15:00:00.000Z",
          updatedAt: "2026-12-07T15:00:00.000Z",
        },
      },
      error: null,
    };

    const replayRes = await createProjectSourceRoute(
      new Request(`http://localhost/api/projects/${PROJECT_ID}/sources`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-request-id": "req-int-replay",
        },
        body: JSON.stringify({
          sourceType: "document",
          sourceLabel: "PRD",
          rawText: "Users must confirm changes before publishing artifacts.",
        }),
      }),
      { params: Promise.resolve({ projectId: PROJECT_ID }) },
    );
    expect(replayRes.status).toBe(200);
    const replayBody = (await replayRes.json()) as {
      ok: boolean;
      data: { source: { id: string } };
      meta: { requestId?: string; replayed?: boolean };
    };
    expect(replayBody.meta.replayed).toBe(true);
    expect(replayBody.data.source.id).toBe(SOURCE_ID);

    // 3. Empty PATCH -> 400 VALIDATION_ERROR without calling RPC
    const emptyPatchRes = await patchProjectSource(
      new Request(`http://localhost/api/projects/${PROJECT_ID}/sources`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ sourceId: SOURCE_ID }),
      }),
      { params: Promise.resolve({ projectId: PROJECT_ID }) },
    );
    expect(emptyPatchRes.status).toBe(400);

    // 4. Partial PATCH -> 200 OK passing only p_source_id and changed fields
    nextRpcResponse = {
      data: {
        id: SOURCE_ID,
        project_id: PROJECT_ID,
        owner_id: USER_ID,
        source_type: "document",
        source_label: "PRD Revised",
        content_hash: "hash-prd",
        raw_text: "Users must confirm changes before publishing artifacts.",
        char_count: 55,
        created_at: "2026-12-07T15:00:00.000Z",
        updated_at: "2026-12-07T15:05:00.000Z",
      },
      error: null,
    };

    const patchRes = await patchProjectSource(
      new Request(`http://localhost/api/projects/${PROJECT_ID}/sources`, {
        method: "PATCH",
        headers: {
          "Content-Type": "application/json",
          "x-request-id": "req-int-patch",
        },
        body: JSON.stringify({
          sourceId: SOURCE_ID,
          sourceLabel: "  PRD Revised  ",
        }),
      }),
      { params: Promise.resolve({ projectId: PROJECT_ID }) },
    );
    expect(patchRes.status).toBe(200);
    const patchBody = (await patchRes.json()) as {
      ok: boolean;
      data: { source: { sourceLabel: string } };
      meta: { requestId?: string };
    };
    expect(patchBody.data.source.sourceLabel).toBe("PRD Revised");
    expect(patchBody.meta.requestId).toBe("req-int-patch");
    expect(recordedRpcs[recordedRpcs.length - 1]).toEqual({
      fn: "update_project_source",
      params: {
        p_source_id: SOURCE_ID,
        p_source_label: "PRD Revised",
      },
    });

    // 5. Provenance immutability conflict -> 409 CONFLICT
    nextRpcResponse = {
      data: null,
      error: {
        code: "P0001",
        message:
          "[CONFLICT] Sources already referenced by analysis runs or requirement evidence cannot be modified.",
      },
    };
    const consoleSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      const immutableRes = await patchProjectSource(
        new Request(`http://localhost/api/projects/${PROJECT_ID}/sources`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            sourceId: SOURCE_ID,
            sourceLabel: "Locked",
          }),
        }),
        { params: Promise.resolve({ projectId: PROJECT_ID }) },
      );
      expect(immutableRes.status).toBe(409);

      // 6. Cross-project sourceId lookup mismatch -> 404 NOT_FOUND
      scopedLookupRow = null;
      const crossProjectRes = await patchProjectSource(
        new Request(`http://localhost/api/projects/${OTHER_PROJECT_ID}/sources`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            sourceId: SOURCE_ID,
            sourceLabel: "Cross-project attempt",
          }),
        }),
        { params: Promise.resolve({ projectId: OTHER_PROJECT_ID }) },
      );
      expect(crossProjectRes.status).toBe(404);

      // 7. Database outage -> 503 SERVICE_UNAVAILABLE without internals leaked
      nextRpcResponse = {
        data: null,
        error: {
          code: "PGRST002",
          message: 'relation "public.project_sources" unavailable',
        },
      };
      const outageRes = await createProjectSourceRoute(
        new Request(`http://localhost/api/projects/${PROJECT_ID}/sources`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            sourceType: "note",
            sourceLabel: "Outage note",
            rawText: "Source text long enough to trigger RPC during outage.",
          }),
        }),
        { params: Promise.resolve({ projectId: PROJECT_ID }) },
      );
      expect(outageRes.status).toBe(503);
      const outageBody = (await outageRes.json()) as {
        error: { message: string; code: string };
      };
      expect(outageBody.error.code).toBe("SERVICE_UNAVAILABLE");
      expect(outageBody.error.message).not.toContain("project_sources");

      // 8. Unexpected RPC payload -> 500 INTERNAL_ERROR without exposing stack or schema
      nextRpcResponse = { data: { invalid: true }, error: null };
      const unexpectedRes = await createProjectSourceRoute(
        new Request(`http://localhost/api/projects/${PROJECT_ID}/sources`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            sourceType: "note",
            sourceLabel: "Malformed test",
            rawText: "Source text long enough to check unexpected payload guard.",
          }),
        }),
        { params: Promise.resolve({ projectId: PROJECT_ID }) },
      );
      expect(unexpectedRes.status).toBe(500);
      const unexpectedBody = (await unexpectedRes.json()) as {
        error: { code: string; message: string };
      };
      expect(unexpectedBody.error.code).toBe("INTERNAL_ERROR");
    } finally {
      consoleSpy.mockRestore();
    }
  });
});
