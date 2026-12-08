import { describe, expect, it, vi } from "vitest";
import { beforeEach } from "vitest";
import { apiUnauthorized } from "@/lib/api/response";
import { POST as runAnalysis } from "@/app/api/analysis/route";
import {
  GET as getBrief,
  PATCH as updateBriefSection,
  POST as generateBrief,
} from "@/app/api/brief/route";
import {
  GET as listClarifications,
  PATCH as reviewClarification,
  POST as createClarification,
} from "@/app/api/clarifications/route";
import { GET as listProjects, POST as createProject } from "@/app/api/projects/route";
import { PATCH as updateProjectRoute } from "@/app/api/projects/[projectId]/route";
import {
  PATCH as patchProjectSource,
  POST as createProjectSourceRoute,
} from "@/app/api/projects/[projectId]/sources/route";
import {
  GET as getReadiness,
  POST as assessReadiness,
} from "@/app/api/readiness/route";
import { GET as listRequirements, PATCH as approveRequirement } from "@/app/api/requirements/route";
import {
  DELETE as deleteTask,
  GET as listTasks,
  PATCH as updateTask,
  POST as createTask,
} from "@/app/api/tasks/route";
import type { AppSupabaseClient } from "@/lib/supabase/server";
import { requirementExtractionService } from "@/services";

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

  it("validates GET and POST /api/readiness requests without any 501 placeholder remaining", async () => {
    mockRequireAuthenticatedUser.mockResolvedValue({
      ok: false,
      response: apiUnauthorized(),
    });

    const getUnauth = await getReadiness(
      new Request(`http://localhost/api/readiness?projectId=${VALID_UUID}`),
    );
    expect(getUnauth.status).toBe(401);

    mockRequireAuthenticatedUser.mockResolvedValue({
      ok: true,
      user: { id: "user-123" },
    });

    const invalidPost = await assessReadiness(
      new Request("http://localhost/api/readiness", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ projectId: VALID_UUID, forceReady: true }),
      }),
    );
    expect(invalidPost.status).toBe(400);
    expect(
      ((await invalidPost.json()) as { error: { code: string } }).error.code,
    ).toBe("VALIDATION_ERROR");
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

  it("executes multi-source analysis requests through claim -> snapshot hydration -> Gemini -> atomic persistence without service_role", async () => {
    const runId = "77777777-7777-4777-8777-111111111111";
    const claimToken = "88888888-8888-4888-8888-111111111111";
    const reqId = "bbbb1111-1111-4111-8111-111111111111";
    const evId = "cccc1111-1111-4111-8111-111111111111";
    const src1Id = "99999999-9999-4999-8999-111111111111";
    const src2Id = "99999999-9999-4999-8999-222222222222";
    const source1Text =
      "Users authenticate with email and password and manage team workspaces.";
    const source2Text =
      "Audit trail exports must be downloadable by organization owners only.";
    const capturedRpc: Array<{ fn: string; params: Record<string, unknown> }> = [];
    const nowIso = "2026-12-07T16:00:00.000Z";

    const tables = {
      analysis_runs: [
        {
          id: runId,
          project_id: VALID_UUID,
          owner_id: "user-123",
          reanalysis_mode: "supersede_pending",
          status: "running",
          attempt_number: 1,
          project_summary_used: "Portal scope",
          prompt_versions: {
            extraction: "extract-requirements-v5",
            classification: "classify-requirements-v8",
            missingInfo: "analyze-missing-info-v7",
          },
          model_name: "gemini-2.5-flash",
          analysis_summary: null as string | null,
          result_summary: null as Record<string, unknown> | null,
          completed_at: null as string | null,
        },
      ],
      analysis_run_sources: [
        {
          id: src1Id,
          analysis_run_id: runId,
          project_source_id: "aaaaaaaa-aaaa-4aaa-8aaa-111111111111",
          project_id: VALID_UUID,
          owner_id: "user-123",
          source_temp_key: "src-1",
          source_label: "Product Brief",
          source_type: "document",
          source_text: source1Text,
          character_count: source1Text.length,
          order_index: 0,
          created_at: nowIso,
        },
        {
          id: src2Id,
          analysis_run_id: runId,
          project_source_id: "aaaaaaaa-aaaa-4aaa-8aaa-222222222222",
          project_id: VALID_UUID,
          owner_id: "user-123",
          source_temp_key: "src-2",
          source_label: "Client Clarification Email",
          source_type: "email",
          source_text: source2Text,
          character_count: source2Text.length,
          order_index: 1,
          created_at: nowIso,
        },
      ],
      requirements: [] as Array<Record<string, unknown>>,
      requirement_evidence: [] as Array<Record<string, unknown>>,
      missing_information: [] as Array<Record<string, unknown>>,
      clarification_questions: [] as Array<Record<string, unknown>>,
      clarification_responses: [] as Array<Record<string, unknown>>,
    };

    const analyzeSpy = vi
      .spyOn(requirementExtractionService, "analyze")
      .mockResolvedValueOnce({
        projectId: VALID_UUID,
        analysisSummary:
          "Extracted workspace authentication backed by Product Brief.",
        structuredOutput: {
          analysisSummary:
            "Extracted workspace authentication backed by Product Brief.",
          confirmedRequirements: [
            {
              tempKey: "req-1",
              title: "Email/password authentication",
              description:
                "Users authenticate with email and password and manage team workspaces.",
              category: "functional",
              classification: "confirmed",
              importanceFactors: {
                scopeImpact: 8,
                timeCostImpact: 5,
                dependencyImpact: 8,
                urgency: 7,
              },
              factorRationales: {
                scopeImpact: "Core login boundary",
                timeCostImpact: "Moderate effort",
                dependencyImpact: "Blocks workspace roles",
                urgency: "MVP blocker",
              },
              evidence: [
                {
                  sourceType: "document",
                  sourceLabel: "Product Brief",
                  excerpt:
                    "Users authenticate with email and password and manage team workspaces.",
                  locationHint: "Line 1",
                  confidenceNote: "Explicit statement",
                },
              ],
              ambiguityNotes: null,
            },
          ],
          unclearRequirements: [],
          missingDecisions: [],
          clarificationQuestions: [],
          modelMetadata: {
            model: "gemini-2.5-flash",
            promptVersion:
              "extract-requirements-v5+classify-requirements-v8+analyze-missing-info-v7",
          },
        },
        requirements: [
          {
            tempKey: "req-1",
            requirement: {
              projectId: VALID_UUID,
              code: "REQ-001",
              title: "Email/password authentication",
              description:
                "Users authenticate with email and password and manage team workspaces.",
              category: "functional",
              classification: "confirmed",
              approvalStatus: "pending",
              importance: {
                factors: {
                  scopeImpact: 8,
                  timeCostImpact: 5,
                  dependencyImpact: 8,
                  urgency: 7,
                },
                weightedScore: 7.15,
                priorityBand: "high",
                rationale: "Scope (8/10): Core login boundary",
              },
              evidence: [
                {
                  id: "REQ-001-ev-1",
                  sourceType: "document",
                  sourceLabel: "Product Brief",
                  excerpt:
                    "Users authenticate with email and password and manage team workspaces.",
                  locationHint: "Line 1",
                  confidenceNote: "Explicit statement",
                },
              ],
              clarificationIds: [],
              reviewerNotes: null,
              approvedBy: null,
              approvedAt: null,
            },
          },
        ],
        missingDecisions: [],
        clarificationQuestions: [],
        modelMetadata: {
          model: "gemini-2.5-flash",
          promptVersions: {
            extraction: "extract-requirements-v5",
            classification: "classify-requirements-v8",
            missingInfo: "analyze-missing-info-v7",
          },
        },
      });

    mockRequireAuthenticatedUser.mockResolvedValue({
      ok: true,
      user: { id: "user-123" },
      supabase: {
        async rpc(fn: string, params: Record<string, unknown>) {
          capturedRpc.push({ fn, params });
          if (fn === "claim_analysis_run") {
            return {
              data: {
                replayed: false,
                runId,
                projectId: VALID_UUID,
                status: "running",
                reanalysisMode: "supersede_pending",
                attemptNumber: 1,
                claimToken,
                leaseExpiresAt: new Date(Date.now() + 300_000).toISOString(),
                projectName: "Alpha Portal",
                projectSummary: "Portal scope",
                sources: tables.analysis_run_sources.map((s) => ({
                  id: s.id,
                  analysisRunId: s.analysis_run_id,
                  projectSourceId: s.project_source_id,
                  sourceTempKey: s.source_temp_key,
                  sourceLabel: s.source_label,
                  sourceType: s.source_type,
                  characterCount: s.character_count,
                  orderIndex: s.order_index,
                  createdAt: s.created_at,
                })),
              },
              error: null,
            };
          }

          const summary = {
            runId,
            projectId: VALID_UUID,
            reanalysisMode: "supersede_pending",
            status: "completed",
            confirmedCount: 1,
            unclearCount: 0,
            missingInfoCount: 0,
            clarificationQuestionCount: 0,
            supersededCount: 0,
            duplicateCandidateCount: 0,
          };
          tables.analysis_runs[0]!.status = "completed";
          tables.analysis_runs[0]!.analysis_summary = String(
            params.p_analysis_summary,
          );
          tables.analysis_runs[0]!.result_summary = summary;
          tables.analysis_runs[0]!.completed_at = "2026-12-07T16:00:10.000Z";
          tables.requirements.push({
            id: reqId,
            project_id: VALID_UUID,
            owner_id: "user-123",
            code: "REQ-001",
            title: "Email/password authentication",
            description:
              "Users authenticate with email and password and manage team workspaces.",
            category: "functional",
            classification: "confirmed",
            approval_status: "pending",
            scope_impact: 8,
            time_cost_impact: 5,
            dependency_impact: 8,
            urgency: 7,
            weighted_importance_score: 7.15,
            priority_band: "high",
            importance_rationale: "Scope (8/10): Core login boundary",
            factor_rationales: {
              scopeImpact: "Core login boundary",
              timeCostImpact: "Moderate effort",
              dependencyImpact: "Blocks workspace roles",
              urgency: "MVP blocker",
            },
            reviewer_notes: null,
            approved_by: null,
            approved_at: null,
            analysis_run_id: runId,
            ambiguity_notes: null,
            superseded_by_run_id: null,
            superseded_at: null,
            conflicts_with_requirement_id: null,
            conflict_kind: null,
            conflict_note: null,
            created_at: nowIso,
            updated_at: nowIso,
          });
          tables.requirement_evidence.push({
            id: evId,
            requirement_id: reqId,
            project_id: VALID_UUID,
            owner_id: "user-123",
            source_type: "document",
            source_label: "Product Brief",
            excerpt:
              "Users authenticate with email and password and manage team workspaces.",
            location_hint: "Line 1",
            confidence_note: "Explicit statement",
            analysis_run_id: runId,
            analysis_run_source_id: src1Id,
            source_temp_key: "src-1",
            project_source_id: "aaaaaaaa-aaaa-4aaa-8aaa-111111111111",
            clarification_response_id: null,
            start_offset: null,
            end_offset: null,
            created_at: nowIso,
          });

          return {
            data: {
              analysisRun: {
                id: runId,
                projectId: VALID_UUID,
                status: "completed",
                attemptNumber: 1,
                reanalysisMode: "supersede_pending",
                analysisSummary: String(params.p_analysis_summary),
                resultSummary: summary,
                completedAt: "2026-12-07T16:00:10.000Z",
              },
              persisted: {
                requirementIds: [reqId],
                missingInfoIds: [],
                clarificationQuestionIds: [],
                supersededRequirementIds: [],
              },
              tempKeyMap: {
                requirements: { "req-1": reqId },
                missingDecisions: {},
              },
            },
            error: null,
          };
        },
        from(table: keyof typeof tables) {
          const eqs: Record<string, unknown> = {};
          const ins: Record<string, unknown[]> = {};
          const rowsSource = () => (tables[table] ?? []) as Array<Record<string, unknown>>;
          const chain = {
            select() {
              return chain;
            },
            eq(col: string, val: unknown) {
              eqs[col] = val;
              return chain;
            },
            in(col: string, vals: unknown[]) {
              ins[col] = vals;
              return chain;
            },
            order() {
              return chain;
            },
            async maybeSingle() {
              const rows = rowsSource().filter(
                (r) =>
                  Object.entries(eqs).every(([k, v]) => r[k] === v) &&
                  Object.entries(ins).every(([k, list]) => list.includes(r[k])),
              );
              return { data: rows[0] ?? null, error: null };
            },
            then<T1 = unknown, T2 = never>(
              onfulfilled?: ((v: { data: unknown; error: null }) => T1 | PromiseLike<T1>) | null,
              onrejected?: ((r: unknown) => T2 | PromiseLike<T2>) | null,
            ) {
              const rows = rowsSource().filter(
                (r) =>
                  Object.entries(eqs).every(([k, v]) => r[k] === v) &&
                  Object.entries(ins).every(([k, list]) => list.includes(r[k])),
              );
              return Promise.resolve({ data: rows, error: null }).then(
                onfulfilled,
                onrejected,
              );
            },
          };
          return chain;
        },
      } as unknown as AppSupabaseClient,
    });

    try {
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
              sourceText: source1Text,
            },
            {
              sourceTempKey: "src-2",
              sourceType: "email",
              sourceLabel: "Client Clarification Email",
              sourceText: source2Text,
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
          requirements: Array<{ id: string; code: string; approvalStatus: string }>;
          modelMetadata: { model: string };
        };
        meta: { requestId?: string; replayed?: boolean };
      };
      expect(res.status).toBe(200);
      expect(body.ok).toBe(true);
      expect(body.data.outcome).toBe("completed");
      expect(body.data.run.runId).toBe(runId);
      expect(body.data.run.status).toBe("completed");
      expect(body.data.run.reanalysisMode).toBe("supersede_pending");
      expect(body.data.run.sources).toHaveLength(2);
      expect(body.data.requirements).toHaveLength(1);
      expect(body.data.requirements[0]?.code).toBe("REQ-001");
      expect(body.data.requirements[0]?.approvalStatus).toBe("pending");
      expect("claimToken" in body.data.run).toBe(false);
      expect(JSON.stringify(body)).not.toContain(source2Text);
      expect(body.meta.replayed).toBe(false);
      expect(body.meta.requestId).toBe("req-multi-claim");
      expect(capturedRpc.map((c) => c.fn)).toEqual([
        "claim_analysis_run",
        "complete_analysis_run_persistence",
      ]);
      expect(analyzeSpy).toHaveBeenCalledTimes(1);
    } finally {
      analyzeSpy.mockRestore();
    }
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

  it("handles GET /api/requirements and PATCH review/edit_details lifecycle, ownership, and error boundaries", async () => {
    const USER_ID = "11111111-1111-4111-8111-111111111111";
    const OTHER_USER_ID = "22222222-2222-4222-8222-222222222222";
    const PROJECT_ID = "33333333-3333-4333-8333-333333333333";
    const REQ_ID = "44444444-4444-4444-8444-444444444444";
    const REQ_SUPERSEDED_ID = "55555555-5555-4555-8555-555555555555";
    const EV_ID = "66666666-6666-4666-8666-666666666666";

    let projectStatus = "in_review";
    let simulateOutage = false;

    const reqRows: Array<Record<string, unknown>> = [
      {
        id: REQ_ID,
        project_id: PROJECT_ID,
        owner_id: USER_ID,
        code: "REQ-001",
        title: "Customer Sign In",
        description: "Customers sign in with email and password.",
        category: "functional",
        classification: "confirmed",
        approval_status: "pending",
        scope_impact: 8,
        time_cost_impact: 5,
        dependency_impact: 6,
        urgency: 7,
        weighted_importance_score: 6.65,
        priority_band: "high",
        importance_rationale: "Core login capability",
        factor_rationales: null,
        reviewer_notes: null,
        approved_by: null,
        approved_at: null,
        analysis_run_id: null,
        ambiguity_notes: null,
        superseded_by_run_id: null,
        superseded_at: null,
        conflicts_with_requirement_id: null,
        conflict_kind: null,
        conflict_note: null,
        created_at: "2026-12-07T10:00:00Z",
        updated_at: "2026-12-07T10:00:00Z",
      },
      {
        id: REQ_SUPERSEDED_ID,
        project_id: PROJECT_ID,
        owner_id: USER_ID,
        code: "REQ-000",
        title: "Superseded Draft",
        description: "Historical replaced requirement.",
        category: "functional",
        classification: "unclear",
        approval_status: "superseded",
        scope_impact: 4,
        time_cost_impact: 4,
        dependency_impact: 3,
        urgency: 2,
        weighted_importance_score: 3.55,
        priority_band: "low",
        importance_rationale: "Superseded item",
        factor_rationales: null,
        reviewer_notes: null,
        approved_by: null,
        approved_at: null,
        analysis_run_id: null,
        ambiguity_notes: null,
        superseded_by_run_id: "77777777-7777-4777-8777-777777777777",
        superseded_at: "2026-12-07T10:02:00Z",
        conflicts_with_requirement_id: null,
        conflict_kind: null,
        conflict_note: null,
        created_at: "2026-12-07T09:50:00Z",
        updated_at: "2026-12-07T10:02:00Z",
      },
    ];

    const evidenceRows = [
      {
        id: EV_ID,
        requirement_id: REQ_ID,
        project_id: PROJECT_ID,
        owner_id: USER_ID,
        source_type: "document",
        source_label: "Product Brief",
        excerpt: "Customers sign in with email and password.",
        location_hint: "Paragraph 1",
        confidence_note: "Verbatim",
        analysis_run_id: null,
        analysis_run_source_id: null,
        source_temp_key: null,
        project_source_id: null,
        clarification_response_id: null,
        start_offset: null,
        end_offset: null,
        created_at: "2026-12-07T10:00:00Z",
      },
    ];

    let activeUserId = USER_ID;

    const createReqClient = () =>
      ({
        from(table: string) {
          const filters: Array<{ col: string; val: unknown }> = [];
          const builder = {
            select() {
              return builder;
            },
            eq(col: string, val: unknown) {
              filters.push({ col, val });
              return builder;
            },
            order() {
              return builder;
            },
            async maybeSingle() {
              if (simulateOutage) {
                return {
                  data: null,
                  error: {
                    code: "PGRST002",
                    message: 'relation "public.requirements" unavailable',
                  },
                };
              }
              if (table === "projects") {
                const match = filters.every((f) =>
                  f.col === "id"
                    ? f.val === PROJECT_ID
                    : f.col === "owner_id"
                      ? f.val === USER_ID
                      : true,
                );
                return {
                  data: match
                    ? { id: PROJECT_ID, owner_id: USER_ID, status: projectStatus }
                    : null,
                  error: null,
                };
              }
              if (table === "requirements") {
                const row = reqRows.find((r) =>
                  filters.every((f) => r[f.col] === f.val),
                );
                return { data: row ?? null, error: null };
              }
              return { data: null, error: null };
            },
            then(
              resolve: (value: { data: unknown[]; error: unknown }) => void,
              reject?: (err: unknown) => void,
            ) {
              if (simulateOutage) {
                Promise.resolve({
                  data: null as unknown as unknown[],
                  error: {
                    code: "PGRST002",
                    message: 'relation "public.requirements" unavailable',
                  },
                }).then(resolve, reject);
                return;
              }
              let source: Array<Record<string, unknown>> = [];
              if (table === "requirements") source = reqRows;
              else if (table === "requirement_evidence") source = evidenceRows;
              Promise.resolve({
                data: source.filter((r) =>
                  filters.every((f) => r[f.col] === f.val),
                ),
                error: null,
              }).then(resolve, reject);
            },
          };
          return builder;
        },
        async rpc(fn: string, args: Record<string, unknown>) {
          const req = reqRows.find(
            (r) =>
              r.id === args.p_requirement_id && r.owner_id === activeUserId,
          );
          if (!req) {
            return {
              data: null,
              error: {
                code: "P0002",
                message: "[NOT_FOUND] Requirement was not found.",
              },
            };
          }

          if (fn === "review_requirement_approval") {
            req.approval_status = args.p_approval_status;
            req.reviewer_notes = args.p_clear_notes
              ? null
              : (args.p_reviewer_notes ?? req.reviewer_notes);
            req.approved_by =
              args.p_approval_status === "approved" ? activeUserId : null;
            req.approved_at =
              args.p_approval_status === "approved"
                ? "2026-12-07T11:00:00Z"
                : null;
            return { data: { ...req }, error: null };
          }

          if (fn === "update_requirement_details") {
            const nextTitle = (args.p_title as string) ?? req.title;
            const changed = nextTitle !== req.title;
            req.title = nextTitle;
            if (typeof args.p_description === "string") {
              req.description = args.p_description;
            }
            if (req.approval_status === "approved" && changed) {
              req.approval_status = "pending";
              req.approved_by = null;
              req.approved_at = null;
            }
            return { data: { ...req }, error: null };
          }
          throw new Error(`Unexpected RPC ${fn}`);
        },
      }) as unknown as AppSupabaseClient;

    mockRequireAuthenticatedUser.mockImplementation(async () => ({
      ok: true,
      user: { id: activeUserId, email: "dev@briefready.test" } as never,
      supabase: createReqClient(),
    }));

    const consoleSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      // 1. GET hydrated requirements for owned project
      const listRes = await listRequirements(
        new Request(`http://localhost/api/requirements?projectId=${PROJECT_ID}`),
      );
      expect(listRes.status).toBe(200);
      const listBody = (await listRes.json()) as {
        ok: boolean;
        data: { requirements: Array<{ id: string; evidence: Array<{ id: string }> }> };
      };
      expect(listBody.ok).toBe(true);
      expect(listBody.data.requirements).toHaveLength(2);
      expect(listBody.data.requirements[0]?.evidence[0]?.id).toBe(EV_ID);

      // 2. PATCH approve + request revision + edit_details reset approved -> pending with preserved evidence
      const approveRes = await approveRequirement(
        new Request("http://localhost/api/requirements", {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            action: "review",
            requirementId: REQ_ID,
            approvalStatus: "approved",
            reviewerNotes: "Verified by lead developer.",
          }),
        }),
      );
      expect(approveRes.status).toBe(200);
      const approveBody = (await approveRes.json()) as {
        data: { requirement: { approvalStatus: string; evidence: Array<{ id: string }> } };
      };
      expect(approveBody.data.requirement.approvalStatus).toBe("approved");
      expect(approveBody.data.requirement.evidence[0]?.id).toBe(EV_ID);

      const editRes = await approveRequirement(
        new Request("http://localhost/api/requirements", {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            action: "edit_details",
            requirementId: REQ_ID,
            title: "Customer Email & Passkey Sign In",
          }),
        }),
      );
      expect(editRes.status).toBe(200);
      const editBody = (await editRes.json()) as {
        data: {
          requirement: {
            title: string;
            approvalStatus: string;
            evidence: Array<{ id: string }>;
          };
        };
      };
      expect(editBody.data.requirement.title).toBe(
        "Customer Email & Passkey Sign In",
      );
      expect(editBody.data.requirement.approvalStatus).toBe("pending");
      expect(editBody.data.requirement.evidence[0]?.id).toBe(EV_ID);

      // 3. Invalid edit payload -> 400 VALIDATION_ERROR
      const badEditRes = await approveRequirement(
        new Request("http://localhost/api/requirements", {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            action: "edit_details",
            requirementId: REQ_ID,
            title: "   ",
          }),
        }),
      );
      expect(badEditRes.status).toBe(400);

      // 4. Superseded requirement action -> 409 CONFLICT
      const supersededRes = await approveRequirement(
        new Request("http://localhost/api/requirements", {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            requirementId: REQ_SUPERSEDED_ID,
            approvalStatus: "rejected",
          }),
        }),
      );
      expect(supersededRes.status).toBe(409);

      // 5. Cross-user access -> 404 NOT_FOUND
      activeUserId = OTHER_USER_ID;
      const crossUserGet = await listRequirements(
        new Request(`http://localhost/api/requirements?projectId=${PROJECT_ID}`),
      );
      expect(crossUserGet.status).toBe(404);
      const crossUserPatch = await approveRequirement(
        new Request("http://localhost/api/requirements", {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            requirementId: REQ_ID,
            approvalStatus: "approved",
          }),
        }),
      );
      expect(crossUserPatch.status).toBe(404);

      // 6. Archived project -> 409 CONFLICT; DB outage -> 503 SERVICE_UNAVAILABLE
      activeUserId = USER_ID;
      projectStatus = "archived";
      const archivedPatch = await approveRequirement(
        new Request("http://localhost/api/requirements", {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            requirementId: REQ_ID,
            approvalStatus: "approved",
          }),
        }),
      );
      expect(archivedPatch.status).toBe(409);

      simulateOutage = true;
      const outageGet = await listRequirements(
        new Request(`http://localhost/api/requirements?projectId=${PROJECT_ID}`),
      );
      expect(outageGet.status).toBe(503);
      const outageBody = (await outageGet.json()) as {
        error: { message: string };
      };
      expect(outageBody.error.message).not.toContain("public.requirements");
    } finally {
      consoleSpy.mockRestore();
    }
  });
});

