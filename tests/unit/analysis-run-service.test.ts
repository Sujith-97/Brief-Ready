import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { POST as postAnalysisRoute } from "@/app/api/analysis/route";
import {
  AppError,
  ConflictAppError,
  NotFoundAppError,
  ServiceUnavailableAppError,
  ValidationAppError,
} from "@/lib/api/errors";
import type { AppSupabaseClient } from "@/lib/supabase/server";
import {
  MAX_ANALYSIS_SOURCES,
  apiErrorCodeSchema,
  selectedSourcesAnalysisRequestSchema,
} from "@/lib/validation";
import {
  DEFAULT_ANALYSIS_INITIAL_LEASE_SECONDS,
  DEFAULT_ANALYSIS_LEASE_EXTEND_SECONDS,
  DEFAULT_ANALYSIS_RENEW_THRESHOLD_MS,
  MAX_ANALYSIS_LEASE_SECONDS,
  MIN_ANALYSIS_LEASE_SECONDS,
  SupabaseAnalysisRunService,
  clampLeaseSeconds,
  computeAnalysisRequestHash,
  requirementExtractionService,
  sanitizeFailureMessageForDatabase,
} from "@/services";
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
type AnalysisRunRow = Database["public"]["Tables"]["analysis_runs"]["Row"];
type AnalysisRunSourceRow =
  Database["public"]["Tables"]["analysis_run_sources"]["Row"];

interface MockAnalysisStore {
  nowMs: number;
  projects: ProjectRow[];
  projectSources: ProjectSourceRow[];
  analysisRuns: AnalysisRunRow[];
  analysisRunSources: AnalysisRunSourceRow[];
  rpcCalls: Array<{ fn: string; params: Record<string, unknown> }>;
  directMutations: Array<{ table: string; operation: string }>;
  forcedRpcError: {
    fn: string;
    error: { code: string; message: string; details?: string };
  } | null;
  forcedRpcData: { fn: string; data: unknown } | null;
  uuidCounter: number;
}

function nextMockUuid(store: MockAnalysisStore, prefix: string): string {
  store.uuidCounter += 1;
  return `${prefix}-${String(store.uuidCounter).padStart(12, "0")}`;
}

function md5Hex(text: string): string {
  return createHash("md5").update(text, "utf8").digest("hex");
}

