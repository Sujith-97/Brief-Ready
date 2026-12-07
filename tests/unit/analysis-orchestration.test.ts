import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { POST as postAnalysisRoute } from "@/app/api/analysis/route";
import {
  ConflictAppError,
  ServiceUnavailableAppError,
} from "@/lib/api/errors";
import {
  analyzeRequirements,
  sanitizeCandidatesForClassification,
  type AnalyzeRequirementsInput,
} from "@/lib/ai/analyze-requirements";
import {
  GeminiGroundingError,
  GeminiInvalidOutputError,
  GeminiTimeoutError,
  GeminiUpstreamError,
} from "@/lib/gemini/errors";
import type { GeminiJsonSchema } from "@/lib/gemini/structured-output";
import type { AppSupabaseClient } from "@/lib/supabase/server";
import {
  DomainInvariantError,
  GeminiClassificationService,
  GeminiMissingInfoService,
  SupabaseAnalysisOrchestrationService,
  SupabaseAnalysisRunService,
  buildCompleteAnalysisRunPersistencePayload,
  createTransientUpstreamResilientGenerator,
  requirementExtractionService,
  startSerializedLeaseHeartbeat,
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
type RequirementRow = Database["public"]["Tables"]["requirements"]["Row"];
type RequirementEvidenceRow =
  Database["public"]["Tables"]["requirement_evidence"]["Row"];
type MissingInfoRow =
  Database["public"]["Tables"]["missing_information"]["Row"];
type MissingInfoReqRow =
  Database["public"]["Tables"]["missing_information_requirements"]["Row"];
type ClarificationQuestionRow =
  Database["public"]["Tables"]["clarification_questions"]["Row"];
type ClarificationResponseRow =
  Database["public"]["Tables"]["clarification_responses"]["Row"];

interface OrchestrationMockStore {
  nowMs: number;
  projects: ProjectRow[];
  projectSources: ProjectSourceRow[];
  analysisRuns: AnalysisRunRow[];
  analysisRunSources: AnalysisRunSourceRow[];
  requirements: RequirementRow[];
  requirementEvidence: RequirementEvidenceRow[];
  missingInformation: MissingInfoRow[];
  missingInformationRequirements: MissingInfoReqRow[];
  clarificationQuestions: ClarificationQuestionRow[];
  clarificationResponses: ClarificationResponseRow[];
  rpcCalls: Array<{ fn: string; params: Record<string, unknown> }>;
  directMutations: Array<{ table: string; operation: string }>;
  forcedRpcError: {
    fn: string;
    error: { code: string; message: string; details?: string };
    remainingCount?: number;
  } | null;
  renewDelayMs: number;
  maxConcurrentRenewals: number;
  activeRenewals: number;
  uuidCounter: number;
}

const USER_A = "aaaa1111-1111-4111-8111-111111111111";
const PROJ_A = "11111111-1111-4111-8111-111111111111";

const SRC1_TEXT =
  "Users must sign in with organization SSO (SAML 2.0) and export audit logs in CSV and JSON.";
const SRC2_TEXT =
  "Stakeholder follow-up email: Admins manage project permissions, but export schedules and file retention durations are still undecided.";

function nextUuid(store: OrchestrationMockStore, prefix: string): string {
  store.uuidCounter += 1;
  return `${prefix}-${String(store.uuidCounter).padStart(12, "0")}`;
}

function md5Hex(value: string): string {
  return createHash("md5").update(value, "utf8").digest("hex");
}

function createInitialStore(): OrchestrationMockStore {
  const startMs = Date.parse("2026-12-07T18:00:00.000Z");
  const nowIso = new Date(startMs).toISOString();

  return {
    nowMs: startMs,
    projects: [
      {
        id: PROJ_A,
        owner_id: USER_A,
        name: "BriefReady Enterprise",
        client_name: "Northstar Labs",
        summary: "Multi-tenant enterprise governance and audit reporting portal.",
        raw_input_text: "",
        status: "draft",
        readiness_score: null,
        created_at: nowIso,
        updated_at: nowIso,
      },
    ],
    projectSources: [],
    analysisRuns: [],
    analysisRunSources: [],
    requirements: [],
    requirementEvidence: [],
    missingInformation: [],
    missingInformationRequirements: [],
    clarificationQuestions: [],
    clarificationResponses: [],
    rpcCalls: [],
    directMutations: [],
    forcedRpcError: null,
    renewDelayMs: 0,
    maxConcurrentRenewals: 0,
    activeRenewals: 0,
    uuidCounter: 0,
  };
}

function cloneSnapshot<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

/**
 * Simulates deployed migrations 000001-000009 semantics faithfully in memory,
 * including atomic rollback in `complete_analysis_run_persistence`, strict claim
 * fencing, server-side `REQ-###` allocation, and `supersede_pending` rules.
 */
function createFullAnalysisSupabaseMock(
  activeUserId: string,
  store: OrchestrationMockStore,
): AppSupabaseClient {
  return {
    async rpc(fn: string, params: Record<string, unknown> = {}) {
      store.rpcCalls.push({ fn, params: cloneSnapshot(params) });

      if (store.forcedRpcError && store.forcedRpcError.fn === fn) {
        const err = store.forcedRpcError.error;
        if (typeof store.forcedRpcError.remainingCount === "number") {
          store.forcedRpcError.remainingCount -= 1;
          if (store.forcedRpcError.remainingCount <= 0) {
            store.forcedRpcError = null;
          }
        }
        return { data: null, error: err };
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
              message: "[CONFLICT] Archived projects cannot start new analysis runs.",
            },
          };
        }

        const nowIso = new Date(store.nowMs).toISOString();
        const leaseIso = new Date(
          store.nowMs + leaseSeconds * 1000,
        ).toISOString();

        const existingRun = store.analysisRuns.find(
          (r) =>
            r.project_id === projectId &&
            r.owner_id === activeUserId &&
            r.idempotency_key === idempotencyKey,
        );

        if (!existingRun) {
          const runId = nextUuid(store, "aaaa1111-1111-4111-8111");
          const claimToken = nextUuid(store, "cccc1111-1111-4111-8111");
          const runRow: AnalysisRunRow = {
            id: runId,
            project_id: projectId,
            owner_id: activeUserId,
            idempotency_key: idempotencyKey,
            request_hash: requestHash,
            reanalysis_mode:
              reanalysisMode as AnalysisRunRow["reanalysis_mode"],
            status: "running",
            project_summary_used: project.summary.trim() || null,
            prompt_versions: cloneSnapshot(promptVersions),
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
          store.analysisRuns.push(runRow);

          const outSources: Array<Record<string, unknown>> = [];
          rawSources.forEach((src, orderIndex) => {
            const tempKey = String(src.sourceTempKey ?? "").trim();
            const sourceType = String(src.sourceType ?? "document").trim();
            const sourceLabel = String(src.sourceLabel ?? "").trim();
            const sourceText = String(src.sourceText ?? "").trim();
            const contentHash = md5Hex(sourceText);

            let ps = store.projectSources.find(
              (item) =>
                item.project_id === projectId &&
                item.source_type === sourceType &&
                item.source_label === sourceLabel &&
                item.content_hash === contentHash,
            );
            if (!ps) {
              ps = {
                id: nextUuid(store, "bbbb2222-2222-4222-8222"),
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
              store.projectSources.push(ps);
            }

            const ars: AnalysisRunSourceRow = {
              id: nextUuid(store, "dddd3333-3333-4333-8333"),
              analysis_run_id: runId,
              project_source_id: ps.id,
              project_id: projectId,
              owner_id: activeUserId,
              source_temp_key: tempKey,
              source_label: sourceLabel,
              source_type: sourceType as AnalysisRunSourceRow["source_type"],
              source_text: sourceText,
              character_count: sourceText.length,
              order_index: orderIndex,
              created_at: nowIso,
            };
            store.analysisRunSources.push(ars);
            outSources.push({
              id: ars.id,
              analysisRunId: ars.analysis_run_id,
              projectSourceId: ars.project_source_id,
              sourceTempKey: ars.source_temp_key,
              sourceLabel: ars.source_label,
              sourceType: ars.source_type,
              characterCount: ars.character_count,
              orderIndex: ars.order_index,
              createdAt: ars.created_at,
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
              projectSummary: runRow.project_summary_used ?? project.summary,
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

        const nextAttempt = existingRun.attempt_number + 1;
        const newClaimToken = nextUuid(store, "cccc1111-1111-4111-8111");
        existingRun.status = "running";
        existingRun.attempt_number = nextAttempt;
        existingRun.claim_token = newClaimToken;
        existingRun.lease_expires_at = leaseIso;
        existingRun.model_name = modelName || existingRun.model_name;
        if (Object.keys(promptVersions).length > 0) {
          existingRun.prompt_versions = cloneSnapshot(promptVersions);
        }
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
            projectSummary: existingRun.project_summary_used ?? project.summary,
            sources: existingSourcesOut,
          },
          error: null,
        };
      }

      if (fn === "renew_analysis_run_lease") {
        store.activeRenewals += 1;
        store.maxConcurrentRenewals = Math.max(
          store.maxConcurrentRenewals,
          store.activeRenewals,
        );
        try {
          if (store.renewDelayMs > 0) {
            await new Promise((r) => setTimeout(r, store.renewDelayMs));
          }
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
        } finally {
          store.activeRenewals -= 1;
        }
      }

      if (fn === "complete_analysis_run_persistence") {
        // Take full snapshot before mutating so validation errors roll back atomically!
        const rollbackProjects = cloneSnapshot(store.projects);
        const rollbackRuns = cloneSnapshot(store.analysisRuns);
        const rollbackReqs = cloneSnapshot(store.requirements);
        const rollbackEv = cloneSnapshot(store.requirementEvidence);
        const rollbackGaps = cloneSnapshot(store.missingInformation);
        const rollbackGapLinks = cloneSnapshot(
          store.missingInformationRequirements,
        );
        const rollbackClars = cloneSnapshot(store.clarificationQuestions);

        const rollbackAll = () => {
          store.projects = rollbackProjects;
          store.analysisRuns = rollbackRuns;
          store.requirements = rollbackReqs;
          store.requirementEvidence = rollbackEv;
          store.missingInformation = rollbackGaps;
          store.missingInformationRequirements = rollbackGapLinks;
          store.clarificationQuestions = rollbackClars;
        };

        try {
          const runId = String(params.p_run_id ?? "");
          const claimToken = String(params.p_claim_token ?? "");
          const attemptNumber = Number(params.p_attempt_number ?? 0);
          const analysisSummary = String(params.p_analysis_summary ?? "").trim();
          const requirementsInput = params.p_requirements;
          const missingDecisionsInput = params.p_missing_decisions ?? [];
          const clarificationsInput = params.p_clarification_questions ?? [];

          if (!analysisSummary) {
            throw {
              code: "P0001",
              message:
                "[VALIDATION_ERROR] analysisSummary is required and cannot be blank.",
            };
          }

          if (!Array.isArray(requirementsInput)) {
            throw {
              code: "P0001",
              message: "[VALIDATION_ERROR] p_requirements must be a JSON array.",
            };
          }

          const run = store.analysisRuns.find(
            (r) => r.id === runId && r.owner_id === activeUserId,
          );
          const project = run
            ? store.projects.find(
                (p) => p.id === run.project_id && p.owner_id === activeUserId,
              )
            : undefined;
          if (!run || !project) {
            throw {
              code: "P0002",
              message: "[NOT_FOUND] Analysis run was not found.",
            };
          }

          if (
            run.status !== "running" ||
            run.claim_token !== claimToken ||
            run.attempt_number !== attemptNumber
          ) {
            throw {
              code: "P0001",
              message: `[CONFLICT] Stale or invalid claim token/attempt for analysis run ${runId}.`,
            };
          }

          const nowIso = new Date(store.nowMs).toISOString();
          const supersededIds: string[] = [];
          if (run.reanalysis_mode === "supersede_pending") {
            for (const existingReq of store.requirements) {
              if (
                existingReq.project_id === run.project_id &&
                existingReq.owner_id === activeUserId &&
                (existingReq.approval_status === "pending" ||
                  existingReq.approval_status === "needs_revision") &&
                existingReq.analysis_run_id !== run.id
              ) {
                existingReq.approval_status = "superseded";
                existingReq.superseded_by_run_id = run.id;
                existingReq.superseded_at = nowIso;
                existingReq.updated_at = nowIso;
                supersededIds.push(existingReq.id);
              }
            }
          }

          let maxCode = 0;
          for (const existingReq of store.requirements) {
            if (existingReq.project_id === run.project_id) {
              const match = /^REQ-(\d+)$/.exec(existingReq.code);
              if (match?.[1]) {
                maxCode = Math.max(maxCode, Number(match[1]));
              }
            }
          }
          let nextCodeNum = maxCode + 1;

          const reqMap: Record<string, string> = {};
          const gapMap: Record<string, string> = {};
          const createdReqIds: string[] = [];
          const createdGapIds: string[] = [];
          const createdClarIds: string[] = [];
          let confirmedCount = 0;
          let unclearCount = 0;

          for (const item of requirementsInput as Array<Record<string, unknown>>) {
            const tempKey = String(item.tempKey ?? "").trim();
            if (tempKey.length < 1 || tempKey.length > 60) {
              throw {
                code: "P0001",
                message:
                  "[VALIDATION_ERROR] Every requirement must define a non-empty tempKey (1..60 chars).",
              };
            }
            if (reqMap[tempKey]) {
              throw {
                code: "P0001",
                message: `[VALIDATION_ERROR] Duplicate requirement tempKey "${tempKey}".`,
              };
            }

            const evidenceList = item.evidence;
            if (!Array.isArray(evidenceList) || evidenceList.length === 0) {
              throw {
                code: "P0001",
                message: `[VALIDATION_ERROR] Requirement "${tempKey}" must cite at least one source evidence item.`,
              };
            }

            const code =
              nextCodeNum < 1000
                ? `REQ-${String(nextCodeNum).padStart(3, "0")}`
                : `REQ-${nextCodeNum}`;
            nextCodeNum += 1;

            const classification = String(
              item.classification ?? "unclear",
            ) as RequirementRow["classification"];
            if (classification === "confirmed") {
              confirmedCount += 1;
            } else {
              unclearCount += 1;
            }

            const factors = (item.importanceFactors ?? {}) as Record<
              string,
              unknown
            >;
            const reqId = nextUuid(store, "eeee4444-4444-4444-8444");
            const reqRow: RequirementRow = {
              id: reqId,
              project_id: run.project_id,
              owner_id: activeUserId,
              code,
              title: String(item.title ?? "").trim(),
              description: String(item.description ?? "").trim(),
              category: String(
                item.category ?? "functional",
              ) as RequirementRow["category"],
              classification,
              approval_status: "pending",
              scope_impact: Number(factors.scopeImpact),
              time_cost_impact: Number(factors.timeCostImpact),
              dependency_impact: Number(factors.dependencyImpact),
              urgency: Number(factors.urgency),
              weighted_importance_score: Number(item.weightedScore),
              priority_band: String(
                item.priorityBand ?? "medium",
              ) as RequirementRow["priority_band"],
              importance_rationale:
                typeof item.importanceRationale === "string"
                  ? item.importanceRationale
                  : null,
              factor_rationales:
                (item.factorRationales as RequirementRow["factor_rationales"]) ??
                null,
              reviewer_notes: null,
              approved_by: null,
              approved_at: null,
              analysis_run_id: run.id,
              ambiguity_notes:
                typeof item.ambiguityNotes === "string"
                  ? item.ambiguityNotes
                  : null,
              superseded_by_run_id: null,
              superseded_at: null,
              conflicts_with_requirement_id: null,
              conflict_kind: null,
              conflict_note: null,
              created_at: nowIso,
              updated_at: nowIso,
            };

            if (!reqRow.title || !reqRow.description) {
              throw {
                code: "23514",
                message: 'violates check constraint "chk_requirements_title_nonempty"',
              };
            }

            store.requirements.push(reqRow);
            createdReqIds.push(reqId);
            reqMap[tempKey] = reqId;

            for (const evItem of evidenceList as Array<Record<string, unknown>>) {
              const evRunId = String(evItem.analysisRunId ?? "").trim();
              if (evRunId && evRunId !== run.id) {
                throw {
                  code: "P0001",
                  message: `[VALIDATION_ERROR] Evidence item on requirement "${tempKey}" cites mismatched analysisRunId.`,
                };
              }

              const evRunSourceId = String(evItem.analysisRunSourceId ?? "").trim();
              const evSourceTempKey = String(evItem.sourceTempKey ?? "").trim();
              const ars = store.analysisRunSources.find(
                (row) =>
                  row.id === evRunSourceId &&
                  row.analysis_run_id === run.id &&
                  row.project_id === run.project_id &&
                  row.owner_id === activeUserId,
              );
              if (!ars || ars.source_temp_key !== evSourceTempKey) {
                throw {
                  code: "P0001",
                  message: `[VALIDATION_ERROR] Evidence item on requirement "${tempKey}" references invalid analysisRunSourceId "${evRunSourceId}".`,
                };
              }

              const excerpt = String(evItem.excerpt ?? "").trim();
              if (!excerpt) {
                throw {
                  code: "23514",
                  message:
                    'violates check constraint "chk_requirement_evidence_excerpt_nonempty"',
                };
              }

              store.requirementEvidence.push({
                id: nextUuid(store, "ffff5555-5555-4555-8555"),
                requirement_id: reqId,
                project_id: run.project_id,
                owner_id: activeUserId,
                source_type: ars.source_type,
                source_label: ars.source_label,
                excerpt,
                location_hint:
                  typeof evItem.locationHint === "string"
                    ? evItem.locationHint
                    : null,
                confidence_note:
                  typeof evItem.confidenceNote === "string"
                    ? evItem.confidenceNote
                    : null,
                analysis_run_id: run.id,
                analysis_run_source_id: ars.id,
                source_temp_key: ars.source_temp_key,
                project_source_id: ars.project_source_id,
                clarification_response_id: null,
                start_offset:
                  typeof evItem.startOffset === "number"
                    ? evItem.startOffset
                    : null,
                end_offset:
                  typeof evItem.endOffset === "number" ? evItem.endOffset : null,
                created_at: nowIso,
              });
            }
          }

          for (const gapItem of missingDecisionsInput as Array<
            Record<string, unknown>
          >) {
            const tempKey = String(gapItem.tempKey ?? "").trim();
            if (!tempKey || gapMap[tempKey]) {
              throw {
                code: "P0001",
                message: `[VALIDATION_ERROR] Invalid or duplicate missing decision tempKey "${tempKey}".`,
              };
            }
            const relKeys = Array.isArray(gapItem.relatedRequirementTempKeys)
              ? (gapItem.relatedRequirementTempKeys as string[])
              : [];
            const relatedIds: string[] = [];
            for (const rk of relKeys) {
              const targetId = reqMap[String(rk).trim()];
              if (!targetId) {
                throw {
                  code: "P0001",
                  message: `[VALIDATION_ERROR] Missing decision "${tempKey}" references unresolved requirement tempKey "${rk}".`,
                };
              }
              if (!relatedIds.includes(targetId)) {
                relatedIds.push(targetId);
              }
            }

            const gapId = nextUuid(store, "77776666-6666-4666-8666");
            store.missingInformation.push({
              id: gapId,
              project_id: run.project_id,
              owner_id: activeUserId,
              title: String(gapItem.title ?? ""),
              description: String(gapItem.description ?? ""),
              impact_summary: String(gapItem.impactSummary ?? ""),
              severity: String(
                gapItem.severity ?? "medium",
              ) as MissingInfoRow["severity"],
              status: "open",
              related_requirement_ids: relatedIds,
              analysis_run_id: run.id,
              suggested_question:
                typeof gapItem.suggestedQuestion === "string"
                  ? gapItem.suggestedQuestion
                  : null,
              resolution_note: null,
              resolved_at: null,
              created_at: nowIso,
              updated_at: nowIso,
            });
            createdGapIds.push(gapId);
            gapMap[tempKey] = gapId;

            for (const rid of relatedIds) {
              store.missingInformationRequirements.push({
                missing_info_id: gapId,
                requirement_id: rid,
                project_id: run.project_id,
                owner_id: activeUserId,
                created_at: nowIso,
              });
            }
          }

          const seenClarKeys = new Set<string>();
          for (const clarItem of clarificationsInput as Array<
            Record<string, unknown>
          >) {
            const tempKey = String(clarItem.tempKey ?? "").trim();
            if (!tempKey || seenClarKeys.has(tempKey)) {
              throw {
                code: "P0001",
                message: `[VALIDATION_ERROR] Invalid or duplicate clarification tempKey "${tempKey}".`,
              };
            }
            seenClarKeys.add(tempKey);

            let missingInfoId: string | null = null;
            if (clarItem.targetMissingDecisionTempKey != null) {
              const gapKey = String(
                clarItem.targetMissingDecisionTempKey,
              ).trim();
              if (!gapMap[gapKey]) {
                throw {
                  code: "P0001",
                  message: `[VALIDATION_ERROR] Clarification "${tempKey}" references unresolved targetMissingDecisionTempKey "${gapKey}".`,
                };
              }
              missingInfoId = gapMap[gapKey]!;
            }

            let targetReqId: string | null = null;
            if (clarItem.targetRequirementTempKey != null) {
              const reqKey = String(clarItem.targetRequirementTempKey).trim();
              if (!reqMap[reqKey]) {
                throw {
                  code: "P0001",
                  message: `[VALIDATION_ERROR] Clarification "${tempKey}" references unresolved targetRequirementTempKey "${reqKey}".`,
                };
              }
              targetReqId = reqMap[reqKey]!;
            }

            const clarId = nextUuid(store, "88887777-7777-4777-8777");
            store.clarificationQuestions.push({
              id: clarId,
              project_id: run.project_id,
              owner_id: activeUserId,
              missing_info_id: missingInfoId,
              requirement_id: targetReqId,
              associated_requirement_ids: targetReqId ? [targetReqId] : [],
              analysis_run_id: run.id,
              question: String(clarItem.question ?? ""),
              context: String(clarItem.context ?? ""),
              recipient_role:
                typeof clarItem.recipientRole === "string"
                  ? clarItem.recipientRole
                  : null,
              status: "draft",
              created_at: nowIso,
              updated_at: nowIso,
            });
            createdClarIds.push(clarId);
          }

          if (["draft", "analyzing", "ready"].includes(project.status)) {
            project.status = "in_review";
          }

          const runSummary = {
            runId: run.id,
            projectId: run.project_id,
            reanalysisMode: run.reanalysis_mode,
            status: "completed" as const,
            confirmedCount,
            unclearCount,
            missingInfoCount: createdGapIds.length,
            clarificationQuestionCount: createdClarIds.length,
            supersededCount: supersededIds.length,
            duplicateCandidateCount: 0,
          };

          run.status = "completed";
          run.claim_token = null;
          run.lease_expires_at = null;
          run.analysis_summary = analysisSummary;
          run.result_summary = runSummary;
          run.completed_at = nowIso;
          run.updated_at = nowIso;

          return {
            data: {
              analysisRun: {
                id: run.id,
                projectId: run.project_id,
                status: "completed",
                attemptNumber: run.attempt_number,
                reanalysisMode: run.reanalysis_mode,
                analysisSummary,
                resultSummary: runSummary,
                completedAt: nowIso,
              },
              persisted: {
                requirementIds: createdReqIds,
                missingInfoIds: createdGapIds,
                clarificationQuestionIds: createdClarIds,
                supersededRequirementIds: supersededIds,
              },
              tempKeyMap: {
                requirements: reqMap,
                missingDecisions: gapMap,
              },
            },
            error: null,
          };
        } catch (dbErr) {
          rollbackAll();
          return {
            data: null,
            error: dbErr as { code: string; message: string },
          };
        }
      }

      if (fn === "fail_analysis_run") {
        const runId = String(params.p_run_id ?? "");
        const claimToken = String(params.p_claim_token ?? "");
        const attemptNumber = Number(params.p_attempt_number ?? 0);
        const errorCode = String(params.p_error_code ?? "").trim() || "INTERNAL_ERROR";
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
        run.error_code = errorCode as AnalysisRunRow["error_code"];
        run.error_message = errorMessage;
        run.completed_at = nowIso;
        run.updated_at = nowIso;

        const hasCompleted = store.analysisRuns.some(
          (other) =>
            other.project_id === run.project_id && other.status === "completed",
        );
        if (!hasCompleted) {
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

        const tableMap: Record<string, Array<Record<string, unknown>>> = {
          projects: store.projects,
          project_sources: store.projectSources,
          analysis_runs: store.analysisRuns,
          analysis_run_sources: store.analysisRunSources,
          requirements: store.requirements,
          requirement_evidence: store.requirementEvidence,
          missing_information: store.missingInformation,
          missing_information_requirements: store.missingInformationRequirements,
          clarification_questions: store.clarificationQuestions,
          clarification_responses: store.clarificationResponses,
        };

        let rows = (tableMap[table] ?? []).filter(
          (row) =>
            row.owner_id === activeUserId &&
            Object.entries(eqFilters).every(([col, val]) => row[col] === val) &&
            Object.entries(inFilters).every(([col, list]) =>
              list.includes(row[col]),
            ),
        );

        if (orderSpecs.length > 0) {
          rows = [...rows].sort((a, b) => {
            for (const spec of orderSpecs) {
              const av = a[spec.col];
              const bv = b[spec.col];
              if (av !== bv) {
                return spec.ascending
                  ? String(av ?? "").localeCompare(String(bv ?? ""))
                  : String(bv ?? "").localeCompare(String(av ?? ""));
              }
            }
            return 0;
          });
        }

        return { data: cloneSnapshot(rows), error: null };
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

function createFakeMultiStageGeminiGenerator(options?: {
  onCall?: (stage: "A1" | "A2" | "B" | "C", userPrompt: string) => Promise<void> | void;
  delayMs?: number;
}) {
  return async <T,>(req: {
    systemInstruction: string;
    userPrompt: string;
    responseJsonSchema: GeminiJsonSchema;
    schema: { parse: (v: unknown) => T };
  }): Promise<T> => {
    if (options?.delayMs) {
      await new Promise((r) => setTimeout(r, options.delayMs));
    }

    if (req.userPrompt.includes("sourceLabel: Product Spec")) {
      await options?.onCall?.("A1", req.userPrompt);
      return req.schema.parse({
        analysisSummary: "SSO and CSV/JSON audit export identified in Product Spec.",
        confirmedRequirements: [
          {
            tempKey: "req-sso",
            title: "Organization SAML 2.0 SSO",
            description: "Users sign in using organization SAML 2.0 SSO.",
            category: "functional",
            classification: "confirmed",
            importanceFactors: {
              scopeImpact: 8,
              timeCostImpact: 6,
              dependencyImpact: 8,
              urgency: 7,
            },
            factorRationales: {
              scopeImpact: "Core access model",
              timeCostImpact: "SAML integration build",
              dependencyImpact: "Required before tenant onboarding",
              urgency: "Launch gate",
            },
            evidence: [
              {
                sourceType: "document",
                sourceLabel: "Product Spec",
                excerpt:
                  "Users must sign in with organization SSO (SAML 2.0) and export audit logs in CSV and JSON.",
                locationHint: "Line 1",
                confidenceNote: "Explicit protocol and format specification",
              },
            ],
            ambiguityNotes: null,
          },
        ],
        unclearRequirements: [],
        missingDecisions: [],
        clarificationQuestions: [],
      });
    }

    if (req.userPrompt.includes("sourceLabel: Follow-up Email")) {
      await options?.onCall?.("A2", req.userPrompt);
      return req.schema.parse({
        analysisSummary: "Admin permission workflow and retention gaps spotted in Email.",
        confirmedRequirements: [],
        unclearRequirements: [
          {
            tempKey: "req-retention",
            title: "Audit log retention and export schedule",
            description: "Admins configure exports and audit log retention lifecycle.",
            category: "constraint",
            classification: "unclear",
            importanceFactors: {
              scopeImpact: 6,
              timeCostImpact: 4,
              dependencyImpact: 5,
              urgency: 5,
            },
            factorRationales: {
              scopeImpact: "Compliance lifecycle",
              timeCostImpact: "Scheduler job",
              dependencyImpact: "Feeds export jobs",
              urgency: "Post-auth priority",
            },
            evidence: [
              {
                sourceType: "email",
                sourceLabel: "Follow-up Email",
                excerpt:
                  "Admins manage project permissions, but export schedules and file retention durations are still undecided.",
                locationHint: "Email body",
                confidenceNote: "Client flagged undecided retention duration",
              },
            ],
            ambiguityNotes:
              "Allowed export schedules and file retention duration days are unspecified.",
          },
        ],
        missingDecisions: [],
        clarificationQuestions: [],
      });
    }

    if (req.userPrompt.includes("<untrusted_candidates>")) {
      await options?.onCall?.("B", req.userPrompt);
      return req.schema.parse({
        unresolvedImplementationDetails: [
          {
            requirementTempKey: "req-retention",
            unresolvedDetail: "Export schedules and file retention durations",
            whyMaterial:
              "Storage purge automation and cron intervals cannot be implemented safely without defined retention limits.",
          },
        ],
        confirmedRequirements: [
          {
            tempKey: "req-sso",
            title: "Organization SAML 2.0 SSO",
            description: "Users sign in using organization SAML 2.0 SSO.",
            category: "functional",
            classification: "confirmed",
            importanceFactors: {
              scopeImpact: 8,
              timeCostImpact: 6,
              dependencyImpact: 8,
              urgency: 7,
            },
            factorRationales: {
              scopeImpact: "Core access model",
              timeCostImpact: "SAML integration build",
              dependencyImpact: "Required before tenant onboarding",
              urgency: "Launch gate",
            },
            evidence: [
              {
                sourceType: "document",
                sourceLabel: "Product Spec",
                excerpt:
                  "Users must sign in with organization SSO (SAML 2.0) and export audit logs in CSV and JSON.",
                locationHint: "Line 1",
                confidenceNote: "Explicit protocol and format specification",
              },
            ],
            ambiguityNotes: null,
          },
        ],
        unclearRequirements: [
          {
            tempKey: "req-retention",
            title: "Audit log retention and export schedule",
            description: "Admins configure exports and audit log retention lifecycle.",
            category: "constraint",
            classification: "unclear",
            importanceFactors: {
              scopeImpact: 6,
              timeCostImpact: 4,
              dependencyImpact: 5,
              urgency: 5,
            },
            factorRationales: {
              scopeImpact: "Compliance lifecycle",
              timeCostImpact: "Scheduler job",
              dependencyImpact: "Feeds export jobs",
              urgency: "Post-auth priority",
            },
            evidence: [
              {
                sourceType: "email",
                sourceLabel: "Follow-up Email",
                excerpt:
                  "Admins manage project permissions, but export schedules and file retention durations are still undecided.",
                locationHint: "Email body",
                confidenceNote: "Client flagged undecided retention duration",
              },
            ],
            ambiguityNotes: "Export schedules and file retention durations",
          },
        ],
        missingDecisions: [],
        clarificationQuestions: [],
        analysisSummary:
          "1 confirmed SSO requirement and 1 unclear retention/export schedule requirement extracted.",
      });
    }

    await options?.onCall?.("C", req.userPrompt);
    return req.schema.parse({
      unresolvedImplementationDetails: [],
      missingDecisions: [
        {
          tempKey: "gap-retention",
          title: "Undecided audit file retention period",
          description: "Client has not specified retention duration or export schedule.",
          impactSummary: "Blocks retention policy enforcement and archival storage quotas.",
          severity: "high",
          relatedRequirementTempKeys: ["req-retention"],
          suggestedQuestion:
            "How many days must audit logs and generated exports be retained?",
        },
      ],
      clarificationQuestions: [
        {
          tempKey: "clar-retention",
          question:
            "What retention window (in days) and export schedule should apply to tenant audit logs?",
          context: "Needed to finalize scheduled export jobs and retention policies.",
          recipientRole: "Security / Compliance Lead",
          targetMissingDecisionTempKey: "gap-retention",
          targetRequirementTempKey: "req-retention",
        },
      ],
      analysisSummary:
        "1 confirmed SSO requirement and 1 unclear export/retention requirement with 1 missing retention decision.",
    });
  };
}

describe("P4.4 + P4.5 Analysis Orchestration, Lease Heartbeat, Atomic Persistence & Replay Hydration", () => {
  let store: OrchestrationMockStore;
  let runService: SupabaseAnalysisRunService;

  beforeEach(() => {
    store = createInitialStore();
    runService = new SupabaseAnalysisRunService();
    mockRequireAuthenticatedUser.mockReset();
  });

  it("executes claim -> snapshot hydration -> real analyzeRequirements -> atomic persistence -> replay hydration with zero Gemini re-runs", async () => {
    const supabase = createFullAnalysisSupabaseMock(USER_A, store);
    const seenPrompts: string[] = [];
    const mockGen = createFakeMultiStageGeminiGenerator({
      onCall: (_stage, userPrompt) => {
        seenPrompts.push(userPrompt);
      },
    });

    const orchestrator = new SupabaseAnalysisOrchestrationService({
      analysisRunService: runService,
      extractionService: {
        async analyze(input: AnalyzeRequirementsInput, deps) {
          return analyzeRequirements(input, {
            ...deps,
            generateStructured:
              mockGen as unknown as typeof import("@/lib/gemini/structured-output").generateStructuredOutput,
            model: "gemini-2.5-flash",
          });
        },
        async extract() {
          throw new Error("Unused single-source fallback");
        },
      },
    });

    const freshRes = await orchestrator.executeAnalysis(
      { userId: USER_A, supabase, requestId: "req-e2e-fresh" },
      {
        idempotencyKey: "orch-fresh-001",
        nowMs: () => store.nowMs,
        payload: {
          projectId: PROJ_A,
          reanalysisMode: "append",
          sources: [
            {
              sourceTempKey: "src-1",
              sourceType: "document",
              sourceLabel: "Product Spec",
              sourceText: `  ${SRC1_TEXT}  `,
            },
            {
              sourceTempKey: "src-2",
              sourceType: "email",
              sourceLabel: "Follow-up Email",
              sourceText: `\r\n${SRC2_TEXT}\t`,
            },
          ],
        },
      },
    );

    expect(freshRes.status).toBe(200);
    expect(freshRes.replayed).toBe(false);
    expect(freshRes.data.outcome).toBe("completed");
    if (freshRes.data.outcome !== "completed") {
      throw new Error("Expected completed response");
    }

    // Verify projectSummary reached Stage B & Stage C AI prompts!
    expect(seenPrompts.some((p) => p.includes("Northstar Labs") || p.includes("Multi-tenant enterprise governance"))).toBe(true);

    // Verify both multi-source requirements, provenance, factorRationales, ambiguityNotes & deterministic scores persisted
    expect(freshRes.data.requirements).toHaveLength(2);
    const [req1, req2] = freshRes.data.requirements;
    expect(req1?.code).toBe("REQ-001");
    expect(req1?.approvalStatus).toBe("pending");
    expect(req1?.approvedBy).toBeNull();
    expect(req1?.approvedAt).toBeNull();
    expect(req1?.importance.weightedScore).toBe(7.4); // 8*0.4 + 6*0.25 + 8*0.25 + 7*0.1 = 7.4
    expect(req1?.importance.factorRationales).toMatchObject({
      scopeImpact: "Core access model",
    });
    expect(req1?.evidence[0]?.sourceTempKey).toBe("src-1");
    expect(req1?.evidence[0]?.sourceType).toBe("document");
    expect(req1?.evidence[0]?.analysisRunSourceId).toBe(
      store.analysisRunSources[0]?.id,
    );

    expect(req2?.code).toBe("REQ-002");
    expect(req2?.approvalStatus).toBe("pending");
    expect(req2?.ambiguityNotes).toBe("Export schedules and file retention durations");
    expect(req2?.evidence[0]?.sourceTempKey).toBe("src-2");
    expect(req2?.evidence[0]?.sourceType).toBe("email");
    expect(req2?.evidence[0]?.analysisRunSourceId).toBe(
      store.analysisRunSources[1]?.id,
    );
    expect(req2?.clarificationIds).toEqual([
      freshRes.data.clarificationQuestions[0]?.id,
    ]);

    // Missing decisions + clarification questions linked without fabricated clarification evidence
    expect(freshRes.data.missingInformation).toHaveLength(1);
    expect(freshRes.data.missingInformation[0]?.clarificationQuestionId).toBe(
      freshRes.data.clarificationQuestions[0]?.id,
    );
    expect(freshRes.data.clarificationQuestions[0]?.status).toBe("draft");
    expect(
      store.requirementEvidence.every(
        (ev) => ev.clarification_response_id === null,
      ),
    ).toBe(true);

    // Model & prompt version metadata survive persistence & hydration
    expect(freshRes.data.modelMetadata.model).toBe("gemini-2.5-flash");
    expect(freshRes.data.modelMetadata.promptVersions).toMatchObject({
      extraction: "extract-requirements-v5",
      classification: "classify-requirements-v8",
      missingInfo: "analyze-missing-info-v7",
    });
    expect(store.projects[0]?.status).toBe("in_review");
    expect(store.directMutations).toHaveLength(0);

    // Completed idempotent replay reconstructs saved result WITHOUT calling Gemini again!
    const callCountBeforeReplay = seenPrompts.length;
    const replayRes = await orchestrator.executeAnalysis(
      { userId: USER_A, supabase, requestId: "req-e2e-replay" },
      {
        idempotencyKey: "orch-fresh-001",
        nowMs: () => store.nowMs,
        payload: {
          projectId: PROJ_A,
          reanalysisMode: "append",
          sources: [
            {
              sourceTempKey: "src-1",
              sourceType: "document",
              sourceLabel: "Product Spec",
              sourceText: SRC1_TEXT,
            },
            {
              sourceTempKey: "src-2",
              sourceType: "email",
              sourceLabel: "Follow-up Email",
              sourceText: SRC2_TEXT,
            },
          ],
        },
      },
    );

    expect(seenPrompts.length).toBe(callCountBeforeReplay);
    expect(replayRes.replayed).toBe(true);
    expect(replayRes.data.outcome).toBe("completed");
    if (replayRes.data.outcome !== "completed") {
      throw new Error("Expected completed replay");
    }
    expect(replayRes.data.requirements).toEqual(freshRes.data.requirements);
    expect(replayRes.data.missingInformation).toEqual(
      freshRes.data.missingInformation,
    );
    expect(replayRes.data.clarificationQuestions).toEqual(
      freshRes.data.clarificationQuestions,
    );
    expect(replayRes.data.persisted).toEqual(freshRes.data.persisted);
    expect(replayRes.data.modelMetadata).toEqual(freshRes.data.modelMetadata);
    expect(replayRes.data.resultSummary.replayed).toBe(true);
    expect(JSON.stringify(replayRes.data)).not.toContain("claimToken");
    expect(JSON.stringify(replayRes.data)).not.toContain(SRC2_TEXT);
  });

  it("loads source_text strictly from claimed analysis_run_sources snapshot and fails closed if snapshot provenance mismatches", async () => {
    const supabase = createFullAnalysisSupabaseMock(USER_A, store);
    let receivedSources: Array<{ sourceLabel: string; sourceText: string }> = [];

    const orchestrator = new SupabaseAnalysisOrchestrationService({
      analysisRunService: runService,
      extractionService: {
        async analyze(input, deps) {
          if ("sources" in input) {
            receivedSources = input.sources.map((s) => ({
              sourceLabel: s.sourceLabel,
              sourceText: s.sourceText,
            }));
          }
          return analyzeRequirements(input, {
            ...deps,
            generateStructured:
              createFakeMultiStageGeminiGenerator() as unknown as typeof import("@/lib/gemini/structured-output").generateStructuredOutput,
            model: "gemini-2.5-flash",
          });
        },
        async extract() {
          throw new Error("Unused");
        },
      },
    });

    // Mutate stored snapshot text right after claim_analysis_run is invoked before loadClaimedRunSourceSnapshots runs!
    const rpcHolder = supabase as unknown as {
      rpc: (
        fn: string,
        args?: Record<string, unknown>,
      ) => Promise<{ data: unknown; error: unknown }>;
    };
    const origRpc = rpcHolder.rpc.bind(supabase);
    vi.spyOn(rpcHolder, "rpc").mockImplementation(async (fn, args) => {
      const res = await origRpc(fn, args);
      if (fn === "claim_analysis_run" && res.data && !res.error) {
        // Tamper snapshot row character_count mismatch -> must fail closed!
        store.analysisRunSources[0]!.character_count += 5;
      }
      return res;
    });

    await expect(
      orchestrator.executeAnalysis(
        { userId: USER_A, supabase },
        {
          idempotencyKey: "tampered-snapshot-key",
          nowMs: () => store.nowMs,
          payload: {
            projectId: PROJ_A,
            reanalysisMode: "append",
            sources: [
              {
                sourceTempKey: "src-1",
                sourceType: "document",
                sourceLabel: "Product Spec",
                sourceText: SRC1_TEXT,
              },
            ],
          },
        },
      ),
    ).rejects.toThrowError(DomainInvariantError);

    // Must not call Gemini and must mark failed via fail_analysis_run
    expect(receivedSources).toHaveLength(0);
    expect(store.analysisRuns[0]?.status).toBe("failed");
    expect(store.projects[0]?.status).toBe("draft");
  });

  it("preserves supersede_pending atomically across approved/rejected/pending requirements and reconstructs superseded IDs on replay", async () => {
    const supabase = createFullAnalysisSupabaseMock(USER_A, store);
    const nowIso = new Date(store.nowMs).toISOString();

    // Pre-seed prior run requirements with pending, approved, and rejected states
    store.analysisRuns.push({
      id: "aaaa0000-0000-4000-8000-000000000001",
      project_id: PROJ_A,
      owner_id: USER_A,
      idempotency_key: "prior-completed-run",
      request_hash: "prior-hash",
      reanalysis_mode: "append",
      status: "completed",
      project_summary_used: null,
      prompt_versions: {},
      model_name: "gemini-2.5-flash",
      claim_token: null,
      attempt_number: 1,
      lease_expires_at: null,
      analysis_summary: "Prior run",
      result_summary: {
        runId: "aaaa0000-0000-4000-8000-000000000001",
        projectId: PROJ_A,
        reanalysisMode: "append",
        status: "completed",
        confirmedCount: 3,
        unclearCount: 0,
        missingInfoCount: 0,
        clarificationQuestionCount: 0,
        supersededCount: 0,
        duplicateCandidateCount: 0,
      },
      error_code: null,
      error_message: null,
      started_at: nowIso,
      completed_at: nowIso,
      created_at: nowIso,
      updated_at: nowIso,
    });
    const makeSeedReq = (
      id: string,
      code: string,
      approval: RequirementRow["approval_status"],
    ): RequirementRow => ({
      id,
      project_id: PROJ_A,
      owner_id: USER_A,
      code,
      title: `Seeded ${code}`,
      description: `Seeded requirement ${code}`,
      category: "functional",
      classification: "confirmed",
      approval_status: approval,
      scope_impact: 5,
      time_cost_impact: 5,
      dependency_impact: 5,
      urgency: 5,
      weighted_importance_score: 5,
      priority_band: "medium",
      importance_rationale: null,
      factor_rationales: null,
      reviewer_notes: null,
      approved_by: approval === "approved" ? USER_A : null,
      approved_at: approval === "approved" ? nowIso : null,
      analysis_run_id: "aaaa0000-0000-4000-8000-000000000001",
      ambiguity_notes: null,
      superseded_by_run_id: null,
      superseded_at: null,
      conflicts_with_requirement_id: null,
      conflict_kind: null,
      conflict_note: null,
      created_at: nowIso,
      updated_at: nowIso,
    });

    const pendingId = "eeee0000-0000-4000-8000-000000000001";
    const approvedId = "eeee0000-0000-4000-8000-000000000002";
    const rejectedId = "eeee0000-0000-4000-8000-000000000003";
    store.requirements.push(
      makeSeedReq(pendingId, "REQ-001", "pending"),
      makeSeedReq(approvedId, "REQ-002", "approved"),
      makeSeedReq(rejectedId, "REQ-003", "rejected"),
    );

    const mockGen = createFakeMultiStageGeminiGenerator();
    const orchestrator = new SupabaseAnalysisOrchestrationService({
      analysisRunService: runService,
      extractionService: {
        analyze: (input, deps) =>
          analyzeRequirements(input, {
            ...deps,
            generateStructured:
              mockGen as unknown as typeof import("@/lib/gemini/structured-output").generateStructuredOutput,
            model: "gemini-2.5-flash",
          }),
        extract: () => Promise.reject(new Error("unused")),
      },
    });

    const supersedeRes = await orchestrator.executeAnalysis(
      { userId: USER_A, supabase },
      {
        idempotencyKey: "supersede-run-002",
        nowMs: () => store.nowMs,
        payload: {
          projectId: PROJ_A,
          reanalysisMode: "supersede_pending",
          sources: [
            {
              sourceTempKey: "src-1",
              sourceType: "document",
              sourceLabel: "Product Spec",
              sourceText: SRC1_TEXT,
            },
            {
              sourceTempKey: "src-2",
              sourceType: "email",
              sourceLabel: "Follow-up Email",
              sourceText: SRC2_TEXT,
            },
          ],
        },
      },
    );

    expect(supersedeRes.data.outcome).toBe("completed");
    if (supersedeRes.data.outcome !== "completed") throw new Error("Expected completed");
    expect(supersedeRes.data.persisted.supersededRequirementIds).toEqual([pendingId]);
    expect(supersedeRes.data.resultSummary.supersededCount).toBe(1);
    expect(
      store.requirements.find((r) => r.id === pendingId)?.approval_status,
    ).toBe("superseded");
    expect(
      store.requirements.find((r) => r.id === approvedId)?.approval_status,
    ).toBe("approved");
    expect(
      store.requirements.find((r) => r.id === rejectedId)?.approval_status,
    ).toBe("rejected");
    expect(supersedeRes.data.requirements.map((r) => r.code)).toEqual([
      "REQ-004",
      "REQ-005",
    ]);

    // Replay reconstructs the exact supersededRequirementIds from DB without re-running AI
    const replay = await orchestrator.executeAnalysis(
      { userId: USER_A, supabase },
      {
        idempotencyKey: "supersede-run-002",
        nowMs: () => store.nowMs,
        payload: {
          projectId: PROJ_A,
          reanalysisMode: "supersede_pending",
          sources: [
            {
              sourceTempKey: "src-1",
              sourceType: "document",
              sourceLabel: "Product Spec",
              sourceText: SRC1_TEXT,
            },
            {
              sourceTempKey: "src-2",
              sourceType: "email",
              sourceLabel: "Follow-up Email",
              sourceText: SRC2_TEXT,
            },
          ],
        },
      },
    );
    expect(replay.data.outcome).toBe("completed");
    if (replay.data.outcome !== "completed") throw new Error("Expected completed");
    expect(replay.data.persisted.supersededRequirementIds).toEqual([pendingId]);
  });

  it("rejects fabricated missing-decision evidence and invalid refs, and rolls back zero partial rows on persistence failure", async () => {
    const supabase = createFullAnalysisSupabaseMock(USER_A, store);

    // 1. Pre-persistence validator rejects fabricated evidence on missing decisions
    expect(() =>
      buildCompleteAnalysisRunPersistencePayload({
        handle: {
          runId: "aaaa1111-1111-4111-8111-000000000001",
          projectId: PROJ_A,
          attemptNumber: 1,
          claimToken: "cccc1111-1111-4111-8111-000000000001",
          leaseExpiresAt: new Date(store.nowMs + 120_000).toISOString(),
          startedAtMs: store.nowMs,
          hardExecutionLimitMs: 270_000,
        },
        snapshots: [
          {
            id: "dddd3333-3333-4333-8333-000000000001",
            analysisRunId: "aaaa1111-1111-4111-8111-000000000001",
            projectSourceId: "bbbb2222-2222-4222-8222-000000000001",
            projectId: PROJ_A,
            owner_id: USER_A,
            ownerId: USER_A,
            sourceTempKey: "src-1",
            sourceLabel: "Product Spec",
            sourceType: "document",
            sourceText: SRC1_TEXT,
            characterCount: SRC1_TEXT.length,
            orderIndex: 0,
            createdAt: new Date(store.nowMs).toISOString(),
          } as never,
        ],
        aiResult: {
          projectId: PROJ_A,
          analysisSummary: "Summary",
          structuredOutput: {
            analysisSummary: "Summary",
            confirmedRequirements: [],
            unclearRequirements: [],
            missingDecisions: [
              {
                tempKey: "gap-1",
                title: "Retention",
                description: "Unspecified",
                impactSummary: "Blocks archival",
                severity: "high",
                relatedRequirementTempKeys: [],
                suggestedQuestion: "How long?",
                evidence: [{ sourceType: "document", sourceLabel: "Product Spec", excerpt: "SAML 2.0", locationHint: null, confidenceNote: null }],
              } as never,
            ],
            clarificationQuestions: [],
          },
          requirements: [],
          missingDecisions: [
            {
              tempKey: "gap-1",
              title: "Retention",
              description: "Unspecified",
              impactSummary: "Blocks archival",
              severity: "high",
              relatedRequirementTempKeys: [],
              suggestedQuestion: "How long?",
            },
          ],
          clarificationQuestions: [],
          modelMetadata: {
            model: "gemini-2.5-flash",
            promptVersions: {
              extraction: "extract-requirements-v5",
              classification: "classify-requirements-v8",
              missingInfo: "analyze-missing-info-v7",
            },
          },
        },
      }),
    ).toThrowError(GeminiGroundingError);

    // 2. Atomic RPC failure rolls back completely without leaving partial rows or marking run completed
    const orchestrator = new SupabaseAnalysisOrchestrationService({
      analysisRunService: runService,
      extractionService: {
        analyze: (input, deps) =>
          analyzeRequirements(input, {
            ...deps,
            generateStructured:
              createFakeMultiStageGeminiGenerator() as unknown as typeof import("@/lib/gemini/structured-output").generateStructuredOutput,
            model: "gemini-2.5-flash",
          }),
        extract: () => Promise.reject(new Error("unused")),
      },
    });

    // Inject invalid targetRequirementTempKey right as completeRun calls RPC to prove full rollback
    const origComplete = runService.completeRun.bind(runService);
    vi.spyOn(runService, "completeRun").mockImplementationOnce(async (ctx, inp) => {
      return origComplete(ctx, {
        ...inp,
        clarificationQuestions: [
          {
            tempKey: "clar-bad",
            question: "Unresolved ref?",
            context: "",
            recipientRole: "PM",
            targetMissingDecisionTempKey: null,
            targetRequirementTempKey: "req-nonexistent",
          },
        ],
      });
    });

    await expect(
      orchestrator.executeAnalysis(
        { userId: USER_A, supabase },
        {
          idempotencyKey: "atomic-rollback-001",
          nowMs: () => store.nowMs,
          payload: {
            projectId: PROJ_A,
            reanalysisMode: "append",
            sources: [
              {
                sourceTempKey: "src-1",
                sourceType: "document",
                sourceLabel: "Product Spec",
                sourceText: SRC1_TEXT,
              },
              {
                sourceTempKey: "src-2",
                sourceType: "email",
                sourceLabel: "Follow-up Email",
                sourceText: SRC2_TEXT,
              },
            ],
          },
        },
      ),
    ).rejects.toThrow();

    expect(store.requirements).toHaveLength(0);
    expect(store.requirementEvidence).toHaveLength(0);
    expect(store.missingInformation).toHaveLength(0);
    expect(store.clarificationQuestions).toHaveLength(0);
    expect(store.analysisRuns[0]?.status).toBe("failed");
    expect(store.projects[0]?.status).toBe("draft");
  });

  it("runs serialized non-overlapping lease heartbeat during delayed AI execution and stops cleanly afterwards", async () => {
    const supabase = createFullAnalysisSupabaseMock(USER_A, store);
    store.renewDelayMs = 25;

    const mockGen = createFakeMultiStageGeminiGenerator();
    const orchestrator = new SupabaseAnalysisOrchestrationService({
      analysisRunService: runService,
      extractionService: {
        async analyze(input, deps) {
          // Simulate slow AI run while virtual time advances past renewThreshold
          await new Promise((r) => setTimeout(r, 15));
          store.nowMs += 40_000; // 60s lease - 40s elapsed = 20s <= 30s threshold!
          await new Promise((r) => setTimeout(r, 70));
          return analyzeRequirements(input, {
            ...deps,
            generateStructured:
              mockGen as unknown as typeof import("@/lib/gemini/structured-output").generateStructuredOutput,
            model: "gemini-2.5-flash",
          });
        },
        extract: () => Promise.reject(new Error("unused")),
      },
    });

    const result = await orchestrator.executeAnalysis(
      { userId: USER_A, supabase },
      {
        idempotencyKey: "heartbeat-non-overlap-001",
        leaseSeconds: 60,
        renewThresholdMs: 30_000,
        extendSeconds: 90,
        heartbeatIntervalMs: 8,
        nowMs: () => store.nowMs,
        payload: {
          projectId: PROJ_A,
          reanalysisMode: "append",
          sources: [
            {
              sourceTempKey: "src-1",
              sourceType: "document",
              sourceLabel: "Product Spec",
              sourceText: SRC1_TEXT,
            },
            {
              sourceTempKey: "src-2",
              sourceType: "email",
              sourceLabel: "Follow-up Email",
              sourceText: SRC2_TEXT,
            },
          ],
        },
      },
    );

    expect(result.data.outcome).toBe("completed");
    const renewCountAtFinish = store.rpcCalls.filter(
      (c) => c.fn === "renew_analysis_run_lease",
    ).length;
    expect(renewCountAtFinish).toBeGreaterThanOrEqual(1);
    expect(store.maxConcurrentRenewals).toBe(1);

    // Wait past multiple heartbeat intervals after finish -> verify timer stopped completely
    await new Promise((r) => setTimeout(r, 40));
    expect(
      store.rpcCalls.filter((c) => c.fn === "renew_analysis_run_lease").length,
    ).toBe(renewCountAtFinish);
  });

  it("handles simulated renewal failures, transient blip recovery, hard timeout, and stale worker fencing", async () => {
    const supabase = createFullAnalysisSupabaseMock(USER_A, store);

    // 1. Transient single renewal failure recovers cleanly on next tick
    const claimTransient = await runService.claimRun(
      { userId: USER_A, supabase },
      {
        idempotencyKey: "transient-renew-001",
        leaseSeconds: 60,
        renewThresholdMs: 50_000,
        nowMs: store.nowMs,
        payload: {
          projectId: PROJ_A,
          reanalysisMode: "append",
          sourceType: "document",
          sourceLabel: "Product Spec",
          sourceText: SRC1_TEXT,
        },
      },
    );
    if (claimTransient.outcome !== "claimed") throw new Error("Expected claim");

    store.forcedRpcError = {
      fn: "renew_analysis_run_lease",
      remainingCount: 1,
      error: { code: "08006", message: "transient connection reset" },
    };

    const hb = startSerializedLeaseHeartbeat(
      { userId: USER_A, supabase },
      runService,
      claimTransient.run,
      {
        heartbeatIntervalMs: 10,
        maxConsecutiveTransientFailures: 2,
        nowMs: () => store.nowMs,
      },
    );
    store.nowMs += 20_000;
    await expect(hb.triggerCheck()).resolves.toBeDefined(); // 1st failure tolerated
    const recovered = await hb.triggerCheck(); // 2nd tick succeeds!
    expect(Date.parse(recovered.leaseExpiresAt)).toBeGreaterThan(
      Date.parse(claimTransient.run.leaseExpiresAt),
    );
    await hb.stop();

    // Mark transient test run completed so later tests can proceed
    await runService.failRun(
      { userId: USER_A, supabase },
      {
        runId: claimTransient.run.runId,
        claimToken: claimTransient.run.claimToken,
        attemptNumber: claimTransient.run.attemptNumber,
        errorCode: "INTERNAL_ERROR",
        errorMessage: "Cleanup",
      },
    );

    // 2. Persistent renewal failure aborts AI execution cleanly and marks failed
    store.forcedRpcError = {
      fn: "renew_analysis_run_lease",
      error: { code: "08006", message: "db down" },
    };

    const orchestrator = new SupabaseAnalysisOrchestrationService({
      analysisRunService: runService,
      extractionService: {
        analyze: async (_input, deps) => {
          // Hang until heartbeat aborts via AbortSignal!
          await new Promise((_res, rej) => {
            deps?.signal?.addEventListener("abort", () =>
              rej(deps.signal?.reason ?? new Error("Aborted")),
            );
          });
          throw new Error("Unreachable");
        },
        extract: () => Promise.reject(new Error("unused")),
      },
    });

    await expect(
      orchestrator.executeAnalysis(
        { userId: USER_A, supabase },
        {
          idempotencyKey: "persistent-renew-fail-001",
          leaseSeconds: 40,
          renewThresholdMs: 45_000,
          heartbeatIntervalMs: 10,
          maxConsecutiveRenewalFailures: 2,
          nowMs: () => store.nowMs,
          payload: {
            projectId: PROJ_A,
            reanalysisMode: "append",
            sourceType: "document",
            sourceLabel: "Product Spec",
            sourceText: SRC1_TEXT,
          },
        },
      ),
    ).rejects.toThrowError(ServiceUnavailableAppError);

    expect(
      store.rpcCalls.some((c) => c.fn === "complete_analysis_run_persistence"),
    ).toBe(false);
    expect(
      store.analysisRuns.find(
        (r) => r.idempotency_key === "persistent-renew-fail-001",
      )?.status,
    ).toBe("failed");
    store.forcedRpcError = null;

    // 3. Stale Worker 1 waking up after lease expiry & Worker 2 reclaim cannot complete or fail Worker 2!
    let finishWorker1Ai!: () => void;
    const worker1Gate = new Promise<void>((res) => {
      finishWorker1Ai = res;
    });

    const staleOrchestrator = new SupabaseAnalysisOrchestrationService({
      analysisRunService: runService,
      extractionService: {
        async analyze(input, deps) {
          if (input.projectId === PROJ_A && store.analysisRuns.find((r) => r.idempotency_key === "race-fence-001")?.attempt_number === 1) {
            await worker1Gate;
          }
          return analyzeRequirements(input, {
            ...deps,
            generateStructured:
              createFakeMultiStageGeminiGenerator() as unknown as typeof import("@/lib/gemini/structured-output").generateStructuredOutput,
            model: "gemini-2.5-flash",
          });
        },
        extract: () => Promise.reject(new Error("unused")),
      },
    });

    const worker1Promise = staleOrchestrator.executeAnalysis(
      { userId: USER_A, supabase },
      {
        idempotencyKey: "race-fence-001",
        leaseSeconds: 60,
        renewThresholdMs: 10_000,
        heartbeatIntervalMs: 5_000,
        nowMs: () => store.nowMs,
        payload: {
          projectId: PROJ_A,
          reanalysisMode: "append",
          sources: [
            {
              sourceTempKey: "src-1",
              sourceType: "document",
              sourceLabel: "Product Spec",
              sourceText: SRC1_TEXT,
            },
            {
              sourceTempKey: "src-2",
              sourceType: "email",
              sourceLabel: "Follow-up Email",
              sourceText: SRC2_TEXT,
            },
          ],
        },
      },
    );

    await vi.waitFor(() => {
      expect(
        store.analysisRuns.find((r) => r.idempotency_key === "race-fence-001"),
      ).toBeDefined();
    });

    // Advance past lease expiry & launch Worker 2 reclaim!
    store.nowMs += 65_000;
    const worker2Res = await staleOrchestrator.executeAnalysis(
      { userId: USER_A, supabase },
      {
        idempotencyKey: "race-fence-001",
        leaseSeconds: 120,
        heartbeatIntervalMs: 5_000,
        nowMs: () => store.nowMs,
        payload: {
          projectId: PROJ_A,
          reanalysisMode: "append",
          sources: [
            {
              sourceTempKey: "src-1",
              sourceType: "document",
              sourceLabel: "Product Spec",
              sourceText: SRC1_TEXT,
            },
            {
              sourceTempKey: "src-2",
              sourceType: "email",
              sourceLabel: "Follow-up Email",
              sourceText: SRC2_TEXT,
            },
          ],
        },
      },
    );

    expect(worker2Res.data.outcome).toBe("completed");
    expect(worker2Res.data.run.attemptNumber).toBe(2);

    // Now unblock stale Worker 1 -> MUST fail fenced and leave Worker 2's completed run intact!
    finishWorker1Ai();
    await expect(worker1Promise).rejects.toThrowError(ConflictAppError);

    const raceRun = store.analysisRuns.find(
      (r) => r.idempotency_key === "race-fence-001",
    );
    expect(raceRun?.status).toBe("completed");
    expect(raceRun?.attempt_number).toBe(2);
  });

  it("handles Gemini timeout/upstream failure, hard limit 504, process crash recovery, and prevents secret/sourceText/service_role leakage", async () => {
    const supabase = createFullAnalysisSupabaseMock(USER_A, store);
    mockRequireAuthenticatedUser.mockResolvedValue({
      ok: true,
      user: { id: USER_A },
      supabase,
    });

    // 1. Gemini timeout via HTTP route returns 504, marks failed, and scrubs sourceText/secrets
    const analyzeSpy = vi
      .spyOn(requirementExtractionService, "analyze")
      .mockRejectedValueOnce(new GeminiTimeoutError(30_000))
      .mockRejectedValueOnce(
        new GeminiUpstreamError(
          `Upstream 502 key=AIzaSuperSecret123456 "sourceText":"${SRC1_TEXT}"`,
        ),
      );

    const consoleSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      const timeoutRes = await postAnalysisRoute(
        new Request("http://localhost/api/analysis", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "Idempotency-Key": "timeout-route-001",
          },
          body: JSON.stringify({
            projectId: PROJ_A,
            sourceType: "document",
            sourceLabel: "Product Spec",
            sourceText: SRC1_TEXT,
          }),
        }),
      );
      expect(timeoutRes.status).toBe(504);
      const timeoutBody = (await timeoutRes.json()) as {
        error: { code: string; message: string };
      };
      expect(timeoutBody.error.code).toBe("GATEWAY_TIMEOUT");
      expect(store.analysisRuns[0]?.status).toBe("failed");

      const upstreamRes = await postAnalysisRoute(
        new Request("http://localhost/api/analysis", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "Idempotency-Key": "upstream-route-001",
          },
          body: JSON.stringify({
            projectId: PROJ_A,
            sourceType: "document",
            sourceLabel: "Product Spec",
            sourceText: SRC1_TEXT,
          }),
        }),
      );
      expect(upstreamRes.status).toBe(502);
      const upstreamBody = (await upstreamRes.json()) as {
        error: { code: string; message: string };
      };
      expect(upstreamBody.error.code).toBe("UPSTREAM_ERROR");
      expect(JSON.stringify(upstreamBody)).not.toContain("AIzaSuperSecret123456");
      expect(JSON.stringify(upstreamBody)).not.toContain(SRC1_TEXT);

      const serializedLogs = JSON.stringify(consoleSpy.mock.calls);
      expect(serializedLogs).not.toContain("AIzaSuperSecret123456");
      expect(serializedLogs).not.toContain(SRC1_TEXT);

      // Verify hard execution limit enforces 504 GATEWAY_TIMEOUT
      const hardLimitOrchestrator = new SupabaseAnalysisOrchestrationService({
        analysisRunService: runService,
        extractionService: {
          analyze: async () => {
            store.nowMs += 275_000;
            return {
              projectId: PROJ_A,
              analysisSummary: "Too late",
              structuredOutput: {
                analysisSummary: "Too late",
                confirmedRequirements: [],
                unclearRequirements: [],
                missingDecisions: [],
                clarificationQuestions: [],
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
            };
          },
          extract: () => Promise.reject(new Error("unused")),
        },
      });

      await expect(
        hardLimitOrchestrator.executeAnalysis(
          { userId: USER_A, supabase },
          {
            idempotencyKey: "hard-limit-001",
            leaseSeconds: 600,
            hardExecutionLimitMs: 270_000,
            nowMs: () => store.nowMs,
            payload: {
              projectId: PROJ_A,
              reanalysisMode: "append",
              sourceType: "document",
              sourceLabel: "Product Spec",
              sourceText: SRC1_TEXT,
            },
          },
        ),
      ).rejects.toMatchObject({ code: "GATEWAY_TIMEOUT", status: 504 });

      // Stage classification & missing-info services work without 501 stubs
      const clsSvc = new GeminiClassificationService();
      const gapSvc = new GeminiMissingInfoService();
      const stageBItems = await clsSvc.classifyAndScoreFactors(
        "BriefReady",
        [],
        {
          generateStructured: (() =>
            Promise.resolve({
              analysisSummary: "Clean Stage B",
              confirmedRequirements: [],
              unclearRequirements: [],
              unresolvedImplementationDetails: [],
              missingDecisions: [],
              clarificationQuestions: [],
            })) as never,
        },
      );
      expect(stageBItems).toEqual([]);
      const stageCGaps = await gapSvc.analyzeGaps("BriefReady", SRC1_TEXT, [], {
        generateStructured: (() =>
          Promise.resolve({
            unresolvedImplementationDetails: [],
            missingDecisions: [],
            clarificationQuestions: [],
            analysisSummary: "Clean Stage C",
          })) as never,
      });
      expect(stageCGaps).toEqual([]);

      // Verify zero service_role references across new service files
      for (const file of [
        "src/services/analysis-orchestration.service.ts",
        "src/services/analysis-persistence.ts",
        "src/services/ai/extraction.service.ts",
        "src/services/ai/classification.service.ts",
        "src/services/ai/missing-info.service.ts",
      ]) {
        const content = fs.readFileSync(path.resolve(process.cwd(), file), "utf8");
        expect(content).not.toContain("createSupabaseAdminClient");
        expect(content).not.toContain("SUPABASE_SERVICE_ROLE_KEY");
      }
    } finally {
      analyzeSpy.mockRestore();
      consoleSpy.mockRestore();
    }
    // 2. Crash before persistence & conflicting requirements remain separate pending records
    const crashStore = createInitialStore();
    const crashSupabase = createFullAnalysisSupabaseMock(USER_A, crashStore);
    const crashClaim = await runService.claimRun(
      { userId: USER_A, supabase: crashSupabase },
      {
        idempotencyKey: "crash-recover-001",
        leaseSeconds: 45,
        nowMs: crashStore.nowMs,
        payload: {
          projectId: PROJ_A,
          reanalysisMode: "append",
          sources: [
            {
              sourceTempKey: "src-1",
              sourceType: "document",
              sourceLabel: "Product Spec",
              sourceText: SRC1_TEXT,
            },
            {
              sourceTempKey: "src-2",
              sourceType: "email",
              sourceLabel: "Follow-up Email",
              sourceText: SRC2_TEXT,
            },
          ],
        },
      },
    );
    expect(crashClaim.outcome).toBe("claimed");
    // Simulate process killed before calling complete or fail -> 0 partial rows persisted!
    expect(crashStore.requirements).toHaveLength(0);
    expect(crashStore.analysisRuns[0]?.status).toBe("running");

    // Advance past 45s lease expiry -> second invocation reclaims cleanly at attemptNumber = 2 and persists separate pending records!
    crashStore.nowMs += 50_000;
    const conflictA =
      "Monthly exports must default to CSV for finance admins.";
    const conflictB =
      "Monthly exports must exclude CSV and use signed JSON webhooks only.";
    const conflictResult = {
      projectId: PROJ_A,
      analysisSummary:
        "Detected conflicting CSV vs JSON export statements; both preserved as separate pending requirements.",
      structuredOutput: {
        analysisSummary:
          "Detected conflicting CSV vs JSON export statements; both preserved as separate pending requirements.",
        confirmedRequirements: [
          {
            tempKey: "req-csv",
            title: "CSV export for finance",
            description: conflictA,
            category: "functional" as const,
            classification: "confirmed" as const,
            importanceFactors: {
              scopeImpact: 6,
              timeCostImpact: 4,
              dependencyImpact: 3,
              urgency: 5,
            },
            evidence: [
              {
                sourceType: "document" as const,
                sourceLabel: "Product Spec",
                excerpt: SRC1_TEXT,
                locationHint: null,
                confidenceNote: null,
              },
            ],
            ambiguityNotes: null,
          },
        ],
        unclearRequirements: [
          {
            tempKey: "req-json-conflict",
            title: "Signed JSON export excluding CSV",
            description: conflictB,
            category: "functional" as const,
            classification: "unclear" as const,
            importanceFactors: {
              scopeImpact: 6,
              timeCostImpact: 5,
              dependencyImpact: 4,
              urgency: 5,
            },
            evidence: [
              {
                sourceType: "email" as const,
                sourceLabel: "Follow-up Email",
                excerpt: SRC2_TEXT,
                locationHint: null,
                confidenceNote: null,
              },
            ],
            ambiguityNotes: "Conflicts with CSV default requirement in Product Spec.",
          },
        ],
        missingDecisions: [],
        clarificationQuestions: [],
      },
      requirements: [
        {
          tempKey: "req-csv",
          requirement: {
            projectId: PROJ_A,
            code: "REQ-001",
            title: "CSV export for finance",
            description: conflictA,
            category: "functional" as const,
            classification: "confirmed" as const,
            approvalStatus: "pending" as const,
            importance: {
              factors: { scopeImpact: 6, timeCostImpact: 4, dependencyImpact: 3, urgency: 5 },
              weightedScore: 4.65,
              priorityBand: "medium" as const,
              rationale: "Conflict check CSV",
            },
            evidence: [
              {
                id: "REQ-001-ev-1",
                sourceType: "document" as const,
                sourceLabel: "Product Spec",
                excerpt: SRC1_TEXT,
                locationHint: null,
                confidenceNote: null,
              },
            ],
            clarificationIds: [],
            reviewerNotes: null,
            approvedBy: null,
            approvedAt: null,
          },
        },
        {
          tempKey: "req-json-conflict",
          requirement: {
            projectId: PROJ_A,
            code: "REQ-002",
            title: "Signed JSON export excluding CSV",
            description: conflictB,
            category: "functional" as const,
            classification: "unclear" as const,
            approvalStatus: "pending" as const,
            importance: {
              factors: { scopeImpact: 6, timeCostImpact: 5, dependencyImpact: 4, urgency: 5 },
              weightedScore: 5.15,
              priorityBand: "medium" as const,
              rationale: "Conflict check JSON",
            },
            evidence: [
              {
                id: "REQ-002-ev-1",
                sourceType: "email" as const,
                sourceLabel: "Follow-up Email",
                excerpt: SRC2_TEXT,
                locationHint: null,
                confidenceNote: null,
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
    };

    const recoveryOrchestrator = new SupabaseAnalysisOrchestrationService({
      analysisRunService: runService,
      extractionService: {
        analyze: async () => conflictResult,
        extract: () => Promise.reject(new Error("unused")),
      },
    });
    const recoveredAttempt2 = await recoveryOrchestrator.executeAnalysis(
      { userId: USER_A, supabase: crashSupabase },
      {
        idempotencyKey: "crash-recover-001",
        nowMs: () => crashStore.nowMs,
        payload: {
          projectId: PROJ_A,
          reanalysisMode: "append",
          sources: [
            {
              sourceTempKey: "src-1",
              sourceType: "document",
              sourceLabel: "Product Spec",
              sourceText: SRC1_TEXT,
            },
            {
              sourceTempKey: "src-2",
              sourceType: "email",
              sourceLabel: "Follow-up Email",
              sourceText: SRC2_TEXT,
            },
          ],
        },
      },
    );
    expect(recoveredAttempt2.data.outcome).toBe("completed");
    if (recoveredAttempt2.data.outcome !== "completed") throw new Error("Expected completed");
    expect(recoveredAttempt2.data.run.attemptNumber).toBe(2);
    expect(recoveredAttempt2.data.requirements).toHaveLength(2);
    expect(recoveredAttempt2.data.requirements.every((r) => r.approvalStatus === "pending")).toBe(true);
  });

  it("handles already_running replays, invalid JSON/grounding HTTP mapping, invalid snapshot evidence refs, and completion-RPC interruption recovery", async () => {
    const supabase = createFullAnalysisSupabaseMock(USER_A, store);
    mockRequireAuthenticatedUser.mockResolvedValue({
      ok: true,
      user: { id: USER_A },
      supabase,
    });

    // 1. already_running via executeAnalysis never calls Gemini
    await runService.claimRun(
      { userId: USER_A, supabase },
      {
        idempotencyKey: "already-running-direct-001",
        leaseSeconds: 120,
        nowMs: store.nowMs,
        payload: {
          projectId: PROJ_A,
          reanalysisMode: "append",
          sourceType: "document",
          sourceLabel: "Product Spec",
          sourceText: SRC1_TEXT,
        },
      },
    );

    const analyzeMock = vi.fn();
    const orch = new SupabaseAnalysisOrchestrationService({
      analysisRunService: runService,
      extractionService: {
        analyze: analyzeMock,
        extract: () => Promise.reject(new Error("unused")),
      },
    });
    const runningReplay = await orch.executeAnalysis(
      { userId: USER_A, supabase },
      {
        idempotencyKey: "already-running-direct-001",
        nowMs: () => store.nowMs,
        payload: {
          projectId: PROJ_A,
          reanalysisMode: "append",
          sourceType: "document",
          sourceLabel: "Product Spec",
          sourceText: SRC1_TEXT,
        },
      },
    );
    expect(runningReplay.replayed).toBe(true);
    expect(runningReplay.data.outcome).toBe("already_running");
    expect(analyzeMock).not.toHaveBeenCalled();

    // 2. Invalid structured output & grounding errors map cleanly via route without persisting
    const analyzeSpy = vi
      .spyOn(requirementExtractionService, "analyze")
      .mockRejectedValueOnce(
        new GeminiInvalidOutputError(
          "SCHEMA_VALIDATION_FAILED",
          "Malformed schema from model.",
          {
            validationIssues: [
              { path: "confirmedRequirements", message: "Required", code: "invalid_type" },
            ],
          },
        ),
      )
      .mockRejectedValueOnce(
        new GeminiGroundingError([
          {
            code: "UNGROUNDED_EVIDENCE_EXCERPT",
            targetType: "requirement",
            tempKey: "req-1",
            sourceLabel: "Product Spec",
            message: "Fabricated quote not in source.",
          },
        ]),
      );

    const consoleSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      const invalidRes = await postAnalysisRoute(
        new Request("http://localhost/api/analysis", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "Idempotency-Key": "invalid-output-001",
          },
          body: JSON.stringify({
            projectId: PROJ_A,
            sourceType: "document",
            sourceLabel: "Product Spec",
            sourceText: SRC1_TEXT,
          }),
        }),
      );
      expect(invalidRes.status).toBe(502);
      const invalidBody = (await invalidRes.json()) as { error: { code: string } };
      expect(invalidBody.error.code).toBe("AI_INVALID_OUTPUT");

      const groundingRes = await postAnalysisRoute(
        new Request("http://localhost/api/analysis", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "Idempotency-Key": "grounding-fail-001",
          },
          body: JSON.stringify({
            projectId: PROJ_A,
            sourceType: "document",
            sourceLabel: "Product Spec",
            sourceText: SRC1_TEXT,
          }),
        }),
      );
      expect(groundingRes.status).toBe(502);
      const groundingBody = (await groundingRes.json()) as {
        error: { code: string; message: string };
      };
      expect(groundingBody.error.code).toBe("GROUNDING_ERROR");
      expect(store.requirements).toHaveLength(0);
    } finally {
      analyzeSpy.mockRestore();
      consoleSpy.mockRestore();
    }

    // 3. Process interruption during completion RPC leaves zero partial rows and recovers on Attempt 2
    store.forcedRpcError = {
      fn: "complete_analysis_run_persistence",
      remainingCount: 1,
      error: { code: "08006", message: "connection interrupted during commit" },
    };

    const interruptOrch = new SupabaseAnalysisOrchestrationService({
      analysisRunService: runService,
      extractionService: {
        analyze: (input, deps) =>
          analyzeRequirements(input, {
            ...deps,
            generateStructured:
              createFakeMultiStageGeminiGenerator() as unknown as typeof import("@/lib/gemini/structured-output").generateStructuredOutput,
            model: "gemini-2.5-flash",
          }),
        extract: () => Promise.reject(new Error("unused")),
      },
    });

    await expect(
      interruptOrch.executeAnalysis(
        { userId: USER_A, supabase },
        {
          idempotencyKey: "rpc-interrupt-001",
          nowMs: () => store.nowMs,
          payload: {
            projectId: PROJ_A,
            reanalysisMode: "append",
            sources: [
              {
                sourceTempKey: "src-1",
                sourceType: "document",
                sourceLabel: "Product Spec",
                sourceText: SRC1_TEXT,
              },
              {
                sourceTempKey: "src-2",
                sourceType: "email",
                sourceLabel: "Follow-up Email",
                sourceText: SRC2_TEXT,
              },
            ],
          },
        },
      ),
    ).rejects.toThrowError(ServiceUnavailableAppError);

    expect(store.requirements).toHaveLength(0);
    expect(
      store.analysisRuns.find((r) => r.idempotency_key === "rpc-interrupt-001")
        ?.status,
    ).toBe("failed");

    const retryOk = await interruptOrch.executeAnalysis(
      { userId: USER_A, supabase },
      {
        idempotencyKey: "rpc-interrupt-001",
        nowMs: () => store.nowMs,
        payload: {
          projectId: PROJ_A,
          reanalysisMode: "append",
          sources: [
            {
              sourceTempKey: "src-1",
              sourceType: "document",
              sourceLabel: "Product Spec",
              sourceText: SRC1_TEXT,
            },
            {
              sourceTempKey: "src-2",
              sourceType: "email",
              sourceLabel: "Follow-up Email",
              sourceText: SRC2_TEXT,
            },
          ],
        },
      },
    );
    expect(retryOk.data.outcome).toBe("completed");
    if (retryOk.data.outcome !== "completed") throw new Error("Expected completed");
    expect(retryOk.data.run.attemptNumber).toBe(2);
    expect(retryOk.data.requirements).toHaveLength(2);
  });

  it("9. disambiguates colliding Stage A tempKeys across multiple sources without mutating unique keys", () => {
    const disambiguated = sanitizeCandidatesForClassification([
      {
        tempKey: "req-1",
        title: "First source req 1",
        description: "Desc 1",
        category: "functional",
        classification: "confirmed",
        importanceFactors: {
          scopeImpact: 5,
          timeCostImpact: 5,
          dependencyImpact: 5,
          urgency: 5,
        },
        evidence: [
          {
            sourceType: "document",
            sourceLabel: "Spec A",
            excerpt: "Users sign in.",
            locationHint: null,
            confidenceNote: null,
          },
        ],
        ambiguityNotes: null,
      },
      {
        tempKey: "req-1",
        title: "Second source colliding req 1",
        description: "Desc 2",
        category: "functional",
        classification: "confirmed",
        importanceFactors: {
          scopeImpact: 5,
          timeCostImpact: 5,
          dependencyImpact: 5,
          urgency: 5,
        },
        evidence: [
          {
            sourceType: "email",
            sourceLabel: "Email B",
            excerpt: "Retention pending.",
            locationHint: null,
            confidenceNote: null,
          },
        ],
        ambiguityNotes: null,
      },
      {
        tempKey: "req-2",
        title: "Second source req 2",
        description: "Desc 3",
        category: "non_functional",
        classification: "unclear",
        importanceFactors: {
          scopeImpact: 4,
          timeCostImpact: 4,
          dependencyImpact: 4,
          urgency: 4,
        },
        evidence: [
          {
            sourceType: "email",
            sourceLabel: "Email B",
            excerpt: "Latency target TBD.",
            locationHint: null,
            confidenceNote: null,
          },
        ],
        ambiguityNotes: "Missing numeric latency target.",
      },
    ]);

    expect(disambiguated.map((c) => c.tempKey)).toEqual([
      "req-1",
      "req-3",
      "req-2",
    ]);
  });

  it("10. retries transient 503/504 upstream errors with abort support while failing fast on 400", async () => {
    let calls = 0;
    const flakyGen = createTransientUpstreamResilientGenerator(
      (async (opts: { timeoutMs?: number }) => {
      calls += 1;
      expect(opts.timeoutMs).toBe(35_000);
      if (calls === 1) {
        throw new GeminiUpstreamError("Transient spike", { upstreamStatus: 503 });
      }
      if (calls === 2) {
        throw new GeminiUpstreamError("Transient deadline", { upstreamStatus: 504 });
      }
      return { ok: true };
    }) as never, 1);

    const recovered = await flakyGen({
      systemInstruction: "Sys",
      userPrompt: "User",
      responseJsonSchema: { type: "object" },
      schema: {} as never,
    });
    expect(recovered).toEqual({ ok: true });
    expect(calls).toBe(3);

    // Non-retryable 400 fails on first call without retries
    let badCalls = 0;
    const nonRetryGen = createTransientUpstreamResilientGenerator((async () => {
      badCalls += 1;
      throw new GeminiUpstreamError("Bad request", { upstreamStatus: 400 });
    }) as never, 1);

    await expect(
      nonRetryGen({
        systemInstruction: "Sys",
        userPrompt: "User",
        responseJsonSchema: { type: "object" },
        schema: {} as never,
      }),
    ).rejects.toThrowError(GeminiUpstreamError);
    expect(badCalls).toBe(1);

    // AbortSignal cancels backoff sleep immediately
    const abortController = new AbortController();
    const abortGen = createTransientUpstreamResilientGenerator((async () => {
      setTimeout(() => abortController.abort(new Error("Hard budget reached")), 5);
      throw new GeminiUpstreamError("Transient spike", { upstreamStatus: 503 });
    }) as never, 5_000);

    await expect(
      abortGen({
        systemInstruction: "Sys",
        userPrompt: "User",
        responseJsonSchema: { type: "object" },
        schema: {} as never,
        abortSignal: abortController.signal,
      }),
    ).rejects.toThrowError("Hard budget reached");
  });
});
