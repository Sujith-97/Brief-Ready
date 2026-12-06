import { describe, expect, it } from "vitest";
import {
  ConflictError,
  NotFoundError,
  UnprocessableEntityError,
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

  it("readinessRepository persists snapshots and maps numeric scores", async () => {
    const repo = new SupabaseReadinessRepository();

    const { client } = createMockDb((entry) => {
      if (entry.table === "projects") return { data: { id: PROJECT_ID }, error: null };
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
    });

    const snap = await repo.createSnapshot(
      { userId: USER_ID, client },
      {
        projectId: PROJECT_ID,
        score: 85,
        status: "partially_ready",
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
      },
    );
    expect(snap.score).toBe(85);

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
});
