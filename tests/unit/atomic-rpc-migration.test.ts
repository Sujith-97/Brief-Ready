import fs from "node:fs";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";
import {
  ConflictError,
  ForbiddenError,
  ValidationError,
} from "@/backend/errors";
import { SupabaseAnalysisRepository } from "@/backend/repositories/analysis.repo";
import { SupabaseRequirementRepository } from "@/backend/repositories/requirement.repo";
import type { RepositoryContext } from "@/backend/repositories/types";
import { SAMPLE_AI_ANALYSIS_FIXTURE } from "@/lib/gemini/fixtures/sample-analysis";
import { SupabaseAnalysisService } from "@/services/analysis.service";
import { PROJECT_STATUSES } from "@/types";
import { asTestUserScopedClient } from "../mocks/supabase-client";

const USER_ID = "user-atomic-1";
const PROJECT_ID = "11111111-1111-4111-8111-111111111111";

function loadMigrationSql(): string {
  const migrationPath = path.resolve(
    process.cwd(),
    "supabase/migrations/20261206000002_atomic_persistence_rpcs.sql",
  );
  return fs.readFileSync(migrationPath, "utf8");
}

function stripSqlLineComments(sql: string): string {
  return sql.replace(/--[^\n]*/g, "");
}

function extractFunctionBody(sql: string, fnName: string): string {
  const startIdx = sql.indexOf(`create or replace function ${fnName}`);
  if (startIdx === -1) {
    throw new Error(`Function ${fnName} not found in migration SQL.`);
  }
  const endIdx = sql.indexOf("$$;", startIdx);
  if (endIdx === -1) {
    throw new Error(`Function terminator not found for ${fnName}.`);
  }
  return sql.slice(startIdx, endIdx + 3);
}

function buildRpcMockCtx(
  rpcHandler: (
    fn: string,
    args: Record<string, unknown>,
  ) => Promise<{ data: unknown; error: unknown }>,
): RepositoryContext {
  const client = asTestUserScopedClient({
    from(table: string) {
      if (table !== "projects") {
        throw new Error(`Unexpected table query during RPC test: ${table}`);
      }
      return {
        select() {
          return this;
        },
        eq() {
          return this;
        },
        async maybeSingle() {
          return { data: { id: PROJECT_ID }, error: null };
        },
      };
    },
    async rpc(fn: string, args: Record<string, unknown>) {
      return rpcHandler(fn, args);
    },
  });

  return { userId: USER_ID, client };
}