function createFakeAnalysisSupabase(
  activeUserId: string,
  store: MockAnalysisStore,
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

      if (fn === "claim_analysis_run") {
        const projectId = String(params.p_project_id ?? "");
        const idempotencyKey = String(params.p_idempotency_key ?? "").trim();
        const requestHash = String(params.p_request_hash ?? "").trim();
        const reanalysisMode = String(params.p_reanalysis_mode ?? "append");
        const modelName = String(params.p_model_name ?? "gemini-2.5-flash");
        const promptVersions = (params.p_prompt_versions ?? {}) as Record<
          string,
          string
        >;
        const rawSources = (params.p_sources ?? []) as Array<
          Record<string, unknown>
        >;
        const leaseSeconds = Math.min(
          1800,
          Math.max(30, Number(params.p_lease_seconds ?? 300)),
        );

        if (idempotencyKey.length < 1 || idempotencyKey.length > 128) {
          return {
            data: null,
            error: {
              code: "P0001",
              message:
                "[VALIDATION_ERROR] Idempotency-Key must be between 1 and 128 characters.",
            },
          };
        }

        if (!requestHash) {
          return {
            data: null,
            error: {
              code: "P0001",
              message: "[VALIDATION_ERROR] Request hash is required.",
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
                "[CONFLICT] Archived projects cannot start new analysis runs.",
            },
          };
        }

        const existingRun = store.analysisRuns.find(
          (r) =>
            r.project_id === projectId &&
            r.owner_id === activeUserId &&
            r.idempotency_key === idempotencyKey,
        );

        const nowIso = new Date(store.nowMs).toISOString();
        const leaseIso = new Date(
          store.nowMs + leaseSeconds * 1000,
        ).toISOString();

        if (!existingRun) {
          const runId = nextMockUuid(store, "aaaa1111-1111-4111-8111");
          const claimToken = nextMockUuid(store, "cccc1111-1111-4111-8111");

          const newRun: AnalysisRunRow = {
            id: runId,
            project_id: projectId,
            owner_id: activeUserId,
            idempotency_key: idempotencyKey,
            request_hash: requestHash,
            reanalysis_mode:
              reanalysisMode as AnalysisRunRow["reanalysis_mode"],
            status: "running",
            project_summary_used: project.summary || null,
            prompt_versions: promptVersions,
            model_name: modelName,
            claim_token: claimToken,
            attempt_number: 1,
            lease_expires_at: leaseIso,
            analysis_summary: null,
            result_summary: null,
            error_code: null,
            error_message: null,
            started_at: nowIso,
            completed_at: null,
            created_at: nowIso,
            updated_at: nowIso,
          };
          store.analysisRuns.push(newRun);

          const outSources: Array<Record<string, unknown>> = [];
          rawSources.forEach((item, index) => {
            const sourceTempKey = String(item.sourceTempKey ?? "").trim();
            const sourceType = String(item.sourceType ?? "document").trim();
            const sourceLabel = String(item.sourceLabel ?? "").trim();
            const sourceText = String(item.sourceText ?? "").trim();
            const contentHash = md5Hex(sourceText);

            let projectSource = store.projectSources.find(
              (ps) =>
                ps.project_id === projectId &&
                ps.source_type === sourceType &&
                ps.source_label === sourceLabel &&
                ps.content_hash === contentHash,
            );
            if (!projectSource) {
              projectSource = {
                id: nextMockUuid(store, "bbbb2222-2222-4222-8222"),
                project_id: projectId,
                owner_id: activeUserId,
                source_type: sourceType as ProjectSourceRow["source_type"],
                source_label: sourceLabel,
                content_hash: contentHash,
                raw_text: sourceText,
                char_count: sourceText.length,
                created_at: nowIso,
                updated_at: nowIso,
              };
              store.projectSources.push(projectSource);
            } else {
              projectSource.updated_at = nowIso;
            }

            const runSourceRow: AnalysisRunSourceRow = {
              id: nextMockUuid(store, "dddd3333-3333-4333-8333"),
              analysis_run_id: runId,
              project_source_id: projectSource.id,
              project_id: projectId,
              owner_id: activeUserId,
              source_temp_key: sourceTempKey,
              source_label: sourceLabel,
              source_type: sourceType as AnalysisRunSourceRow["source_type"],
              source_text: sourceText,
              character_count: sourceText.length,
              order_index: index,
              created_at: nowIso,
            };
            store.analysisRunSources.push(runSourceRow);
            outSources.push({
              id: runSourceRow.id,
              analysisRunId: runSourceRow.analysis_run_id,
              projectSourceId: runSourceRow.project_source_id,
              sourceTempKey: runSourceRow.source_temp_key,
              sourceLabel: runSourceRow.source_label,
              sourceType: runSourceRow.source_type,
              characterCount: runSourceRow.character_count,
              orderIndex: runSourceRow.order_index,
              createdAt: runSourceRow.created_at,
            });
          });

          if (project.status === "draft") {
            project.status = "analyzing";
          }

          return {
            data: {
              replayed: false,
              runId,
              projectId,
              status: "running",
              reanalysisMode,
              attemptNumber: 1,
              claimToken,
              leaseExpiresAt: leaseIso,
              projectName: project.name,
              projectSummary: newRun.project_summary_used ?? project.summary,
              sources: outSources,
            },
            error: null,
          };
        }

        if (existingRun.request_hash !== requestHash) {
          return {
            data: null,
            error: {
              code: "P0001",
              message:
                "[CONFLICT] Idempotency-Key cannot be reused with a different request payload.",
            },
          };
        }

        const existingSourcesOut = store.analysisRunSources
          .filter((ars) => ars.analysis_run_id === existingRun.id)
          .sort((a, b) => a.order_index - b.order_index)
          .map((ars) => ({
            id: ars.id,
            analysisRunId: ars.analysis_run_id,
            projectSourceId: ars.project_source_id,
            sourceTempKey: ars.source_temp_key,
            sourceLabel: ars.source_label,
            sourceType: ars.source_type,
            characterCount: ars.character_count,
            orderIndex: ars.order_index,
            createdAt: ars.created_at,
          }));

        if (existingRun.status === "completed") {
          return {
            data: {
              replayed: true,
              runId: existingRun.id,
              projectId: existingRun.project_id,
              status: "completed",
              reanalysisMode: existingRun.reanalysis_mode,
              attemptNumber: existingRun.attempt_number,
              claimToken: null,
              leaseExpiresAt: null,
              analysisSummary: existingRun.analysis_summary,
              resultSummary: existingRun.result_summary,
              projectName: project.name,
              projectSummary:
                existingRun.project_summary_used ?? project.summary,
              sources: existingSourcesOut,
            },
            error: null,
          };
        }

        if (
          existingRun.status === "running" &&
          existingRun.lease_expires_at &&
          Date.parse(existingRun.lease_expires_at) > store.nowMs
        ) {
          return {
            data: null,
            error: {
              code: "P0001",
              message: `[CONFLICT] Analysis run ${existingRun.id} is currently executing with an active lease.`,
            },
          };
        }

        // Expired running or failed run -> reclaim with attemptNumber + 1 and new claimToken
        const nextAttempt = existingRun.attempt_number + 1;
        const newClaimToken = nextMockUuid(store, "cccc1111-1111-4111-8111");
        existingRun.status = "running";
        existingRun.attempt_number = nextAttempt;
        existingRun.claim_token = newClaimToken;
        existingRun.lease_expires_at = leaseIso;
        existingRun.error_code = null;
        existingRun.error_message = null;
        existingRun.started_at = nowIso;
        existingRun.completed_at = null;
        existingRun.updated_at = nowIso;

        return {
          data: {
            replayed: false,
            runId: existingRun.id,
            projectId: existingRun.project_id,
            status: "running",
            reanalysisMode: existingRun.reanalysis_mode,
            attemptNumber: nextAttempt,
            claimToken: newClaimToken,
            leaseExpiresAt: leaseIso,
            projectName: project.name,
            projectSummary:
              existingRun.project_summary_used ?? project.summary,
            sources: existingSourcesOut,
          },
          error: null,
        };
      }

      if (fn === "renew_analysis_run_lease") {
        const runId = String(params.p_run_id ?? "");
        const claimToken = String(params.p_claim_token ?? "");
        const attemptNumber = Number(params.p_attempt_number ?? 0);
        const extendSeconds = Math.min(
          1800,
          Math.max(30, Number(params.p_extend_seconds ?? 120)),
        );

        const run = store.analysisRuns.find(
          (r) => r.id === runId && r.owner_id === activeUserId,
        );
        if (!run) {
          return {
            data: null,
            error: {
              code: "P0002",
              message: "[NOT_FOUND] Analysis run was not found.",
            },
          };
        }

        if (
          run.status !== "running" ||
          run.claim_token !== claimToken ||
          run.attempt_number !== attemptNumber
        ) {
          return {
            data: null,
            error: {
              code: "P0001",
              message:
                "[CONFLICT] Cannot renew lease: claim token or attempt number is stale.",
            },
          };
        }

        const baseMs = Math.max(
          run.lease_expires_at ? Date.parse(run.lease_expires_at) : store.nowMs,
          store.nowMs,
        );
        const nextLeaseIso = new Date(
          baseMs + extendSeconds * 1000,
        ).toISOString();
        run.lease_expires_at = nextLeaseIso;
        run.updated_at = new Date(store.nowMs).toISOString();

        return { data: nextLeaseIso, error: null };
      }

      if (fn === "complete_analysis_run_persistence") {
        const runId = String(params.p_run_id ?? "");
        const claimToken = String(params.p_claim_token ?? "");
        const attemptNumber = Number(params.p_attempt_number ?? 0);
        const analysisSummary = String(params.p_analysis_summary ?? "").trim();

        if (!analysisSummary) {
          return {
            data: null,
            error: {
              code: "P0001",
              message:
                "[VALIDATION_ERROR] analysisSummary is required and cannot be blank.",
            },
          };
        }

        const run = store.analysisRuns.find(
          (r) => r.id === runId && r.owner_id === activeUserId,
        );
        if (!run) {
          return {
            data: null,
            error: {
              code: "P0002",
              message: "[NOT_FOUND] Analysis run was not found.",
            },
          };
        }

        if (
          run.status !== "running" ||
          run.claim_token !== claimToken ||
          run.attempt_number !== attemptNumber
        ) {
          return {
            data: null,
            error: {
              code: "P0001",
              message: `[CONFLICT] Stale or invalid claim token/attempt for analysis run ${runId}.`,
            },
          };
        }

        const nowIso = new Date(store.nowMs).toISOString();
        const summary = {
          runId: run.id,
          projectId: run.project_id,
          reanalysisMode: run.reanalysis_mode,
          status: "completed" as const,
          confirmedCount: 0,
          unclearCount: 0,
          missingInfoCount: 0,
          clarificationQuestionCount: 0,
          supersededCount: 0,
          duplicateCandidateCount: 0,
        };

        run.status = "completed";
        run.claim_token = null;
        run.lease_expires_at = null;
        run.analysis_summary = analysisSummary;
        run.result_summary = summary;
        run.completed_at = nowIso;
        run.updated_at = nowIso;

        const project = store.projects.find((p) => p.id === run.project_id);
        if (
          project &&
          ["draft", "analyzing", "ready"].includes(project.status)
        ) {
          project.status = "in_review";
        }

        return {
          data: {
            analysisRun: {
              id: run.id,
              projectId: run.project_id,
              status: "completed",
              attemptNumber: run.attempt_number,
              reanalysisMode: run.reanalysis_mode,
              analysisSummary,
              resultSummary: summary,
              completedAt: nowIso,
            },
            persisted: {
              requirementIds: [],
              missingInfoIds: [],
              clarificationQuestionIds: [],
              supersededRequirementIds: [],
            },
            tempKeyMap: {
              requirements: {},
              missingDecisions: {},
            },
          },
          error: null,
        };
      }

      if (fn === "fail_analysis_run") {
        const runId = String(params.p_run_id ?? "");
        const claimToken = String(params.p_claim_token ?? "");
        const attemptNumber = Number(params.p_attempt_number ?? 0);
        const errorCodeRaw = String(params.p_error_code ?? "").trim();
        const parsedErrorCode = apiErrorCodeSchema.safeParse(errorCodeRaw);
        const errorMessage = String(params.p_error_message ?? "")
          .trim()
          .slice(0, 300);

        const run = store.analysisRuns.find(
          (r) => r.id === runId && r.owner_id === activeUserId,
        );
        if (
          !run ||
          run.status !== "running" ||
          run.claim_token !== claimToken ||
          run.attempt_number !== attemptNumber
        ) {
          return { data: false, error: null };
        }

        const nowIso = new Date(store.nowMs).toISOString();
        run.status = "failed";
        run.claim_token = null;
        run.lease_expires_at = null;
        run.error_code = parsedErrorCode.success
          ? parsedErrorCode.data
          : "INTERNAL_ERROR";
        run.error_message = errorMessage;
        run.completed_at = nowIso;
        run.updated_at = nowIso;

        const hasOtherCompleted = store.analysisRuns.some(
          (other) =>
            other.project_id === run.project_id && other.status === "completed",
        );
        if (!hasOtherCompleted) {
          const project = store.projects.find((p) => p.id === run.project_id);
          if (project && project.status === "analyzing") {
            project.status = "draft";
          }
        }

        return { data: true, error: null };
      }

      return { data: null, error: null };
    },
    from(table: string) {
      let operation: "select" | "insert" | "update" | "delete" = "select";
      const eqFilters: Record<string, unknown> = {};
      const inFilters: Record<string, unknown[]> = {};
      const orderSpecs: Array<{ col: string; ascending: boolean }> = [];

      const execute = async () => {
        if (operation !== "select") {
          store.directMutations.push({ table, operation });
          return {
            data: null,
            error: {
              code: "42501",
              message: `permission denied for table "${table}"`,
            },
          };
        }

        const matchRow = (row: Record<string, unknown>) =>
          row.owner_id === activeUserId &&
          Object.entries(eqFilters).every(([col, val]) => row[col] === val) &&
          Object.entries(inFilters).every(([col, list]) =>
            list.includes(row[col]),
          );

        let rows: Array<Record<string, unknown>> = [];
        if (table === "projects") {
          rows = store.projects.filter(matchRow);
        } else if (table === "project_sources") {
          rows = store.projectSources.filter(matchRow);
        } else if (table === "analysis_runs") {
          rows = store.analysisRuns.filter(matchRow);
        } else if (table === "analysis_run_sources") {
          rows = store.analysisRunSources.filter(matchRow);
        }

        if (orderSpecs.length > 0) {
          rows = [...rows].sort((a, b) => {
            for (const spec of orderSpecs) {
              const av = a[spec.col];
              const bv = b[spec.col];
              if (av !== bv) {
                if (typeof av === "number" && typeof bv === "number") {
                  return spec.ascending ? av - bv : bv - av;
                }
                return spec.ascending
                  ? String(av ?? "").localeCompare(String(bv ?? ""))
                  : String(bv ?? "").localeCompare(String(av ?? ""));
              }
            }
            return 0;
          });
        }

        return { data: rows, error: null };
      };

      const chain = {
        select() {
          return chain;
        },
        insert() {
          operation = "insert";
          return chain;
        },
        update() {
          operation = "update";
          return chain;
        },
        delete() {
          operation = "delete";
          return chain;
        },
        eq(col: string, val: unknown) {
          eqFilters[col] = val;
          return chain;
        },
        in(col: string, vals: unknown[]) {
          inFilters[col] = vals;
          return chain;
        },
        order(col: string, opts?: { ascending?: boolean }) {
          orderSpecs.push({ col, ascending: opts?.ascending ?? true });
          return chain;
        },
        async maybeSingle() {
          const res = await execute();
          if (res.error) return res;
          return {
            data: Array.isArray(res.data) ? (res.data[0] ?? null) : res.data,
            error: null,
          };
        },
        then<TResult1 = unknown, TResult2 = never>(
          onfulfilled?:
            | ((value: {
                data: unknown;
                error: { code: string; message: string } | null;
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
const PROJ_ARCHIVED = "11111111-1111-4111-8111-333333333333";
const PROJ_B1 = "22222222-2222-4222-8222-111111111111";
const SRC_A1 = "33333333-3333-4333-8333-111111111111";
const SRC_A2 = "33333333-3333-4333-8333-222222222222";
const SRC_A_CASE_DUP = "33333333-3333-4333-8333-333333333333";
const SRC_A_OTHER_PROJ = "33333333-3333-4333-8333-444444444444";
const SRC_B1 = "44444444-4444-4444-8444-111111111111";

function createSeedStore(): MockAnalysisStore {
  const startMs = Date.now();
  const nowIso = new Date(startMs).toISOString();

  return {
    nowMs: startMs,
    projects: [
      {
        id: PROJ_A1,
        owner_id: USER_A,
        name: "Alpha Portal",
        client_name: "Acme Corp",
        summary: "Multi-tenant portal scope",
        raw_input_text: "",
        status: "draft",
        readiness_score: null,
        created_at: nowIso,
        updated_at: nowIso,
      },
      {
        id: PROJ_A2,
        owner_id: USER_A,
        name: "Beta Project",
        client_name: null,
        summary: "Secondary project",
        raw_input_text: "",
        status: "draft",
        readiness_score: null,
        created_at: nowIso,
        updated_at: nowIso,
      },
      {
        id: PROJ_ARCHIVED,
        owner_id: USER_A,
        name: "Archived Project",
        client_name: null,
        summary: "Locked",
        raw_input_text: "",
        status: "archived",
        readiness_score: null,
        created_at: nowIso,
        updated_at: nowIso,
      },
      {
        id: PROJ_B1,
        owner_id: USER_B,
        name: "Tenant B Secret",
        client_name: null,
        summary: "Private",
        raw_input_text: "",
        status: "draft",
        readiness_score: null,
        created_at: nowIso,
        updated_at: nowIso,
      },
    ],
    projectSources: [
      {
        id: SRC_A1,
        project_id: PROJ_A1,
        owner_id: USER_A,
        source_type: "document",
        source_label: "Product Brief",
        content_hash: md5Hex(
          "Admins export encrypted compliance reports for each tenant.",
        ),
        raw_text:
          "  Admins export encrypted compliance reports for each tenant.  ",
        char_count: 61,
        created_at: nowIso,
        updated_at: nowIso,
      },
      {
        id: SRC_A2,
        project_id: PROJ_A1,
        owner_id: USER_A,
        source_type: "email",
        source_label: "Stakeholder Email",
        content_hash: md5Hex(
          "SSO integration must support SAML 2.0 and SCIM provisioning.",
        ),
        raw_text:
          "\r\nSSO integration must support SAML 2.0 and SCIM provisioning.\t",
        char_count: 60,
        created_at: nowIso,
        updated_at: nowIso,
      },
      {
        id: SRC_A_CASE_DUP,
        project_id: PROJ_A1,
        owner_id: USER_A,
        source_type: "document",
        source_label: "  product brief ",
        content_hash: md5Hex(
          "Alternative wording collision with case-only label difference.",
        ),
        raw_text:
          "Alternative wording collision with case-only label difference.",
        char_count: 62,
        created_at: nowIso,
        updated_at: nowIso,
      },
      {
        id: SRC_A_OTHER_PROJ,
        project_id: PROJ_A2,
        owner_id: USER_A,
        source_type: "note",
        source_label: "Beta Scope Note",
        content_hash: md5Hex(
          "Billing cycles run monthly on the first UTC calendar day.",
        ),
        raw_text: "Billing cycles run monthly on the first UTC calendar day.",
        char_count: 57,
        created_at: nowIso,
        updated_at: nowIso,
      },
      {
        id: SRC_B1,
        project_id: PROJ_B1,
        owner_id: USER_B,
        source_type: "document",
        source_label: "Tenant B Spec",
        content_hash: md5Hex(
          "Confidential tenant B specification material exceeding twenty chars.",
        ),
        raw_text:
          "Confidential tenant B specification material exceeding twenty chars.",
        char_count: 66,
        created_at: nowIso,
        updated_at: nowIso,
      },
    ],
    analysisRuns: [],
    analysisRunSources: [],
    rpcCalls: [],
    directMutations: [],
    forcedRpcError: null,
    forcedRpcData: null,
    uuidCounter: 0,
  };
}

describe("P4.3 Analysis Run Lifecycle, Idempotency, Lease Management & Claim Fencing (Mocked RPCs)", () => {
  let store: MockAnalysisStore;
  let service: SupabaseAnalysisRunService;

  beforeEach(() => {
    store = createSeedStore();
    service = new SupabaseAnalysisRunService();
    mockRequireAuthenticatedUser.mockReset();
  });

  it("canonicalizes sources without caller contentHash, hashes deterministically, and claims first run with no direct table writes", async () => {
    const supabase = createFakeAnalysisSupabase(USER_A, store);

    const claimed = await service.claimRun(
      { userId: USER_A, supabase, requestId: "req-claim-1" },
      {
        idempotencyKey: "key-claim-001",
        payload: {
          projectId: PROJ_A1,
          reanalysisMode: "append",
          sourceIds: [SRC_A1, SRC_A2],
        },
        nowMs: store.nowMs,
      },
    );

    expect(claimed.outcome).toBe("claimed");
    expect(claimed.replayed).toBe(false);
    if (claimed.outcome !== "claimed") {
      throw new Error("Expected claimed outcome");
    }

    expect(claimed.run.attemptNumber).toBe(1);
    expect(claimed.run.claimToken).toBeTruthy();
    expect(claimed.run.projectName).toBe("Alpha Portal");
    expect(claimed.run.sources).toHaveLength(2);
    expect(claimed.run.sources.map((s) => s.sourceTempKey)).toEqual([
      "src-1",
      "src-2",
    ]);

    const rpcCall = store.rpcCalls.find((c) => c.fn === "claim_analysis_run");
    expect(rpcCall).toBeDefined();
    const sentSources = rpcCall?.params.p_sources as Array<
      Record<string, unknown>
    >;
    expect(sentSources).toHaveLength(2);
    expect("contentHash" in sentSources[0]!).toBe(false);
    expect(sentSources[0]?.sourceText).toBe(
      "Admins export encrypted compliance reports for each tenant.",
    );

    const expectedHash = computeAnalysisRequestHash({
      projectId: PROJ_A1,
      reanalysisMode: "append",
      sources: [
        {
          sourceTempKey: "src-1",
          sourceType: "document",
          sourceLabel: "Product Brief",
          sourceText:
            "Admins export encrypted compliance reports for each tenant.",
        },
        {
          sourceTempKey: "src-2",
          sourceType: "email",
          sourceLabel: "Stakeholder Email",
          sourceText:
            "SSO integration must support SAML 2.0 and SCIM provisioning.",
        },
      ],
    });
    expect(rpcCall?.params.p_request_hash).toBe(expectedHash);

    // Same normalized content via inline multi-source produces the identical hash
    const inlineEquivalentHash = computeAnalysisRequestHash({
      projectId: PROJ_A1,
      reanalysisMode: "append",
      sources: [
        {
          sourceTempKey: "  src-1  ",
          sourceType: "document",
          sourceLabel: "\tProduct Brief\r\n",
          sourceText:
            "\n  Admins export encrypted compliance reports for each tenant.  \t",
        },
        {
          sourceTempKey: "src-2",
          sourceType: "email",
          sourceLabel: "  Stakeholder Email ",
          sourceText:
            "\r\nSSO integration must support SAML 2.0 and SCIM provisioning.\r\n",
        },
      ],
    });
    expect(inlineEquivalentHash).toBe(expectedHash);

    // Verify project entered analyzing and zero direct table writes happened
    expect(store.projects[0]?.status).toBe("analyzing");
    expect(store.directMutations).toHaveLength(0);
  });

  it("enforces Idempotency-Key replay while running (without exposing claimToken or re-running Gemini), completed replay, and payload mismatch 409", async () => {
    const supabase = createFakeAnalysisSupabase(USER_A, store);
    mockRequireAuthenticatedUser.mockResolvedValue({
      ok: true,
      user: { id: USER_A },
      supabase,
    });

    let resolveAi!: (val: Awaited<ReturnType<typeof requirementExtractionService.analyze>>) => void;
    const aiDeferred = new Promise<
      Awaited<ReturnType<typeof requirementExtractionService.analyze>>
    >((resolve) => {
      resolveAi = resolve;
    });

    const analyzeSpy = vi
      .spyOn(requirementExtractionService, "analyze")
      .mockImplementationOnce(() => aiDeferred);

    const consoleSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      const firstRequestPromise = postAnalysisRoute(
        new Request("http://localhost/api/analysis", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "Idempotency-Key": "idem-lifecycle-001",
            "x-request-id": "req-first",
          },
          body: JSON.stringify({
            projectId: PROJ_A1,
            sourceType: "document",
            sourceLabel: "Intake Scope",
            sourceText:
              "Customers authenticate with magic links and manage API tokens.",
          }),
        }),
      );

      // Yield microtasks until claim_analysis_run + snapshot load + AI call start
      await vi.waitFor(() => {
        expect(store.analysisRuns).toHaveLength(1);
        expect(analyzeSpy).toHaveBeenCalledTimes(1);
      });

      // Same key + same payload while running valid lease -> 200 already_running without starting new attempt or Gemini
      const runningReplayRes = await postAnalysisRoute(
        new Request("http://localhost/api/analysis", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "Idempotency-Key": "idem-lifecycle-001",
            "x-request-id": "req-running-replay",
          },
          body: JSON.stringify({
            reanalysisMode: "append",
            sourceText:
              "\r\n  Customers authenticate with magic links and manage API tokens.  \t",
            sourceLabel: "  Intake Scope  ",
            projectId: PROJ_A1,
            sourceType: "document",
          }),
        }),
      );
      expect(runningReplayRes.status).toBe(200);
      const runningReplayBody = (await runningReplayRes.json()) as {
        ok: boolean;
        data: { outcome: string; run: Record<string, unknown> & { runId: string; attemptNumber: number } };
        meta: { requestId?: string; replayed?: boolean };
      };
      expect(runningReplayBody.data.outcome).toBe("already_running");
      expect(runningReplayBody.data.run.runId).toBe(store.analysisRuns[0]!.id);
      expect(runningReplayBody.data.run.attemptNumber).toBe(1);
      expect("claimToken" in runningReplayBody.data.run).toBe(false);
      expect(runningReplayBody.meta.replayed).toBe(true);
      expect(store.analysisRuns).toHaveLength(1);
      expect(analyzeSpy).toHaveBeenCalledTimes(1);

      // Same key + DIFFERENT payload -> 409 CONFLICT without calling Gemini
      const conflictRes = await postAnalysisRoute(
        new Request("http://localhost/api/analysis", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "Idempotency-Key": "idem-lifecycle-001",
          },
          body: JSON.stringify({
            projectId: PROJ_A1,
            sourceType: "document",
            sourceLabel: "Intake Scope",
            sourceText:
              "Different payload attempting to reuse the exact same idempotency key.",
          }),
        }),
      );
      expect(conflictRes.status).toBe(409);
      expect(analyzeSpy).toHaveBeenCalledTimes(1);

      // Complete the running AI execution cleanly
      resolveAi({
        projectId: PROJ_A1,
        analysisSummary: "Completed lifecycle persistence summary.",
        structuredOutput: {
          analysisSummary: "Completed lifecycle persistence summary.",
          confirmedRequirements: [],
          unclearRequirements: [],
          missingDecisions: [],
          clarificationQuestions: [],
          modelMetadata: {
            model: "gemini-2.5-flash",
            promptVersion:
              "extract-requirements-v5+classify-requirements-v8+analyze-missing-info-v7",
          },
        },
        requirements: [],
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

      const firstRes = await firstRequestPromise;
      expect(firstRes.status).toBe(200);
      const firstBody = (await firstRes.json()) as {
        ok: boolean;
        data: {
          outcome: string;
          run: Record<string, unknown> & { runId: string; status: string };
        };
        meta: { requestId?: string; replayed?: boolean };
      };
      expect(firstBody.ok).toBe(true);
      expect(firstBody.data.outcome).toBe("completed");
      expect(firstBody.data.run.status).toBe("completed");
      expect("claimToken" in firstBody.data.run).toBe(false);
      expect(firstBody.meta.replayed).toBe(false);
      expect(firstBody.meta.requestId).toBe("req-first");

      // Completed replay -> 200 completed with replayed: true without calling Gemini again
      const completedReplayRes = await postAnalysisRoute(
        new Request("http://localhost/api/analysis", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "Idempotency-Key": "idem-lifecycle-001",
            "x-request-id": "req-completed-replay",
          },
          body: JSON.stringify({
            projectId: PROJ_A1,
            sourceType: "document",
            sourceLabel: "Intake Scope",
            sourceText:
              "Customers authenticate with magic links and manage API tokens.",
          }),
        }),
      );
      expect(completedReplayRes.status).toBe(200);
      const completedBody = (await completedReplayRes.json()) as {
        ok: boolean;
        data: {
          outcome: string;
          run: {
            runId: string;
            status: string;
            analysisSummary: string;
            resultSummary: { replayed: boolean; status: string };
          };
        };
        meta: { replayed?: boolean; requestId?: string };
      };
      expect(completedBody.data.outcome).toBe("completed");
      expect(completedBody.data.run.status).toBe("completed");
      expect(completedBody.data.run.analysisSummary).toBe(
        "Completed lifecycle persistence summary.",
      );
      expect(completedBody.data.run.resultSummary.replayed).toBe(true);
      expect(completedBody.meta.replayed).toBe(true);
      expect(completedBody.meta.requestId).toBe("req-completed-replay");
      expect(analyzeSpy).toHaveBeenCalledTimes(1);
    } finally {
      analyzeSpy.mockRestore();
      consoleSpy.mockRestore();
    }
  });

  it("handles concurrent identical requests and concurrent different idempotency keys deterministically", async () => {
    const supabase = createFakeAnalysisSupabase(USER_A, store);

    // Concurrent identical requests with same Idempotency-Key: 1 claimed, 1 already_running (0 duplicates)
    const [resA, resB] = await Promise.all([
      service.claimRun(
        { userId: USER_A, supabase },
        {
          idempotencyKey: "concurrent-same-key",
          payload: {
            projectId: PROJ_A1,
            reanalysisMode: "append",
            sourceIds: [SRC_A1],
          },
          nowMs: store.nowMs,
        },
      ),
      service.claimRun(
        { userId: USER_A, supabase },
        {
          idempotencyKey: "concurrent-same-key",
          payload: {
            projectId: PROJ_A1,
            reanalysisMode: "append",
            sourceIds: [SRC_A1],
          },
          nowMs: store.nowMs,
        },
      ),
    ]);

    const outcomes = [resA.outcome, resB.outcome].sort();
    expect(outcomes).toEqual(["already_running", "claimed"]);
    expect(resA.run.runId).toBe(resB.run.runId);
    expect(store.analysisRuns).toHaveLength(1);

    // Concurrent different idempotency keys on the same project run independently
    const [distinct1, distinct2] = await Promise.all([
      service.claimRun(
        { userId: USER_A, supabase },
        {
          idempotencyKey: "concurrent-key-alpha",
          payload: {
            projectId: PROJ_A1,
            reanalysisMode: "append",
            sourceIds: [SRC_A1],
          },
          nowMs: store.nowMs,
        },
      ),
      service.claimRun(
        { userId: USER_A, supabase },
        {
          idempotencyKey: "concurrent-key-beta",
          payload: {
            projectId: PROJ_A1,
            reanalysisMode: "append",
            sourceIds: [SRC_A2],
          },
          nowMs: store.nowMs,
        },
      ),
    ]);

    expect(distinct1.outcome).toBe("claimed");
    expect(distinct2.outcome).toBe("claimed");
    expect(distinct1.run.runId).not.toBe(distinct2.run.runId);
    expect(store.analysisRuns).toHaveLength(3);
  });

  it("supports multi-source lease heartbeats, bounds clamping, expired reclaim, and strict stale-token fencing", async () => {
    const supabase = createFakeAnalysisSupabase(USER_A, store);

    expect(clampLeaseSeconds(5, DEFAULT_ANALYSIS_INITIAL_LEASE_SECONDS)).toBe(
      MIN_ANALYSIS_LEASE_SECONDS,
    );
    expect(
      clampLeaseSeconds(99_999, DEFAULT_ANALYSIS_LEASE_EXTEND_SECONDS),
    ).toBe(MAX_ANALYSIS_LEASE_SECONDS);

    // Claim initial run (Worker 1) with tight 60s lease and 25s renew threshold
    const claim1 = await service.claimRun(
      { userId: USER_A, supabase },
      {
        idempotencyKey: "lease-fence-key-001",
        payload: {
          projectId: PROJ_A1,
          reanalysisMode: "append",
          sourceIds: [SRC_A1, SRC_A2],
        },
        leaseSeconds: 60,
        renewThresholdMs: 25_000,
        hardExecutionLimitMs: 200_000,
        nowMs: store.nowMs,
      },
    );
    if (claim1.outcome !== "claimed") {
      throw new Error("Expected initial claim");
    }
    const worker1 = claim1.run;

    // Step 1 inside multi-source loop (+10s elapsed, 50s remaining > 25s threshold): no renewal RPC needed
    store.nowMs += 10_000;
    const heartbeat = service.createProcessingHeartbeat(
      { userId: USER_A, supabase },
      worker1,
      { extendSeconds: 90, nowMs: () => store.nowMs },
    );
    const renewCountBefore = store.rpcCalls.filter(
      (c) => c.fn === "renew_analysis_run_lease",
    ).length;
    const checkedNoRenew = await heartbeat();
    expect(
      store.rpcCalls.filter((c) => c.fn === "renew_analysis_run_lease").length,
    ).toBe(renewCountBefore);
    expect(checkedNoRenew.leaseExpiresAt).toBe(worker1.leaseExpiresAt);

    // Step 2 inside multi-source loop (+35s more -> 15s remaining <= 25s threshold): proactively renews!
    store.nowMs += 35_000;
    const renewedHandle = await heartbeat();
    expect(
      store.rpcCalls.filter((c) => c.fn === "renew_analysis_run_lease").length,
    ).toBe(renewCountBefore + 1);
    expect(Date.parse(renewedHandle.leaseExpiresAt)).toBeGreaterThan(
      Date.parse(worker1.leaseExpiresAt),
    );

    // Hard execution limit guard stops execution cleanly with 504 GATEWAY_TIMEOUT
    await expect(
      service.ensureLeaseActiveAndRenewIfNeeded(
        { userId: USER_A, supabase },
        renewedHandle,
        { nowMs: worker1.startedAtMs + worker1.hardExecutionLimitMs },
      ),
    ).rejects.toThrowError(AppError);

    // Worker 1 stalls past its renewed lease (within hard limit window) -> Worker 2 reclaims expired lease cleanly!
    store.nowMs = Date.parse(renewedHandle.leaseExpiresAt) + 1_000;

    // Local stale-lease check blocks Worker 1 with ConflictAppError even before hitting DB
    await expect(
      service.ensureLeaseActiveAndRenewIfNeeded(
        { userId: USER_A, supabase },
        renewedHandle,
        { nowMs: store.nowMs },
      ),
    ).rejects.toThrowError(ConflictAppError);

    const claim2 = await service.claimRun(
      { userId: USER_A, supabase },
      {
        idempotencyKey: "lease-fence-key-001",
        payload: {
          projectId: PROJ_A1,
          reanalysisMode: "append",
          sourceIds: [SRC_A1, SRC_A2],
        },
        leaseSeconds: 120,
        nowMs: store.nowMs,
      },
    );
    expect(claim2.outcome).toBe("claimed");
    if (claim2.outcome !== "claimed") {
      throw new Error("Expected reclaim");
    }
    const worker2 = claim2.run;
    expect(worker2.runId).toBe(worker1.runId);
    expect(worker2.attemptNumber).toBe(2);
    expect(worker2.claimToken).not.toBe(worker1.claimToken);

    // Stale Worker 1 waking up MUST NOT renew, complete, or fail Worker 2's active attempt!
    const consoleSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      await expect(
        service.renewLease(
          { userId: USER_A, supabase },
          {
            runId: worker1.runId,
            claimToken: worker1.claimToken,
            attemptNumber: worker1.attemptNumber,
          },
        ),
      ).rejects.toThrowError(ConflictAppError);

      await expect(
        service.completeRun(
          { userId: USER_A, supabase },
          {
            runId: worker1.runId,
            claimToken: worker1.claimToken,
            attemptNumber: worker1.attemptNumber,
            analysisSummary: "Stale worker overwrite attempt",
          },
        ),
      ).rejects.toThrowError(ConflictAppError);

      const staleFailResult = await service.failRun(
        { userId: USER_A, supabase },
        {
          runId: worker1.runId,
          claimToken: worker1.claimToken,
          attemptNumber: worker1.attemptNumber,
          errorCode: "GATEWAY_TIMEOUT",
          errorMessage: "Stale worker timed out.",
        },
      );
      expect(staleFailResult.markedFailed).toBe(false);
    } finally {
      consoleSpy.mockRestore();
    }

    // Worker 2's active attempt remains untouched and running, then completes cleanly
    expect(store.analysisRuns[0]?.status).toBe("running");
    expect(store.analysisRuns[0]?.attempt_number).toBe(2);

    const completed = await service.completeRun(
      { userId: USER_A, supabase },
      {
        runId: worker2.runId,
        claimToken: worker2.claimToken,
        attemptNumber: worker2.attemptNumber,
        analysisSummary: "Attempt 2 completed cleanly.",
      },
    );
    expect(completed.analysisRun.status).toBe("completed");
    expect(store.projects[0]?.status).toBe("in_review");

    // Failed call cannot overwrite an already-completed run even if Worker 2 retries failRun
    const postCompleteFail = await service.failRun(
      { userId: USER_A, supabase },
      {
        runId: worker2.runId,
        claimToken: worker2.claimToken,
        attemptNumber: worker2.attemptNumber,
        errorCode: "INTERNAL_ERROR",
        errorMessage: "Late error after completion.",
      },
    );
    expect(postCompleteFail.markedFailed).toBe(false);
    expect(store.analysisRuns[0]?.status).toBe("completed");
  });

  it("sanitizes stored failure messages, restores draft status safely, and supports failed-run reclaim", async () => {
    const supabase = createFakeAnalysisSupabase(USER_A, store);

    const claim = await service.claimRun(
      { userId: USER_A, supabase },
      {
        idempotencyKey: "fail-recovery-key",
        payload: {
          projectId: PROJ_A1,
          reanalysisMode: "append",
          sourceIds: [SRC_A1],
        },
      },
    );
    if (claim.outcome !== "claimed") throw new Error("Expected claim");

    const sanitized = sanitizeFailureMessageForDatabase(
      `Upstream failed key=AIzaSecretKey123456 Bearer eyJabc.def.ghi "rawText":"CONFIDENTIAL CLIENT DATA"\nDETAIL: table analysis_runs secret ${"x".repeat(350)}`,
    );
    expect(sanitized).not.toContain("AIzaSecretKey123456");
    expect(sanitized).not.toContain("eyJabc");
    expect(sanitized).not.toContain("CONFIDENTIAL CLIENT DATA");
    expect(sanitized).not.toContain("analysis_runs secret");
    expect(sanitized.length).toBeLessThanOrEqual(280);

    const failRes = await service.failRun(
      { userId: USER_A, supabase },
      {
        runId: claim.run.runId,
        claimToken: claim.run.claimToken,
        attemptNumber: claim.run.attemptNumber,
        errorCode: "UPSTREAM_ERROR",
        errorMessage:
          'Upstream provider error with token AIzaSecretValue9999 and "sourceText":"do not store this raw brief"',
      },
    );
    expect(failRes.markedFailed).toBe(true);
    expect(store.analysisRuns[0]?.status).toBe("failed");
    expect(store.analysisRuns[0]?.error_message).not.toContain(
      "AIzaSecretValue9999",
    );
    expect(store.analysisRuns[0]?.error_message).not.toContain(
      "do not store this raw brief",
    );
    // Project restored from analyzing -> draft because no prior completed run exists
    expect(store.projects[0]?.status).toBe("draft");

    // Retrying same key after failure cleanly reclaims with attemptNumber = 2
    const retryClaim = await service.claimRun(
      { userId: USER_A, supabase },
      {
        idempotencyKey: "fail-recovery-key",
        payload: {
          projectId: PROJ_A1,
          reanalysisMode: "append",
          sourceIds: [SRC_A1],
        },
      },
    );
    expect(retryClaim.outcome).toBe("claimed");
    if (retryClaim.outcome === "claimed") {
      expect(retryClaim.run.attemptNumber).toBe(2);
      expect(retryClaim.run.claimToken).not.toBe(claim.run.claimToken);
    }
  });

  it("rejects missing/invalid idempotency keys, cross-user/cross-project sources, case-colliding labels, and limits before claiming", async () => {
    const supabase = createFakeAnalysisSupabase(USER_A, store);
    mockRequireAuthenticatedUser.mockResolvedValue({
      ok: true,
      user: { id: USER_A },
      supabase,
    });

    // Missing Idempotency-Key -> 400
    const missingKeyRes = await postAnalysisRoute(
      new Request("http://localhost/api/analysis", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          projectId: PROJ_A1,
          sourceIds: [SRC_A1],
        }),
      }),
    );
    expect(missingKeyRes.status).toBe(400);

    // Invalid Idempotency-Key (spaces) -> 400
    const invalidKeyRes = await postAnalysisRoute(
      new Request("http://localhost/api/analysis", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Idempotency-Key": "bad key with spaces",
        },
        body: JSON.stringify({
          projectId: PROJ_A1,
          sourceIds: [SRC_A1],
        }),
      }),
    );
    expect(invalidKeyRes.status).toBe(400);

    // Duplicate sourceIds rejected cleanly
    expect(
      selectedSourcesAnalysisRequestSchema.safeParse({
        projectId: PROJ_A1,
        sourceIds: [SRC_A1, SRC_A1],
      }).success,
    ).toBe(false);

    // > 10 sourceIds rejected
    expect(
      selectedSourcesAnalysisRequestSchema.safeParse({
        projectId: PROJ_A1,
        sourceIds: Array.from({ length: MAX_ANALYSIS_SOURCES + 1 }, (_, i) =>
          `55555555-5555-4555-8555-${String(i + 1).padStart(12, "0")}`,
        ),
      }).success,
    ).toBe(false);

    const callsBeforeGuards = store.rpcCalls.length;

    // Cross-user project / source ownership rejection -> 404
    await expect(
      service.claimRun(
        { userId: USER_A, supabase },
        {
          idempotencyKey: "guard-cross-tenant",
          payload: {
            projectId: PROJ_B1,
            reanalysisMode: "append",
            sourceIds: [SRC_B1],
          },
        },
      ),
    ).rejects.toThrowError(NotFoundAppError);

    // Cross-project source selection (SRC_A_OTHER_PROJ belongs to PROJ_A2) -> 404 before RPC
    await expect(
      service.claimRun(
        { userId: USER_A, supabase },
        {
          idempotencyKey: "guard-cross-project",
          payload: {
            projectId: PROJ_A1,
            reanalysisMode: "append",
            sourceIds: [SRC_A1, SRC_A_OTHER_PROJ],
          },
        },
      ),
    ).rejects.toThrowError(NotFoundAppError);

    // Case-colliding selected source labels -> 400 ValidationAppError before RPC
    await expect(
      service.claimRun(
        { userId: USER_A, supabase },
        {
          idempotencyKey: "guard-case-collision",
          payload: {
            projectId: PROJ_A1,
            reanalysisMode: "append",
            sourceIds: [SRC_A1, SRC_A_CASE_DUP],
          },
        },
      ),
    ).rejects.toThrowError(ValidationAppError);

    // Aggregate character limit (>180,000) across selected sourceIds -> 400 before RPC
    const hugeIds: string[] = [];
    for (let i = 0; i < 4; i++) {
      const id = `66666666-6666-4666-8666-00000000000${i + 1}`;
      hugeIds.push(id);
      store.projectSources.push({
        id,
        project_id: PROJ_A1,
        owner_id: USER_A,
        source_type: "note",
        source_label: `Large Chunk ${i + 1}`,
        content_hash: md5Hex("q".repeat(46_000)),
        raw_text: "q".repeat(46_000),
        char_count: 46_000,
        created_at: new Date(store.nowMs).toISOString(),
        updated_at: new Date(store.nowMs).toISOString(),
      });
    }
    await expect(
      service.claimRun(
        { userId: USER_A, supabase },
        {
          idempotencyKey: "guard-agg-cap",
          payload: {
            projectId: PROJ_A1,
            reanalysisMode: "append",
            sourceIds: hugeIds,
          },
        },
      ),
    ).rejects.toThrowError(ValidationAppError);

    expect(store.rpcCalls.length).toBe(callsBeforeGuards);

    // Archived project rejection -> 409 ConflictAppError
    const consoleSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      await expect(
        service.claimRun(
          { userId: USER_A, supabase },
          {
            idempotencyKey: "guard-archived",
            payload: {
              projectId: PROJ_ARCHIVED,
              sourceType: "note",
              sourceLabel: "Archived Run",
              sourceText: "Should not run analysis on an archived project.",
              reanalysisMode: "append",
            },
          },
        ),
      ).rejects.toThrowError(ConflictAppError);

      // Database timeout / outage -> 503 ServiceUnavailableAppError
      store.forcedRpcError = {
        fn: "claim_analysis_run",
        error: { code: "08006", message: "connection failure" },
      };
      await expect(
        service.claimRun(
          { userId: USER_A, supabase },
          {
            idempotencyKey: "guard-db-outage",
            payload: {
              projectId: PROJ_A1,
              reanalysisMode: "append",
              sourceIds: [SRC_A1],
            },
          },
        ),
      ).rejects.toThrowError(ServiceUnavailableAppError);

      store.forcedRpcError = null;
      store.forcedRpcData = {
        fn: "claim_analysis_run",
        data: { malformed: true },
      };
      await expect(
        service.claimRun(
          { userId: USER_A, supabase },
          {
            idempotencyKey: "guard-malformed-rpc",
            payload: {
              projectId: PROJ_A1,
              reanalysisMode: "append",
              sourceIds: [SRC_A1],
            },
          },
        ),
      ).rejects.toThrowError(AppError);
    } finally {
      consoleSpy.mockRestore();
    }

    // Verify no service-role usage or Gemini execution in P4.3 analysis route/service
    const analysisServiceCode = fs.readFileSync(
      path.resolve(process.cwd(), "src/services/analysis-run.service.ts"),
      "utf8",
    );
    const analysisRouteCode = fs.readFileSync(
      path.resolve(process.cwd(), "src/app/api/analysis/route.ts"),
      "utf8",
    );
    expect(analysisServiceCode).not.toContain("createSupabaseAdminClient");
    expect(analysisServiceCode).not.toContain("SUPABASE_SERVICE_ROLE_KEY");
    expect(analysisServiceCode).not.toContain("analyzeRequirements");
    expect(analysisRouteCode).not.toContain("createSupabaseAdminClient");
    expect(analysisRouteCode).not.toContain("SUPABASE_SERVICE_ROLE_KEY");
    expect(analysisRouteCode).not.toContain("analyzeRequirements");
    expect(analysisRouteCode).not.toContain("requirementExtractionService");

    // Threshold export sanity check
    expect(DEFAULT_ANALYSIS_RENEW_THRESHOLD_MS).toBeGreaterThan(0);
  });
});
