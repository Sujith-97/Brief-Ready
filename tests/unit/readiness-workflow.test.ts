import fs from "node:fs";
import path from "node:path";
import * as React from "react";
import { renderToStaticMarkup } from "react-dom/server";

// Vitest esbuild JSX transform emits React.createElement calls without automatic runtime.
(globalThis as { React?: typeof React }).React = React;

import { describe, expect, it, vi } from "vitest";
import {
  ConflictAppError,
  NotFoundAppError,
  ServiceUnavailableAppError,
  UnprocessableAppError,
} from "@/lib/api/errors";
import {
  computeBriefFreshness,
  evaluateExplainableReadiness,
} from "@/lib/scoring/readiness";
import type { AppSupabaseClient } from "@/lib/supabase/server";
import { readinessRequestSchema } from "@/lib/validation";
import {
  SupabaseProjectService,
  SupabaseReadinessService,
} from "@/services";
import type { Database } from "@/types";
import { ReadinessPanel } from "@/components/checklist/ReadinessPanel";
import {
  buildReadinessTabBadgeLabel,
  canTransitionProjectToReady,
  getReadinessFreshnessBanner,
} from "@/components/checklist/readiness-helpers";

const USER_A = "11111111-1111-4111-8111-111111111111";
const USER_B = "22222222-2222-4222-8222-222222222222";
const PROJ_A = "33333333-3333-4333-8333-333333333333";
const REQ_1 = "44444444-4444-4444-8444-444444444441";
const REQ_2 = "44444444-4444-4444-8444-444444444442";
const REQ_REJ = "44444444-4444-4444-8444-444444444443";
const REQ_SUP = "44444444-4444-4444-8444-444444444444";
const MI_CRIT = "55555555-5555-4555-8555-555555555551";
const MI_LOW = "55555555-5555-4555-8555-555555555552";
const Q_1 = "66666666-6666-4666-8666-666666666661";
const RESP_PENDING = "77777777-7777-4777-8777-777777777771";
const TASK_1 = "88888888-8888-4888-8888-888888888881";
const TASK_2 = "88888888-8888-4888-8888-888888888882";
const BRIEF_1 = "99999999-9999-4999-8999-999999999991";

type ProjectRow = Database["public"]["Tables"]["projects"]["Row"];
type RequirementRow = Database["public"]["Tables"]["requirements"]["Row"];
type MissingInfoRow = Database["public"]["Tables"]["missing_information"]["Row"];
type QuestionRow = Database["public"]["Tables"]["clarification_questions"]["Row"];
type ResponseRow = Database["public"]["Tables"]["clarification_responses"]["Row"];
type TaskRow = Database["public"]["Tables"]["checklist_tasks"]["Row"];
type BriefRow = Database["public"]["Tables"]["requirement_briefs"]["Row"];
type SourceRow = Database["public"]["Tables"]["project_sources"]["Row"];
type SnapshotRow = Database["public"]["Tables"]["readiness_assessments"]["Row"];

interface ReadinessStore {
  projects: ProjectRow[];
  sources: SourceRow[];
  requirements: RequirementRow[];
  missingInformation: MissingInfoRow[];
  questions: QuestionRow[];
  responses: ResponseRow[];
  tasks: TaskRow[];
  briefs: BriefRow[];
  snapshots: SnapshotRow[];
  simulateOutage?: boolean;
}

function makePastIso(offsetMinutes: number): string {
  return new Date(Date.now() - offsetMinutes * 60_000).toISOString();
}