describe("Static SQL tests — Atomic RPC migration contract (not live PostgreSQL execution)", () => {
  it("wraps both SECURITY INVOKER functions in BEGIN/COMMIT with search_path locked and preserves existing RLS policies", () => {
    const normalized = stripSqlLineComments(loadMigrationSql()).toLowerCase();

    expect(normalized).toMatch(/\bbegin;/);
    expect(normalized).toMatch(/\bcommit;\s*$/);
    expect(normalized).not.toContain("security definer");

    const invokerMatches = normalized.match(/\bsecurity invoker\b/g) ?? [];
    expect(invokerMatches).toHaveLength(2);

    const searchPathMatches = normalized.match(/set search_path = ''/g) ?? [];
    expect(searchPathMatches).toHaveLength(2);

    // Must not weaken, drop, or alter existing schema tables or Phase 0.1 RLS policies.
    expect(normalized).not.toContain("drop policy");
    expect(normalized).not.toContain("create policy");
    expect(normalized).not.toContain("disable row level security");
  });

  it("revokes EXECUTE from PUBLIC and anon and grants EXECUTE only to authenticated with exact signatures", () => {
    const sql = stripSqlLineComments(loadMigrationSql())
      .replace(/\s+/g, " ")
      .toLowerCase();

    expect(sql).toContain(
      "revoke execute on function public.create_requirements_with_evidence(uuid, jsonb) from public;",
    );
    expect(sql).toContain(
      "revoke execute on function public.create_requirements_with_evidence(uuid, jsonb) from anon;",
    );
    expect(sql).toContain(
      "grant execute on function public.create_requirements_with_evidence(uuid, jsonb) to authenticated;",
    );

    expect(sql).toContain(
      "revoke execute on function public.persist_project_analysis(uuid, jsonb, jsonb, jsonb, text, text) from public;",
    );
    expect(sql).toContain(
      "revoke execute on function public.persist_project_analysis(uuid, jsonb, jsonb, jsonb, text, text) from anon;",
    );
    expect(sql).toContain(
      "grant execute on function public.persist_project_analysis(uuid, jsonb, jsonb, jsonb, text, text) to authenticated;",
    );
  });

  it("uses NULL-safe JSON validation (IS DISTINCT FROM / COALESCE) for all required fields, JSON null, and invalid types", () => {
    const sql = stripSqlLineComments(loadMigrationSql()).toLowerCase();

    // Ensure no unsafe SQL-NULL-producing `jsonb_typeof(...) <>` or unguarded `jsonb_typeof(...) not in` remains.
    expect(sql).not.toMatch(/jsonb_typeof\([^)]+\)\s*<>/);
    expect(sql).not.toMatch(/\bif\s+pg_catalog\.jsonb_typeof\([^)]+\)\s+not\s+in\b/);

    // Verify NULL-safe array checks for top-level and nested arrays.
    expect(sql).toContain("pg_catalog.jsonb_typeof(p_items) is distinct from 'array'");
    expect(sql).toContain("pg_catalog.jsonb_typeof(p_requirements) is distinct from 'array'");
    expect(sql).toContain("pg_catalog.jsonb_typeof(p_missing_info) is distinct from 'array'");
    expect(sql).toContain("pg_catalog.jsonb_typeof(p_clarifications) is distinct from 'array'");
    expect(sql).toContain("pg_catalog.jsonb_typeof(v_item->'evidence') is distinct from 'array'");
    expect(sql).toContain(
      "pg_catalog.jsonb_typeof(v_item->'related_requirement_temp_keys') is distinct from 'array'",
    );

    // Verify NULL-safe object and required string/numeric guards exist across both RPCs.
    const requiredStringFields = [
      "title",
      "description",
      "category",
      "classification",
      "source_type",
      "source_label",
      "excerpt",
    ];
    for (const field of requiredStringFields) {
      expect(sql).toContain(`'${field}') is distinct from 'string'`);
    }

    expect(sql).toContain("v_item->'temp_key') is distinct from 'string'");
    expect(sql).toContain("v_item->'impact_summary') is distinct from 'string'");
    expect(sql).toContain("v_item->'severity') is distinct from 'string'");
    expect(sql).toContain("v_item->'question') is distinct from 'string'");
    expect(sql).toContain(
      "coalesce(pg_catalog.jsonb_typeof(v_item->v_score_field), '') not in ('number', 'string')",
    );

    for (const status of PROJECT_STATUSES) {
      expect(sql).toContain(`'${status}'`);
    }
  });

  it("enforces developer approval_status = 'pending' in SQL for both RPCs and rejects pre-approved payloads", () => {
    const sql = stripSqlLineComments(loadMigrationSql()).toLowerCase();
    const createFn = extractFunctionBody(
      sql,
      "public.create_requirements_with_evidence",
    );
    const analysisFn = extractFunctionBody(
      sql,
      "public.persist_project_analysis",
    );

    for (const fnBody of [createFn, analysisFn]) {
      expect(fnBody).toContain(
        "coalesce(v_item->>'approval_status', '') is distinct from 'pending'",
      );
      expect(fnBody).toContain("using errcode = '22023'");
      // INSERT INTO public.requirements must hardcode literal 'pending', never an input variable.
      expect(fnBody).not.toContain("v_approval_status");
      expect(fnBody).toMatch(/approval_status,[\s\S]*?'pending',/);
    }
  });

  it("validates duplicate temp_keys and rejects unknown requirement and missing-information references", () => {
    const sql = stripSqlLineComments(loadMigrationSql()).toLowerCase();

    expect(sql).toContain("duplicate requirement temp_key");
    expect(sql).toContain("duplicate missing_information temp_key");
    expect(sql).toContain("references unknown requirement temp_key");
    expect(sql).toContain("references unknown missing_information temp_key");
    expect(sql).toContain("using errcode = '22023'");
  });

  it("allocates REQ-00N codes inside BOTH RPCs after acquiring FOR UPDATE lock without swallowing 23505", () => {
    const sql = stripSqlLineComments(loadMigrationSql()).toLowerCase();
    const createFn = extractFunctionBody(
      sql,
      "public.create_requirements_with_evidence",
    );
    const analysisFn = extractFunctionBody(
      sql,
      "public.persist_project_analysis",
    );

    for (const fnBody of [createFn, analysisFn]) {
      const lockPos = fnBody.indexOf("for update;");
      const allocPos = fnBody.indexOf("into v_next_seq");
      const insertPos = fnBody.indexOf("insert into public.requirements");

      expect(lockPos).toBeGreaterThan(-1);
      expect(allocPos).toBeGreaterThan(lockPos);
      expect(insertPos).toBeGreaterThan(allocPos);

      // Same authoritative allocation convention across both RPCs.
      expect(fnBody).toContain(", '^req-([0-9]{1,18})$'");
      expect(fnBody).toContain("pg_catalog.lpad(v_next_seq::text, 3, '0')");
      expect(fnBody).toContain("when v_next_seq < 1000");
      expect(fnBody).toContain("v_assigned_code");
      expect(fnBody).not.toContain("v_req_code");
    }

    expect(createFn).toContain("code := v_assigned_code;");

    // Must never swallow errors or retry inside EXCEPTION blocks.
    expect(sql).not.toMatch(/\bexception\b\s+\bwhen\b/);
    expect(sql).not.toContain("unique_violation");
  });
});

