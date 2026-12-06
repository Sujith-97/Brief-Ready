import { describe, expect, it } from "vitest";
import {
  ConflictError,
  ForbiddenError,
  NotFoundError,
  UnprocessableEntityError,
  ValidationError,
} from "@/backend/errors";
import { SupabaseAnalysisRepository } from "@/backend/repositories/analysis.repo";
import { SupabaseBriefRepository } from "@/backend/repositories/brief.repo";
import { SupabaseChecklistRepository } from "@/backend/repositories/checklist.repo";
import { SupabaseClarificationRepository } from "@/backend/repositories/clarification.repo";
import { SupabaseReadinessRepository } from "@/backend/repositories/readiness.repo";
import { SupabaseRequirementRepository } from "@/backend/repositories/requirement.repo";
import { asTestUserScopedClient } from "../mocks/supabase-client";

interface QueryLog {
  table?: string;
  rpcFn?: string;
  action: "select" | "insert" | "update" | "delete" | "rpc";
  payload?: unknown;
  eqFilters: Array<[string, unknown]>;
  inFilters: Array<[string, unknown[]]>;
}

interface MockResult {
  data?: unknown;
  count?: number | null;
  error?: unknown;
}

function createMockDb(
  handler: (entry: QueryLog) => MockResult | Promise<MockResult>,
) {
  const logs: QueryLog[] = [];

  const from = (table: string) => {
    const entry: QueryLog = {
      table,
      action: "select",
      eqFilters: [],
      inFilters: [],
    };
    const execute = async (): Promise<MockResult> => {
      logs.push(entry);
      return handler(entry);
    };
    const builder = {
      select() {
        return builder;
      },
      insert(payload: unknown) {
        entry.action = "insert";
        entry.payload = payload;
        return builder;
      },
      update(payload: unknown) {
        entry.action = "update";
        entry.payload = payload;
        return builder;
      },
      delete() {
        entry.action = "delete";
        return builder;
      },
      eq(col: string, val: unknown) {
        entry.eqFilters.push([col, val]);
        return builder;
      },
      in(col: string, vals: unknown[]) {
        entry.inFilters.push([col, vals]);
        return builder;
      },
      order() {
        return builder;
      },
      limit() {
        return builder;
      },
      range() {
        return builder;
      },
      single() {
        return execute();
      },
      maybeSingle() {
        return execute();
      },
      then<T1 = MockResult, T2 = never>(
        onfulfilled?: ((v: MockResult) => T1 | PromiseLike<T1>) | null,
        onrejected?: ((r: unknown) => T2 | PromiseLike<T2>) | null,
      ) {
        return execute().then(onfulfilled, onrejected);
      },
    };
    return builder;
  };

  const rpc = (fn: string, args: unknown) => {
    const entry: QueryLog = {
      rpcFn: fn,
      action: "rpc",
      payload: args,
      eqFilters: [],
      inFilters: [],
    };
    const execute = async (): Promise<MockResult> => {
      logs.push(entry);
      return handler(entry);
    };
    const rpcBuilder = {
      select() {
        return rpcBuilder;
      },
      single() {
        return execute();
      },
      maybeSingle() {
        return execute();
      },
      then<T1 = MockResult, T2 = never>(
        onfulfilled?: ((v: MockResult) => T1 | PromiseLike<T1>) | null,
        onrejected?: ((r: unknown) => T2 | PromiseLike<T2>) | null,
      ) {
        return execute().then(onfulfilled, onrejected);
      },
    };
    return rpcBuilder;
  };

  return {
    client: asTestUserScopedClient({ from, rpc }),
    logs,
  };
}

const USER_ID = "user-1";
const PROJECT_ID = "11111111-1111-4111-8111-111111111111";
const REQ_ID = "22222222-2222-4222-8222-222222222222";
const GAP_ID = "33333333-3333-4333-8333-333333333333";
const Q_ID = "44444444-4444-4444-8444-444444444444";
const RESP_ID = "55555555-5555-4555-8555-555555555555";
const BRIEF_ID = "66666666-6666-4666-8666-666666666666";
const TASK_ID = "77777777-7777-4777-8777-777777777777";

