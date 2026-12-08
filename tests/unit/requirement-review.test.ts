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
} from "@/lib/api/errors";
import {
  canDeveloperReviewRequirement,
  getApprovedScopeRequirements,
  isRequirementDeveloperApproved,
  isRequirementExcludedFromReadiness,
  isRequirementIncludedInApprovedScope,
} from "@/lib/domain-guards";
import type { AppSupabaseClient } from "@/lib/supabase/server";
import {
  requirementPatchActionSchema,
  updateRequirementDetailsInputSchema,
} from "@/lib/validation";
import { SupabaseRequirementService } from "@/services";
import type { Database, DeveloperApprovalStatus, Requirement } from "@/types";
import { ApprovalActions } from "@/components/requirements/ApprovalActions";
import { RequirementCard } from "@/components/requirements/RequirementCard";
import { RequirementEvidence } from "@/components/requirements/RequirementEvidence";
import { RequirementStatusBadge } from "@/components/requirements/RequirementStatusBadge";
import {
  buildRequirementReviewSummary,
  formatRequirementEditNotice,
  formatRequirementReviewNotice,
  groupRequirementsByReviewStatus,
  upsertReviewedRequirement,
  validateRequirementEditDraft,
} from "@/components/requirements/review-helpers";

const USER_A = "11111111-1111-4111-8111-111111111111";
const USER_B = "22222222-2222-4222-8222-222222222222";
const PROJ_A = "33333333-3333-4333-8333-333333333333";
const REQ_1 = "44444444-4444-4444-8444-444444444444";
const REQ_2 = "55555555-5555-4555-8555-555555555555";
const REQ_SUPERSEDED = "66666666-6666-4666-8666-666666666666";
const RUN_1 = "77777777-7777-4777-8777-777777777777";
const SRC_1 = "88888888-8888-4888-8888-888888888888";
const ARS_1 = "99999999-9999-4999-8999-999999999999";
const EV_1 = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const EV_2 = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const EV_3 = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
const Q_1 = "dddddddd-dddd-4ddd-8ddd-dddddddddddd";
const MI_1 = "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee";

type ProjectRow = Database["public"]["Tables"]["projects"]["Row"];
type RequirementRow = Database["public"]["Tables"]["requirements"]["Row"];
type EvidenceRow = Database["public"]["Tables"]["requirement_evidence"]["Row"];
type QuestionRow = Database["public"]["Tables"]["clarification_questions"]["Row"];
type MissingInfoRow = Database["public"]["Tables"]["missing_information"]["Row"];

interface RequirementStore {
  projects: ProjectRow[];
  requirements: RequirementRow[];
  evidence: EvidenceRow[];
  questions: QuestionRow[];
  missingInfo: MissingInfoRow[];
  missingLinks: Array<{
    missing_info_id: string;
    requirement_id: string;
    project_id: string;
    owner_id: string;
    created_at: string;
  }>;
  simulateOutage?: boolean;
}