describe("Mocked application & repository tests — RPC validation, approval lock, and concurrent code allocation assumptions", () => {
  const analysisRepo = new SupabaseAnalysisRepository();
  const requirementRepo = new SupabaseRequirementRepository();

  it.each([
    ["missing required title", "Requirement title must be a non-empty string."],
    ["JSON null in required score field", "scope_impact must be a numeric value between 0 and 10."],
    ["invalid numeric type in required score field", "urgency has an invalid numeric format."],
    ["missing temp_key", "Each requirement item must specify a non-empty string temp_key."],
    ["duplicate requirement temp_key", 'Duplicate requirement temp_key: "req-1".'],
    ["duplicate missing_information temp_key", 'Duplicate missing_information temp_key: "gap-1".'],
    [
      "unknown requirement temp_key reference",
      "Missing information (gap-1) references unknown requirement temp_key: req-missing.",
    ],
    [
      "unknown missing_information temp_key reference",
      "Clarification references unknown missing_information temp_key: gap-missing.",
    ],
    ["invalid JSON input type", "p_requirements must be a JSON array."],
    ["invalid project status", "Invalid project status: bogus_status."],
    [
      "non-pending approval_status on analysis insert",
      "New requirements must start with approval_status pending (temp_key: req-1).",
    ],
  ])(
    "propagates SQLSTATE 22023 as ValidationError (400) for %s without returning partial IDs",
    async (_label, pgMessage) => {
      const ctx = buildRpcMockCtx(async () => ({
        data: null,
        error: { code: "22023", message: pgMessage },
      }));

      await expect(
        analysisRepo.persistBundle(ctx, PROJECT_ID, {
          requirements: [],
          missingInfo: [],
          clarifications: [],
          projectStatus: "in_review",
        }),
      ).rejects.toSatisfy(
        (err: unknown) =>
          err instanceof ValidationError &&
          err.statusCode === 400 &&
          !err.message.includes(pgMessage),
      );
    },
  );

  it("rejects attempts to insert approved requirements through both createManyWithEvidence and persistBundle when DB RPC raises 22023", async () => {
    const sampleItem = {
      code: "REQ-001",
      title: "Sample",
      description: "Sample requirement",
      category: "functional" as const,
      classification: "confirmed" as const,
      approvalStatus: "approved" as const,
      scopeImpact: 5,
      timeCostImpact: 5,
      dependencyImpact: 5,
      urgency: 5,
      weightedImportanceScore: 5,
      importanceRationale: null,
      evidence: [],
    };

    const capturedPayloads: Array<{ fn: string; args: Record<string, unknown> }> = [];
    const ctx = buildRpcMockCtx(async (fn, args) => {
      capturedPayloads.push({ fn, args });
      return {
        data: null,
        error: {
          code: "22023",
          message: "New requirements must start with approval_status pending.",
        },
      };
    });

    await expect(
      requirementRepo.createManyWithEvidence(ctx, PROJECT_ID, [sampleItem]),
    ).rejects.toBeInstanceOf(ValidationError);

    await expect(
      analysisRepo.persistBundle(ctx, PROJECT_ID, {
        requirements: [{ tempKey: "req-1", ...sampleItem }],
        missingInfo: [],
        clarifications: [],
        projectStatus: "in_review",
      }),
    ).rejects.toBeInstanceOf(ValidationError);

    expect(capturedPayloads[0]?.fn).toBe("create_requirements_with_evidence");
    expect(capturedPayloads[1]?.fn).toBe("persist_project_analysis");
  });

  it("propagates create_requirements_with_evidence 22023 (missing/invalid fields) and 23505 (conflict) failures without partial success", async () => {
    const sampleItem = {
      code: "REQ-001",
      title: "Sample",
      description: "Sample requirement",
      category: "functional" as const,
      classification: "confirmed" as const,
      scopeImpact: 5,
      timeCostImpact: 5,
      dependencyImpact: 5,
      urgency: 5,
      weightedImportanceScore: 5,
      importanceRationale: null,
      evidence: [],
    };

    const invalidCtx = buildRpcMockCtx(async () => ({
      data: null,
      error: { code: "22023", message: "Requirement title must be a non-empty string." },
    }));

    await expect(
      requirementRepo.createManyWithEvidence(invalidCtx, PROJECT_ID, [sampleItem]),
    ).rejects.toBeInstanceOf(ValidationError);

    const conflictCtx = buildRpcMockCtx(async () => ({
      data: null,
      error: {
        code: "23505",
        message: 'duplicate key value violates unique constraint "requirements_project_id_code_key"',
      },
    }));

    await expect(
      requirementRepo.createManyWithEvidence(conflictCtx, PROJECT_ID, [sampleItem]),
    ).rejects.toBeInstanceOf(ConflictError);
  });

  it("maps 42501 unauthenticated/non-owner RPC rejection to ForbiddenError (403)", async () => {
    const forbiddenCtx = buildRpcMockCtx(async () => ({
      data: null,
      error: { code: "42501", message: "Authentication required." },
    }));

    await expect(
      analysisRepo.persistBundle(forbiddenCtx, PROJECT_ID, {
        requirements: [],
        missingInfo: [],
        clarifications: [],
        projectStatus: "in_review",
      }),
    ).rejects.toBeInstanceOf(ForbiddenError);
  });

  it("confirms SupabaseAnalysisService generates REQ-00N codes before persistBundle, requiring DB-side allocation under FOR UPDATE", async () => {
    const persistedCodesSentByApp: string[][] = [];

    const svc = new SupabaseAnalysisService(
      {
        getById: vi.fn().mockResolvedValue({
          id: PROJECT_ID,
          ownerId: USER_ID,
          name: "Portal",
          rawInputText: "Existing text",
          status: "draft",
        }),
        update: vi.fn().mockResolvedValue({}),
      } as never,
      {
        // Simulates both concurrent requests observing empty requirement list before lock.
        listAllByProject: vi.fn().mockResolvedValue([]),
      } as never,
      { listAllByProject: vi.fn().mockResolvedValue([]) } as never,
      { listAllByProject: vi.fn().mockResolvedValue([]) } as never,
      {
        persistBundle: vi.fn().mockImplementation(async (_ctx, _pid, input) => {
          persistedCodesSentByApp.push(
            input.requirements.map((r: { code: string }) => r.code),
          );
          return {
            requirementIds: ["req-uuid"],
            missingInfoIds: [],
            clarificationQuestionIds: [],
          };
        }),
      } as never,
      {
        extractGrounded: vi.fn().mockResolvedValue({
          analysis: SAMPLE_AI_ANALYSIS_FIXTURE,
          downgradedRequirementTempKeys: [],
          droppedInvalidLinksCount: 0,
          ungroundedEvidenceItems: [],
        }),
      } as never,
      {
        verify: vi.fn().mockResolvedValue({
          verificationSummary: "ok",
          missedRequirements: [],
          contradictions: [],
          unsupportedAssumptions: [],
          incorrectInterpretations: [],
          missingEvidence: [],
          importanceClassificationFlags: [],
        }),
      } as never,
    );

    const request = {
      projectId: PROJECT_ID,
      sourceLabel: "Notes",
      sourceType: "note" as const,
      sourceText: "Every client account needs Admin and Client Viewer permissions.",
    };

    await Promise.all([
      svc.runProjectAnalysis({ userId: USER_ID }, request),
      svc.runProjectAnalysis({ userId: USER_ID }, request),
    ]);

    // Demonstrates that the app layer submits identical pre-lock REQ-00N codes on concurrent runs;
    // DB-side allocation after SELECT ... FOR UPDATE in persist_project_analysis prevents collision.
    expect(persistedCodesSentByApp).toHaveLength(2);
    expect(persistedCodesSentByApp[0]).toEqual(persistedCodesSentByApp[1]);
  });
});