describe("clarification API routes (P4.7 GET, POST & PATCH integration)", () => {
  const USER_ID = "aaaa1111-1111-4111-8111-111111111111";
  const OTHER_USER_ID = "bbbb2222-2222-4222-8222-222222222222";
  const PROJECT_ID = "11111111-1111-4111-8111-111111111111";
  const REQ_1 = "22222222-2222-4222-8222-111111111111";
  const REQ_2 = "22222222-2222-4222-8222-222222222222";
  const REQ_REJECTED = "22222222-2222-4222-8222-333333333333";
  const MI_ID = "33333333-3333-4333-8333-111111111111";

  it("executes full clarification lifecycle across GET, POST, PATCH with RLS, validation, and replay safety", async () => {
    const now = "2026-12-08T12:00:00.000Z";
    let activeUserId = USER_ID;
    let projectStatus: "in_review" | "archived" = "in_review";
    let simulateOutage = false;

    const missingInfoRows: Array<Record<string, unknown>> = [
      {
        id: MI_ID,
        project_id: PROJECT_ID,
        owner_id: USER_ID,
        title: "Payment Webhook Signing Algorithm",
        description: "Webhook HMAC header format is unspecified.",
        impact_summary: "Required for billing event verification.",
        severity: "high",
        status: "open",
        related_requirement_ids: [REQ_1, REQ_2],
        analysis_run_id: null,
        suggested_question: "Which HMAC signature header does billing emit?",
        resolution_note: null,
        resolved_at: null,
        created_at: now,
        updated_at: now,
      },
    ];
    const requirementRows = [
      {
        id: REQ_1,
        project_id: PROJECT_ID,
        owner_id: USER_ID,
        approval_status: "pending",
      },
      {
        id: REQ_2,
        project_id: PROJECT_ID,
        owner_id: USER_ID,
        approval_status: "approved",
      },
      {
        id: REQ_REJECTED,
        project_id: PROJECT_ID,
        owner_id: USER_ID,
        approval_status: "rejected",
      },
    ];
    const questionRows: Array<Record<string, unknown>> = [];
    const responseRows: Array<Record<string, unknown>> = [];
    const evidenceRows: Array<Record<string, unknown>> = [];
    let qSeq = 1;
    let rSeq = 1;

    const mockSupabase = {
      from(table: string) {
        const filters: Array<(row: Record<string, unknown>) => boolean> = [];
        let pendingOp: "select" | "insert" | "update" = "select";
        let payload: Record<string, unknown> | null = null;

        const run = async (mode: "list" | "single" | "maybeSingle") => {
          if (simulateOutage) {
            return {
              data: null,
              error: {
                code: "PGRST001",
                message: "relation public.clarification_questions down",
              },
            };
          }

          if (pendingOp === "insert" && payload) {
            if (table === "clarification_questions") {
              const inserted = {
                id: `44444444-4444-4444-8444-${String(qSeq++).padStart(12, "0")}`,
                ...payload,
                analysis_run_id: null,
                created_at: now,
                updated_at: now,
              };
              questionRows.push(inserted);
              return { data: structuredClone(inserted), error: null };
            }
            if (table === "clarification_responses") {
              const inserted = {
                id: `55555555-5555-4555-8555-${String(rSeq++).padStart(12, "0")}`,
                ...payload,
                submitted_at: now,
              };
              responseRows.push(inserted);
              return { data: structuredClone(inserted), error: null };
            }
          }

          let sourceRows: Array<Record<string, unknown>> = [];
          if (table === "projects") {
            sourceRows = [
              { id: PROJECT_ID, owner_id: USER_ID, status: projectStatus },
            ];
          } else if (table === "requirements") {
            sourceRows = requirementRows as unknown as Array<Record<string, unknown>>;
          } else if (table === "missing_information") {
            sourceRows = missingInfoRows as unknown as Array<Record<string, unknown>>;
          } else if (table === "missing_information_requirements") {
            sourceRows = [];
          } else if (table === "clarification_questions") {
            sourceRows = questionRows;
          } else if (table === "clarification_responses") {
            sourceRows = responseRows;
          }

          const matched = sourceRows.filter(
            (row) =>
              row.owner_id === activeUserId && filters.every((fn) => fn(row)),
          );

          if (pendingOp === "update" && payload) {
            for (const item of matched) {
              Object.assign(item, payload, { updated_at: now });
            }
          }

          const cloned = structuredClone(matched);
          if (mode === "list") return { data: cloned, error: null };
          if (mode === "maybeSingle") return { data: cloned[0] ?? null, error: null };
          return cloned[0]
            ? { data: cloned[0], error: null }
            : { data: null, error: { code: "PGRST116", message: "No rows" } };
        };

        const builder = {
          select() {
            return builder;
          },
          insert(values: Record<string, unknown>) {
            pendingOp = "insert";
            payload = values;
            return builder;
          },
          update(values: Record<string, unknown>) {
            pendingOp = "update";
            payload = values;
            return builder;
          },
          eq(column: string, value: unknown) {
            filters.push((row) => row[column] === value);
            return builder;
          },
          in(column: string, values: unknown[]) {
            const set = new Set(values);
            filters.push((row) => set.has(row[column]));
            return builder;
          },
          order() {
            return builder;
          },
          maybeSingle: () => run("maybeSingle"),
          single: () => run("single"),
          then(
            onFulfilled?: (v: unknown) => unknown,
            onRejected?: (e: unknown) => unknown,
          ) {
            return run("list").then(onFulfilled, onRejected);
          },
        };
        return builder;
      },

      async rpc(fn: string, params: Record<string, unknown>) {
        expect(fn).toBe("review_clarification_response_atomic");
        const responseId = params.p_response_id as string;
        const reviewStatus = params.p_review_status as string;
        const reviewNotes = (params.p_review_notes as string | null) ?? null;
        const targets =
          (params.p_evidence_target_requirement_ids as string[]) ?? [];

        const resp = responseRows.find(
          (r) => r.id === responseId && r.owner_id === activeUserId,
        );
        if (!resp) {
          return {
            data: null,
            error: {
              code: "P0002",
              message: "[NOT_FOUND] Clarification response was not found.",
            },
          };
        }

        if (
          resp.review_status === "approved" ||
          resp.review_status === "rejected"
        ) {
          if (resp.review_status !== reviewStatus) {
            return {
              data: null,
              error: {
                code: "P0001",
                message: `[CONFLICT] Terminal clarification response cannot transition from ${String(resp.review_status)} to ${reviewStatus}.`,
              },
            };
          }
          return {
            data: {
              replayed: true,
              responseId: resp.id,
              attachedEvidenceIds: evidenceRows
                .filter((e) => e.clarification_response_id === resp.id)
                .map((e) => e.id),
            },
            error: null,
          };
        }

        for (const tid of targets) {
          const req = requirementRows.find((r) => r.id === tid);
          if (!req || req.approval_status === "rejected") {
            return {
              data: null,
              error: {
                code: "P0001",
                message: `[CONFLICT] Cannot attach clarification evidence to rejected requirement ${tid}.`,
              },
            };
          }
        }

        resp.review_status = reviewStatus;
        resp.reviewed_by = activeUserId;
        resp.reviewed_at = now;
        resp.review_notes = reviewNotes;
        resp.evidence_target_requirement_ids = targets;

        const q = questionRows.find((item) => item.id === resp.question_id);
        if (q) {
          q.status =
            reviewStatus === "approved"
              ? "accepted"
              : reviewStatus === "rejected"
                ? "rejected"
                : "sent";
          if (reviewStatus === "approved" && q.missing_info_id) {
            const mi = missingInfoRows.find((m) => m.id === q.missing_info_id);
            if (mi) {
              mi.status = "resolved";
              mi.resolved_at = now;
            }
          }
        }

        const attached: string[] = [];
        if (reviewStatus === "approved") {
          for (const tid of targets) {
            const evId = `66666666-6666-4666-8666-${String(evidenceRows.length + 1).padStart(12, "0")}`;
            evidenceRows.push({
              id: evId,
              requirement_id: tid,
              clarification_response_id: resp.id,
            });
            attached.push(evId);
          }
        }

        return {
          data: {
            replayed: false,
            responseId: resp.id,
            attachedEvidenceIds: attached,
          },
          error: null,
        };
      },
    } as unknown as AppSupabaseClient;

    mockRequireAuthenticatedUser.mockImplementation(() =>
      Promise.resolve({
        ok: true,
        user: { id: activeUserId },
        supabase: mockSupabase,
      }),
    );

    const consoleSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      // 1. Create clarification question linked to missing decision
      const createRes = await createClarification(
        new Request("http://localhost/api/clarifications", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            action: "create_question",
            projectId: PROJECT_ID,
            missingInfoId: MI_ID,
            associatedRequirementIds: [REQ_1, REQ_2],
            question: "Which HMAC signature header does billing emit?",
            recipientRole: "Billing Platform Lead",
          }),
        }),
      );
      expect(createRes.status).toBe(201);
      const createBody = (await createRes.json()) as {
        data: { question: { id: string; status: string } };
      };
      const questionId = createBody.data.question.id;
      expect(createBody.data.question.status).toBe("draft");

      // 2. Edit wording and mark sent externally
      const sendRes = await reviewClarification(
        new Request("http://localhost/api/clarifications", {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            action: "update_question",
            questionId,
            question: "Confirm X-Billing-Signature HMAC-SHA256 header format?",
            status: "sent",
          }),
        }),
      );
      expect(sendRes.status).toBe(200);
      const sendBody = (await sendRes.json()) as {
        data: { question: { status: string; question: string } };
      };
      expect(sendBody.data.question.status).toBe("sent");

      // 3. Reject forged reviewStatus on POST response submission
      const forgedPostRes = await createClarification(
        new Request("http://localhost/api/clarifications", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            action: "submit_response",
            questionId,
            responseText: "Use SHA-256.",
            reviewStatus: "approved",
          }),
        }),
      );
      expect(forgedPostRes.status).toBe(400);

      // 4. Record valid client response -> enters pending_review
      const submitRes = await createClarification(
        new Request("http://localhost/api/clarifications", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            action: "submit_response",
            questionId,
            responderName: "Billing PM",
            responseText: "Webhooks sign raw payload with HMAC-SHA256 in X-Billing-Signature.",
          }),
        }),
      );
      expect(submitRes.status).toBe(201);
      const submitBody = (await submitRes.json()) as {
        data: { response: { id: string; reviewStatus: string } };
      };
      const responseId = submitBody.data.response.id;
      expect(submitBody.data.response.reviewStatus).toBe("pending_review");

      // 5. Reject dismissing missing decision while unreviewed response awaits review
      const dismissBlocked = await reviewClarification(
        new Request("http://localhost/api/clarifications", {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            action: "update_missing_info",
            missingInfoId: MI_ID,
            status: "dismissed",
          }),
        }),
      );
      expect(dismissBlocked.status).toBe(409);

      // 6. Reject attaching evidence to rejected requirement
      const rejectedTargetRes = await reviewClarification(
        new Request("http://localhost/api/clarifications", {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            action: "review_response",
            responseId,
            reviewStatus: "approved",
            evidenceTargetRequirementIds: [REQ_REJECTED],
          }),
        }),
      );
      expect(rejectedTargetRes.status).toBe(409);

      // 7. Accept response attaching evidence strictly to REQ_1 (and verify idempotent replay)
      const acceptRes = await reviewClarification(
        new Request("http://localhost/api/clarifications", {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            action: "review_response",
            responseId,
            reviewStatus: "approved",
            reviewNotes: "Verified against billing docs.",
            evidenceTargetRequirementIds: [REQ_1],
          }),
        }),
      );
      expect(acceptRes.status).toBe(200);
      const acceptBody = (await acceptRes.json()) as {
        data: { response: { reviewStatus: string }; attachedEvidenceIds: string[] };
        meta: { replayed?: boolean };
      };
      expect(acceptBody.data.response.reviewStatus).toBe("approved");
      expect(acceptBody.data.attachedEvidenceIds).toHaveLength(1);
      expect(acceptBody.meta.replayed).toBe(false);

      const replayRes = await reviewClarification(
        new Request("http://localhost/api/clarifications", {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            action: "review_response",
            responseId,
            reviewStatus: "approved",
            reviewNotes: "Verified against billing docs.",
            evidenceTargetRequirementIds: [REQ_1],
          }),
        }),
      );
      expect(replayRes.status).toBe(200);
      const replayBody = (await replayRes.json()) as {
        meta: { replayed?: boolean };
      };
      expect(replayBody.meta.replayed).toBe(true);

      // 8. Contradictory terminal review transition -> 409 CONFLICT
      const flipRes = await reviewClarification(
        new Request("http://localhost/api/clarifications", {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            action: "review_response",
            responseId,
            reviewStatus: "rejected",
          }),
        }),
      );
      expect(flipRes.status).toBe(409);

      // 9. GET hydrates questions + responses + resolved missing decision
      const getRes = await listClarifications(
        new Request(`http://localhost/api/clarifications?projectId=${PROJECT_ID}`),
      );
      expect(getRes.status).toBe(200);
      const getBody = (await getRes.json()) as {
        data: {
          clarifications: Array<{
            status: string;
            responses: Array<{ reviewStatus: string }>;
          }>;
          missingInformation: Array<{ status: string }>;
        };
      };
      expect(getBody.data.clarifications[0]?.status).toBe("accepted");
      expect(getBody.data.clarifications[0]?.responses[0]?.reviewStatus).toBe(
        "approved",
      );
      expect(getBody.data.missingInformation[0]?.status).toBe("resolved");

      // 10. Cross-user -> 404; archived project -> 409; outage -> sanitized 503
      activeUserId = OTHER_USER_ID;
      const crossUserGet = await listClarifications(
        new Request(`http://localhost/api/clarifications?projectId=${PROJECT_ID}`),
      );
      expect(crossUserGet.status).toBe(404);

      activeUserId = USER_ID;
      projectStatus = "archived";
      const archivedPost = await createClarification(
        new Request("http://localhost/api/clarifications", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            action: "create_question",
            projectId: PROJECT_ID,
            question: "Should fail on archived project?",
          }),
        }),
      );
      expect(archivedPost.status).toBe(409);

      simulateOutage = true;
      const outageGet = await listClarifications(
        new Request(`http://localhost/api/clarifications?projectId=${PROJECT_ID}`),
      );
      expect(outageGet.status).toBe(503);
      const outageBody = (await outageGet.json()) as {
        error: { message: string };
      };
      expect(outageBody.error.message).not.toContain(
        "public.clarification_questions",
      );
    } finally {
      consoleSpy.mockRestore();
    }
  });
});