function createInitialStore(
  projectStatus: ProjectRow["status"] = "in_review",
): RequirementStore {
  return {
    projects: [
      {
        id: PROJ_A,
        owner_id: USER_A,
        name: "Northstar Portal",
        client_name: "Northstar",
        summary: "Customer checkout & catalog",
        raw_input_text: "Spec notes",
        status: projectStatus,
        readiness_score: null,
        created_at: "2026-12-07T10:00:00Z",
        updated_at: "2026-12-07T10:00:00Z",
      },
    ],
    requirements: [
      {
        id: REQ_1,
        project_id: PROJ_A,
        owner_id: USER_A,
        code: "REQ-001",
        title: "Customer Email Registration",
        description: "Customers register with email and password.",
        category: "functional",
        classification: "confirmed",
        approval_status: "pending",
        scope_impact: 8,
        time_cost_impact: 5,
        dependency_impact: 7,
        urgency: 8,
        weighted_importance_score: 7.0,
        priority_band: "high",
        importance_rationale:
          "Scope (8/10): Core entry flow | Dependency (7/10): Auth prerequisite",
        factor_rationales: {
          scopeImpact: "Core entry flow",
          timeCostImpact: "Standard auth effort",
          dependencyImpact: "Auth prerequisite",
          urgency: "Needed for MVP onboarding",
        },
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
        created_at: "2026-12-07T10:01:00Z",
        updated_at: "2026-12-07T10:01:00Z",
      },
      {
        id: REQ_2,
        project_id: PROJ_A,
        owner_id: USER_A,
        code: "REQ-002",
        title: "Configurable Shipping Rules",
        description: "Fast delivery options varying by region.",
        category: "functional",
        classification: "unclear",
        approval_status: "pending",
        scope_impact: 6,
        time_cost_impact: 6,
        dependency_impact: 4,
        urgency: 5,
        weighted_importance_score: 5.4,
        priority_band: "medium",
        importance_rationale:
          "Scope (6/10): Checkout shipping step | Dependency (4/10): Carrier selection open",
        factor_rationales: null,
        reviewer_notes: null,
        approved_by: null,
        approved_at: null,
        analysis_run_id: RUN_1,
        ambiguity_notes: "Delivery regions and carrier SLA remain unspecified.",
        superseded_by_run_id: null,
        superseded_at: null,
        conflicts_with_requirement_id: null,
        conflict_kind: null,
        conflict_note: null,
        created_at: "2026-12-07T10:01:01Z",
        updated_at: "2026-12-07T10:01:01Z",
      },
      {
        id: REQ_SUPERSEDED,
        project_id: PROJ_A,
        owner_id: USER_A,
        code: "REQ-000",
        title: "Legacy Draft Guest Checkout",
        description: "Replaced by authenticated registration flow.",
        category: "functional",
        classification: "unclear",
        approval_status: "superseded",
        scope_impact: 3,
        time_cost_impact: 3,
        dependency_impact: 2,
        urgency: 2,
        weighted_importance_score: 2.65,
        priority_band: "low",
        importance_rationale: "Superseded baseline draft.",
        factor_rationales: null,
        reviewer_notes: null,
        approved_by: null,
        approved_at: null,
        analysis_run_id: RUN_1,
        ambiguity_notes: null,
        superseded_by_run_id: RUN_1,
        superseded_at: "2026-12-07T10:02:00Z",
        conflicts_with_requirement_id: null,
        conflict_kind: null,
        conflict_note: null,
        created_at: "2026-12-07T09:50:00Z",
        updated_at: "2026-12-07T10:02:00Z",
      },
    ],
    evidence: [
      {
        id: EV_1,
        requirement_id: REQ_1,
        project_id: PROJ_A,
        owner_id: USER_A,
        source_type: "email",
        source_label: "Client Discovery Email",
        excerpt: "Customers must register an account using an email address and password.",
        location_hint: "Paragraph 2",
        confidence_note: "Direct verbatim obligation",
        analysis_run_id: RUN_1,
        analysis_run_source_id: ARS_1,
        source_temp_key: "src-1",
        project_source_id: SRC_1,
        clarification_response_id: null,
        start_offset: null,
        end_offset: null,
        created_at: "2026-12-07T10:01:00Z",
      },
      {
        id: EV_2,
        requirement_id: REQ_2,
        project_id: PROJ_A,
        owner_id: USER_A,
        source_type: "document",
        source_label: "Shipping Notes",
        excerpt: "Fast delivery options varying by order region.",
        location_hint: "Section 3",
        confidence_note: "Explicitly ambiguous shipping rules",
        analysis_run_id: RUN_1,
        analysis_run_source_id: ARS_1,
        source_temp_key: "src-1",
        project_source_id: SRC_1,
        clarification_response_id: null,
        start_offset: null,
        end_offset: null,
        created_at: "2026-12-07T10:01:01Z",
      },
      {
        id: EV_3,
        requirement_id: REQ_SUPERSEDED,
        project_id: PROJ_A,
        owner_id: USER_A,
        source_type: "note",
        source_label: "Initial Call",
        excerpt: "Consider guest checkout later.",
        location_hint: null,
        confidence_note: null,
        analysis_run_id: RUN_1,
        analysis_run_source_id: ARS_1,
        source_temp_key: "src-1",
        project_source_id: SRC_1,
        clarification_response_id: null,
        start_offset: null,
        end_offset: null,
        created_at: "2026-12-07T09:50:00Z",
      },
    ],
    questions: [
      {
        id: Q_1,
        project_id: PROJ_A,
        owner_id: USER_A,
        missing_info_id: MI_1,
        requirement_id: REQ_2,
        associated_requirement_ids: [REQ_2],
        analysis_run_id: RUN_1,
        question: "Which shipping carriers and regions must be supported at launch?",
        context: "Delivery requirements omit carrier SLA and regional matrix.",
        recipient_role: "Product Owner",
        status: "draft",
        created_at: "2026-12-07T10:01:05Z",
        updated_at: "2026-12-07T10:01:05Z",
      },
    ],
    missingInfo: [
      {
        id: MI_1,
        project_id: PROJ_A,
        owner_id: USER_A,
        title: "Payment provider and shipping matrix undecided",
        description: "Delivery regions and carrier options are not defined.",
        impact_summary: "Blocks shipping rate implementation.",
        severity: "high",
        status: "open",
        related_requirement_ids: [],
        analysis_run_id: RUN_1,
        suggested_question:
          "Which shipping carriers and regions must be supported at launch?",
        resolution_note: null,
        resolved_at: null,
        created_at: "2026-12-07T10:01:05Z",
        updated_at: "2026-12-07T10:01:05Z",
      },
    ],
    missingLinks: [
      {
        missing_info_id: MI_1,
        requirement_id: REQ_2,
        project_id: PROJ_A,
        owner_id: USER_A,
        created_at: "2026-12-07T10:01:05Z",
      },
    ],
  };
}

