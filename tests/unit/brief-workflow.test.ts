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
import type { AppSupabaseClient } from "@/lib/supabase/server";
import {
  generateBriefInputSchema,
  updateBriefSectionInputSchema,
} from "@/lib/validation";
import {
  buildDeterministicBriefDraft,
  SupabaseBriefService,
} from "@/services";
import type { BriefSectionData, Database } from "@/types";
import { BriefSection } from "@/components/brief/BriefSection";
import {
  canEditBrief,
  formatBriefFreshnessNotice,
  formatBriefTimestamp,
} from "@/components/brief/brief-helpers";

const USER_A = "11111111-1111-4111-8111-111111111111";
const USER_B = "22222222-2222-4222-8222-222222222222";
const PROJ_A = "33333333-3333-4333-8333-333333333333";
const REQ_FUNC_APPROVED = "44444444-4444-4444-8444-444444444441";
const REQ_NFR_APPROVED = "44444444-4444-4444-8444-444444444442";
const REQ_CONSTRAINT_APPROVED = "44444444-4444-4444-8444-444444444443";
const REQ_PENDING = "44444444-4444-4444-8444-444444444444";
const REQ_REJECTED = "44444444-4444-4444-8444-444444444445";
const REQ_SUPERSEDED = "44444444-4444-4444-8444-444444444446";
const RUN_1 = "55555555-5555-4555-8555-555555555551";
const SRC_1 = "66666666-6666-4666-8666-666666666661";
const ARS_1 = "77777777-7777-4777-8777-777777777771";
const EV_1 = "88888888-8888-4888-8888-888888888881";
const EV_2 = "88888888-8888-4888-8888-888888888882";
const EV_CLAR = "88888888-8888-4888-8888-888888888883";
const MI_OPEN = "99999999-9999-4999-8999-999999999991";
const MI_RESOLVED = "99999999-9999-4999-8999-999999999992";
const Q_ACCEPTED = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1";
const Q_PENDING = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa2";
const RESP_ACCEPTED = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb1";
const RESP_PENDING = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb2";
const RESP_REJECTED = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb3";

type ProjectRow = Database["public"]["Tables"]["projects"]["Row"];
type RequirementRow = Database["public"]["Tables"]["requirements"]["Row"];
type EvidenceRow = Database["public"]["Tables"]["requirement_evidence"]["Row"];
type MissingInfoRow = Database["public"]["Tables"]["missing_information"]["Row"];
type QuestionRow = Database["public"]["Tables"]["clarification_questions"]["Row"];
type ResponseRow = Database["public"]["Tables"]["clarification_responses"]["Row"];
type BriefRow = Database["public"]["Tables"]["requirement_briefs"]["Row"];

interface BriefStore {
  projects: ProjectRow[];
  requirements: RequirementRow[];
  evidence: EvidenceRow[];
  missingInfo: MissingInfoRow[];
  missingLinks: Array<{
    missing_info_id: string;
    requirement_id: string;
    project_id: string;
    owner_id: string;
    created_at: string;
  }>;
  questions: QuestionRow[];
  responses: ResponseRow[];
  briefs: BriefRow[];
  directWriteTablesAttempted: string[];
  simulateOutage?: boolean;
}