describe("brief API routes (P4.8 GET, POST & PATCH integration)", () => {
  const USER_ID = "aaaa1111-1111-4111-8111-111111111111";
  const OTHER_USER_ID = "bbbb2222-2222-4222-8222-222222222222";
  const PROJECT_ID = "11111111-1111-4111-8111-111111111111";
  const REQ_APPROVED = "22222222-2222-4222-8222-111111111111";
  const REQ_PENDING = "22222222-2222-4222-8222-222222222222";
  const MI_ID = "33333333-3333-4333-8333-111111111111";

  it("handles GET/POST/PATCH brief lifecycle with blocker gate, explicit regeneration confirmation, and finalized immutability", async () => {
    const now = "2026-12-08T14:00:00.000Z";
    let activeUserId = USER_ID;
    let projectStatus: "in_review" | "archived" = "in_review";
    let simulateOutage = false;

    const requirementRows = [
      {
        id: REQ_APPROVED,
        project_id: PROJECT_ID,
        owner_id: USER_ID,
        code: "REQ-001",
        title: "Customer OAuth Login",
        description: "Allow OAuth 2.0 sign-in.",
        category: "functional",
        classification: "confirmed",
        approval_status: "approved",
        scope_impact: 8,
        time_cost_impact: 5,
        dependency_impact: 7,
        urgency: 8,
        weighted_importance_score: 7.0,
        priority_band: "high",
        importance_rationale: "Core entry",
        factor_rationales: null,
        reviewer_notes: null,
        approved_by: USER_ID,
        approved_at: now,
        analysis_run_id: null,
        ambiguity_notes: null,
        superseded_by_run_id: null,
        superseded_at: null,
        conflicts_with_requirement_id: null,
        conflict_kind: null,
        conflict_note: null,
        created_at: now,
        updated_at: now,
      },
      {
        id: REQ_PENDING,
        project_id: PROJECT_ID,
        owner_id: USER_ID,
        code: "REQ-002",
        title: "HIDDEN_PENDING_ADMIN_REPORT",
        description: "Not yet approved",
        category: "functional",
        classification: "unclear",
        approval_status: "pending",
        scope_impact: 4,
        time_cost_impact: 4,
        dependency_impact: 4,
        urgency: 4,
        weighted_importance_score: 4,
        priority_band: "low",
        importance_rationale: "Pending",
        factor_rationales: null,
        reviewer_notes: null,
        approved_by: null,
        approved_at: null,
        analysis_run_id: null,
        ambiguity_notes: null,
        superseded_by_run_id: null,
        superseded_at: null,
        conflicts_with_requirement_id: null,
        conflict_kind: null,
        conflict_note: null,
        created_at: now,
        updated_at: now,
      },
    ];
    const missingInfoRows = [
      {
        id: MI_ID,
        project_id: PROJECT_ID,
        owner_id: USER_ID,
        title: "Session Expiration Policy",
        description: "Idle timeout threshold is missing.",
        impact_summary: "Impacts security compliance.",
        severity: "high",
        status: "open",
        related_requirement_ids: [REQ_APPROVED],
        analysis_run_id: null,
        suggested_question: "What idle timeout applies?",
        resolution_note: null,
        resolved_at: null,
        created_at: now,
        updated_at: now,
      },
    ];
    const briefRows: Array<Record<string, unknown>> = [];
    let briefSeq = 1;

    const mockSupabase = {
      from(table: string) {
        const filters: Array<(row: Record<string, unknown>) => boolean> = [];
        const orderings: Array<{ column: string; ascending: boolean }> = [];
        let limitCount: number | null = null;

        const run = async (mode: "list" | "single" | "maybeSingle") => {
          if (simulateOutage) {
            return {
              data: null,
              error: {
                code: "PGRST001",
                message: "relation public.requirement_briefs unavailable",
              },
            };
          }

          let rows: Array<Record<string, unknown>> = [];
          if (table === "projects") {
            rows = [
              {
                id: PROJECT_ID,
                owner_id: USER_ID,
                name: "Northstar Portal",
                client_name: "Northstar",
                summary: "Portal project",
                status: projectStatus,
              },
            ];
          } else if (table === "requirements") {
            rows = requirementRows as unknown as Array<Record<string, unknown>>;
          } else if (table === "missing_information") {
            rows = missingInfoRows as unknown as Array<Record<string, unknown>>;
          } else if (table === "requirement_briefs") {
            rows = briefRows;
          }

          const matched = rows.filter(
            (r) => r.owner_id === activeUserId && filters.every((fn) => fn(r)),
          );
          const sorted = [...matched];
          for (let i = orderings.length - 1; i >= 0; i--) {
            const { column, ascending } = orderings[i]!;
            sorted.sort((a, b) => {
              const av = a[column];
              const bv = b[column];
              if (typeof av === "number" && typeof bv === "number") {
                return ascending ? av - bv : bv - av;
              }
              return ascending
                ? String(av ?? "").localeCompare(String(bv ?? ""))
                : String(bv ?? "").localeCompare(String(av ?? ""));
            });
          }
          const sliced =
            limitCount !== null ? sorted.slice(0, limitCount) : sorted;
          const cloned = structuredClone(sliced);
          if (mode === "list") return { data: cloned, error: null };
          if (mode === "maybeSingle") return { data: cloned[0] ?? null, error: null };
          return cloned[0]
            ? { data: cloned[0], error: null }
            : { data: null, error: { code: "PGRST116", message: "No rows" } };
        };

        const builder = {
          select() {
            return builder;
          },
          eq(column: string, value: unknown) {
            filters.push((row) => row[column] === value);
            return builder;
          },
          in(column: string, values: unknown[]) {
            const set = new Set(values);
            filters.push((row) => set.has(row[column]));
            return builder;
          },
          order(column: string, opts?: { ascending?: boolean }) {
            orderings.push({ column, ascending: opts?.ascending ?? true });
            return builder;
          },
          limit(count: number) {
            limitCount = count;
            return builder;
          },
          maybeSingle: () => run("maybeSingle"),
          single: () => run("single"),
          then(
            onFulfilled?: (v: unknown) => unknown,
            onRejected?: (e: unknown) => unknown,
          ) {
            return run("list").then(onFulfilled, onRejected);
          },
        };
        return builder;
      },

      async rpc(fn: string, params: Record<string, unknown>) {
        if (fn === "create_requirement_brief_version") {
          const nextVersion = briefRows.length + 1;
          const row = {
            id: `44444444-4444-4444-8444-${String(briefSeq++).padStart(12, "0")}`,
            project_id: params.p_project_id,
            owner_id: activeUserId,
            version: nextVersion,
            status: params.p_status ?? "draft",
            title: String(params.p_title).trim(),
            summary: String(params.p_summary ?? ""),
            sections: structuredClone(params.p_sections),
            approved_requirement_ids: params.p_approved_requirement_ids ?? [],
            unresolved_missing_info_ids:
              params.p_unresolved_missing_info_ids ?? [],
            generated_at: now,
            updated_at: now,
          };
          briefRows.push(row);
          return { data: structuredClone(row), error: null };
        }

        if (fn === "update_requirement_brief_section") {
          const row = briefRows.find(
            (b) => b.id === params.p_brief_id && b.owner_id === activeUserId,
          );
          if (!row) {
            return {
              data: null,
              error: { code: "P0002", message: "[NOT_FOUND] Brief missing." },
            };
          }
          if (row.status === "finalized") {
            return {
              data: null,
              error: {
                code: "P0001",
                message:
                  "[CONFLICT] Finalized brief versions are immutable and cannot be modified or reverted.",
              },
            };
          }
          const sections = row.sections as Array<Record<string, unknown>>;
          const section = sections.find((s) => s.id === params.p_section_id);
          if (!section) {
            return {
              data: null,
              error: { code: "P0002", message: "[NOT_FOUND] Section missing." },
            };
          }
          if (params.p_title !== null && params.p_title !== undefined) {
            section.title = String(params.p_title).trim();
          }
          if (params.p_content !== null && params.p_content !== undefined) {
            section.content = params.p_content;
          }
          if (params.p_status !== null && params.p_status !== undefined) {
            row.status = params.p_status;
          }
          row.updated_at = "2026-12-08T14:15:00.000Z";
          return { data: structuredClone(row), error: null };
        }

        throw new Error(`Unexpected RPC: ${fn}`);
      },
    } as unknown as AppSupabaseClient;

    mockRequireAuthenticatedUser.mockImplementation(() =>
      Promise.resolve({
        ok: true,
        user: { id: activeUserId },
        supabase: mockSupabase,
      }),
    );

    const consoleSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      // 1. Empty state GET -> 200 brief: null
      const initialGet = await getBrief(
        new Request(`http://localhost/api/brief?projectId=${PROJECT_ID}`),
      );
      expect(initialGet.status).toBe(200);
      const initialBody = (await initialGet.json()) as {
        data: { brief: unknown; versionCount: number };
      };
      expect(initialBody.data.brief).toBeNull();
      expect(initialBody.data.versionCount).toBe(0);

      // 2. includeUnresolvedBlockers: false -> 422 while open gap exists
      const blockedPost = await generateBrief(
        new Request("http://localhost/api/brief", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            projectId: PROJECT_ID,
            includeUnresolvedBlockers: false,
          }),
        }),
      );
      expect(blockedPost.status).toBe(422);

      // 3. Initial generation -> 201 v1, excludes pending reqs
      const createPost = await generateBrief(
        new Request("http://localhost/api/brief", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ projectId: PROJECT_ID }),
        }),
      );
      expect(createPost.status).toBe(201);
      const createBody = (await createPost.json()) as {
        data: {
          brief: {
            id: string;
            version: number;
            sections: Array<{ id: string; content: string }>;
          };
        };
      };
      expect(createBody.data.brief.version).toBe(1);
      const serializedSections = JSON.stringify(createBody.data.brief.sections);
      expect(serializedSections).toContain("REQ-001");
      expect(serializedSections).not.toContain("HIDDEN_PENDING_ADMIN_REPORT");

      // 4. PATCH section edit -> 200 persisted
      const briefId = createBody.data.brief.id;
      const sectionId = createBody.data.brief.sections[0]!.id;
      const patchEdit = await updateBriefSection(
        new Request("http://localhost/api/brief", {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            briefId,
            sectionId,
            content: "Edited project overview from PATCH.",
            status: "ready_for_review",
          }),
        }),
      );
      expect(patchEdit.status).toBe(200);

      // Review-state brief can continue to be edited cleanly
      const patchReviewEdit = await updateBriefSection(
        new Request("http://localhost/api/brief", {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            briefId,
            sectionId,
            content: "Edited again while ready_for_review.",
          }),
        }),
      );
      expect(patchReviewEdit.status).toBe(200);

      // 5. Regenerate without confirmRegenerate -> 409 CONFLICT
      const unconfirmedRegen = await generateBrief(
        new Request("http://localhost/api/brief", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ projectId: PROJECT_ID }),
        }),
      );
      expect(unconfirmedRegen.status).toBe(409);

      // 6. Finalize -> further PATCH blocked with 409; confirmRegenerate creates v2
      const finalizeRes = await updateBriefSection(
        new Request("http://localhost/api/brief", {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            briefId,
            sectionId,
            status: "finalized",
          }),
        }),
      );
      expect(finalizeRes.status).toBe(200);

      const postFinalizeEdit = await updateBriefSection(
        new Request("http://localhost/api/brief", {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            briefId,
            sectionId,
            content: "Cannot overwrite finalized",
          }),
        }),
      );
      expect(postFinalizeEdit.status).toBe(409);

      const postFinalizeStatusRevert = await updateBriefSection(
        new Request("http://localhost/api/brief", {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            briefId,
            sectionId,
            status: "draft",
          }),
        }),
      );
      expect(postFinalizeStatusRevert.status).toBe(409);

      // Direct authenticated RPC tamper on finalized brief also blocked with [CONFLICT]
      const directRpcBlocked = await mockSupabase.rpc(
        "update_requirement_brief_section",
        {
          p_brief_id: briefId,
          p_section_id: sectionId,
          p_title: null,
          p_content: "Bypass attempt",
          p_status: "draft",
        },
      );
      expect(directRpcBlocked.error?.message).toMatch(/\[CONFLICT\]/);

      // Unauthorized user PATCH -> 404 NOT_FOUND
      activeUserId = OTHER_USER_ID;
      const crossUserPatch = await updateBriefSection(
        new Request("http://localhost/api/brief", {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            briefId,
            sectionId,
            content: "Unauthorized edit attempt",
          }),
        }),
      );
      expect(crossUserPatch.status).toBe(404);
      activeUserId = USER_ID;

      const confirmedRegen = await generateBrief(
        new Request("http://localhost/api/brief", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            projectId: PROJECT_ID,
            confirmRegenerate: true,
          }),
        }),
      );
      expect(confirmedRegen.status).toBe(201);
      const regenBody = (await confirmedRegen.json()) as {
        data: { brief: { version: number } };
      };
      expect(regenBody.data.brief.version).toBe(2);

      // 7. Cross-user 404, archived 409, DB outage sanitized 503
      activeUserId = OTHER_USER_ID;
      const crossUserGet = await getBrief(
        new Request(`http://localhost/api/brief?projectId=${PROJECT_ID}`),
      );
      expect(crossUserGet.status).toBe(404);

      activeUserId = USER_ID;
      projectStatus = "archived";
      const archivedPost = await generateBrief(
        new Request("http://localhost/api/brief", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            projectId: PROJECT_ID,
            confirmRegenerate: true,
          }),
        }),
      );
      expect(archivedPost.status).toBe(409);

      simulateOutage = true;
      const outageGet = await getBrief(
        new Request(`http://localhost/api/brief?projectId=${PROJECT_ID}`),
      );
      expect(outageGet.status).toBe(503);
      const outageBody = (await outageGet.json()) as {
        error: { message: string };
      };
      expect(outageBody.error.message).not.toContain(
        "public.requirement_briefs",
      );
    } finally {
      consoleSpy.mockRestore();
    }
  });
});