function createReadinessStore(): ReadinessStore {
  const createdAt = makePastIso(60);
  const updatedAt = makePastIso(45);
  return {
    projects: [
      {
        id: PROJ_A,
        owner_id: USER_A,
        name: "Northstar Logistics Portal",
        client_name: "Northstar",
        summary: "Freight dispatch & customs approval portal.",
        raw_input_text: "",
        status: "in_review",
        readiness_score: null,
        created_at: createdAt,
        updated_at: updatedAt,
      },
    ],
    sources: [
      {
        id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1",
        project_id: PROJ_A,
        owner_id: USER_A,
        source_type: "document",
        source_label: "Scope Brief",
        content_hash: "abc123",
        raw_text: "Manifests above $25,000 require dual supervisor approval.",
        char_count: 58,
        created_at: createdAt,
        updated_at: updatedAt,
      },
    ],
    requirements: [
      {
        id: REQ_1,
        project_id: PROJ_A,
        owner_id: USER_A,
        code: "REQ-001",
        title: "Dual Approval Threshold",
        description: "Require dual approval over $25k.",
        category: "functional",
        classification: "confirmed",
        approval_status: "approved",
        scope_impact: 8,
        time_cost_impact: 7,
        dependency_impact: 7,
        urgency: 8,
        weighted_importance_score: 7.55,
        priority_band: "high",
        importance_rationale: "Core rule",
        factor_rationales: null,
        reviewer_notes: null,
        approved_by: USER_A,
        approved_at: updatedAt,
        analysis_run_id: null,
        ambiguity_notes: null,
        superseded_by_run_id: null,
        superseded_at: null,
        conflicts_with_requirement_id: null,
        conflict_kind: null,
        conflict_note: null,
        created_at: createdAt,
        updated_at: updatedAt,
      },
      {
        id: REQ_2,
        project_id: PROJ_A,
        owner_id: USER_A,
        code: "REQ-002",
        title: "Customs Webhook Retry",
        description: "Retry failed webhooks cleanly.",
        category: "non_functional",
        classification: "confirmed",
        approval_status: "approved",
        scope_impact: 7,
        time_cost_impact: 6,
        dependency_impact: 7,
        urgency: 7,
        weighted_importance_score: 6.75,
        priority_band: "high",
        importance_rationale: "Reliability",
        factor_rationales: null,
        reviewer_notes: null,
        approved_by: USER_A,
        approved_at: updatedAt,
        analysis_run_id: null,
        ambiguity_notes: null,
        superseded_by_run_id: null,
        superseded_at: null,
        conflicts_with_requirement_id: null,
        conflict_kind: null,
        conflict_note: null,
        created_at: createdAt,
        updated_at: updatedAt,
      },
      {
        id: REQ_REJ,
        project_id: PROJ_A,
        owner_id: USER_A,
        code: "REQ-003",
        title: "Rejected Fax Import",
        description: "Out of scope fax integration.",
        category: "functional",
        classification: "confirmed",
        approval_status: "rejected",
        scope_impact: 3,
        time_cost_impact: 3,
        dependency_impact: 2,
        urgency: 2,
        weighted_importance_score: 2.55,
        priority_band: "low",
        importance_rationale: "Out of scope",
        factor_rationales: null,
        reviewer_notes: "Rejected by PM",
        approved_by: null,
        approved_at: null,
        analysis_run_id: null,
        ambiguity_notes: null,
        superseded_by_run_id: null,
        superseded_at: null,
        conflicts_with_requirement_id: null,
        conflict_kind: null,
        conflict_note: null,
        created_at: createdAt,
        updated_at: updatedAt,
      },
      {
        id: REQ_SUP,
        project_id: PROJ_A,
        owner_id: USER_A,
        code: "REQ-004",
        title: "Superseded Draft Item",
        description: "Replaced by REQ-001.",
        category: "functional",
        classification: "unclear",
        approval_status: "superseded",
        scope_impact: 4,
        time_cost_impact: 4,
        dependency_impact: 4,
        urgency: 4,
        weighted_importance_score: 4,
        priority_band: "medium",
        importance_rationale: "Superseded",
        factor_rationales: null,
        reviewer_notes: null,
        approved_by: null,
        approved_at: null,
        analysis_run_id: null,
        ambiguity_notes: null,
        superseded_by_run_id: null,
        superseded_at: updatedAt,
        conflicts_with_requirement_id: null,
        conflict_kind: null,
        conflict_note: null,
        created_at: createdAt,
        updated_at: updatedAt,
      },
    ],
    missingInformation: [],
    questions: [],
    responses: [],
    tasks: [
      {
        id: TASK_1,
        project_id: PROJ_A,
        requirement_id: REQ_1,
        owner_id: USER_A,
        title: "REQ-001: Dual Approval Threshold",
        description: "Implement threshold middleware.",
        status: "todo",
        priority: "high",
        importance_score: 7.55,
        assignee_name: null,
        due_date: null,
        creation_mode: "generated",
        created_at: createdAt,
        updated_at: updatedAt,
      },
      {
        id: TASK_2,
        project_id: PROJ_A,
        requirement_id: REQ_2,
        owner_id: USER_A,
        title: "REQ-002: Customs Webhook Retry",
        description: "Implement exponential backoff worker.",
        status: "in_progress",
        priority: "high",
        importance_score: 6.75,
        assignee_name: null,
        due_date: null,
        creation_mode: "generated",
        created_at: createdAt,
        updated_at: updatedAt,
      },
    ],
    briefs: [
      {
        id: BRIEF_1,
        project_id: PROJ_A,
        owner_id: USER_A,
        version: 1,
        status: "finalized",
        title: "Northstar Logistics Portal Brief",
        summary: "Approved summary",
        sections: [],
        approved_requirement_ids: [REQ_1, REQ_2],
        unresolved_missing_info_ids: [],
        generated_at: makePastIso(40),
        updated_at: makePastIso(40),
      },
    ],
    snapshots: [],
  };
}