function createBriefStore(): BriefStore {
  const now = "2026-12-08T10:00:00.000Z";
  return {
    projects: [
      {
        id: PROJ_A,
        owner_id: USER_A,
        name: "BriefReady Portal",
        client_name: "Northstar Logistics",
        summary: "Unified portal for freight dispatch approvals and audit tracking.",
        raw_input_text: "Unapproved raw note placeholder",
        status: "in_review",
        readiness_score: null,
        created_at: now,
        updated_at: now,
      },
    ],
    requirements: [
      {
        id: REQ_FUNC_APPROVED,
        project_id: PROJ_A,
        owner_id: USER_A,
        code: "REQ-001",
        title: "Dispatcher Approval Queue",
        description: "Dispatchers can approve or reject queued freight manifests.",
        category: "functional",
        classification: "confirmed",
        approval_status: "approved",
        scope_impact: 9,
        time_cost_impact: 6,
        dependency_impact: 8,
        urgency: 8,
        weighted_importance_score: 7.9,
        priority_band: "high",
        importance_rationale: "Core dispatch workflow.",
        factor_rationales: null,
        reviewer_notes: "Verified against discovery deck.",
        approved_by: USER_A,
        approved_at: now,
        analysis_run_id: RUN_1,
        ambiguity_notes: "Assumes US-East business hours SLA for escalation.",
        superseded_by_run_id: null,
        superseded_at: null,
        conflicts_with_requirement_id: null,
        conflict_kind: null,
        conflict_note: null,
        created_at: now,
        updated_at: now,
      },
      {
        id: REQ_NFR_APPROVED,
        project_id: PROJ_A,
        owner_id: USER_A,
        code: "REQ-002",
        title: "API Latency Target",
        description: "P95 dispatch API response time must remain under 300ms.",
        category: "non_functional",
        classification: "confirmed",
        approval_status: "approved",
        scope_impact: 7,
        time_cost_impact: 7,
        dependency_impact: 6,
        urgency: 7,
        weighted_importance_score: 6.8,
        priority_band: "medium",
        importance_rationale: "Operational SLA.",
        factor_rationales: null,
        reviewer_notes: null,
        approved_by: USER_A,
        approved_at: now,
        analysis_run_id: RUN_1,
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
        id: REQ_CONSTRAINT_APPROVED,
        project_id: PROJ_A,
        owner_id: USER_A,
        code: "REQ-003",
        title: "Out-of-Scope Mobile Offline Sync",
        description:
          "Native iOS offline sync is explicitly excluded from v1 release scope.",
        category: "constraint",
        classification: "confirmed",
        approval_status: "approved",
        scope_impact: 5,
        time_cost_impact: 8,
        dependency_impact: 6,
        urgency: 4,
        weighted_importance_score: 5.7,
        priority_band: "medium",
        importance_rationale: "Release boundary.",
        factor_rationales: null,
        reviewer_notes: null,
        approved_by: USER_A,
        approved_at: now,
        analysis_run_id: RUN_1,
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
        project_id: PROJ_A,
        owner_id: USER_A,
        code: "REQ-004",
        title: "SECRET_PENDING_BILLING_EXPORT",
        description: "Unreviewed automated ERP invoice batch export.",
        category: "functional",
        classification: "unclear",
        approval_status: "pending",
        scope_impact: 5,
        time_cost_impact: 5,
        dependency_impact: 5,
        urgency: 5,
        weighted_importance_score: 5,
        priority_band: "medium",
        importance_rationale: "Pending review.",
        factor_rationales: null,
        reviewer_notes: null,
        approved_by: null,
        approved_at: null,
        analysis_run_id: RUN_1,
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
        id: REQ_REJECTED,
        project_id: PROJ_A,
        owner_id: USER_A,
        code: "REQ-005",
        title: "SECRET_REJECTED_SMS_BLAST",
        description: "Bulk SMS marketing blast must never be built.",
        category: "functional",
        classification: "confirmed",
        approval_status: "rejected",
        scope_impact: 2,
        time_cost_impact: 2,
        dependency_impact: 2,
        urgency: 2,
        weighted_importance_score: 2,
        priority_band: "low",
        importance_rationale: "Rejected.",
        factor_rationales: null,
        reviewer_notes: "Out of scope.",
        approved_by: null,
        approved_at: null,
        analysis_run_id: RUN_1,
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
        id: REQ_SUPERSEDED,
        project_id: PROJ_A,
        owner_id: USER_A,
        code: "REQ-006",
        title: "SECRET_SUPERSEDED_AUTH_FLOW",
        description: "Replaced by newer run.",
        category: "technical",
        classification: "unclear",
        approval_status: "superseded",
        scope_impact: 3,
        time_cost_impact: 3,
        dependency_impact: 3,
        urgency: 3,
        weighted_importance_score: 3,
        priority_band: "low",
        importance_rationale: "Historical.",
        factor_rationales: null,
        reviewer_notes: null,
        approved_by: null,
        approved_at: null,
        analysis_run_id: RUN_1,
        ambiguity_notes: null,
        superseded_by_run_id: RUN_1,
        superseded_at: now,
        conflicts_with_requirement_id: null,
        conflict_kind: null,
        conflict_note: null,
        created_at: now,
        updated_at: now,
      },
    ],
    evidence: [
      {
        id: EV_1,
        requirement_id: REQ_FUNC_APPROVED,
        project_id: PROJ_A,
        owner_id: USER_A,
        source_type: "note",
        source_label: "Kickoff Discovery Call",
        excerpt: "Dispatchers review and sign off queued freight manifests.",
        location_hint: "Section 2",
        confidence_note: "Direct quote",
        project_source_id: SRC_1,
        analysis_run_id: RUN_1,
        analysis_run_source_id: ARS_1,
        source_temp_key: "src-1",
        start_offset: null,
        end_offset: null,
        clarification_response_id: null,
        created_at: now,
      },
      {
        id: EV_CLAR,
        requirement_id: REQ_FUNC_APPROVED,
        project_id: PROJ_A,
        owner_id: USER_A,
        source_type: "clarification",
        source_label: "Clarification from Ops VP",
        excerpt: "Two-step sign-off applies above $25,000 freight value.",
        location_hint: null,
        confidence_note: "Approved clarification",
        project_source_id: null,
        analysis_run_id: null,
        analysis_run_source_id: null,
        source_temp_key: null,
        start_offset: null,
        end_offset: null,
        clarification_response_id: RESP_ACCEPTED,
        created_at: now,
      },
      {
        id: EV_2,
        requirement_id: REQ_NFR_APPROVED,
        project_id: PROJ_A,
        owner_id: USER_A,
        source_type: "email",
        source_label: "Architecture SLA Email",
        excerpt: "Dispatch API p95 latency target is 300ms.",
        location_hint: "Paragraph 1",
        confidence_note: "Measured SLA",
        project_source_id: SRC_1,
        analysis_run_id: RUN_1,
        analysis_run_source_id: ARS_1,
        source_temp_key: "src-1",
        start_offset: null,
        end_offset: null,
        clarification_response_id: null,
        created_at: now,
      },
    ],
    missingInfo: [
      {
        id: MI_OPEN,
        project_id: PROJ_A,
        owner_id: USER_A,
        title: "Customs Webhook Retry Policy",
        description: "Max retry count and dead-letter behavior remain open.",
        impact_summary: "Impacts customs adapter reliability guarantees.",
        severity: "high",
        status: "open",
        related_requirement_ids: [REQ_NFR_APPROVED],
        analysis_run_id: RUN_1,
        suggested_question: "What webhook retry policy is required?",
        resolution_note: null,
        resolved_at: null,
        created_at: now,
        updated_at: now,
      },
      {
        id: MI_RESOLVED,
        project_id: PROJ_A,
        owner_id: USER_A,
        title: "Manifest Approval Threshold",
        description: "Determine threshold for secondary supervisor sign-off.",
        impact_summary: "Affects REQ-001 approval routing.",
        severity: "medium",
        status: "resolved",
        related_requirement_ids: [REQ_FUNC_APPROVED],
        analysis_run_id: RUN_1,
        suggested_question: "What dollar threshold triggers two-step review?",
        resolution_note: "Resolved at $25,000 threshold.",
        resolved_at: now,
        created_at: now,
        updated_at: now,
      },
    ],
    missingLinks: [],
    questions: [
      {
        id: Q_ACCEPTED,
        project_id: PROJ_A,
        owner_id: USER_A,
        missing_info_id: MI_RESOLVED,
        requirement_id: REQ_FUNC_APPROVED,
        associated_requirement_ids: [REQ_FUNC_APPROVED],
        analysis_run_id: RUN_1,
        question: "What dollar threshold triggers two-step manifest approval?",
        context: "Approval threshold for REQ-001.",
        recipient_role: "VP of Operations",
        status: "accepted",
        created_at: now,
        updated_at: now,
      },
      {
        id: Q_PENDING,
        project_id: PROJ_A,
        owner_id: USER_A,
        missing_info_id: MI_OPEN,
        requirement_id: REQ_NFR_APPROVED,
        associated_requirement_ids: [REQ_NFR_APPROVED],
        analysis_run_id: RUN_1,
        question: "Which customs webhook backoff schedule should apply?",
        context: "Retry schedule for customs events.",
        recipient_role: "Platform Architect",
        status: "answered_pending_review",
        created_at: now,
        updated_at: now,
      },
    ],
    responses: [
      {
        id: RESP_ACCEPTED,
        question_id: Q_ACCEPTED,
        project_id: PROJ_A,
        owner_id: USER_A,
        responder_name: "Ops VP",
        response_text: "Any freight manifest over $25,000 requires dual approval.",
        submitted_at: now,
        review_status: "approved",
        reviewed_by: USER_A,
        reviewed_at: "2026-12-08T10:15:00.000Z",
        review_notes: "Confirmed with finance.",
        evidence_target_requirement_ids: [REQ_FUNC_APPROVED],
      },
      {
        id: RESP_PENDING,
        question_id: Q_PENDING,
        project_id: PROJ_A,
        owner_id: USER_A,
        responder_name: "External Vendor",
        response_text: "SECRET_UNREVIEWED_RETRY_CLAIM_60_MINUTES",
        submitted_at: now,
        review_status: "pending_review",
        reviewed_by: null,
        reviewed_at: null,
        review_notes: null,
        evidence_target_requirement_ids: [],
      },
      {
        id: RESP_REJECTED,
        question_id: Q_ACCEPTED,
        project_id: PROJ_A,
        owner_id: USER_A,
        responder_name: "Guest",
        response_text: "SECRET_REJECTED_CLARIFICATION_CLAIM",
        submitted_at: now,
        review_status: "rejected",
        reviewed_by: USER_A,
        reviewed_at: now,
        review_notes: "Incorrect threshold",
        evidence_target_requirement_ids: [],
      },
    ],
    briefs: [],
    directWriteTablesAttempted: [],
  };
}