describe("checklist API routes (P4.9 GET, POST, PATCH & DELETE integration)", () => {
  it("handles deterministic task generation, manual creation, updates, deletion, approved-only gating, requirement edits, cross-user 404, archived 409, and sanitized 503", async () => {
    const USER_ID = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
    const OTHER_USER_ID = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
    const PROJECT_ID = "11111111-1111-4111-8111-111111111111";
    const REQ_APPROVED = "22222222-2222-4222-8222-222222222221";
    const REQ_PENDING = "22222222-2222-4222-8222-222222222222";
    const REQ_REJECTED = "22222222-2222-4222-8222-222222222223";
    const now = "2026-12-08T15:00:00.000Z";

    let activeUserId = USER_ID;
    let projectStatus: "in_review" | "archived" = "in_review";
    let simulateOutage = false;
    let taskSeq = 1;

    const requirementRows = [
      {
        id: REQ_APPROVED,
        project_id: PROJECT_ID,
        owner_id: USER_ID,
        code: "REQ-001",
        title: "Session Timeout Enforcement",
        description: "Expire inactive sessions after 30 minutes.",
        approval_status: "pending" as string,
        weighted_importance_score: 8.75,
        priority_band: "high",
      },
      {
        id: REQ_PENDING,
        project_id: PROJECT_ID,
        owner_id: USER_ID,
        code: "REQ-002",
        title: "Pending Billing Export",
        description: "CSV billing summary",
        approval_status: "pending",
        weighted_importance_score: 6.1,
        priority_band: "medium",
      },
      {
        id: REQ_REJECTED,
        project_id: PROJECT_ID,
        owner_id: USER_ID,
        code: "REQ-003",
        title: "Legacy Fax Ingestion",
        description: "Deprecated inbound fax",
        approval_status: "rejected",
        weighted_importance_score: 2.0,
        priority_band: "low",
      },
    ];
    let taskRows: Array<Record<string, unknown>> = [];

    const mockSupabase = {
      from(table: string) {
        const filters: Array<(row: Record<string, unknown>) => boolean> = [];
        const orderings: Array<{ column: string; ascending: boolean }> = [];
        let pendingInsert: Array<Record<string, unknown>> | null = null;
        let pendingUpdate: Record<string, unknown> | null = null;
        let isDelete = false;
        let limitCount: number | null = null;

        const exec = async (mode: "list" | "single" | "maybeSingle") => {
          if (simulateOutage) {
            return {
              data: null,
              error: {
                code: "PGRST001",
                message: "relation public.checklist_tasks offline",
              },
            };
          }

          if (pendingInsert) {
            const created: Array<Record<string, unknown>> = [];
            for (const raw of pendingInsert) {
              const reqRow = requirementRows.find(
                (r) =>
                  r.id === raw.requirement_id &&
                  r.project_id === raw.project_id &&
                  r.owner_id === activeUserId,
              );
              if (!reqRow) {
                return {
                  data: null,
                  error: { code: "42501", message: "RLS insert check failed" },
                };
              }
              if (reqRow.approval_status !== "approved") {
                return {
                  data: null,
                  error: {
                    code: "P0001",
                    message:
                      "Checklist tasks may only reference approved requirements.",
                  },
                };
              }
              const row = {
                id: `55555555-5555-4555-8555-${String(taskSeq++).padStart(12, "0")}`,
                project_id: raw.project_id,
                requirement_id: raw.requirement_id,
                owner_id: activeUserId,
                title: raw.title,
                description: raw.description ?? "",
                status: raw.status ?? "todo",
                priority: raw.priority ?? "medium",
                importance_score: raw.importance_score ?? 5,
                assignee_name: raw.assignee_name ?? null,
                due_date: raw.due_date ?? null,
                creation_mode: raw.creation_mode ?? "manual",
                created_at: now,
                updated_at: now,
              };
              taskRows.push(row);
              created.push(structuredClone(row));
            }
            return mode === "single"
              ? { data: created[0] ?? null, error: null }
              : { data: created, error: null };
          }

          if (pendingUpdate) {
            const matched = taskRows.filter(
              (r) => r.owner_id === activeUserId && filters.every((f) => f(r)),
            );
            for (const row of matched) {
              Object.assign(row, pendingUpdate, {
                updated_at: "2026-12-08T15:10:00.000Z",
              });
            }
            if (mode === "single") {
              if (matched.length !== 1) {
                return {
                  data: null,
                  error: { code: "PGRST116", message: "Not found" },
                };
              }
              return { data: structuredClone(matched[0]), error: null };
            }
            return { data: structuredClone(matched), error: null };
          }

          if (isDelete) {
            const removed: Array<Record<string, unknown>> = [];
            taskRows = taskRows.filter((r) => {
              const hit =
                r.owner_id === activeUserId && filters.every((f) => f(r));
              if (hit) removed.push(structuredClone(r));
              return !hit;
            });
            return { data: removed, error: null };
          }

          let rows: Array<Record<string, unknown>> = [];
          if (table === "projects") {
            rows = [
              {
                id: PROJECT_ID,
                owner_id: USER_ID,
                status: projectStatus,
              },
            ];
          } else if (table === "requirements") {
            rows = requirementRows as unknown as Array<Record<string, unknown>>;
          } else if (table === "checklist_tasks") {
            rows = taskRows;
          }

          const matched = rows.filter(
            (r) => r.owner_id === activeUserId && filters.every((f) => f(r)),
          );
          const sorted = [...matched];
          for (let i = orderings.length - 1; i >= 0; i--) {
            const { column, ascending } = orderings[i]!;
            sorted.sort((a, b) => {
              const av = a[column] as number | string | null;
              const bv = b[column] as number | string | null;
              if (av === bv) return 0;
              if (av === null) return 1;
              if (bv === null) return -1;
              const cmp = av < bv ? -1 : 1;
              return ascending ? cmp : -cmp;
            });
          }
          const limited =
            limitCount === null ? sorted : sorted.slice(0, limitCount);
          if (mode === "maybeSingle") {
            return { data: structuredClone(limited[0] ?? null), error: null };
          }
          if (mode === "single") {
            if (limited.length !== 1) {
              return {
                data: null,
                error: { code: "PGRST116", message: "Not found" },
              };
            }
            return { data: structuredClone(limited[0]), error: null };
          }
          return { data: structuredClone(limited), error: null };
        };

        const builder = {
          select() {
            return builder;
          },
          insert(payload: Record<string, unknown> | Array<Record<string, unknown>>) {
            pendingInsert = Array.isArray(payload) ? payload : [payload];
            return builder;
          },
          update(patch: Record<string, unknown>) {
            pendingUpdate = patch;
            return builder;
          },
          delete() {
            isDelete = true;
            return builder;
          },
          eq(column: string, value: unknown) {
            filters.push((row) => row[column] === value);
            return builder;
          },
          in(column: string, values: unknown[]) {
            const set = new Set(values);
            filters.push((row) => set.has(row[column]));
            return builder;
          },
          order(column: string, options?: { ascending?: boolean }) {
            orderings.push({ column, ascending: options?.ascending ?? true });
            return builder;
          },
          limit(count: number) {
            limitCount = count;
            return builder;
          },
          maybeSingle: () => exec("maybeSingle"),
          single: () => exec("single"),
          then(
            onFulfilled?: (val: unknown) => unknown,
            onRejected?: (err: unknown) => unknown,
          ) {
            return exec("list").then(onFulfilled, onRejected);
          },
        };
        return builder;
      },

      async rpc(fn: string, params: Record<string, unknown>) {
        if (simulateOutage) {
          return {
            data: null,
            error: { code: "PGRST001", message: "postgres rpc timeout" },
          };
        }
        if (fn !== "generate_checklist_tasks_from_approved") {
          throw new Error(`Unexpected RPC: ${fn}`);
        }
        if (activeUserId !== USER_ID || params.p_project_id !== PROJECT_ID) {
          return {
            data: null,
            error: { code: "P0002", message: "[NOT_FOUND] Project missing." },
          };
        }
        if (projectStatus === "archived") {
          return {
            data: null,
            error: {
              code: "P0001",
              message:
                "[CONFLICT] Cannot generate checklist tasks for an archived project.",
            },
          };
        }

        const eligible = requirementRows.filter(
          (r) => r.approval_status === "approved",
        );
        if (eligible.length === 0) {
          return {
            data: null,
            error: {
              code: "P0001",
              message:
                "[UNPROCESSABLE_ENTITY] Approve at least one requirement before generating checklist tasks.",
            },
          };
        }

        const createdTaskIds: string[] = [];
        for (const req of eligible) {
          const exists = taskRows.some(
            (t) =>
              t.requirement_id === req.id && t.creation_mode === "generated",
          );
          if (exists) continue;

          const id = `66666666-6666-4666-8666-${String(taskSeq++).padStart(12, "0")}`;
          taskRows.push({
            id,
            project_id: PROJECT_ID,
            requirement_id: req.id,
            owner_id: USER_ID,
            title: `${req.code}: ${req.title}`,
            description: req.description,
            status: "todo",
            priority: req.priority_band,
            importance_score: req.weighted_importance_score,
            assignee_name: null,
            due_date: null,
            creation_mode: "generated",
            created_at: now,
            updated_at: now,
          });
          createdTaskIds.push(id);
        }

        return {
          data: {
            eligibleApprovedCount: eligible.length,
            createdCount: createdTaskIds.length,
            skippedExistingCount: eligible.length - createdTaskIds.length,
            createdTaskIds,
          },
          error: null,
        };
      },
    } as unknown as AppSupabaseClient;

    mockRequireAuthenticatedUser.mockImplementation(() =>
      Promise.resolve({
        ok: true,
        user: { id: activeUserId },
        supabase: mockSupabase,
      }),
    );

    const consoleSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      // 1. Initial GET -> 200 empty tasks
      const emptyGet = await listTasks(
        new Request(`http://localhost/api/tasks?projectId=${PROJECT_ID}`),
      );
      expect(emptyGet.status).toBe(200);
      expect((await emptyGet.json()) as { data: { tasks: unknown[] } }).toMatchObject(
        {
          ok: true,
          data: { tasks: [] },
        },
      );

      // 2. Generate before any approved requirement exists -> 422
      const genNoApproved = await createTask(
        new Request("http://localhost/api/tasks", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            action: "generate_from_approved",
            projectId: PROJECT_ID,
          }),
        }),
      );
      expect(genNoApproved.status).toBe(422);

      // 3. Approve REQ-001 and generate tasks -> 201 with 1 generated task
      requirementRows[0]!.approval_status = "approved";
      const genRes = await createTask(
        new Request("http://localhost/api/tasks", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            action: "generate_from_approved",
            projectId: PROJECT_ID,
          }),
        }),
      );
      expect(genRes.status).toBe(201);
      const genBody = (await genRes.json()) as {
        ok: boolean;
        data: {
          generation: {
            createdCount: number;
            skippedExistingCount: number;
            tasks: Array<{
              id: string;
              creationMode: string;
              requirementId: string;
              requirementCode: string;
            }>;
          };
        };
        meta: { replayed?: boolean };
      };
      expect(genBody.data.generation.createdCount).toBe(1);
      expect(genBody.data.generation.skippedExistingCount).toBe(0);
      expect(genBody.meta.replayed).toBeUndefined();
      expect(genBody.data.generation.tasks).toHaveLength(1);
      expect(genBody.data.generation.tasks[0]?.creationMode).toBe("generated");
      expect(genBody.data.generation.tasks[0]?.requirementId).toBe(REQ_APPROVED);
      expect(genBody.data.generation.tasks[0]?.requirementCode).toBe("REQ-001");
      const generatedTaskId = genBody.data.generation.tasks[0]!.id;

      // 4. PATCH task title, status, assigneeName, dueDate without altering requirement
      const patchRes = await updateTask(
        new Request("http://localhost/api/tasks", {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            taskId: generatedTaskId,
            title: "Edited Timeout Middleware",
            status: "done",
            priority: "critical",
            assigneeName: "Sujith",
            dueDate: "2026-12-20",
          }),
        }),
      );
      expect(patchRes.status).toBe(200);
      const patchBody = (await patchRes.json()) as {
        data: { task: { title: string; status: string; dueDate: string } };
      };
      expect(patchBody.data.task.title).toBe("Edited Timeout Middleware");
      expect(patchBody.data.task.status).toBe("done");
      expect(patchBody.data.task.dueDate).toBe("2026-12-20");
      expect(requirementRows[0]!.approval_status).toBe("approved");

      // Retry generate_from_approved -> 200 replayed: true, 0 created, edited task untouched
      const replayGen = await createTask(
        new Request("http://localhost/api/tasks", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            action: "generate_from_approved",
            projectId: PROJECT_ID,
          }),
        }),
      );
      expect(replayGen.status).toBe(200);
      const replayBody = (await replayGen.json()) as {
        data: {
          generation: {
            createdCount: number;
            skippedExistingCount: number;
            tasks: Array<{ title: string; status: string }>;
          };
        };
        meta: { replayed?: boolean };
      };
      expect(replayBody.meta.replayed).toBe(true);
      expect(replayBody.data.generation.createdCount).toBe(0);
      expect(replayBody.data.generation.skippedExistingCount).toBe(1);
      expect(replayBody.data.generation.tasks[0]?.title).toBe(
        "Edited Timeout Middleware",
      );

      // 5. Manual task creation for approved req -> 201, non-approved -> 422, bad date -> 400
      const manualRes = await createTask(
        new Request("http://localhost/api/tasks", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            projectId: PROJECT_ID,
            requirementId: REQ_APPROVED,
            title: "Write integration tests for session timeout",
            dueDate: "2026-12-24",
          }),
        }),
      );
      expect(manualRes.status).toBe(201);
      const manualBody = (await manualRes.json()) as {
        data: {
          task: {
            id: string;
            creationMode: string;
            importanceScore: number;
          };
        };
      };
      expect(manualBody.data.task.creationMode).toBe("manual");
      expect(manualBody.data.task.importanceScore).toBe(8.75);
      const manualTaskId = manualBody.data.task.id;

      const badDateRes = await createTask(
        new Request("http://localhost/api/tasks", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            projectId: PROJECT_ID,
            requirementId: REQ_APPROVED,
            title: "Impossible date task",
            dueDate: "2026-02-30",
          }),
        }),
      );
      expect(badDateRes.status).toBe(400);

      const unapprovedManual = await createTask(
        new Request("http://localhost/api/tasks", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            projectId: PROJECT_ID,
            requirementId: REQ_PENDING,
            title: "Should be blocked",
          }),
        }),
      );
      expect(unapprovedManual.status).toBe(422);

      const reassignAttempt = await updateTask(
        new Request("http://localhost/api/tasks", {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            taskId: manualTaskId,
            requirementId: REQ_PENDING,
          }),
        }),
      );
      expect(reassignAttempt.status).toBe(400);

      // 6. Lifecycle: rejecting REQ-001 preserves existing tasks and allows status update & delete
      requirementRows[0]!.approval_status = "rejected";
      const listAfterReject = await listTasks(
        new Request(`http://localhost/api/tasks?projectId=${PROJECT_ID}`),
      );
      expect(listAfterReject.status).toBe(200);
      const listAfterRejectBody = (await listAfterReject.json()) as {
        data: { tasks: Array<{ requirementApprovalStatus: string }> };
      };
      expect(listAfterRejectBody.data.tasks).toHaveLength(2);
      expect(
        listAfterRejectBody.data.tasks[0]?.requirementApprovalStatus,
      ).toBe("rejected");

      const deleteRes = await deleteTask(
        new Request(`http://localhost/api/tasks?taskId=${manualTaskId}`, {
          method: "DELETE",
        }),
      );
      expect(deleteRes.status).toBe(200);
      const afterDeleteGet = await listTasks(
        new Request(`http://localhost/api/tasks?projectId=${PROJECT_ID}`),
      );
      const afterDeleteBody = (await afterDeleteGet.json()) as {
        data: { tasks: Array<{ id: string }> };
      };
      expect(afterDeleteBody.data.tasks.map((t) => t.id)).toEqual([
        generatedTaskId,
      ]);

      // 7. Cross-user 404, archived 409, and sanitized 503
      activeUserId = OTHER_USER_ID;
      expect(
        (
          await listTasks(
            new Request(`http://localhost/api/tasks?projectId=${PROJECT_ID}`),
          )
        ).status,
      ).toBe(404);
      expect(
        (
          await deleteTask(
            new Request(
              `http://localhost/api/tasks?taskId=${generatedTaskId}`,
              { method: "DELETE" },
            ),
          )
        ).status,
      ).toBe(404);

      activeUserId = USER_ID;
      projectStatus = "archived";
      expect(
        (
          await updateTask(
            new Request("http://localhost/api/tasks", {
              method: "PATCH",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ taskId: generatedTaskId, status: "todo" }),
            }),
          )
        ).status,
      ).toBe(409);

      simulateOutage = true;
      const outageRes = await listTasks(
        new Request(`http://localhost/api/tasks?projectId=${PROJECT_ID}`),
      );
      expect(outageRes.status).toBe(503);
      const outageBody = (await outageRes.json()) as {
        error: { message: string };
      };
      expect(outageBody.error.message).not.toContain(
        "public.checklist_tasks",
      );
    } finally {
      consoleSpy.mockRestore();
    }
  });
});