describe("Mocked contract simulator tests — Repository wiring for serialized code allocation and atomic rollback (NOT live PostgreSQL concurrency proof)", () => {
  it("models serialized project-locked allocation across concurrent createManyWithEvidence calls, mixed createManyWithEvidence + persistBundle calls, and evidence rollback", async () => {
    const reqRepo = new SupabaseRequirementRepository();
    const analysisRepo = new SupabaseAnalysisRepository();

    interface StoredReq {
      id: string;
      project_id: string;
      owner_id: string;
      code: string;
      title: string;
      description: string;
      category: string;
      classification: string;
      approval_status: string;
      scope_impact: number;
      time_cost_impact: number;
      dependency_impact: number;
      urgency: number;
      weighted_importance_score: number;
      importance_rationale: string | null;
      reviewer_notes: string | null;
      approved_by: string | null;
      approved_at: string | null;
      created_at: string;
      updated_at: string;
    }

    const storedRequirements: StoredReq[] = [
      {
        id: "req-existing-3",
        project_id: PROJECT_ID,
        owner_id: USER_ID,
        code: "REQ-003",
        title: "Existing Req",
        description: "Already persisted",
        category: "functional",
        classification: "confirmed",
        approval_status: "approved",
        scope_impact: 5,
        time_cost_impact: 5,
        dependency_impact: 5,
        urgency: 5,
        weighted_importance_score: 5,
        importance_rationale: null,
        reviewer_notes: null,
        approved_by: USER_ID,
        approved_at: "2026-12-06T00:00:00.000Z",
        created_at: "2026-12-06T00:00:00.000Z",
        updated_at: "2026-12-06T00:00:00.000Z",
      },
    ];
    const storedEvidence: Array<{
      id: string;
      requirement_id: string;
      project_id: string;
      owner_id: string;
      source_type: string;
      source_label: string;
      excerpt: string;
      location_hint: string | null;
      confidence_note: string | null;
    }> = [];

    // Async mutex modeling PostgreSQL `SELECT 1 FROM public.projects ... FOR UPDATE`.
    let lockChain = Promise.resolve();
    const withProjectLock = async <T>(fn: () => Promise<T>): Promise<T> => {
      const prev = lockChain;
      let release!: () => void;
      lockChain = new Promise<void>((res) => {
        release = res;
      });
      await prev;
      try {
        return await fn();
      } finally {
        release();
      }
    };

    const nextSeqForProject = () => {
      let max = 0;
      for (const r of storedRequirements) {
        if (r.project_id !== PROJECT_ID) continue;
        const m = /^REQ-(\d{1,18})$/i.exec(r.code);
        if (m?.[1]) {
          const n = Number(m[1]);
          if (n > max) max = n;
        }
      }
      return max + 1;
    };

    const formatCode = (seq: number) =>
      seq < 1000 ? `REQ-${String(seq).padStart(3, "0")}` : `REQ-${seq}`;

    let idCounter = 100;
    const makeMockClient = () =>
      asTestUserScopedClient({
        from(table: string) {
          let idsFilter: string[] | null = null;
          let reqIdsFilter: string[] | null = null;
          return {
            select() {
              return this;
            },
            eq() {
              return this;
            },
            in(col: string, vals: string[]) {
              if (col === "id") idsFilter = vals;
              if (col === "requirement_id") reqIdsFilter = vals;
              return this;
            },
            order() {
              return this;
            },
            async maybeSingle() {
              return { data: { id: PROJECT_ID }, error: null };
            },
            then(
              resolve: (v: { data: unknown; error: null }) => void,
            ) {
              if (table === "requirements") {
                const rows = storedRequirements
                  .filter((r) => !idsFilter || idsFilter.includes(r.id))
                  .sort((a, b) => a.code.localeCompare(b.code));
                resolve({ data: rows, error: null });
              } else if (table === "requirement_evidence") {
                resolve({
                  data: storedEvidence.filter(
                    (e) => !reqIdsFilter || reqIdsFilter.includes(e.requirement_id),
                  ),
                  error: null,
                });
              } else {
                resolve({ data: [], error: null });
              }
            },
          };
        },
        async rpc(fn: string, args: Record<string, unknown>) {
          return withProjectLock(async () => {
            // Yield microtask to overlap concurrent callers without the lock check.
            await Promise.resolve();
            const rawItems = (
              fn === "create_requirements_with_evidence"
                ? args.p_items
                : args.p_requirements
            ) as Array<Record<string, unknown>>;

            const reqSnapshotLen = storedRequirements.length;
            const evSnapshotLen = storedEvidence.length;

            try {
              let nextSeq = nextSeqForProject();
              const createdIds: string[] = [];

              for (const item of rawItems) {
                if (
                  item.approval_status !== undefined &&
                  item.approval_status !== null &&
                  item.approval_status !== "pending"
                ) {
                  return {
                    data: null,
                    error: {
                      code: "22023",
                      message: "New requirements must start with approval_status pending.",
                    },
                  };
                }

                const assignedCode = formatCode(nextSeq++);
                if (storedRequirements.some((r) => r.code === assignedCode)) {
                  throw { code: "23505", message: "duplicate code" };
                }

                const reqId = `req-gen-${++idCounter}`;
                storedRequirements.push({
                  id: reqId,
                  project_id: PROJECT_ID,
                  owner_id: USER_ID,
                  code: assignedCode,
                  title: String(item.title),
                  description: String(item.description),
                  category: String(item.category),
                  classification: String(item.classification),
                  approval_status: "pending",
                  scope_impact: Number(item.scope_impact),
                  time_cost_impact: Number(item.time_cost_impact),
                  dependency_impact: Number(item.dependency_impact),
                  urgency: Number(item.urgency),
                  weighted_importance_score: Number(item.weighted_importance_score),
                  importance_rationale:
                    (item.importance_rationale as string | null) ?? null,
                  reviewer_notes: null,
                  approved_by: null,
                  approved_at: null,
                  created_at: "2026-12-06T00:00:00.000Z",
                  updated_at: "2026-12-06T00:00:00.000Z",
                });
                createdIds.push(reqId);

                const evList = (item.evidence as Array<Record<string, unknown>>) ?? [];
                for (const ev of evList) {
                  if (!ev.excerpt || String(ev.excerpt).trim() === "") {
                    throw {
                      code: "22023",
                      message: "Evidence excerpt must be a non-empty string.",
                    };
                  }
                  storedEvidence.push({
                    id: `ev-gen-${++idCounter}`,
                    requirement_id: reqId,
                    project_id: PROJECT_ID,
                    owner_id: USER_ID,
                    source_type: String(ev.source_type),
                    source_label: String(ev.source_label),
                    excerpt: String(ev.excerpt),
                    location_hint: (ev.location_hint as string | null) ?? null,
                    confidence_note: (ev.confidence_note as string | null) ?? null,
                  });
                }
              }

              if (fn === "create_requirements_with_evidence") {
                return {
                  data: createdIds.map((id) => ({
                    requirement_id: id,
                    code: storedRequirements.find((r) => r.id === id)?.code,
                  })),
                  error: null,
                };
              }

              return {
                data: {
                  requirementIds: createdIds,
                  missingInfoIds: [],
                  clarificationQuestionIds: [],
                },
                error: null,
              };
            } catch (err) {
              // Atomic rollback of mocked tables on failure.
              storedRequirements.length = reqSnapshotLen;
              storedEvidence.length = evSnapshotLen;
              return { data: null, error: err };
            }
          });
        },
      });

    const baseReq = {
      code: "REQ-001", // Intentionally stale app-supplied code
      title: "Role permissions",
      description: "Require Admin and Viewer roles",
      category: "functional" as const,
      classification: "confirmed" as const,
      scopeImpact: 7,
      timeCostImpact: 6,
      dependencyImpact: 5,
      urgency: 8,
      weightedImportanceScore: 6.5,
      importanceRationale: null,
      evidence: [
        {
          sourceType: "note" as const,
          sourceLabel: "Kickoff",
          excerpt: "Admin and Viewer permissions required.",
          locationHint: null,
          confidenceNote: null,
        },
      ],
    };

    // 1) Two concurrent calls to createManyWithEvidence + one concurrent persistBundle call
    const [batchA, batchB, analysisRes] = await Promise.all([
      reqRepo.createManyWithEvidence(
        { userId: USER_ID, client: makeMockClient() },
        PROJECT_ID,
        [baseReq],
      ),
      reqRepo.createManyWithEvidence(
        { userId: USER_ID, client: makeMockClient() },
        PROJECT_ID,
        [baseReq],
      ),
      analysisRepo.persistBundle(
        { userId: USER_ID, client: makeMockClient() },
        PROJECT_ID,
        {
          requirements: [{ tempKey: "req-1", ...baseReq }],
          missingInfo: [],
          clarifications: [],
          projectStatus: "in_review",
        },
      ),
    ]);

    expect(batchA[0]?.code).toBe("REQ-004");
    expect(batchB[0]?.code).toBe("REQ-005");
    expect(batchA[0]?.approvalStatus).toBe("pending");
    expect(batchB[0]?.approvalStatus).toBe("pending");

    const analysisCreatedRow = storedRequirements.find(
      (r) => r.id === analysisRes.requirementIds[0],
    );
    expect(analysisCreatedRow?.code).toBe("REQ-006");
    expect(analysisCreatedRow?.approval_status).toBe("pending");

    // All persisted codes are strictly unique and respect existing REQ-003.
    const allCodes = storedRequirements.map((r) => r.code);
    expect(allCodes).toEqual(["REQ-003", "REQ-004", "REQ-005", "REQ-006"]);

    // 2) Failed evidence insert rolls back its associated requirement completely.
    const countBeforeFailedBatch = storedRequirements.length;
    await expect(
      reqRepo.createManyWithEvidence(
        { userId: USER_ID, client: makeMockClient() },
        PROJECT_ID,
        [
          {
            ...baseReq,
            evidence: [
              {
                sourceType: "note",
                sourceLabel: "Kickoff",
                excerpt: "", // triggers failure after requirement row inserted in simulator
                locationHint: null,
                confidenceNote: null,
              },
            ],
          },
        ],
      ),
    ).rejects.toBeInstanceOf(ValidationError);

    expect(storedRequirements).toHaveLength(countBeforeFailedBatch);
  });
});