function createRequirementSupabaseMock(
  callerUserId: string,
  store: RequirementStore,
): AppSupabaseClient {
  function applyFilters<T extends Record<string, unknown>>(
    rows: T[],
    filters: Array<{ col: string; val: unknown }>,
  ): T[] {
    return rows.filter((row) =>
      filters.every((filter) => row[filter.col] === filter.val),
    );
  }

  return {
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
          if (store.simulateOutage) {
            return {
              data: null,
              error: {
                code: "PGRST002",
                message: 'relation "public.requirements" unavailable',
              },
            };
          }
          const tableRows =
            table === "projects"
              ? store.projects
              : table === "requirements"
                ? store.requirements
                : [];
          const matched = applyFilters(
            tableRows as unknown as Array<Record<string, unknown>>,
            filters,
          );
          return { data: matched[0] ?? null, error: null };
        },
        then(
          resolve: (value: { data: unknown[]; error: unknown }) => void,
          reject?: (err: unknown) => void,
        ) {
          if (store.simulateOutage) {
            Promise.resolve({
              data: null as unknown as unknown[],
              error: {
                code: "PGRST002",
                message: 'relation "public.requirements" unavailable',
              },
            }).then(resolve, reject);
            return;
          }

          let rows: Array<Record<string, unknown>> = [];
          if (table === "requirements") rows = store.requirements as never;
          else if (table === "requirement_evidence") rows = store.evidence as never;
          else if (table === "clarification_questions") rows = store.questions as never;
          else if (table === "missing_information") rows = store.missingInfo as never;
          else if (table === "missing_information_requirements")
            rows = store.missingLinks as never;

          Promise.resolve({
            data: applyFilters(rows, filters),
            error: null,
          }).then(resolve, reject);
        },
      };
      return builder;
    },

    async rpc(fn: string, args: Record<string, unknown>) {
      if (store.simulateOutage) {
        return {
          data: null,
          error: {
            code: "PGRST002",
            message: 'relation "public.requirements" unavailable',
          },
        };
      }

      if (fn === "review_requirement_approval") {
        const reqId = args.p_requirement_id as string;
        const nextStatus = args.p_approval_status as DeveloperApprovalStatus;
        const rawNotes = args.p_reviewer_notes as string | null;
        const clearNotes = Boolean(args.p_clear_notes);

        const req = store.requirements.find(
          (r) => r.id === reqId && r.owner_id === callerUserId,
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
        if (req.approval_status === "superseded") {
          return {
            data: null,
            error: {
              code: "P0001",
              message:
                "[CONFLICT] Superseded requirements cannot receive approval decisions.",
            },
          };
        }

        const trimmedNotes =
          typeof rawNotes === "string" ? rawNotes.trim() || null : null;
        const nowIso = "2026-12-07T12:00:00Z";
        req.approval_status = nextStatus;
        req.reviewer_notes = clearNotes
          ? null
          : trimmedNotes !== null
            ? trimmedNotes
            : req.reviewer_notes;
        req.approved_by = nextStatus === "approved" ? callerUserId : null;
        req.approved_at = nextStatus === "approved" ? nowIso : null;
        req.updated_at = nowIso;

        return { data: { ...req }, error: null };
      }

      if (fn === "update_requirement_details") {
        const reqId = args.p_requirement_id as string;
        const req = store.requirements.find(
          (r) => r.id === reqId && r.owner_id === callerUserId,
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
        if (req.approval_status === "superseded") {
          return {
            data: null,
            error: {
              code: "P0001",
              message: "[CONFLICT] Superseded requirements cannot be edited.",
            },
          };
        }

        const nextTitle =
          typeof args.p_title === "string" ? args.p_title.trim() : req.title;
        const nextDescription =
          typeof args.p_description === "string"
            ? args.p_description.trim()
            : req.description;
        const materialChanged =
          nextTitle !== req.title ||
          nextDescription !== req.description ||
          (typeof args.p_category === "string" && args.p_category !== req.category) ||
          (typeof args.p_classification === "string" &&
            args.p_classification !== req.classification);

        req.title = nextTitle;
        req.description = nextDescription;
        if (typeof args.p_category === "string") {
          req.category = args.p_category as RequirementRow["category"];
        }
        if (typeof args.p_classification === "string") {
          req.classification =
            args.p_classification as RequirementRow["classification"];
        }

        // Mirror SQL enforce_requirement_lifecycle_invariants material-edit reset
        if (req.approval_status === "approved" && materialChanged) {
          req.approval_status = "pending";
          req.approved_by = null;
          req.approved_at = null;
        }
        req.updated_at = "2026-12-07T12:05:00Z";

        return { data: { ...req }, error: null };
      }

      throw new Error(`Unexpected RPC ${fn}`);
    },
  } as unknown as AppSupabaseClient;
}