describe("readiness & project lifecycle API routes (P4.10 GET, POST & PATCH integration)", () => {
  it("evaluates 5-dimension readiness read-only on GET, persists snapshots on POST, detects staleness, guards PATCH status=ready, demotes regressed ready projects, and rejects archived POST", async () => {
    const USER_ID = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
    const OTHER_USER_ID = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
    const PROJECT_ID = "11111111-1111-4111-8111-111111111111";
    const REQ_1 = "22222222-2222-4222-8222-222222222221";
    const REQ_REJ = "22222222-2222-4222-8222-222222222222";
    const MI_CRIT = "33333333-3333-4333-8333-333333333331";
    const RESP_1 = "44444444-4444-4444-8444-444444444441";
    const TASK_1 = "55555555-5555-4555-8555-555555555551";
    const BRIEF_1 = "66666666-6666-4666-8666-666666666661";

    const pastIso = new Date(Date.now() - 30 * 60_000).toISOString();
    let activeUserId = USER_ID;
    let simulateOutage = false;
    let snapSeq = 1;

    const projectRow: Record<string, unknown> = {
      id: PROJECT_ID,
      owner_id: USER_ID,
      name: "Launch Readiness Project",
      client_name: "Acme",
      summary: "End-to-end readiness lifecycle test",
      raw_input_text: "Source brief notes",
      status: "in_review",
      readiness_score: null,
      created_at: pastIso,
      updated_at: pastIso,
    };

    const requirementRows = [
      {
        id: REQ_1,
        project_id: PROJECT_ID,
        owner_id: USER_ID,
        code: "REQ-001",
        title: "SSO Authentication",
        classification: "confirmed",
        approval_status: "approved",
        approved_at: pastIso,
        updated_at: pastIso,
      },
      {
        id: REQ_REJ,
        project_id: PROJECT_ID,
        owner_id: USER_ID,
        code: "REQ-002",
        title: "Legacy CSV Macro",
        classification: "confirmed",
        approval_status: "rejected",
        approved_at: null,
        updated_at: pastIso,
      },
    ];
    const missingInfoRows = [
      {
        id: MI_CRIT,
        project_id: PROJECT_ID,
        owner_id: USER_ID,
        title: "Session Timeout Duration",
        severity: "critical",
        status: "open",
        related_requirement_ids: [REQ_1],
        updated_at: pastIso,
      },
    ];
    const questionRows: Array<Record<string, unknown>> = [];
    const responseRows = [
      {
        id: RESP_1,
        project_id: PROJECT_ID,
        owner_id: USER_ID,
        review_status: "pending_review",
        submitted_at: pastIso,
        reviewed_at: null as string | null,
      },
    ];
    const taskRows = [
      {
        id: TASK_1,
        project_id: PROJECT_ID,
        owner_id: USER_ID,
        requirement_id: REQ_1,
        status: "done",
        updated_at: pastIso,
      },
    ];
    const briefRows: Array<Record<string, unknown>> = [];
    const snapshotRows: Array<Record<string, unknown>> = [];

    const mockSupabase = {
      from(table: string) {
        const filters: Array<(row: Record<string, unknown>) => boolean> = [];
        const orderings: Array<{ column: string; ascending: boolean }> = [];
        let pendingUpdate: Record<string, unknown> | null = null;
        let limitCount: number | null = null;

        const exec = async (mode: "list" | "single" | "maybeSingle") => {
          if (simulateOutage) {
            return {
              data: null,
              error: {
                code: "PGRST001",
                message: "relation public.readiness_assessments down",
              },
            };
          }

          if (pendingUpdate) {
            if (table !== "projects") {
              return {
                data: null,
                error: { code: "42501", message: "permission denied" },
              };
            }
            const targets = [projectRow].filter(
              (r) => r.owner_id === activeUserId && filters.every((f) => f(r)),
            );
            for (const row of targets) {
              Object.assign(row, pendingUpdate, {
                updated_at: new Date().toISOString(),
              });
            }
            if (mode === "maybeSingle") {
              return { data: structuredClone(targets[0] ?? null), error: null };
            }
            if (mode === "single") {
              if (targets.length !== 1) {
                return {
                  data: null,
                  error: { code: "PGRST116", message: "Not found" },
                };
              }
              return { data: structuredClone(targets[0]), error: null };
            }
            return { data: structuredClone(targets), error: null };
          }

          const rows =
            table === "projects"
              ? [projectRow]
              : table === "project_sources"
                ? []
                : table === "requirements"
                  ? (requirementRows as unknown as Array<Record<string, unknown>>)
                  : table === "missing_information"
                    ? (missingInfoRows as unknown as Array<
                        Record<string, unknown>
                      >)
                    : table === "clarification_questions"
                      ? questionRows
                      : table === "clarification_responses"
                        ? (responseRows as unknown as Array<
                            Record<string, unknown>
                          >)
                        : table === "checklist_tasks"
                          ? (taskRows as unknown as Array<
                              Record<string, unknown>
                            >)
                          : table === "requirement_briefs"
                            ? briefRows
                            : table === "readiness_assessments"
                              ? snapshotRows
                              : [];

          const matched = rows.filter(
            (r) => r.owner_id === activeUserId && filters.every((f) => f(r)),
          );
          const sorted = [...matched];
          for (let i = orderings.length - 1; i >= 0; i--) {
            const { column, ascending } = orderings[i]!;
            sorted.sort((a, b) => {
              const av = a[column] as number | string | null;
              const bv = b[column] as number | string | null;
              if (av === bv) return 0;
              if (av === null) return 1;
              if (bv === null) return -1;
              const cmp = av < bv ? -1 : 1;
              return ascending ? cmp : -cmp;
            });
          }
          const limited =
            limitCount === null ? sorted : sorted.slice(0, limitCount);
          if (mode === "maybeSingle") {
            return { data: structuredClone(limited[0] ?? null), error: null };
          }
          if (mode === "single") {
            if (limited.length !== 1) {
              return {
                data: null,
                error: { code: "PGRST116", message: "Not found" },
              };
            }
            return { data: structuredClone(limited[0]), error: null };
          }
          return { data: structuredClone(limited), error: null };
        };

        const builder = {
          select() {
            return builder;
          },
          update(patch: Record<string, unknown>) {
            pendingUpdate = patch;
            return builder;
          },
          eq(column: string, value: unknown) {
            filters.push((row) => row[column] === value);
            return builder;
          },
          order(column: string, opts?: { ascending?: boolean }) {
            orderings.push({ column, ascending: opts?.ascending ?? true });
            return builder;
          },
          limit(count: number) {
            limitCount = count;
            return builder;
          },
          maybeSingle: () => exec("maybeSingle"),
          single: () => exec("single"),
          then(
            onFulfilled?: (val: unknown) => unknown,
            onRejected?: (err: unknown) => unknown,
          ) {
            return exec("list").then(onFulfilled, onRejected);
          },
        };
        return builder;
      },

      async rpc(fn: string, params: Record<string, unknown>) {
        if (simulateOutage) {
          return {
            data: null,
            error: { code: "PGRST001", message: "postgres rpc down" },
          };
        }
        if (activeUserId !== USER_ID || params.p_project_id !== PROJECT_ID) {
          return {
            data: null,
            error: { code: "P0002", message: "[NOT_FOUND] Project missing." },
          };
        }
        if (fn === "compute_project_readiness_metrics") {
          const active = requirementRows.filter(
            (r) =>
              r.approval_status !== "rejected" &&
              r.approval_status !== "superseded",
          );
          return {
            data: {
              totalRequirements: active.length,
              confirmedRequirements: active.filter(
                (r) => r.classification === "confirmed",
              ).length,
              unclearRequirements: active.filter(
                (r) => r.classification === "unclear",
              ).length,
              approvedRequirements: active.filter(
                (r) => r.approval_status === "approved",
              ).length,
              openMissingInfoCount: missingInfoRows.filter(
                (m) => m.status === "open",
              ).length,
              pendingClarificationReviewCount: responseRows.filter(
                (r) =>
                  r.review_status === "pending_review" ||
                  r.review_status === "needs_followup",
              ).length,
              checklistTaskCount: taskRows.length,
              rejectedRequirements: requirementRows.filter(
                (r) => r.approval_status === "rejected",
              ).length,
              supersededRequirements: requirementRows.filter(
                (r) => r.approval_status === "superseded",
              ).length,
            },
            error: null,
          };
        }
        if (fn === "record_readiness_assessment") {
          if (projectRow.status === "archived") {
            return {
              data: null,
              error: {
                code: "P0001",
                message:
                  "[CONFLICT] Cannot recalculate or record readiness assessments for an archived project.",
              },
            };
          }
          const row = {
            id: `77777777-7777-4777-8777-${String(snapSeq++).padStart(12, "0")}`,
            project_id: PROJECT_ID,
            owner_id: USER_ID,
            score: Number(params.p_score),
            status: params.p_status,
            is_brief_ready: Boolean(params.p_is_brief_ready),
            metrics: structuredClone(params.p_metrics),
            reasons: structuredClone(params.p_reasons),
            assessed_at: String(params.p_assessed_at),
          };
          snapshotRows.push(row);
          projectRow.readiness_score = Number(params.p_score);
          if (projectRow.status === "ready" && !row.is_brief_ready) {
            projectRow.status = "in_review";
          }
          return { data: structuredClone(row), error: null };
        }
        throw new Error(`Unexpected RPC: ${fn}`);
      },
    } as unknown as AppSupabaseClient;

    mockRequireAuthenticatedUser.mockImplementation(() =>
      Promise.resolve({
        ok: true,
        user: { id: activeUserId },
        supabase: mockSupabase,
      }),
    );

    const consoleSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      // 1. GET /api/readiness is non-mutating and reports blocked state (tasks done cannot bypass critical gap/pending response/missing brief)
      const firstGet = await getReadiness(
        new Request(`http://localhost/api/readiness?projectId=${PROJECT_ID}`),
      );
      expect(firstGet.status).toBe(200);
      const firstBody = (await firstGet.json()) as {
        data: {
          project: { status: string; readinessScore: number | null };
          assessment: {
            status: string;
            score: number;
            isBriefReady: boolean;
            blockers: Array<{ code: string }>;
          };
          snapshot: { hasPersistedAssessment: boolean; isStale: boolean };
        };
      };
      expect(firstBody.data.snapshot.hasPersistedAssessment).toBe(false);
      expect(firstBody.data.assessment.status).toBe("needs_clarification");
      expect(firstBody.data.assessment.isBriefReady).toBe(false);
      expect(firstBody.data.assessment.score).toBeLessThanOrEqual(69);
      expect(snapshotRows).toHaveLength(0);

      // 2. PATCH /api/projects/[id] to status=ready rejects with 422 while blockers remain (no mutations)
      const blockedPromote = await updateProjectRoute(
        new Request(`http://localhost/api/projects/${PROJECT_ID}`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ status: "ready" }),
        }),
        { params: Promise.resolve({ projectId: PROJECT_ID }) },
      );
      expect(blockedPromote.status).toBe(422);
      expect(projectRow.status).toBe("in_review");
      expect(snapshotRows).toHaveLength(0);

      // 3. Clear blockers (resolve gap, approve response, add current finalized brief)
      const resolvedAt = new Date().toISOString();
      missingInfoRows[0]!.status = "resolved";
      missingInfoRows[0]!.updated_at = resolvedAt;
      responseRows[0]!.review_status = "approved";
      responseRows[0]!.reviewed_at = resolvedAt;
      briefRows.push({
        id: BRIEF_1,
        project_id: PROJECT_ID,
        owner_id: USER_ID,
        version: 1,
        status: "finalized",
        approved_requirement_ids: [REQ_1],
        unresolved_missing_info_ids: [],
        generated_at: resolvedAt,
        updated_at: resolvedAt,
      });

      // POST /api/readiness persists snapshot = ready (100%) without auto-promoting project status
      const assessedRes = await assessReadiness(
        new Request("http://localhost/api/readiness", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ projectId: PROJECT_ID }),
        }),
      );
      expect(assessedRes.status).toBe(200);
      const assessedBody = (await assessedRes.json()) as {
        data: {
          project: { status: string; readinessScore: number | null };
          assessment: { status: string; score: number; isBriefReady: boolean };
          snapshot: { hasPersistedAssessment: boolean; isStale: boolean };
        };
      };
      expect(assessedBody.data.assessment.status).toBe("ready");
      expect(assessedBody.data.assessment.score).toBe(100);
      expect(assessedBody.data.assessment.isBriefReady).toBe(true);
      expect(assessedBody.data.project.status).toBe("in_review");
      expect(assessedBody.data.project.readinessScore).toBe(100);
      expect(assessedBody.data.snapshot.isStale).toBe(false);
      expect(snapshotRows).toHaveLength(1);

      // 4. Explicit validated transition PATCH /api/projects/[id] { status: "ready" } now succeeds (200)
      const validPromote = await updateProjectRoute(
        new Request(`http://localhost/api/projects/${PROJECT_ID}`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ status: "ready" }),
        }),
        { params: Promise.resolve({ projectId: PROJECT_ID }) },
      );
      expect(validPromote.status).toBe(200);
      expect(projectRow.status).toBe("ready");

      // 5. Subsequent scope regression marks snapshot stale and POST /api/readiness demotes ready -> in_review
      requirementRows[0]!.approval_status = "pending";
      requirementRows[0]!.updated_at = new Date().toISOString();

      const staleGet = await getReadiness(
        new Request(`http://localhost/api/readiness?projectId=${PROJECT_ID}`),
      );
      expect(staleGet.status).toBe(200);
      const staleBody = (await staleGet.json()) as {
        data: {
          assessment: { status: string; isBriefReady: boolean };
          snapshot: { isStale: boolean; staleReasons: string[] };
        };
      };
      expect(staleBody.data.snapshot.isStale).toBe(true);
      expect(staleBody.data.assessment.isBriefReady).toBe(false);

      const postRegress = await assessReadiness(
        new Request("http://localhost/api/readiness", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ projectId: PROJECT_ID }),
        }),
      );
      expect(postRegress.status).toBe(200);
      expect(projectRow.status).toBe("in_review");

      // 6. Cross-user 404, archived 409 on POST, and sanitized 503 outage
      activeUserId = OTHER_USER_ID;
      expect(
        (
          await getReadiness(
            new Request(
              `http://localhost/api/readiness?projectId=${PROJECT_ID}`,
            ),
          )
        ).status,
      ).toBe(404);

      activeUserId = USER_ID;
      projectRow.status = "archived";
      expect(
        (
          await assessReadiness(
            new Request("http://localhost/api/readiness", {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ projectId: PROJECT_ID }),
            }),
          )
        ).status,
      ).toBe(409);

      simulateOutage = true;
      const outageRes = await getReadiness(
        new Request(`http://localhost/api/readiness?projectId=${PROJECT_ID}`),
      );
      expect(outageRes.status).toBe(503);
      expect(
        ((await outageRes.json()) as { error: { message: string } }).error
          .message,
      ).not.toContain("public.readiness_assessments");
    } finally {
      consoleSpy.mockRestore();
    }
  });
});