function loadSecurityBoundaryMigrationSql(): string {
  const migrationPath = path.resolve(
    process.cwd(),
    "supabase/migrations/20261206000003_requirements_security_boundary.sql",
  );
  return fs.readFileSync(migrationPath, "utf8");
}

describe("Static SQL tests — Phase 1.2 Requirements & Evidence security boundary (not live PostgreSQL execution)", () => {
  it("revokes direct INSERT and UPDATE on requirements and requirement_evidence while preserving SELECT and DELETE", () => {
    const sql = stripSqlLineComments(loadSecurityBoundaryMigrationSql())
      .replace(/\s+/g, " ")
      .toLowerCase();

    expect(sql).toMatch(/\bbegin;/);
    expect(sql).toMatch(/\bcommit;\s*$/);
    expect(sql).toContain(
      "revoke insert, update on table public.requirements from public, anon, authenticated;",
    );
    expect(sql).toContain(
      "revoke select, delete on table public.requirements from public, anon;",
    );
    expect(sql).toContain(
      "grant select, delete on table public.requirements to authenticated;",
    );

    expect(sql).toContain(
      "revoke insert, update on table public.requirement_evidence from public, anon, authenticated;",
    );
    expect(sql).toContain(
      "revoke select, delete on table public.requirement_evidence from public, anon;",
    );
    expect(sql).toContain(
      "grant select, delete on table public.requirement_evidence to authenticated;",
    );

    // Must preserve all Phase 0.1 / initial schema RLS policies.
    expect(sql).not.toContain("drop policy");
    expect(sql).not.toContain("create policy");
    expect(sql).not.toContain("disable row level security");
  });

  it("defines approval invariant trigger enforcing pending on INSERT, reset on material UPDATE, and reviewer metadata integrity without UI heuristics", () => {
    const sql = stripSqlLineComments(loadSecurityBoundaryMigrationSql()).toLowerCase();
    const triggerFn = extractFunctionBody(
      sql,
      "public.enforce_requirement_approval_invariants",
    );

    expect(triggerFn).toContain("set search_path = ''");
    expect(triggerFn).toContain("if tg_op = 'insert' then");
    expect(triggerFn).toContain("new.approval_status is distinct from 'pending'");
    expect(triggerFn).toContain("new.approved_by is not null");
    expect(triggerFn).toContain("new.approved_at is not null");

    expect(triggerFn).toContain("if tg_op = 'update' then");
    expect(triggerFn).toContain("new.title is distinct from old.title");
    expect(triggerFn).toContain("new.description is distinct from old.description");
    expect(triggerFn).toContain("new.category is distinct from old.category");
    expect(triggerFn).toContain("new.classification is distinct from old.classification");
    expect(triggerFn).toContain("new.approval_status := 'pending'");
    expect(triggerFn).toContain("new.approved_by := null");
    expect(triggerFn).toContain("new.approved_at := null");
    expect(triggerFn).toContain("new.approved_by is distinct from v_caller_uid");

    // Trigger must never inspect ambient UI/request GUCs or headers.
    expect(triggerFn).not.toContain("current_setting");
    expect(triggerFn).not.toContain("set_config");

    expect(sql).toContain("create trigger trg_requirements_enforce_approval_invariants");
    expect(sql).toContain("before insert or update on public.requirements");
  });

  it("hardens all 5 requirement/evidence RPCs with SECURITY DEFINER, search_path = '', explicit auth.uid() & owner checks, and least-privilege EXECUTE grants", () => {
    const sql = stripSqlLineComments(loadSecurityBoundaryMigrationSql()).toLowerCase();
    const compact = sql.replace(/\s+/g, " ");

    expect(compact).toContain(
      "alter function public.create_requirements_with_evidence(uuid, jsonb) security definer set search_path = '';",
    );
    expect(compact).toContain(
      "alter function public.persist_project_analysis(uuid, jsonb, jsonb, jsonb, text, text) security definer set search_path = '';",
    );

    const updateFn = extractFunctionBody(sql, "public.update_requirement_details");
    const reviewFn = extractFunctionBody(sql, "public.review_requirement_approval");
    const evidenceFn = extractFunctionBody(sql, "public.add_requirement_evidence");

    for (const fnBody of [updateFn, reviewFn, evidenceFn]) {
      expect(fnBody).toContain("security definer");
      expect(fnBody).toContain("set search_path = ''");
      expect(fnBody).toContain("v_uid := auth.uid();");
      expect(fnBody).toContain("if v_uid is null then");
      expect(fnBody).toContain("using errcode = '42501'");
      expect(fnBody).toContain("owner_id = v_uid");
    }

    // update_requirement_details strictly allowlists editable detail fields & rejects approval_status.
    expect(updateFn).toContain(
      "field % cannot be modified via update_requirement_details.",
    );
    // review_requirement_approval computes approved_by & approved_at server-side inside SQL.
    expect(reviewFn).toContain("when p_approval_status = 'approved' then v_uid");
    expect(reviewFn).toContain("pg_catalog.timezone('utc', pg_catalog.now())");

    // Exact REVOKE/GRANT permissions on all 5 RPCs.
    expect(compact).toContain(
      "revoke execute on function public.create_requirements_with_evidence(uuid, jsonb) from public, anon;",
    );
    expect(compact).toContain(
      "grant execute on function public.create_requirements_with_evidence(uuid, jsonb) to authenticated;",
    );
    expect(compact).toContain(
      "revoke execute on function public.persist_project_analysis(uuid, jsonb, jsonb, jsonb, text, text) from public, anon;",
    );
    expect(compact).toContain(
      "grant execute on function public.persist_project_analysis(uuid, jsonb, jsonb, jsonb, text, text) to authenticated;",
    );
    expect(compact).toContain(
      "revoke execute on function public.update_requirement_details(uuid, jsonb) from public, anon;",
    );
    expect(compact).toContain(
      "grant execute on function public.update_requirement_details(uuid, jsonb) to authenticated;",
    );
    expect(compact).toContain(
      "revoke execute on function public.review_requirement_approval(uuid, text, text) from public, anon;",
    );
    expect(compact).toContain(
      "grant execute on function public.review_requirement_approval(uuid, text, text) to authenticated;",
    );
    expect(compact).toContain(
      "revoke execute on function public.add_requirement_evidence(uuid, uuid, jsonb) from public, anon;",
    );
    expect(compact).toContain(
      "grant execute on function public.add_requirement_evidence(uuid, uuid, jsonb) to authenticated;",
    );
  });

  it("enforces unique (project_id, version) and concurrency-safe SECURITY INVOKER brief versioning in migration 20261206000004", () => {
    const briefMigrationPath = path.resolve(
      process.cwd(),
      "supabase/migrations/20261206000004_brief_versioning_and_locks.sql",
    );
    const sql = stripSqlLineComments(fs.readFileSync(briefMigrationPath, "utf8"));
    const normalized = sql.toLowerCase();
    const compact = normalized.replace(/\s+/g, " ");

    expect(normalized).toMatch(/\bbegin;/);
    expect(normalized).toMatch(/\bcommit;\s*$/);
    expect(normalized).not.toContain("security definer");
    expect(compact).toContain("add constraint uq_requirement_briefs_project_version unique (project_id, version)");
    expect(compact).toContain("security invoker set search_path = ''");
    expect(compact).toContain("from public.projects p where p.id = p_project_id and p.owner_id = v_uid for update;");
    expect(compact).toContain("r.approval_status = 'approved'");
    expect(compact).toContain(
      "revoke execute on function public.create_requirement_brief_version( uuid, text, text, text, jsonb, uuid[], uuid[] ) from public, anon;",
    );
    expect(compact).toContain(
      "grant execute on function public.create_requirement_brief_version( uuid, text, text, text, jsonb, uuid[], uuid[] ) to authenticated;",
    );
  });

  it("enforces RLS and owner isolation on public.analysis_runs in migration 20261206000005", () => {
    const analysisRunMigrationPath = path.resolve(
      process.cwd(),
      "supabase/migrations/20261206000005_source_analysis_runs_and_integrity.sql",
    );
    const sql = stripSqlLineComments(
      fs.readFileSync(analysisRunMigrationPath, "utf8"),
    );
    const normalized = sql.toLowerCase();
    const compact = normalized.replace(/\s+/g, " ");

    expect(normalized).toMatch(/\bbegin;/);
    expect(normalized).toMatch(/\bcommit;\s*$/);
    expect(compact).toContain("alter table public.analysis_runs enable row level security;");
    expect(compact).toContain("revoke all on table public.analysis_runs from public, anon;");
    expect(compact).toContain("grant select, insert, update, delete on table public.analysis_runs to authenticated;");
    expect(compact).toContain("add column if not exists resolution_note text;");
  });
});