describe("domain repositories (clarifications, briefs, checklist, readiness, atomic RPCs)", () => {
  it("clarificationRepository batches responses, validates cross-project links, and handles submit/review", async () => {
    const repo = new SupabaseClarificationRepository();

    const { client, logs } = createMockDb((entry) => {
      if (entry.table === "clarification_questions" && entry.action === "select") {
        return {
          data: [
            {
              id: Q_ID,
              project_id: PROJECT_ID,
              owner_id: USER_ID,
              missing_info_id: GAP_ID,
              requirement_id: REQ_ID,
              question: "SAML or OIDC?",
              context: "Auth setup",
              recipient_role: "IT Security",
              status: "sent",
              created_at: "2026-12-06T00:00:00Z",
              updated_at: "2026-12-06T00:00:00Z",
            },
          ],
          count: 1,
          error: null,
        };
      }
      return {
        data: [
          {
            id: RESP_ID,
            question_id: Q_ID,
            project_id: PROJECT_ID,
            owner_id: USER_ID,
            responder_name: "Alex",
            response_text: "OIDC with Okta",
            submitted_at: "2026-12-06T01:00:00Z",
            review_status: "pending_review",
            reviewed_by: null,
            reviewed_at: null,
            review_notes: null,
          },
        ],
        error: null,
      };
    });

    const page = await repo.listByProject({ userId: USER_ID, client }, PROJECT_ID);
    expect(logs).toHaveLength(2);
    expect(page.items[0]?.responses).toHaveLength(1);
    expect(logs[0]?.eqFilters).toContainEqual(["owner_id", USER_ID]);
    expect(logs[1]?.eqFilters).toContainEqual(["owner_id", USER_ID]);

    const { client: badLinkClient } = createMockDb((entry) => {
      if (entry.table === "projects") return { data: { id: PROJECT_ID }, error: null };
      return { data: [], error: null };
    });
    await expect(
      repo.createQuestions({ userId: USER_ID, client: badLinkClient }, PROJECT_ID, [
        { missingInfoId: GAP_ID, question: "Which?" },
      ]),
    ).rejects.toBeInstanceOf(UnprocessableEntityError);

    const { client: submitClient, logs: submitLogs } = createMockDb((entry) => {
      if (entry.table === "clarification_questions" && entry.action === "select") {
        return { data: { id: Q_ID, project_id: PROJECT_ID, status: "sent" }, error: null };
      }
      if (entry.table === "clarification_responses" && entry.action === "select") {
        return { data: [], error: null };
      }
      if (entry.table === "clarification_responses" && entry.action === "insert") {
        return {
          data: {
            id: RESP_ID,
            question_id: Q_ID,
            project_id: PROJECT_ID,
            owner_id: USER_ID,
            responder_name: "Alex",
            response_text: "OIDC",
            submitted_at: "2026-12-06T01:00:00Z",
            review_status: "pending_review",
            reviewed_by: null,
            reviewed_at: null,
            review_notes: null,
          },
          error: null,
        };
      }
      return { data: null, error: null };
    });

    const submitted = await repo.submitResponse(
      { userId: USER_ID, client: submitClient },
      { questionId: Q_ID, responderName: "Alex", responseText: "OIDC" },
    );
    expect(submitted.reviewStatus).toBe("pending_review");
    expect(submitLogs[3]?.payload).toEqual({ status: "answered_pending_review" });

    // Rejects duplicate pending response submission (409 ConflictError)
    const { client: dupClient } = createMockDb((entry) => {
      if (entry.table === "clarification_questions" && entry.action === "select") {
        return { data: { id: Q_ID, project_id: PROJECT_ID, status: "sent" }, error: null };
      }
      if (entry.table === "clarification_responses" && entry.action === "select") {
        return { data: [{ id: RESP_ID, response_text: "OIDC" }], error: null };
      }
      return { data: null, error: null };
    });
    await expect(
      repo.submitResponse(
        { userId: USER_ID, client: dupClient },
        { questionId: Q_ID, responderName: "Alex", responseText: " OIDC " },
      ),
    ).rejects.toBeInstanceOf(ConflictError);

    // Rejects response submission to already-accepted question (422)
    const { client: closedClient } = createMockDb((entry) => {
      if (entry.table === "clarification_questions" && entry.action === "select") {
        return { data: { id: Q_ID, project_id: PROJECT_ID, status: "accepted" }, error: null };
      }
      return { data: null, error: null };
    });
    await expect(
      repo.submitResponse(
        { userId: USER_ID, client: closedClient },
        { questionId: Q_ID, responderName: "Alex", responseText: "Another" },
      ),
    ).rejects.toBeInstanceOf(UnprocessableEntityError);

    // Rejects re-reviewing an already-approved clarification response (422)
    const { client: alreadyReviewedClient } = createMockDb((entry) => {
      if (entry.table === "clarification_responses" && entry.action === "select") {
        return { data: { id: RESP_ID, review_status: "approved" }, error: null };
      }
      return { data: null, error: null };
    });
    await expect(
      repo.reviewResponse(
        { userId: USER_ID, client: alreadyReviewedClient },
        { responseId: RESP_ID, reviewStatus: "rejected" },
      ),
    ).rejects.toBeInstanceOf(UnprocessableEntityError);
  });

  it("briefRepository uses create_requirement_brief_version RPC, supports version pagination, and updates metadata", async () => {
    const repo = new SupabaseBriefRepository();

    const { client: unapprovedClient } = createMockDb((entry) => {
      if (entry.table === "projects") return { data: { id: PROJECT_ID }, error: null };
      return {
        data: [{ id: REQ_ID, approval_status: "pending" }],
        error: null,
      };
    });

    await expect(
      repo.createVersion({ userId: USER_ID, client: unapprovedClient }, PROJECT_ID, {
        title: "Brief",
        summary: "Sum",
        sections: [],
        approvedRequirementIds: [REQ_ID],
        unresolvedMissingInfoIds: [],
      }),
    ).rejects.toBeInstanceOf(UnprocessableEntityError);

    const sampleBriefRow = (version: number, status = "draft") => ({
      id: BRIEF_ID,
      project_id: PROJECT_ID,
      owner_id: USER_ID,
      version,
      status,
      title: `Brief v${version}`,
      summary: "Sum",
      sections: [],
      approved_requirement_ids: [REQ_ID],
      unresolved_missing_info_ids: [],
      generated_at: "2026-12-06T02:00:00Z",
      updated_at: "2026-12-06T02:00:00Z",
    });

    const { client, logs } = createMockDb((entry) => {
      if (entry.table === "projects") return { data: { id: PROJECT_ID }, error: null };
      if (entry.table === "requirements") {
        return { data: [{ id: REQ_ID, approval_status: "approved" }], error: null };
      }
      if (entry.rpcFn === "create_requirement_brief_version") {
        return { data: sampleBriefRow(3), error: null };
      }
      if (entry.table === "requirement_briefs" && entry.action === "select") {
        return { data: [sampleBriefRow(3), sampleBriefRow(2)], count: 2, error: null };
      }
      if (entry.table === "requirement_briefs" && entry.action === "update") {
        return { data: sampleBriefRow(3, "finalized"), error: null };
      }
      return { data: null, error: null };
    });

    const created = await repo.createVersion({ userId: USER_ID, client }, PROJECT_ID, {
      title: "Brief v3",
      summary: "Sum",
      sections: [],
      approvedRequirementIds: [REQ_ID],
      unresolvedMissingInfoIds: [],
    });
    expect(created.version).toBe(3);
    expect(logs[2]?.action).toBe("rpc");
    expect(logs[2]?.rpcFn).toBe("create_requirement_brief_version");
    expect(logs[2]?.payload).toMatchObject({ p_project_id: PROJECT_ID, p_title: "Brief v3" });

    const history = await repo.listByProject({ userId: USER_ID, client }, PROJECT_ID, {
      page: 1,
      limit: 10,
    });
    expect(history.items).toHaveLength(2);
    expect(history.pagination.total).toBe(2);

    const updated = await repo.updateSections({ userId: USER_ID, client }, BRIEF_ID, [], {
      status: "finalized",
      title: "Final Brief",
      summary: "Final summary",
    });
    expect(updated.status).toBe("finalized");
    expect(logs.at(-1)?.payload).toMatchObject({
      status: "finalized",
      title: "Final Brief",
      summary: "Final summary",
    });
  });

  it("checklistRepository blocks unapproved requirements and maps zero-row update/delete to NotFoundError", async () => {
    const repo = new SupabaseChecklistRepository();

    const { client: unapprovedClient } = createMockDb((entry) => {
      if (entry.table === "projects") return { data: { id: PROJECT_ID }, error: null };
      return { data: [{ id: REQ_ID, approval_status: "pending" }], error: null };
    });

    await expect(
      repo.create({ userId: USER_ID, client: unapprovedClient }, PROJECT_ID, {
        requirementId: REQ_ID,
        title: "Build Auth",
        importanceScore: 8,
      }),
    ).rejects.toBeInstanceOf(UnprocessableEntityError);

    const { client: emptyClient } = createMockDb(() => ({ data: null, error: null }));
    await expect(
      repo.update({ userId: USER_ID, client: emptyClient }, TASK_ID, { status: "done" }),
    ).rejects.toBeInstanceOf(NotFoundError);
    await expect(
      repo.delete({ userId: USER_ID, client: emptyClient }, TASK_ID),
    ).rejects.toBeInstanceOf(NotFoundError);
  });

  it("readinessRepository persists snapshots atomically via RPC and maps errors on rollback", async () => {
    const repo = new SupabaseReadinessRepository();

    const { client, logs } = createMockDb((entry) => {
      if (entry.table === "projects") return { data: { id: PROJECT_ID }, error: null };
      if (entry.rpcFn === "record_readiness_assessment") {
        return {
          data: {
            id: "snap-1",
            project_id: PROJECT_ID,
            owner_id: USER_ID,
            score: "85.00",
            status: "partially_ready",
            is_brief_ready: false,
            reasons: [],
            assessed_at: "2026-12-06T00:00:00Z",
          },
          error: null,
        };
      }
      return { data: null, error: null };
    });

    const sampleAssessment = {
      projectId: PROJECT_ID,
      score: 85,
      status: "partially_ready" as const,
      isBriefReady: false,
      metrics: {
        totalRequirements: 1,
        confirmedRequirements: 1,
        unclearRequirements: 0,
        approvedRequirements: 1,
        openMissingInfoCount: 0,
        pendingClarificationReviewCount: 0,
        checklistTaskCount: 0,
      },
      reasons: [],
      assessedAt: "2026-12-06T00:00:00Z",
    };

    const snap = await repo.createSnapshot({ userId: USER_ID, client }, sampleAssessment);
    expect(snap.score).toBe(85);
    expect(logs[1]?.action).toBe("rpc");
    expect(logs[1]?.rpcFn).toBe("record_readiness_assessment");
    expect(logs[1]?.payload).toMatchObject({
      p_project_id: PROJECT_ID,
      p_score: 85,
      p_status: "partially_ready",
      p_is_brief_ready: false,
    });

    const { client: failClient } = createMockDb((entry) => {
      if (entry.table === "projects") return { data: { id: PROJECT_ID }, error: null };
      return {
        data: null,
        error: { code: "23514", message: "check constraint violated" },
      };
    });
    await expect(
      repo.createSnapshot({ userId: USER_ID, client: failClient }, sampleAssessment),
    ).rejects.toBeInstanceOf(UnprocessableEntityError);

    const { client: historyClient, logs: historyLogs } = createMockDb(() => ({
      data: [
        {
          id: "snap-1",
          project_id: PROJECT_ID,
          owner_id: USER_ID,
          score: "85.00",
          status: "partially_ready",
          is_brief_ready: false,
          reasons: [],
          assessed_at: "2026-12-06T00:00:00Z",
        },
      ],
      count: 1,
      error: null,
    }));

    const history = await repo.listByProject(
      { userId: USER_ID, client: historyClient },
      PROJECT_ID,
      { page: 1, limit: 5 },
    );
    expect(history.items).toHaveLength(1);
    expect(history.pagination.total).toBe(1);
    expect(historyLogs[0]?.eqFilters).toContainEqual(["owner_id", USER_ID]);
  });

  it("uses atomic RPCs for createManyWithEvidence and persistProjectAnalysis and maps conflicts", async () => {
    const reqRepo = new SupabaseRequirementRepository();
    const analysisRepo = new SupabaseAnalysisRepository();

    const { client: dupClient } = createMockDb((entry) => {
      if (entry.table === "projects") return { data: { id: PROJECT_ID }, error: null };
      return { data: null, error: { code: "23505", message: "duplicate key" } };
    });

    await expect(
      reqRepo.createManyWithEvidence({ userId: USER_ID, client: dupClient }, PROJECT_ID, [
        {
          code: "REQ-001",
          title: "Auth",
          description: "Desc",
          category: "functional",
          classification: "confirmed",
          scopeImpact: 8,
          timeCostImpact: 6,
          dependencyImpact: 9,
          urgency: 8,
          weightedImportanceScore: 7.75,
          evidence: [],
        },
      ]),
    ).rejects.toBeInstanceOf(ConflictError);

    const { client, logs } = createMockDb((entry) => {
      if (entry.table === "projects") return { data: { id: PROJECT_ID }, error: null };
      return {
        data: {
          requirementIds: [REQ_ID],
          missingInfoIds: [GAP_ID],
          clarificationQuestionIds: [Q_ID],
        },
        error: null,
      };
    });

    const bundleResult = await analysisRepo.persistBundle(
      { userId: USER_ID, client },
      PROJECT_ID,
      {
        requirements: [],
        missingInfo: [],
        clarifications: [],
        projectStatus: "in_review",
      },
    );

    expect(logs[1]?.rpcFn).toBe("persist_project_analysis");
    expect(bundleResult).toEqual({
      requirementIds: [REQ_ID],
      missingInfoIds: [GAP_ID],
      clarificationQuestionIds: [Q_ID],
    });
  });

  it("analysisRepository promotes grounded missed requirements via RPC, hydrates reviews, and prevents duplicates", async () => {
    const repo = new SupabaseAnalysisRepository();
    const RUN_ID = "88888888-8888-4888-8888-888888888888";
    const REVIEW_ID = "99999999-9999-4999-8999-999999999999";

    const { client, logs } = createMockDb((entry) => {
      if (entry.rpcFn === "promote_verification_missed_requirement") {
        return {
          data: { requirementId: REQ_ID, reviewId: REVIEW_ID, code: "REQ-002" },
          error: null,
        };
      }
      if (entry.table === "requirements") {
        return {
          data: {
            id: REQ_ID,
            project_id: PROJECT_ID,
            owner_id: USER_ID,
            code: "REQ-002",
            title: "Retain audit logs for 90 days",
            description: "Audit retention requirement",
            category: "non_functional",
            classification: "confirmed",
            approval_status: "pending",
            scope_impact: 5,
            time_cost_impact: 5,
            dependency_impact: 5,
            urgency: 5,
            weighted_importance_score: 5,
            importance_rationale: "Explicitly stated in source",
            reviewer_notes: null,
            approved_by: null,
            approved_at: null,
            created_at: "2026-12-06T00:00:00Z",
            updated_at: "2026-12-06T00:00:00Z",
          },
          error: null,
        };
      }
      if (entry.table === "requirement_evidence") {
        return {
          data: [
            {
              id: "ev-1",
              requirement_id: REQ_ID,
              project_id: PROJECT_ID,
              owner_id: USER_ID,
              source_type: "transcript",
              source_label: "Kickoff",
              excerpt: "Audit logs must retain 90 days.",
              location_hint: null,
              confidence_note: "Promoted",
              created_at: "2026-12-06T00:00:00Z",
            },
          ],
          error: null,
        };
      }
      if (entry.table === "clarification_questions") {
        return { data: [], error: null };
      }
      if (entry.table === "verification_finding_reviews" && entry.action === "select") {
        return {
          data: {
            id: REVIEW_ID,
            analysis_run_id: RUN_ID,
            project_id: PROJECT_ID,
            owner_id: USER_ID,
            finding_kind: "missed_requirement",
            finding_index: 0,
            action: "promoted",
            promoted_requirement_id: REQ_ID,
            reason: "Confirmed valid",
            reviewed_by: USER_ID,
            reviewed_at: "2026-12-06T01:00:00Z",
          },
          error: null,
        };
      }
      return { data: null, error: null };
    });

    const promoted = await repo.promoteMissedRequirement(
      { userId: USER_ID, client },
      {
        analysisRunId: RUN_ID,
        findingIndex: 0,
        scopeImpact: 5,
        timeCostImpact: 5,
        dependencyImpact: 5,
        urgency: 5,
        weightedImportanceScore: 5,
        reason: "Confirmed valid",
      },
    );

    expect(logs[0]?.rpcFn).toBe("promote_verification_missed_requirement");
    expect(logs[0]?.payload).toEqual({
      p_analysis_run_id: RUN_ID,
      p_finding_index: 0,
      p_scope_impact: 5,
      p_time_cost_impact: 5,
      p_dependency_impact: 5,
      p_urgency: 5,
      p_weighted_importance_score: 5,
      p_reason: "Confirmed valid",
    });
    expect(promoted.requirement.approvalStatus).toBe("pending");
    expect(promoted.review.action).toBe("promoted");
    expect(promoted.review.promotedRequirementId).toBe(REQ_ID);

    const promotePayload = {
      analysisRunId: RUN_ID,
      findingIndex: 99,
      scopeImpact: 5,
      timeCostImpact: 5,
      dependencyImpact: 5,
      urgency: 5,
      weightedImportanceScore: 5,
    };

    const { client: badIdxClient } = createMockDb(() => ({
      data: null,
      error: { code: "22023", message: "Requested missed requirement finding index 99 does not exist." },
    }));
    await expect(
      repo.promoteMissedRequirement({ userId: USER_ID, client: badIdxClient }, promotePayload),
    ).rejects.toBeInstanceOf(ValidationError);

    const { client: ungroundedClient } = createMockDb(() => ({
      data: null,
      error: { code: "P0001", message: "Missed requirement evidence excerpt is not grounded verbatim." },
    }));
    await expect(
      repo.promoteMissedRequirement({ userId: USER_ID, client: ungroundedClient }, promotePayload),
    ).rejects.toBeInstanceOf(UnprocessableEntityError);

    const { client: crossUserClient } = createMockDb(() => ({
      data: null,
      error: { code: "42501", message: "Analysis run not found or access denied." },
    }));
    await expect(
      repo.promoteMissedRequirement({ userId: USER_ID, client: crossUserClient }, promotePayload),
    ).rejects.toBeInstanceOf(ForbiddenError);

    const { client: dupPromoClient } = createMockDb(() => ({
      data: null,
      error: { code: "23505", message: "This missed requirement finding has already been promoted." },
    }));
    await expect(
      repo.promoteMissedRequirement({ userId: USER_ID, client: dupPromoClient }, promotePayload),
    ).rejects.toBeInstanceOf(ConflictError);

    const { client: dupClient } = createMockDb((entry) => {
      if (entry.table === "projects") return { data: { id: PROJECT_ID }, error: null };
      return { data: null, error: { code: "23505", message: "duplicate key" } };
    });

    await expect(
      repo.dismissVerificationFinding(
        { userId: USER_ID, client: dupClient },
        {
          analysisRunId: RUN_ID,
          projectId: PROJECT_ID,
          findingKind: "contradiction",
          findingIndex: 0,
          reason: "False positive",
        },
      ),
    ).rejects.toBeInstanceOf(ConflictError);

    // Maps RLS 42501 policy failure on dismissal (cross-user, invalid kind/index/object, missing reason) to ForbiddenError
    const { client: rlsBlockedClient } = createMockDb((entry) => {
      if (entry.table === "projects") return { data: { id: PROJECT_ID }, error: null };
      return {
        data: null,
        error: { code: "42501", message: "new row violates row-level security policy" },
      };
    });

    await expect(
      repo.dismissVerificationFinding(
        { userId: USER_ID, client: rlsBlockedClient },
        {
          analysisRunId: RUN_ID,
          projectId: PROJECT_ID,
          findingKind: "contradiction",
          findingIndex: 99,
          reason: "Invalid target",
        },
      ),
    ).rejects.toBeInstanceOf(ForbiddenError);
  });
});