function createReadinessMockSupabase(
  store: ReadinessStore,
  actingUserId: string,
): AppSupabaseClient {
  let snapSeq = 1;

  const client = {
    from(table: string) {
      const filters: Array<(row: Record<string, unknown>) => boolean> = [];
      const orderings: Array<{ column: string; ascending: boolean }> = [];
      let pendingUpdate: Record<string, unknown> | null = null;
      let limitCount: number | null = null;

      const exec = async (mode: "list" | "single" | "maybeSingle") => {
        if (store.simulateOutage) {
          return {
            data: null,
            error: {
              code: "PGRST001",
              message: "relation public.readiness_assessments tcp failure",
            },
          };
        }

        if (pendingUpdate) {
          if (table !== "projects") {
            return {
              data: null,
              error: { code: "42501", message: "permission denied for table" },
            };
          }
          const matched = store.projects.filter(
            (r) =>
              r.owner_id === actingUserId &&
              filters.every((f) => f(r as unknown as Record<string, unknown>)),
          );
          const now = new Date().toISOString();
          for (const row of matched) {
            Object.assign(row, pendingUpdate, { updated_at: now });
          }
          if (mode === "single" || mode === "maybeSingle") {
            if (matched.length === 0) {
              return {
                data: null,
                error:
                  mode === "single"
                    ? { code: "PGRST116", message: "Not found" }
                    : null,
              };
            }
            return { data: structuredClone(matched[0]), error: null };
          }
          return { data: structuredClone(matched), error: null };
        }

        const sourceRows =
          table === "projects"
            ? store.projects
            : table === "project_sources"
              ? store.sources
              : table === "requirements"
                ? store.requirements
                : table === "missing_information"
                  ? store.missingInformation
                  : table === "clarification_questions"
                    ? store.questions
                    : table === "clarification_responses"
                      ? store.responses
                      : table === "checklist_tasks"
                        ? store.tasks
                        : table === "requirement_briefs"
                          ? store.briefs
                          : table === "readiness_assessments"
                            ? store.snapshots
                            : [];

        const matched = (sourceRows as unknown as Array<Record<string, unknown>>)
          .filter(
            (r) => r.owner_id === actingUserId && filters.every((f) => f(r)),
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
              error: { code: "PGRST116", message: "Row not found" },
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

    async rpc(fnName: string, params: Record<string, unknown>) {
      if (store.simulateOutage) {
        return {
          data: null,
          error: { code: "PGRST001", message: "postgres rpc timeout" },
        };
      }

      if (fnName === "compute_project_readiness_metrics") {
        const projectId = String(params.p_project_id);
        const project = store.projects.find(
          (p) => p.id === projectId && p.owner_id === actingUserId,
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
        const activeReqs = store.requirements.filter(
          (r) =>
            r.project_id === projectId &&
            r.owner_id === actingUserId &&
            r.approval_status !== "rejected" &&
            r.approval_status !== "superseded",
        );
        return {
          data: {
            totalRequirements: activeReqs.length,
            confirmedRequirements: activeReqs.filter(
              (r) => r.classification === "confirmed",
            ).length,
            unclearRequirements: activeReqs.filter(
              (r) => r.classification === "unclear",
            ).length,
            approvedRequirements: activeReqs.filter(
              (r) => r.approval_status === "approved",
            ).length,
            openMissingInfoCount: store.missingInformation.filter(
              (m) =>
                m.project_id === projectId &&
                m.owner_id === actingUserId &&
                m.status === "open",
            ).length,
            pendingClarificationReviewCount: store.responses.filter(
              (r) =>
                r.project_id === projectId &&
                r.owner_id === actingUserId &&
                (r.review_status === "pending_review" ||
                  r.review_status === "needs_followup"),
            ).length,
            checklistTaskCount: store.tasks.filter(
              (t) => t.project_id === projectId && t.owner_id === actingUserId,
            ).length,
            rejectedRequirements: store.requirements.filter(
              (r) =>
                r.project_id === projectId &&
                r.owner_id === actingUserId &&
                r.approval_status === "rejected",
            ).length,
            supersededRequirements: store.requirements.filter(
              (r) =>
                r.project_id === projectId &&
                r.owner_id === actingUserId &&
                r.approval_status === "superseded",
            ).length,
          },
          error: null,
        };
      }

      if (fnName === "record_readiness_assessment") {
        const projectId = String(params.p_project_id);
        const project = store.projects.find(
          (p) => p.id === projectId && p.owner_id === actingUserId,
        );
        if (!project) {
          return {
            data: null,
            error: {
              code: "P0002",
              message: "[NOT_FOUND] Project was not found.",
            },
          };
        }
        if (project.status === "archived") {
          return {
            data: null,
            error: {
              code: "P0001",
              message:
                "[CONFLICT] Cannot recalculate or record readiness assessments for an archived project.",
            },
          };
        }
        const row: SnapshotRow = {
          id: `aaaaaaaa-aaaa-4aaa-8aaa-${String(snapSeq++).padStart(12, "0")}`,
          project_id: projectId,
          owner_id: actingUserId,
          score: Number(params.p_score),
          status: params.p_status as SnapshotRow["status"],
          is_brief_ready: Boolean(params.p_is_brief_ready),
          metrics: params.p_metrics as SnapshotRow["metrics"],
          reasons: params.p_reasons as SnapshotRow["reasons"],
          assessed_at: String(
            params.p_assessed_at ?? new Date().toISOString(),
          ),
        };
        store.snapshots.push(row);
        project.readiness_score = Number(params.p_score);
        if (project.status === "ready" && !row.is_brief_ready) {
          project.status = "in_review";
        }
        return { data: structuredClone(row), error: null };
      }

      throw new Error(`Unexpected RPC: ${fnName}`);
    },
  };

  return client as unknown as AppSupabaseClient;
}

describe("P4.10 explainable deterministic readiness model", () => {
  it("validates readinessRequestSchema strictly", () => {
    expect(readinessRequestSchema.safeParse({ projectId: PROJ_A }).success).toBe(
      true,
    );
    expect(
      readinessRequestSchema.safeParse({
        projectId: PROJ_A,
        forceReady: true,
      }).success,
    ).toBe(false);
  });

  it("returns not_ready with score 0 when zero approved requirements exist, excluding rejected/superseded from denominator", () => {
    const res = evaluateExplainableReadiness({
      projectId: PROJ_A,
      requirements: [
        {
          id: REQ_1,
          code: "REQ-001",
          title: "Pending login",
          classification: "confirmed",
          approvalStatus: "pending",
        },
        {
          id: REQ_REJ,
          code: "REQ-002",
          title: "Rejected item",
          classification: "confirmed",
          approvalStatus: "rejected",
        },
        {
          id: REQ_SUP,
          code: "REQ-003",
          title: "Superseded item",
          classification: "unclear",
          approvalStatus: "superseded",
        },
      ],
      missingInformation: [],
      clarificationQuestions: [],
      clarificationResponses: [],
      checklistTasks: [],
      brief: null,
    });

    expect(res.status).toBe("not_ready");
    expect(res.score).toBe(0);
    expect(res.isBriefReady).toBe(false);
    expect(res.dimensions.requirementApproval.activeTotal).toBe(1);
    expect(res.dimensions.requirementApproval.rejectedCount).toBe(1);
    expect(res.dimensions.requirementApproval.supersededCount).toBe(1);
    expect(res.blockers.some((b) => b.code === "NO_APPROVED_REQUIREMENTS")).toBe(
      true,
    );
  });

  it("distinguishes blocking critical/high missing decisions from non-blocking low informational gaps and caps score when blockers exist", () => {
    const blocked = evaluateExplainableReadiness({
      projectId: PROJ_A,
      requirements: [
        {
          id: REQ_1,
          code: "REQ-001",
          title: "Dual approval",
          classification: "confirmed",
          approvalStatus: "approved",
        },
      ],
      missingInformation: [
        {
          id: MI_CRIT,
          title: "Auth Token Expiry Window",
          severity: "critical",
          status: "open",
          relatedRequirementIds: [REQ_1],
        },
        {
          id: MI_LOW,
          title: "Preferred date format label",
          severity: "low",
          status: "open",
          relatedRequirementIds: [],
        },
      ],
      clarificationQuestions: [
        { id: Q_1, status: "sent" },
      ],
      clarificationResponses: [
        {
          id: RESP_PENDING,
          reviewStatus: "pending_review",
          reviewedAt: null,
        },
      ],
      checklistTasks: [
        { id: TASK_1, requirementId: REQ_1, status: "done" },
      ],
      brief: {
        id: BRIEF_1,
        version: 1,
        status: "finalized",
        generatedAt: makePastIso(10),
        approvedRequirementIds: [REQ_1],
        unresolvedMissingInfoIds: [MI_CRIT, MI_LOW],
      },
    });

    expect(blocked.status).toBe("needs_clarification");
    expect(blocked.isBriefReady).toBe(false);
    expect(blocked.score).toBeLessThanOrEqual(69);
    expect(blocked.dimensions.missingInformation.blockingCount).toBe(1);
    expect(blocked.dimensions.missingInformation.informationalCount).toBe(1);
    expect(
      blocked.blockers.some((b) => b.code === "BLOCKING_MISSING_INFORMATION"),
    ).toBe(true);
    expect(
      blocked.blockers.some(
        (b) => b.code === "CLARIFICATIONS_PENDING_DEVELOPER_REVIEW",
      ),
    ).toBe(true);

    // Even when 9/10 missing decisions are resolved and raw weighted sum > 69 (45+18+15+10+10 = 98), a single critical open blocker caps score at 69
    const cappedBySingleBlocker = evaluateExplainableReadiness({
      projectId: PROJ_A,
      requirements: [
        {
          id: REQ_1,
          code: "REQ-001",
          title: "Dual approval",
          classification: "confirmed",
          approvalStatus: "approved",
        },
      ],
      missingInformation: [
        ...Array.from({ length: 9 }, (_, i) => ({
          id: `55555555-5555-4555-8555-55555555551${i}`,
          title: `Resolved decision ${i + 1}`,
          severity: "medium" as const,
          status: "resolved" as const,
          relatedRequirementIds: [],
        })),
        {
          id: MI_CRIT,
          title: "Unresolved PCI Encryption Standard",
          severity: "critical",
          status: "open",
          relatedRequirementIds: [REQ_1],
        },
      ],
      clarificationQuestions: [],
      clarificationResponses: [],
      checklistTasks: [{ id: TASK_1, requirementId: REQ_1, status: "done" }],
      brief: {
        id: BRIEF_1,
        version: 1,
        status: "finalized",
        generatedAt: makePastIso(10),
        approvedRequirementIds: [REQ_1],
        unresolvedMissingInfoIds: [MI_CRIT],
      },
    });
    expect(cappedBySingleBlocker.scoreBreakdown.rawScore).toBe(98);
    expect(cappedBySingleBlocker.scoreBreakdown.blockerCapApplied).toBe(true);
    expect(cappedBySingleBlocker.scoreBreakdown.cappedScore).toBe(69);
    expect(cappedBySingleBlocker.score).toBe(69);
    expect(cappedBySingleBlocker.status).toBe("needs_clarification");
    expect(cappedBySingleBlocker.isBriefReady).toBe(false);

    // Completing tasks + resolving critical gap while leaving ONLY low informational gap does NOT block core readiness once review & brief pass
    const lowGapOnly = evaluateExplainableReadiness({
      projectId: PROJ_A,
      requirements: [
        {
          id: REQ_1,
          code: "REQ-001",
          title: "Dual approval",
          classification: "confirmed",
          approvalStatus: "approved",
        },
      ],
      missingInformation: [
        {
          id: MI_CRIT,
          title: "Auth Token Expiry Window",
          severity: "critical",
          status: "resolved",
          relatedRequirementIds: [REQ_1],
        },
        {
          id: MI_LOW,
          title: "Preferred date format label",
          severity: "low",
          status: "open",
          relatedRequirementIds: [],
        },
      ],
      clarificationQuestions: [],
      clarificationResponses: [
        {
          id: RESP_PENDING,
          reviewStatus: "rejected",
          reviewedAt: makePastIso(20),
        },
      ],
      checklistTasks: [
        { id: TASK_1, requirementId: REQ_1, status: "todo" },
      ],
      brief: {
        id: BRIEF_1,
        version: 1,
        status: "ready_for_review",
        generatedAt: makePastIso(10),
        approvedRequirementIds: [REQ_1],
        unresolvedMissingInfoIds: [MI_LOW],
      },
    });

    expect(lowGapOnly.blockers).toHaveLength(0);
    expect(
      lowGapOnly.warnings.some((w) => w.code === "ADVISORY_MISSING_INFORMATION"),
    ).toBe(true);
    expect(lowGapOnly.status).toBe("ready");
    expect(lowGapOnly.isBriefReady).toBe(true);
    expect(lowGapOnly.score).toBeLessThan(100);
  });

  it("blocks uncovered approved requirements, missing/stale briefs, and warns on draft briefs and stale checklist tasks", () => {
    const missingTaskAndBrief = evaluateExplainableReadiness({
      projectId: PROJ_A,
      requirements: [
        {
          id: REQ_1,
          code: "REQ-001",
          title: "Dual approval",
          classification: "confirmed",
          approvalStatus: "approved",
        },
        {
          id: REQ_2,
          code: "REQ-002",
          title: "Webhook retry",
          classification: "confirmed",
          approvalStatus: "approved",
        },
      ],
      missingInformation: [],
      clarificationQuestions: [],
      clarificationResponses: [],
      checklistTasks: [
        { id: TASK_1, requirementId: REQ_1, status: "done" },
      ],
      brief: null,
    });

    expect(missingTaskAndBrief.status).toBe("partially_ready");
    expect(missingTaskAndBrief.isBriefReady).toBe(false);
    expect(
      missingTaskAndBrief.dimensions.checklistCoverage
        .uncoveredApprovedRequirementIds,
    ).toEqual([REQ_2]);
    expect(
      missingTaskAndBrief.blockers.map((b) => b.code),
    ).toEqual(
      expect.arrayContaining([
        "APPROVED_REQUIREMENTS_WITHOUT_TASKS",
        "PROJECT_BRIEF_MISSING",
      ]),
    );

    const staleBriefAndDraftWarnings = evaluateExplainableReadiness({
      projectId: PROJ_A,
      requirements: [
        {
          id: REQ_1,
          code: "REQ-001",
          title: "Dual approval",
          classification: "confirmed",
          approvalStatus: "approved",
        },
        {
          id: REQ_2,
          code: "REQ-002",
          title: "Webhook retry",
          classification: "confirmed",
          approvalStatus: "approved",
        },
        {
          id: REQ_REJ,
          code: "REQ-003",
          title: "Old req",
          classification: "confirmed",
          approvalStatus: "rejected",
        },
      ],
      missingInformation: [],
      clarificationQuestions: [],
      clarificationResponses: [],
      checklistTasks: [
        { id: TASK_1, requirementId: REQ_1, status: "done" },
        { id: TASK_2, requirementId: REQ_2, status: "blocked" },
        {
          id: "88888888-8888-4888-8888-888888888883",
          requirementId: REQ_REJ,
          status: "todo",
        },
      ],
      brief: {
        id: BRIEF_1,
        version: 1,
        status: "draft",
        generatedAt: makePastIso(15),
        approvedRequirementIds: [REQ_1], // Missing REQ-002 -> stale!
        unresolvedMissingInfoIds: [],
      },
    });

    expect(staleBriefAndDraftWarnings.dimensions.projectBrief.isStale).toBe(
      true,
    );
    expect(
      staleBriefAndDraftWarnings.blockers.some(
        (b) => b.code === "PROJECT_BRIEF_STALE",
      ),
    ).toBe(true);
    expect(
      staleBriefAndDraftWarnings.warnings.map((w) => w.code),
    ).toEqual(
      expect.arrayContaining([
        "TASKS_LINKED_TO_NON_APPROVED_REQUIREMENTS",
        "CHECKLIST_TASKS_BLOCKED",
      ]),
    );

    const draftOnly = computeBriefFreshness({
      brief: {
        generatedAt: makePastIso(5),
        approvedRequirementIds: [REQ_1, REQ_2],
        unresolvedMissingInfoIds: [],
      },
      requirements: [
        { id: REQ_1, approvalStatus: "approved" },
        { id: REQ_2, approvalStatus: "approved" },
      ],
      missingInformation: [],
      clarificationResponses: [],
    });
    expect(draftOnly.hasUpdatesSinceGenerated).toBe(false);
  });
});

describe("P4.10 SupabaseReadinessService persistence, freshness, and project lifecycle", () => {
  it("keeps getReadiness strictly non-mutating, persists snapshots on assessProject, and flags staleness after project changes", async () => {
    const store = createReadinessStore();
    const readinessService = new SupabaseReadinessService();
    const projectService = new SupabaseProjectService();
    const ctx = {
      userId: USER_A,
      supabase: createReadinessMockSupabase(store, USER_A),
    };

    // 1. Initial GET is non-mutating and reports ready=100 while unsaved
    const initial = await readinessService.getReadiness(ctx, PROJ_A);
    expect(store.snapshots).toHaveLength(0);
    expect(store.projects[0]?.readiness_score).toBeNull();
    expect(store.projects[0]?.status).toBe("in_review");
    expect(initial.snapshot.hasPersistedAssessment).toBe(false);
    expect(initial.assessment.status).toBe("ready");
    expect(initial.assessment.score).toBe(100);
    expect(initial.assessment.isBriefReady).toBe(true);
    // Excluded counts visible while active denominator = 2
    expect(initial.assessment.dimensions.requirementApproval.activeTotal).toBe(2);
    expect(initial.assessment.dimensions.requirementApproval.rejectedCount).toBe(1);
    expect(initial.assessment.dimensions.requirementApproval.supersededCount).toBe(1);

    // 2. POST assessProject persists snapshot and updates readiness_score WITHOUT auto-promoting project status
    const saved = await readinessService.assessProject(ctx, PROJ_A);
    expect(store.snapshots).toHaveLength(1);
    expect(store.projects[0]?.readiness_score).toBe(100);
    expect(store.projects[0]?.status).toBe("in_review");
    expect(saved.snapshot.hasPersistedAssessment).toBe(true);
    expect(saved.snapshot.isStale).toBe(false);

    // 3. Explicit project transition to 'ready' succeeds when readiness is valid
    const promoted = await projectService.updateProject(ctx, PROJ_A, {
      status: "ready",
    });
    expect(promoted.status).toBe("ready");

    // 4. Subsequent project change makes saved snapshot stale and demotes ready -> in_review on next assessment
    store.missingInformation.push({
      id: MI_CRIT,
      project_id: PROJ_A,
      owner_id: USER_A,
      title: "Unresolved PCI retention policy",
      description: "Retention period unspecified.",
      impact_summary: "Compliance risk.",
      severity: "critical",
      status: "open",
      related_requirement_ids: [REQ_1],
      analysis_run_id: null,
      suggested_question: "What retention applies?",
      resolution_note: null,
      resolved_at: null,
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    });

    const staleRead = await readinessService.getReadiness(ctx, PROJ_A);
    expect(staleRead.snapshot.hasPersistedAssessment).toBe(true);
    expect(staleRead.snapshot.isStale).toBe(true);
    expect(staleRead.snapshot.staleReasons.length).toBeGreaterThan(0);
    expect(staleRead.assessment.status).toBe("needs_clarification");
    expect(staleRead.assessment.score).toBeLessThanOrEqual(69);
    // GET still non-mutating
    expect(store.snapshots).toHaveLength(1);
    expect(store.projects[0]?.status).toBe("ready");

    // Rejects manual transition back to 'ready' if regressed, and assessProject demotes ready -> in_review atomically via RPC without a second projects.update call
    const fromSpy = vi.spyOn(ctx.supabase, "from");
    const regressed = await readinessService.assessProject(ctx, PROJ_A);
    expect(store.snapshots).toHaveLength(2);
    expect(regressed.project.status).toBe("in_review");
    expect(store.projects[0]?.status).toBe("in_review");
    expect(regressed.snapshot.isStale).toBe(false);
    const projectUpdateCalls = fromSpy.mock.results.filter(
      (_res, idx) => fromSpy.mock.calls[idx]?.[0] === "projects",
    );
    expect(projectUpdateCalls.length).toBe(1); // Only verifyOwnedProject SELECT, never a second UPDATE
    fromSpy.mockRestore();

    await expect(
      projectService.updateProject(ctx, PROJ_A, { status: "ready" }),
    ).rejects.toThrow(UnprocessableAppError);
  });

  it("enforces archived 409 lockouts, cross-user 404 isolation, sanitized 503 outage, and zero AI/service_role usage", async () => {
    const store = createReadinessStore();
    const readinessService = new SupabaseReadinessService();
    const ownerCtx = {
      userId: USER_A,
      supabase: createReadinessMockSupabase(store, USER_A),
    };
    const otherCtx = {
      userId: USER_B,
      supabase: createReadinessMockSupabase(store, USER_B),
    };

    await expect(
      readinessService.getReadiness(otherCtx, PROJ_A),
    ).rejects.toThrow(NotFoundAppError);
    await expect(
      readinessService.assessProject(otherCtx, PROJ_A),
    ).rejects.toThrow(NotFoundAppError);

    store.projects[0]!.status = "archived";
    // Read remains allowed & never unarchives
    const archivedGet = await readinessService.getReadiness(ownerCtx, PROJ_A);
    expect(archivedGet.project.status).toBe("archived");
    // Persist/recalculate blocked on archived projects
    await expect(
      readinessService.assessProject(ownerCtx, PROJ_A),
    ).rejects.toThrow(ConflictAppError);

    store.simulateOutage = true;
    const consoleSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      let caught: unknown;
      try {
        await readinessService.getReadiness(ownerCtx, PROJ_A);
      } catch (err) {
        caught = err;
      }
      expect(caught).toBeInstanceOf(ServiceUnavailableAppError);
      expect((caught as Error).message).not.toContain(
        "public.readiness_assessments",
      );
    } finally {
      consoleSpy.mockRestore();
    }

    const repoRoot = process.cwd();
    for (const rel of [
      "src/services/readiness.service.ts",
      "src/lib/scoring/readiness.ts",
      "src/app/api/readiness/route.ts",
    ]) {
      const src = fs.readFileSync(path.join(repoRoot, rel), "utf8");
      expect(src).not.toMatch(/createSupabaseAdminClient/);
      expect(src).not.toMatch(/service_role/i);
      expect(src).not.toMatch(/analyzeRequirements|@google\/genai|gemini/i);
    }
  });
});

describe("P4.10 readiness UI helpers & ReadinessPanel SSR rendering", () => {
  it("computes helper labels and renders stale warnings, dimensions, blockers vs warnings, next steps, and lifecycle actions", () => {
    expect(
      canTransitionProjectToReady({
        projectStatus: "in_review",
        isBriefReady: true,
      }),
    ).toBe(true);
    expect(
      canTransitionProjectToReady({
        projectStatus: "draft",
        isBriefReady: true,
      }),
    ).toBe(false);
    expect(
      canTransitionProjectToReady({
        projectStatus: "in_review",
        isBriefReady: false,
      }),
    ).toBe(false);

    const staleBanner = getReadinessFreshnessBanner({
      hasPersistedAssessment: true,
      isStale: true,
      staleReasons: ["Requirements changed."],
      lastAssessedAt: "2026-12-07T10:00:00.000Z",
      lastRecordedStatus: "ready",
      lastRecordedScore: 100,
      latestDataChangeAt: "2026-12-07T11:00:00.000Z",
    });
    expect(staleBanner.kind).toBe("stale");

    const emptyHtml = renderToStaticMarkup(
      React.createElement(ReadinessPanel, {
        report: null,
        onRecalculate: () => {},
        onNavigateTab: () => {},
      }),
    );
    expect(emptyHtml).toContain("Readiness Not Assessed");
    expect(emptyHtml).toContain("Recalculate Assessment");

    const loadingHtml = renderToStaticMarkup(
      React.createElement(ReadinessPanel, {
        loading: true,
        report: null,
      }),
    );
    expect(loadingHtml).toContain("Loading deterministic 5-dimension readiness");

    const errorHtml = renderToStaticMarkup(
      React.createElement(ReadinessPanel, {
        report: null,
        error: "Unable to load readiness.",
        onRecalculate: () => {},
      }),
    );
    expect(errorHtml).toContain("Unable to load readiness.");

    const assessment = evaluateExplainableReadiness({
      projectId: PROJ_A,
      requirements: [
        {
          id: REQ_1,
          code: "REQ-001",
          title: "Dual approval",
          classification: "confirmed",
          approvalStatus: "approved",
        },
        {
          id: REQ_REJ,
          code: "REQ-002",
          title: "Rejected item",
          classification: "confirmed",
          approvalStatus: "rejected",
        },
      ],
      missingInformation: [
        {
          id: MI_CRIT,
          title: "Retention Window",
          severity: "high",
          status: "open",
          relatedRequirementIds: [REQ_1],
        },
      ],
      clarificationQuestions: [],
      clarificationResponses: [],
      checklistTasks: [{ id: TASK_1, requirementId: REQ_1, status: "todo" }],
      brief: null,
    });

    const report = {
      project: {
        id: PROJ_A,
        status: "in_review" as const,
        readinessScore: 100,
      },
      assessment,
      snapshot: {
        hasPersistedAssessment: true,
        isStale: true,
        staleReasons: ["Critical missing decision added."],
        lastAssessedAt: "2026-12-07T10:00:00.000Z",
        lastRecordedStatus: "ready" as const,
        lastRecordedScore: 100,
        latestDataChangeAt: "2026-12-07T12:00:00.000Z",
      },
    };

    expect(buildReadinessTabBadgeLabel(report)).toBe("Stale");

    const fullHtml = renderToStaticMarkup(
      React.createElement(ReadinessPanel, {
        report,
        projectStatus: "in_review",
        onRecalculate: () => {},
        onNavigateTab: () => {},
        onMarkProjectReady: () => {},
      }),
    );

    expect(fullHtml).toContain("Saved readiness assessment is stale");
    expect(fullHtml).toContain("Needs Attention / Clarification");
    expect(fullHtml).toContain("Requirement Approval");
    expect(fullHtml).toContain("Missing Information");
    expect(fullHtml).toContain("Clarification Review");
    expect(fullHtml).toContain("Checklist Coverage");
    expect(fullHtml).toContain("Project Brief Status &amp; Freshness");
    expect(fullHtml).toContain("Blocking Issues");
    expect(fullHtml).toContain("Warnings &amp; Execution Notes");
    expect(fullHtml).toContain("Recommended Next Actions");
    expect(fullHtml).toContain("2026-12-07 10:00 UTC");
  });
});