describe("Mocked repository tests — Requirement security boundary RPC error propagation", () => {
  it("propagates 22023 validation errors from update_requirement_details, review_requirement_approval, and add_requirement_evidence", async () => {
    const reqRepo = new SupabaseRequirementRepository();

    const rpcChainCtx: RepositoryContext = {
      userId: USER_ID,
      client: asTestUserScopedClient({
        from() {
          return {
            select() {
              return this;
            },
            eq() {
              return this;
            },
            async maybeSingle() {
              return { data: { id: "req-1" }, error: null };
            },
          };
        },
        rpc() {
          return {
            select() {
              return {
                async maybeSingle() {
                  return {
                    data: null,
                    error: { code: "22023", message: "Invalid RPC parameter." },
                  };
                },
                then(resolve: (v: { data: null; error: unknown }) => void) {
                  resolve({
                    data: null,
                    error: { code: "22023", message: "Invalid RPC parameter." },
                  });
                },
              };
            },
          };
        },
      }),
    };

    await expect(
      reqRepo.updateDetails(rpcChainCtx, "req-1", { title: "New Title" }),
    ).rejects.toBeInstanceOf(ValidationError);
    await expect(
      reqRepo.updateApproval(rpcChainCtx, "req-1", { approvalStatus: "approved" }),
    ).rejects.toBeInstanceOf(ValidationError);
    await expect(
      reqRepo.addEvidence(rpcChainCtx, PROJECT_ID, "req-1", [
        { sourceType: "note", sourceLabel: "Note", excerpt: "Valid excerpt" },
      ]),
    ).rejects.toBeInstanceOf(ValidationError);
  });
});