describe("P4.6 requirement review, edit, scope invariants & UI", () => {
  it("lists hydrated requirements and missing info with evidence & clarificationIds while blocking cross-user access", async () => {
    const store = createInitialStore();
    const service = new SupabaseRequirementService();
    const supabaseA = createRequirementSupabaseMock(USER_A, store);
    const supabaseB = createRequirementSupabaseMock(USER_B, store);

    const requirements = await service.listByProject(
      { userId: USER_A, supabase: supabaseA },
      PROJ_A,
    );
    expect(requirements).toHaveLength(3);
    expect(requirements[0]?.evidence).toHaveLength(1);
    expect(requirements[0]?.evidence[0]?.sourceLabel).toBe("Client Discovery Email");
    expect(requirements[1]?.clarificationIds).toEqual([Q_1]);

    const missingInfo = await service.listMissingInfoByProject(
      { userId: USER_A, supabase: supabaseA },
      PROJ_A,
    );
    expect(missingInfo).toHaveLength(1);
    expect(missingInfo[0]?.relatedRequirementIds).toEqual([REQ_2]);
    expect(missingInfo[0]?.clarificationQuestionId).toBe(Q_1);

    // Cross-user access fails closed with 404 NotFoundAppError
    await expect(
      service.listByProject({ userId: USER_B, supabase: supabaseB }, PROJ_A),
    ).rejects.toThrowError(NotFoundAppError);
    await expect(
      service.listMissingInfoByProject(
        { userId: USER_B, supabase: supabaseB },
        PROJ_A,
      ),
    ).rejects.toThrowError(NotFoundAppError);
    await expect(
      service.updateApprovalStatus(
        { userId: USER_B, supabase: supabaseB },
        { requirementId: REQ_1, approvalStatus: "approved" },
      ),
    ).rejects.toThrowError(NotFoundAppError);
    await expect(
      service.updateDetails(
        { userId: USER_B, supabase: supabaseB },
        { action: "edit_details", requirementId: REQ_1, title: "Tampered" },
      ),
    ).rejects.toThrowError(NotFoundAppError);
  });

  it("supports approve, reject, and needs_revision -> approved transitions with persisted notes and scope rules", async () => {
    const store = createInitialStore();
    const service = new SupabaseRequirementService();
    const supabase = createRequirementSupabaseMock(USER_A, store);
    const ctx = { userId: USER_A, supabase };

    // Initial state: AI confirmed REQ-001 + AI unclear REQ-002 are both pending (outside approved scope)
    const initialList = await service.listByProject(ctx, PROJ_A);
    expect(getApprovedScopeRequirements(initialList)).toEqual([]);
    expect(isRequirementIncludedInApprovedScope(initialList[0]!)).toBe(false);

    // Approve REQ-001
    const approved = await service.updateApprovalStatus(ctx, {
      requirementId: REQ_1,
      approvalStatus: "approved",
      reviewerNotes: "Confirmed against email specification.",
    });
    expect(approved.approvalStatus).toBe("approved");
    expect(approved.approvedBy).toBe(USER_A);
    expect(approved.approvedAt).toBeTruthy();
    expect(approved.reviewerNotes).toBe("Confirmed against email specification.");
    expect(approved.evidence[0]?.id).toBe(EV_1);
    expect(isRequirementIncludedInApprovedScope(approved)).toBe(true);

    // Request revision on AI Unclear REQ-002 (not auto-rejected; remains outside approved scope)
    const revisionReq = await service.updateApprovalStatus(ctx, {
      requirementId: REQ_2,
      approvalStatus: "needs_revision",
      reviewerNotes: "Confirm supported shipping zones first.",
    });
    expect(revisionReq.approvalStatus).toBe("needs_revision");
    expect(revisionReq.approvedBy).toBeNull();
    expect(revisionReq.evidence[0]?.id).toBe(EV_2);
    expect(isRequirementIncludedInApprovedScope(revisionReq)).toBe(false);
    expect(isRequirementExcludedFromReadiness(revisionReq)).toBe(false);

    // Omitting reviewerNotes preserves existing note; explicit clearNotes clears it
    const preservedNoteApproved = await service.updateApprovalStatus(ctx, {
      requirementId: REQ_2,
      approvalStatus: "approved",
    });
    expect(preservedNoteApproved.approvalStatus).toBe("approved");
    expect(preservedNoteApproved.reviewerNotes).toBe(
      "Confirm supported shipping zones first.",
    );

    const rejected = await service.updateApprovalStatus(ctx, {
      requirementId: REQ_2,
      approvalStatus: "rejected",
      clearNotes: true,
    });
    expect(rejected.approvalStatus).toBe("rejected");
    expect(rejected.approvedBy).toBeNull();
    expect(rejected.approvedAt).toBeNull();
    expect(rejected.reviewerNotes).toBeNull();
    expect(isRequirementIncludedInApprovedScope(rejected)).toBe(false);
    expect(isRequirementExcludedFromReadiness(rejected)).toBe(true);

    // Re-fetch confirms decisions persist across reloads and only REQ-001 is in approved scope
    const reloaded = await service.listByProject(ctx, PROJ_A);
    const scope = getApprovedScopeRequirements(reloaded);
    expect(scope.map((r) => r.id)).toEqual([REQ_1]);
  });

  it("edits title/description while preserving evidence and resetting approved -> pending on material edit", async () => {
    const store = createInitialStore();
    const service = new SupabaseRequirementService();
    const supabase = createRequirementSupabaseMock(USER_A, store);
    const ctx = { userId: USER_A, supabase };

    await service.updateApprovalStatus(ctx, {
      requirementId: REQ_1,
      approvalStatus: "approved",
      reviewerNotes: "Approved initial text",
    });

    const edited = await service.updateDetails(ctx, {
      action: "edit_details",
      requirementId: REQ_1,
      title: "Customer Email & MFA Registration",
      description:
        "Customers register with organization email, password, and email verification.",
    });

    // Evidence provenance preserved untouched; unrelated REQ-002 untouched
    expect(edited.title).toBe("Customer Email & MFA Registration");
    expect(edited.evidence).toHaveLength(1);
    expect(edited.evidence[0]?.id).toBe(EV_1);
    expect(edited.evidence[0]?.projectSourceId).toBe(SRC_1);
    expect(edited.evidence[0]?.analysisRunSourceId).toBe(ARS_1);

    // Material change automatically resets approved -> pending until developer reviews again
    expect(edited.approvalStatus).toBe("pending");
    expect(edited.approvedBy).toBeNull();
    expect(edited.approvedAt).toBeNull();
    expect(isRequirementDeveloperApproved(edited)).toBe(false);

    const req2After = (await service.listByProject(ctx, PROJ_A)).find(
      (r) => r.id === REQ_2,
    );
    expect(req2After?.title).toBe("Configurable Shipping Rules");
    expect(req2After?.approvalStatus).toBe("pending");
  });

  it("rejects invalid payloads, disallowed lifecycle transitions, superseded mutations, and archived project edits", async () => {
    // Zod payload validation
    expect(
      requirementPatchActionSchema.safeParse({
        requirementId: REQ_1,
        approvalStatus: "superseded",
      }).success,
    ).toBe(false);
    expect(
      requirementPatchActionSchema.safeParse({
        requirementId: REQ_1,
        approvalStatus: "pending",
      }).success,
    ).toBe(false);
    expect(
      requirementPatchActionSchema.safeParse({
        requirementId: REQ_1,
        approvalStatus: "approved",
        ownerId: USER_B,
      }).success,
    ).toBe(false);
    expect(
      updateRequirementDetailsInputSchema.safeParse({
        action: "edit_details",
        requirementId: REQ_1,
        title: "   ",
      }).success,
    ).toBe(false);
    expect(
      updateRequirementDetailsInputSchema.safeParse({
        action: "edit_details",
        requirementId: REQ_1,
      }).success,
    ).toBe(false);

    expect(
      canDeveloperReviewRequirement({ approvalStatus: "superseded" }),
    ).toBe(false);

    const store = createInitialStore();
    const service = new SupabaseRequirementService();
    const supabase = createRequirementSupabaseMock(USER_A, store);
    const ctx = { userId: USER_A, supabase };

    // Superseded requirements stay historical & read-only
    await expect(
      service.updateApprovalStatus(ctx, {
        requirementId: REQ_SUPERSEDED,
        approvalStatus: "approved",
      }),
    ).rejects.toThrowError(ConflictAppError);
    await expect(
      service.updateDetails(ctx, {
        action: "edit_details",
        requirementId: REQ_SUPERSEDED,
        title: "Edited historical item",
      }),
    ).rejects.toThrowError(ConflictAppError);

    // Archived projects reject both reviews and edits
    const archivedStore = createInitialStore("archived");
    const archivedSupabase = createRequirementSupabaseMock(USER_A, archivedStore);
    await expect(
      service.updateApprovalStatus(
        { userId: USER_A, supabase: archivedSupabase },
        { requirementId: REQ_1, approvalStatus: "approved" },
      ),
    ).rejects.toThrowError(ConflictAppError);
    await expect(
      service.updateDetails(
        { userId: USER_A, supabase: archivedSupabase },
        { action: "edit_details", requirementId: REQ_1, title: "Updated" },
      ),
    ).rejects.toThrowError(ConflictAppError);

    // Database outage translates safely without exposing schema/table details
    const consoleSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      store.simulateOutage = true;
      await expect(service.listByProject(ctx, PROJ_A)).rejects.toThrowError(
        ServiceUnavailableAppError,
      );
    } finally {
      consoleSpy.mockRestore();
    }
  });

  it("validates UI review helpers, state grouping, and RequirementCard/ApprovalActions rendering", () => {
    const reqPending: Requirement = {
      id: REQ_1,
      projectId: PROJ_A,
      code: "REQ-001",
      title: "Customer Email Registration",
      description: "Customers register with email and password.",
      category: "functional",
      classification: "confirmed",
      approvalStatus: "pending",
      importance: {
        factors: {
          scopeImpact: 8,
          timeCostImpact: 5,
          dependencyImpact: 7,
          urgency: 8,
        },
        weightedScore: 7.0,
        priorityBand: "high",
        rationale: "Scope (8/10): Core entry flow",
        factorRationales: {
          scopeImpact: "Core entry flow",
        },
      },
      evidence: [
        {
          id: EV_1,
          sourceType: "email",
          sourceLabel: "Client Discovery Email",
          excerpt: "Customers must register with email and password.",
          locationHint: "Paragraph 2",
          confidenceNote: "Verbatim",
        },
      ],
      clarificationIds: [],
      reviewerNotes: null,
      approvedBy: null,
      approvedAt: null,
      createdAt: "2026-12-07T10:00:00Z",
      updatedAt: "2026-12-07T10:00:00Z",
    };

    const reqApproved: Requirement = {
      ...reqPending,
      id: REQ_2,
      code: "REQ-002",
      classification: "unclear",
      approvalStatus: "approved",
      approvedBy: USER_A,
      approvedAt: "2026-12-07T10:15:00Z",
    };

    const reqSuperseded: Requirement = {
      ...reqPending,
      id: REQ_SUPERSEDED,
      code: "REQ-000",
      approvalStatus: "superseded",
      supersededByRunId: RUN_1,
      supersededAt: "2026-12-07T10:10:00Z",
    };

    const grouped = groupRequirementsByReviewStatus([
      reqPending,
      reqApproved,
      reqSuperseded,
    ]);
    expect(grouped.pending.map((r) => r.id)).toEqual([REQ_1]);
    expect(grouped.approved.map((r) => r.id)).toEqual([REQ_2]);
    expect(grouped.superseded.map((r) => r.id)).toEqual([REQ_SUPERSEDED]);

    const summary = buildRequirementReviewSummary([
      reqPending,
      reqApproved,
      reqSuperseded,
    ]);
    expect(summary.activeTotal).toBe(2);
    expect(summary.approvedScopeIds).toEqual([REQ_2]);

    const updatedList = upsertReviewedRequirement(
      [reqPending, reqApproved],
      { ...reqPending, approvalStatus: "needs_revision" },
    );
    expect(updatedList[0]?.approvalStatus).toBe("needs_revision");

    expect(
      validateRequirementEditDraft(reqPending, { title: "   ", description: "Ok" })
        .ok,
    ).toBe(false);
    expect(
      formatRequirementEditNotice("approved", {
        ...reqApproved,
        approvalStatus: "pending",
      }),
    ).toContain("reset to Pending Developer Review");
    expect(formatRequirementReviewNotice(reqApproved)).toContain(
      "approved project scope",
    );

    // Server render checks all required labels, evidence, rationale, badges & actions
    const html = renderToStaticMarkup(
      React.createElement(RequirementCard, {
        requirement: reqPending,
        defaultInspectOpen: true,
        onEditDetails: async () => {},
        onApprovalDecision: async () => {},
      }),
    );
    expect(html).toContain("REQ-001");
    expect(html).toContain("Customer Email Registration");
    expect(html).toContain("AI Confirmed");
    expect(html).toContain("Pending Developer Review");
    expect(html).toContain("Importance Rationale");
    expect(html).toContain("Scope (8/10): Core entry flow");
    expect(html).toContain("Client Discovery Email");
    expect(html).toContain("email");
    expect(html).toContain("Approve");
    expect(html).toContain("Request Revision");
    expect(html).toContain("Reject");
    expect(html).toContain("Edit");

    const supersededHtml = renderToStaticMarkup(
      React.createElement(ApprovalActions, {
        requirementId: REQ_SUPERSEDED,
        currentStatus: "superseded",
      }),
    );
    expect(supersededHtml).toContain("approval actions are disabled");

    const badgeHtml = renderToStaticMarkup(
      React.createElement(RequirementStatusBadge, {
        classification: "unclear",
        approvalStatus: "needs_revision",
      }),
    );
    expect(badgeHtml).toContain("AI Unclear");
    expect(badgeHtml).toContain("Needs Revision");

    const evidenceHtml = renderToStaticMarkup(
      React.createElement(RequirementEvidence, {
        evidence: reqPending.evidence,
        defaultExpanded: true,
      }),
    );
    expect(evidenceHtml).toContain("Client Discovery Email");
    expect(evidenceHtml).toContain("Paragraph 2");
  });

  it("contains zero service_role references in requirement service and API route", () => {
    for (const filePath of [
      "src/services/requirement.service.ts",
      "src/app/api/requirements/route.ts",
    ]) {
      const content = fs.readFileSync(
        path.resolve(process.cwd(), filePath),
        "utf8",
      );
      expect(content).not.toContain("createSupabaseAdminClient");
      expect(content).not.toContain("SUPABASE_SERVICE_ROLE_KEY");
    }
  });
});