function createBriefMockSupabase(
  store: BriefStore,
  authUserId: string,
): AppSupabaseClient {
  const tableRows = (table: string): Array<Record<string, unknown>> => {
    switch (table) {
      case "projects":
        return store.projects as unknown as Array<Record<string, unknown>>;
      case "requirements":
        return store.requirements as unknown as Array<Record<string, unknown>>;
      case "requirement_evidence":
        return store.evidence as unknown as Array<Record<string, unknown>>;
      case "missing_information":
        return store.missingInfo as unknown as Array<Record<string, unknown>>;
      case "missing_information_requirements":
        return store.missingLinks as unknown as Array<Record<string, unknown>>;
      case "clarification_questions":
        return store.questions as unknown as Array<Record<string, unknown>>;
      case "clarification_responses":
        return store.responses as unknown as Array<Record<string, unknown>>;
      case "requirement_briefs":
        return store.briefs as unknown as Array<Record<string, unknown>>;
      default:
        throw new Error(`Unexpected table queried: ${table}`);
    }
  };

  let briefSeq = 1;

  const client = {
    from(table: string) {
      const filters: Array<(row: Record<string, unknown>) => boolean> = [];
      const orderings: Array<{ column: string; ascending: boolean }> = [];
      let limitCount: number | null = null;

      const execute = async (mode: "list" | "single" | "maybeSingle") => {
        if (store.simulateOutage) {
          return {
            data: null,
            error: {
              code: "PGRST001",
              message: "relation public.requirement_briefs unavailable",
            },
          };
        }

        const matched = tableRows(table).filter(
          (row) =>
            row.owner_id === authUserId && filters.every((fn) => fn(row)),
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
        insert() {
          store.directWriteTablesAttempted.push(table);
          throw new Error(`Direct INSERT forbidden on ${table}`);
        },
        update() {
          store.directWriteTablesAttempted.push(table);
          throw new Error(`Direct UPDATE forbidden on ${table}`);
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
        maybeSingle: () => execute("maybeSingle"),
        single: () => execute("single"),
        then(
          onFulfilled?: (val: unknown) => unknown,
          onRejected?: (err: unknown) => unknown,
        ) {
          return execute("list").then(onFulfilled, onRejected);
        },
      };
      return builder;
    },

    async rpc(fn: string, params: Record<string, unknown>) {
      if (store.simulateOutage) {
        return {
          data: null,
          error: { code: "08006", message: "connection lost" },
        };
      }

      if (fn === "create_requirement_brief_version") {
        const projectId = params.p_project_id as string;
        const approvedIds = (params.p_approved_requirement_ids as string[]) ?? [];
        const uniqueApproved = Array.from(new Set(approvedIds));
        const approvedInDb = store.requirements.filter(
          (r) =>
            r.project_id === projectId &&
            r.owner_id === authUserId &&
            r.approval_status === "approved" &&
            uniqueApproved.includes(r.id),
        );
        if (approvedInDb.length !== uniqueApproved.length) {
          return {
            data: null,
            error: {
              code: "P0001",
              message:
                "[UNPROCESSABLE_ENTITY] Brief approved_requirement_ids must reference developer-approved requirements in the same project.",
            },
          };
        }

        const existingVersions = store.briefs
          .filter((b) => b.project_id === projectId)
          .map((b) => b.version);
        const nextVersion =
          (existingVersions.length > 0 ? Math.max(...existingVersions) : 0) +
          1;
        const now = `2026-12-08T12:0${nextVersion}:00.000Z`;
        const row: BriefRow = {
          id: `cccccccc-cccc-4ccc-8ccc-${String(briefSeq++).padStart(12, "0")}`,
          project_id: projectId,
          owner_id: authUserId,
          version: nextVersion,
          status: (params.p_status as BriefRow["status"]) ?? "draft",
          title: String(params.p_title).trim(),
          summary: String(params.p_summary ?? ""),
          sections: structuredClone(params.p_sections) as BriefSectionData[],
          approved_requirement_ids: uniqueApproved,
          unresolved_missing_info_ids:
            (params.p_unresolved_missing_info_ids as string[]) ?? [],
          generated_at: now,
          updated_at: now,
        };
        store.briefs.push(row);
        return { data: structuredClone(row), error: null };
      }

      if (fn === "update_requirement_brief_section") {
        const briefId = params.p_brief_id as string;
        const sectionId = params.p_section_id as string;
        const title = params.p_title as string | null;
        const content = params.p_content as string | null;
        const status = params.p_status as BriefRow["status"] | null;

        const target = store.briefs.find(
          (b) => b.id === briefId && b.owner_id === authUserId,
        );
        if (!target) {
          return {
            data: null,
            error: {
              code: "P0002",
              message: "[NOT_FOUND] Requirement brief was not found.",
            },
          };
        }

        const parentProject = store.projects.find(
          (p) => p.id === target.project_id && p.owner_id === authUserId,
        );
        if (parentProject?.status === "archived") {
          return {
            data: null,
            error: {
              code: "P0001",
              message:
                "[CONFLICT] Cannot edit requirement briefs for an archived project.",
            },
          };
        }

        if (target.status === "finalized") {
          return {
            data: null,
            error: {
              code: "P0001",
              message:
                "[CONFLICT] Finalized brief versions are immutable and cannot be modified or reverted. Generate a new brief version instead.",
            },
          };
        }

        const idx = target.sections.findIndex((s) => s.id === sectionId);
        if (idx === -1) {
          return {
            data: null,
            error: {
              code: "P0002",
              message: `[NOT_FOUND] Brief section ${sectionId} was not found.`,
            },
          };
        }

        const current = target.sections[idx]!;
        target.sections[idx] = {
          ...current,
          ...(title !== null ? { title: title.trim() } : {}),
          ...(content !== null ? { content } : {}),
        };
        if (status !== null) {
          target.status = status;
        }
        target.updated_at = "2026-12-08T12:30:00.000Z";
        return { data: structuredClone(target), error: null };
      }

      throw new Error(`Unexpected RPC called: ${fn}`);
    },
  };

  return client as unknown as AppSupabaseClient;
}

describe("P4.8 brief validation schemas & deterministic assembler", () => {
  it("validates brief generation & section edit schemas", () => {
    expect(
      generateBriefInputSchema.safeParse({
        projectId: PROJ_A,
        confirmRegenerate: true,
      }).success,
    ).toBe(true);

    expect(
      generateBriefInputSchema.safeParse({
        projectId: PROJ_A,
        ownerId: USER_A,
      }).success,
    ).toBe(false);

    expect(
      updateBriefSectionInputSchema.safeParse({
        briefId: PROJ_A,
        sectionId: REQ_FUNC_APPROVED,
      }).success,
    ).toBe(false);

    expect(
      updateBriefSectionInputSchema.safeParse({
        briefId: PROJ_A,
        sectionId: REQ_FUNC_APPROVED,
        status: "ready_for_review",
      }).success,
    ).toBe(true);
  });

  it("handles missing information cleanly without fabricating objectives, exclusions, or deliverables", () => {
    const emptyDraft = buildDeterministicBriefDraft({
      project: {
        id: PROJ_A,
        name: "Clean Slate Project",
        clientName: null,
        summary: "",
        status: "in_review",
      },
      requirements: [
        {
          id: REQ_FUNC_APPROVED,
          projectId: PROJ_A,
          code: "REQ-001",
          title: "Simple Sign-In",
          description: "Allow email sign-in.",
          category: "functional",
          classification: "confirmed",
          approvalStatus: "approved",
          importance: {
            factors: {
              scopeImpact: 4,
              timeCostImpact: 4,
              dependencyImpact: 4,
              urgency: 4,
            },
            weightedScore: 4,
            priorityBand: "low",
            rationale: "Baseline",
          },
          evidence: [],
          clarificationIds: [],
          reviewerNotes: null,
          approvedBy: USER_A,
          approvedAt: "2026-12-08T10:00:00.000Z",
          createdAt: "2026-12-08T10:00:00.000Z",
          updatedAt: "2026-12-08T10:00:00.000Z",
        },
      ],
      clarifications: [],
      missingInformation: [],
    });

    expect(emptyDraft.sections).toHaveLength(11);
    const byTitle = new Map(emptyDraft.sections.map((s) => [s.title, s.content]));
    expect(byTitle.get("Project Objectives")).toContain(
      "No explicit project objectives",
    );
    expect(byTitle.get("Scope Exclusions")).toContain(
      "No explicit scope exclusions",
    );
    expect(byTitle.get("Accepted Clarifications")).toContain(
      "No stakeholder clarification responses have been accepted",
    );
    expect(byTitle.get("Known Assumptions")).toContain(
      "No verified project assumptions",
    );
    expect(byTitle.get("Constraints & Dependencies")).toContain(
      "No developer-approved constraints",
    );
    expect(byTitle.get("Expected Deliverables")).toContain(
      "have not been itemized separately",
    );
  });
});

describe("SupabaseBriefService (P4.8 generation, provenance, editing & regeneration safeguards)", () => {
  it("generates a deterministic brief strictly from approved requirements and accepted clarifications", async () => {
    const store = createBriefStore();
    const service = new SupabaseBriefService();
    const ctx = {
      userId: USER_A,
      supabase: createBriefMockSupabase(store, USER_A),
    };

    const brief = await service.generateBrief(ctx, { projectId: PROJ_A });

    expect(store.directWriteTablesAttempted).toEqual([]);
    expect(brief.version).toBe(1);
    expect(brief.status).toBe("draft");
    expect(brief.approvedRequirementIds).toEqual([
      REQ_FUNC_APPROVED,
      REQ_NFR_APPROVED,
      REQ_CONSTRAINT_APPROVED,
    ]);
    expect(brief.unresolvedMissingInfoIds).toEqual([MI_OPEN]);
    expect(brief.sections).toHaveLength(11);

    const allContent = brief.sections.map((s) => s.content).join("\n");
    // Approved items included with provenance
    expect(allContent).toContain("REQ-001");
    expect(allContent).toContain("Dispatcher Approval Queue");
    expect(allContent).toContain("Kickoff Discovery Call");
    expect(allContent).toContain("REQ-002");
    expect(allContent).toContain("API Latency Target");
    expect(allContent).toContain("REQ-003");
    // Accepted clarification included with provenance
    expect(allContent).toContain("two-step manifest approval");
    expect(allContent).toContain("$25,000");
    // Unresolved missing info visibly represented & marked unresolved
    expect(allContent).toContain("Customs Webhook Retry Policy");
    expect(allContent).toContain("NOT be treated as confirmed project scope");
    // Pending, rejected, superseded requirements AND pending/rejected responses STRICTLY excluded
    expect(allContent).not.toContain("SECRET_PENDING_BILLING_EXPORT");
    expect(allContent).not.toContain("SECRET_REJECTED_SMS_BLAST");
    expect(allContent).not.toContain("SECRET_SUPERSEDED_AUTH_FLOW");
    expect(allContent).not.toContain("SECRET_UNREVIEWED_RETRY_CLAIM_60_MINUTES");
    expect(allContent).not.toContain("SECRET_REJECTED_CLARIFICATION_CLAIM");

    for (const section of brief.sections) {
      for (const id of section.sourceRequirementIds) {
        expect(brief.approvedRequirementIds).toContain(id);
      }
    }

    // Cross-user read & generate rejected with 404
    const ctxOther = {
      userId: USER_B,
      supabase: createBriefMockSupabase(store, USER_B),
    };
    await expect(service.getLatestBrief(ctxOther, PROJ_A)).rejects.toThrowError(
      NotFoundAppError,
    );
    await expect(
      service.generateBrief(ctxOther, { projectId: PROJ_A }),
    ).rejects.toThrowError(NotFoundAppError);
  });

  it("enforces approved-requirement minimum and includeUnresolvedBlockers: false gate", async () => {
    const store = createBriefStore();
    const service = new SupabaseBriefService();
    const ctx = {
      userId: USER_A,
      supabase: createBriefMockSupabase(store, USER_A),
    };

    // Open blockers reject includeUnresolvedBlockers: false with 422
    await expect(
      service.generateBrief(ctx, {
        projectId: PROJ_A,
        includeUnresolvedBlockers: false,
      }),
    ).rejects.toThrowError(UnprocessableAppError);

    // Zero approved requirements rejects brief generation cleanly
    for (const req of store.requirements) {
      if (req.approval_status === "approved") {
        req.approval_status = "pending";
      }
    }
    await expect(
      service.generateBrief(ctx, { projectId: PROJ_A }),
    ).rejects.toThrowError(UnprocessableAppError);
  });

  it("persists section edits, preserves edits when new approved requirements arrive, enforces regeneration confirmation & finalized lock", async () => {
    const store = createBriefStore();
    const service = new SupabaseBriefService();
    const ctx = {
      userId: USER_A,
      supabase: createBriefMockSupabase(store, USER_A),
    };

    const v1 = await service.generateBrief(ctx, { projectId: PROJ_A });
    const overviewSection = v1.sections[0]!;
    const objectivesSection = v1.sections[1]!;

    // 1. Edit overview section content and objectives title/content + status transition
    const edited = await service.updateSection(ctx, {
      briefId: v1.id,
      sectionId: overviewSection.id,
      content: "Developer-authored custom executive overview.",
    });
    expect(edited.sections[0]?.content).toBe(
      "Developer-authored custom executive overview.",
    );
    expect(edited.updatedAt).not.toBe(v1.generatedAt);

    await service.updateSection(ctx, {
      briefId: v1.id,
      sectionId: objectivesSection.id,
      title: "Confirmed Business Objectives",
      content: "1. Cut freight dispatch turnaround by 40%.",
      status: "ready_for_review",
    });

    // Editing a ready_for_review brief section remains permitted before finalization
    const editedInReview = await service.updateSection(ctx, {
      briefId: v1.id,
      sectionId: objectivesSection.id,
      content: "1. Cut freight dispatch turnaround by 45%.",
    });
    expect(editedInReview.status).toBe("ready_for_review");
    expect(editedInReview.sections[1]?.content).toBe(
      "1. Cut freight dispatch turnaround by 45%.",
    );

    // Reopen / reload brief -> manual edits retained intact; original source records untouched
    const reloaded = await service.getLatestBrief(ctx, PROJ_A);
    expect(reloaded?.sections[0]?.content).toBe(
      "Developer-authored custom executive overview.",
    );
    expect(reloaded?.sections[1]?.title).toBe("Confirmed Business Objectives");
    expect(reloaded?.sections[1]?.content).toBe(
      "1. Cut freight dispatch turnaround by 45%.",
    );
    expect(reloaded?.status).toBe("ready_for_review");
    expect(
      store.requirements.find((r) => r.id === REQ_FUNC_APPROVED)?.description,
    ).toBe("Dispatchers can approve or reject queued freight manifests.");

    // 2. Approve a pending requirement AFTER generation -> must NOT overwrite saved brief, marks freshness stale
    store.requirements.find((r) => r.id === REQ_PENDING)!.approval_status =
      "approved";
    const summaryAfterApproval = await service.getLatestBriefSummary(
      ctx,
      PROJ_A,
    );
    expect(summaryAfterApproval.brief?.version).toBe(1);
    expect(summaryAfterApproval.brief?.sections[0]?.content).toBe(
      "Developer-authored custom executive overview.",
    );
    expect(summaryAfterApproval.freshness?.hasUpdatesSinceGenerated).toBe(true);
    expect(summaryAfterApproval.freshness?.newlyApprovedCount).toBe(1);

    // 3. Regeneration without confirmRegenerate: true -> 409 CONFLICT protecting edits
    await expect(
      service.generateBrief(ctx, { projectId: PROJ_A }),
    ).rejects.toThrowError(ConflictAppError);

    // 4. Finalize v1 -> subsequent section/title/status edits blocked via BOTH service & direct RPC call
    const finalized = await service.updateSection(ctx, {
      briefId: v1.id,
      sectionId: overviewSection.id,
      status: "finalized",
    });
    expect(finalized.status).toBe("finalized");
    await expect(
      service.updateSection(ctx, {
        briefId: v1.id,
        sectionId: overviewSection.id,
        content: "Illegal post-finalization edit",
      }),
    ).rejects.toThrowError(ConflictAppError);

    await expect(
      service.updateSection(ctx, {
        briefId: v1.id,
        sectionId: overviewSection.id,
        status: "draft",
      }),
    ).rejects.toThrowError(ConflictAppError);

    // Direct RPC bypass attempt against finalized brief also fails with [CONFLICT]
    const directRpcSectionTamper = await ctx.supabase.rpc(
      "update_requirement_brief_section",
      {
        p_brief_id: v1.id,
        p_section_id: overviewSection.id,
        p_title: "Tampered Title",
        p_content: "Direct RPC tamper attempt",
        p_status: null,
      },
    );
    expect(directRpcSectionTamper.error?.message).toMatch(/\[CONFLICT\]/);

    const directRpcStatusRevert = await ctx.supabase.rpc(
      "update_requirement_brief_section",
      {
        p_brief_id: v1.id,
        p_section_id: overviewSection.id,
        p_title: null,
        p_content: null,
        p_status: "ready_for_review",
      },
    );
    expect(directRpcStatusRevert.error?.message).toMatch(/\[CONFLICT\]/);

    // Cross-user direct RPC invocation blocked with [NOT_FOUND]
    const crossUserDirectRpc = await createBriefMockSupabase(store, USER_B).rpc(
      "update_requirement_brief_section",
      {
        p_brief_id: v1.id,
        p_section_id: overviewSection.id,
        p_title: null,
        p_content: "Unauthorized direct RPC edit",
        p_status: null,
      },
    );
    expect(crossUserDirectRpc.error?.message).toMatch(/\[NOT_FOUND\]/);

    // 5. Explicit confirmed regeneration -> creates v2 including newly approved REQ-004 while preserving finalized v1 in history
    const v2 = await service.generateBrief(ctx, {
      projectId: PROJ_A,
      confirmRegenerate: true,
    });
    expect(v2.version).toBe(2);
    expect(v2.approvedRequirementIds).toContain(REQ_PENDING);
    expect(store.briefs).toHaveLength(2);
    expect(store.briefs[0]?.status).toBe("finalized");
    expect(store.briefs[0]?.sections[0]?.content).toBe(
      "Developer-authored custom executive overview.",
    );
  });

  it("handles archived projects with 409, database failures cleanly, and avoids service_role", async () => {
    const store = createBriefStore();
    const service = new SupabaseBriefService();
    const ctx = {
      userId: USER_A,
      supabase: createBriefMockSupabase(store, USER_A),
    };

    const brief = await service.generateBrief(ctx, { projectId: PROJ_A });
    store.projects[0]!.status = "archived";

    await expect(
      service.updateSection(ctx, {
        briefId: brief.id,
        sectionId: brief.sections[0]!.id,
        content: "Edit in archived project",
      }),
    ).rejects.toThrowError(ConflictAppError);

    await expect(
      service.generateBrief(ctx, {
        projectId: PROJ_A,
        confirmRegenerate: true,
      }),
    ).rejects.toThrowError(ConflictAppError);

    store.simulateOutage = true;
    const consoleSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      await expect(service.getLatestBrief(ctx, PROJ_A)).rejects.toThrowError(
        ServiceUnavailableAppError,
      );
    } finally {
      consoleSpy.mockRestore();
    }

    const source = fs.readFileSync(
      path.resolve(process.cwd(), "src/services/brief.service.ts"),
      "utf8",
    );
    expect(source).not.toMatch(/service_role|createAdminClient|SUPABASE_SERVICE_ROLE/);
  });
});

describe("Brief UI helpers & BriefSection component", () => {
  it("computes brief editability, freshness notices, and renders BriefSection provenance & unresolved badges", () => {
    expect(canEditBrief({ status: "draft" }, false)).toBe(true);
    expect(canEditBrief({ status: "finalized" }, false)).toBe(false);
    expect(canEditBrief({ status: "draft" }, true)).toBe(false);

    const notice = formatBriefFreshnessNotice({
      hasUpdatesSinceGenerated: true,
      newlyApprovedCount: 2,
      removedFromApprovedCount: 0,
      acceptedClarificationsAfterBriefCount: 1,
      unresolvedMissingInfoChanged: false,
    });
    expect(notice).toContain("2 newly approved requirement(s)");
    expect(notice).toContain("1 newly accepted clarification(s)");
    expect(formatBriefTimestamp("2026-12-08T12:00:00.000Z")).toBe(
      "2026-12-08 12:00 UTC",
    );

    const reqSectionHtml = renderToStaticMarkup(
      React.createElement(BriefSection, {
        section: {
          id: REQ_FUNC_APPROVED,
          key: "functional_requirements",
          title: "Approved Functional Requirements",
          content: "- [REQ-001] Dispatcher Approval Queue",
          order: 2,
          sourceRequirementIds: [REQ_FUNC_APPROVED],
        },
        editable: true,
        requirementCodeById: { [REQ_FUNC_APPROVED]: "REQ-001" },
        onSave: vi.fn(),
      }),
    );
    expect(reqSectionHtml).toContain("Approved Functional Requirements");
    expect(reqSectionHtml).toContain("REQ-001");
    expect(reqSectionHtml).toContain("Edit");

    const unresolvedHtml = renderToStaticMarkup(
      React.createElement(BriefSection, {
        section: {
          id: MI_OPEN,
          key: "open_questions",
          title: "Unresolved Decisions & Missing Information",
          content: "Customs Webhook Retry Policy remains open.",
          order: 7,
          sourceRequirementIds: [],
        },
        editable: false,
      }),
    );
    expect(unresolvedHtml).toContain("Not Confirmed Scope");
    expect(unresolvedHtml).toContain("Customs Webhook Retry Policy");
    expect(unresolvedHtml).not.toContain(">Edit<");
  });
});