describe("Static SQL security tests — Migrations 000006 & 000007 hardening", () => {
  it("000006 uses pg_catalog.now() for timestamptz, locks projects FOR UPDATE, and runs atomically without error swallowing", () => {
    const sql = fs.readFileSync(
      path.resolve(process.cwd(), "supabase/migrations/20261206000006_atomic_readiness_persistence.sql"),
      "utf8",
    );
    const normalized = stripSqlLineComments(sql).toLowerCase();

    expect(normalized).toMatch(/\bbegin;/);
    expect(normalized).toMatch(/\bcommit;\s*$/);
    expect(normalized).toContain("pg_catalog.now()");
    expect(normalized).not.toContain("timezone('utc'");
    expect(normalized).toContain("security invoker");
    expect(normalized).toContain("set search_path = ''");
    expect(normalized).toContain("for update;");
    expect(normalized).toContain("update public.projects");
    expect(normalized).toContain("insert into public.readiness_assessments");
    expect(normalized).not.toMatch(/\bexception\b\s+\bwhen\b/);
    expect(normalized).toContain("revoke execute on function public.record_readiness_assessment");
    expect(normalized).toContain("grant execute on function public.record_readiness_assessment");
  });

  it("000007 enforces DB-side grounding, ownership, pending approval, unique review, pg_catalog.now(), and NULL-safe array append", () => {
    const sql = fs.readFileSync(
      path.resolve(process.cwd(), "supabase/migrations/20261206000007_verification_finding_reviews.sql"),
      "utf8",
    );
    const normalized = stripSqlLineComments(sql).toLowerCase();

    expect(normalized).toMatch(/\bbegin;/);
    expect(normalized).toMatch(/\bcommit;\s*$/);
    expect(normalized).toContain("reviewed_at timestamptz not null default pg_catalog.now()");
    expect(normalized).not.toContain("timezone('utc'");
    expect(normalized).toContain("unique (analysis_run_id, finding_kind, finding_index)");
    expect(normalized).toContain("security definer");
    expect(normalized).toContain("set search_path = ''");

    // Must NOT accept caller-supplied title, description, or evidence content.
    expect(normalized).not.toContain("p_title");
    expect(normalized).not.toContain("p_description");
    expect(normalized).not.toContain("p_evidence_excerpt");

    // Must read trusted finding data & source_text from analysis_runs + enforce ownership & EXACT grounding.
    expect(normalized).toContain("ar.owner_id = v_uid");
    expect(normalized).toContain("p.owner_id = v_uid");
    expect(normalized).toContain("for update of p;");
    expect(normalized).toContain("v_verification_report->'missedrequirements'");
    expect(normalized).toContain("v_finding->>'evidenceexcerpt'");
    expect(normalized).toContain("v_finding->>'suggestedclassification'");
    expect(normalized).toContain("v_trimmed_excerpt := pg_catalog.btrim(v_evidence_excerpt,");
    expect(normalized).toContain("pg_catalog.char_length(v_trimmed_excerpt) < 8");
    expect(normalized).toContain("pg_catalog.strpos(v_source_text, v_trimmed_excerpt) = 0");
    // Ensure promotion RPC does NOT normalize case, whitespace, or quotes before substring check
    const promoFn = extractFunctionBody(normalized, "public.promote_verification_missed_requirement");
    expect(promoFn).not.toContain("regexp_replace");
    expect(promoFn).not.toContain("v_norm_");
    expect(normalized).toMatch(/insert into public\.requirements[\s\S]*?'pending',/);
    expect(normalized).toContain("coalesce(created_requirement_ids, '{}'::uuid[])");
    expect(normalized).toContain(
      "((pg_catalog.regexp_match(pg_catalog.btrim(r.code), '^req-([0-9]{1,18})$'))[1])::bigint",
    );
    expect(normalized).not.toMatch(/pg_catalog\.substring\([^)]*\bfrom\b/);
    expect(normalized).toContain("drop policy if exists \"users can view their own verification reviews\"");
    expect(normalized).toContain("drop policy if exists \"users can record their own verification dismissals\"");
    expect(normalized).toContain("drop function if exists public.promote_verification_missed_requirement(");
    expect(normalized).toContain("alter column reviewed_at set default pg_catalog.now()");
    expect(normalized).toContain("pg_catalog.pg_attribute");
    expect(normalized).not.toMatch(/\bexception\b\s+\bwhen\b/);

    // Must enforce strict dismissal validation via RLS + can_dismiss_verification_finding across all 6 kinds
    expect(normalized).toContain("create or replace function public.can_dismiss_verification_finding");
    expect(normalized).toContain("when 'missed_requirement' then 'missedrequirements'");
    expect(normalized).toContain("when 'contradiction' then 'contradictions'");
    expect(normalized).toContain("when 'unsupported_assumption' then 'unsupportedassumptions'");
    expect(normalized).toContain("when 'incorrect_interpretation' then 'incorrectinterpretations'");
    expect(normalized).toContain("when 'missing_evidence' then 'missingevidence'");
    expect(normalized).toContain("when 'importance_classification_flag' then 'importanceclassificationflags'");
    expect(normalized).toContain("public.can_dismiss_verification_finding(");
  });

  it("000008 adds missing FK indexes, importance consistency trigger, timestamptz set_updated_at, and qualified analysis_runs policies", () => {
    const sql = fs.readFileSync(
      path.resolve(process.cwd(), "supabase/migrations/20261206000008_final_backend_integrity_hardening.sql"),
      "utf8",
    );
    const normalized = stripSqlLineComments(sql).toLowerCase();

    expect(normalized).toMatch(/\bbegin;/);
    expect(normalized).toMatch(/\bcommit;\s*$/);
    expect(normalized).toContain("idx_requirement_evidence_project_id");
    expect(normalized).toContain("idx_clarification_questions_missing_info_id");
    expect(normalized).toContain("idx_clarification_questions_requirement_id");
    expect(normalized).toContain("idx_clarification_responses_project_id");
    expect(normalized).toContain("new.updated_at = pg_catalog.now();");
    expect(normalized).toContain("auth.uid() = public.analysis_runs.owner_id");
    expect(normalized).toContain("where p.id = public.analysis_runs.project_id");
    expect(normalized).toContain("trg_requirements_enforce_importance_consistency");
    expect(normalized).toContain("new.scope_impact * 0.40");
    expect(normalized).toContain("revoke all on table public.projects from public, anon;");
  });
});
