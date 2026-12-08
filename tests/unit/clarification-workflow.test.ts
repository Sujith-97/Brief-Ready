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
import type { AppSupabaseClient } from "@/lib/supabase/server";
import {
  clarificationPatchActionSchema,
  clarificationPostActionSchema,
  submitClarificationResponseInputSchema,
  updateClarificationQuestionInputSchema,
  updateMissingInformationInputSchema,
} from "@/lib/validation";
import { SupabaseClarificationService } from "@/services";
import type {
  ClarificationQuestion,
  ClarificationResponse,
  Database,
  MissingInformation,
  Requirement,
} from "@/types";
import { ClarificationCard } from "@/components/clarifications/ClarificationCard";
import {
  buildClarificationComposerDefaults,
  buildClarificationSummary,
  groupClarificationsByStatus,
  resolveEligibleEvidenceTargetRequirements,
  toggleEvidenceTargetSelection,
  upsertClarificationQuestion,
  upsertMissingInformationItem,
  validateClarificationQuestionEditDraft,
} from "@/components/clarifications/clarification-helpers";
import { MissingInformationCard } from "@/components/requirements/MissingInformationCard";

const USER_A = "11111111-1111-4111-8111-111111111111";
const USER_B = "22222222-2222-4222-8222-222222222222";
const PROJ_A = "33333333-3333-4333-8333-333333333333";
const PROJ_B = "33333333-3333-4333-8333-444444444444";
const REQ_1 = "44444444-4444-4444-8444-444444444444";
const REQ_2 = "55555555-5555-4555-8555-555555555555";
const REQ_REJECTED = "66666666-6666-4666-8666-666666666666";
const REQ_SUPERSEDED = "77777777-7777-4777-8777-777777777777";
const REQ_OTHER_PROJ = "88888888-8888-4888-8888-888888888888";
const MI_1 = "99999999-9999-4999-8999-999999999999";
const Q_1 = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const Q_2 = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const RESP_1 = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";

type ProjectRow = Database["public"]["Tables"]["projects"]["Row"];
type RequirementRow = Database["public"]["Tables"]["requirements"]["Row"];
type EvidenceRow = Database["public"]["Tables"]["requirement_evidence"]["Row"];
type MissingInfoRow = Database["public"]["Tables"]["missing_information"]["Row"];
type QuestionRow = Database["public"]["Tables"]["clarification_questions"]["Row"];
type ResponseRow = Database["public"]["Tables"]["clarification_responses"]["Row"];

interface ClarificationStore {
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
  simulateOutage?: boolean;
}

function createClarificationStore(): ClarificationStore {
  const now = "2026-12-08T10:00:00.000Z";
  return {
    projects: [
      {
        id: PROJ_A,
        owner_id: USER_A,
        name: "B2B Billing Portal",
        client_name: "Acme Corp",
        summary: "Invoice and SSO workflows",
        raw_input_text: "Needs billing and SSO clarification",
        status: "in_review",
        readiness_score: null,
        created_at: now,
        updated_at: now,
      },
      {
        id: PROJ_B,
        owner_id: USER_A,
        name: "Other Owned Project",
        client_name: null,
        summary: "Separate workspace",
        raw_input_text: "Separate notes",
        status: "draft",
        readiness_score: null,
        created_at: now,
        updated_at: now,
      },
    ],
    requirements: [
      {
        id: REQ_1,
        project_id: PROJ_A,
        owner_id: USER_A,
        code: "REQ-001",
        title: "Enterprise SSO Support",
        description: "Support SAML 2.0 SSO for corporate buyers.",
        category: "technical",
        classification: "unclear",
        approval_status: "pending",
        scope_impact: 4,
        time_cost_impact: 4,
        dependency_impact: 5,
        urgency: 4,
        weighted_importance_score: 4.3,
        priority_band: "high",
        importance_rationale: "Blocks enterprise onboarding.",
        factor_rationales: null,
        reviewer_notes: null,
        approved_by: null,
        approved_at: null,
        analysis_run_id: null,
        ambiguity_notes: "Protocol SAML vs OIDC not finalized.",
        superseded_by_run_id: null,
        superseded_at: null,
        conflicts_with_requirement_id: null,
        conflict_kind: null,
        conflict_note: null,
        created_at: now,
        updated_at: now,
      },
      {
        id: REQ_2,
        project_id: PROJ_A,
        owner_id: USER_A,
        code: "REQ-002",
        title: "Role Audit Trail",
        description: "Record role changes across tenant admins.",
        category: "functional",
        classification: "confirmed",
        approval_status: "approved",
        scope_impact: 3,
        time_cost_impact: 3,
        dependency_impact: 3,
        urgency: 3,
        weighted_importance_score: 3,
        priority_band: "medium",
        importance_rationale: "Compliance baseline.",
        factor_rationales: null,
        reviewer_notes: null,
        approved_by: USER_A,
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
        id: REQ_REJECTED,
        project_id: PROJ_A,
        owner_id: USER_A,
        code: "REQ-003",
        title: "Legacy CSV FTP Sync",
        description: "Scheduled overnight FTP dumps.",
        category: "technical",
        classification: "confirmed",
        approval_status: "rejected",
        scope_impact: 2,
        time_cost_impact: 2,
        dependency_impact: 2,
        urgency: 2,
        weighted_importance_score: 2,
        priority_band: "low",
        importance_rationale: "Out of scope.",
        factor_rationales: null,
        reviewer_notes: "Rejected by lead dev.",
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
      {
        id: REQ_SUPERSEDED,
        project_id: PROJ_A,
        owner_id: USER_A,
        code: "REQ-004",
        title: "Old Auth Draft",
        description: "Replaced during re-analysis.",
        category: "non_functional",
        classification: "unclear",
        approval_status: "superseded",
        scope_impact: 3,
        time_cost_impact: 3,
        dependency_impact: 3,
        urgency: 3,
        weighted_importance_score: 3,
        priority_band: "medium",
        importance_rationale: "Historical draft.",
        factor_rationales: null,
        reviewer_notes: null,
        approved_by: null,
        approved_at: null,
        analysis_run_id: null,
        ambiguity_notes: null,
        superseded_by_run_id: null,
        superseded_at: now,
        conflicts_with_requirement_id: null,
        conflict_kind: null,
        conflict_note: null,
        created_at: now,
        updated_at: now,
      },
      {
        id: REQ_OTHER_PROJ,
        project_id: PROJ_B,
        owner_id: USER_A,
        code: "REQ-901",
        title: "Other Project Requirement",
        description: "Belongs to Project B.",
        category: "functional",
        classification: "confirmed",
        approval_status: "pending",
        scope_impact: 2,
        time_cost_impact: 2,
        dependency_impact: 2,
        urgency: 2,
        weighted_importance_score: 2,
        priority_band: "low",
        importance_rationale: "Project B only.",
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
    ],
    evidence: [],
    missingInfo: [
      {
        id: MI_1,
        project_id: PROJ_A,
        owner_id: USER_A,
        title: "SSO Identity Provider Protocol",
        description: "Client notes mention SSO without specifying SAML 2.0 vs OIDC.",
        impact_summary: "Determines auth middleware, metadata exchange, and timeline.",
        severity: "high",
        status: "open",
        related_requirement_ids: [REQ_1, REQ_2],
        analysis_run_id: null,
        suggested_question: "Which SSO protocol (SAML 2.0 or OIDC) must launch first?",
        resolution_note: null,
        resolved_at: null,
        created_at: now,
        updated_at: now,
      },
    ],
    missingLinks: [
      {
        missing_info_id: MI_1,
        requirement_id: REQ_1,
        project_id: PROJ_A,
        owner_id: USER_A,
        created_at: now,
      },
    ],
    questions: [
      {
        id: Q_1,
        project_id: PROJ_A,
        owner_id: USER_A,
        missing_info_id: MI_1,
        requirement_id: REQ_1,
        associated_requirement_ids: [REQ_1, REQ_2],
        analysis_run_id: null,
        question: "Which SSO protocol (SAML 2.0 or OIDC) is required at launch?",
        context: "Needed before implementing enterprise login middleware.",
        recipient_role: "IT Security Lead",
        status: "draft",
        created_at: now,
        updated_at: now,
      },
    ],
    responses: [],
  };
}

function createClarificationMockSupabase(
  store: ClarificationStore,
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
      default:
        throw new Error(`Unexpected table queried in test: ${table}`);
    }
  };

  let nextIdCounter = 1;

  const client = {
    from(table: string) {
      const filters: Array<(row: Record<string, unknown>) => boolean> = [];
      const orderings: Array<{ column: string; ascending: boolean }> = [];
      let pendingOp: "select" | "insert" | "update" = "select";
      let insertPayload: Record<string, unknown> | null = null;
      let updatePayload: Record<string, unknown> | null = null;

      const execute = async (mode: "list" | "single" | "maybeSingle") => {
        if (store.simulateOutage) {
          return {
            data: null,
            error: {
              code: "PGRST001",
              message: "relation public.clarification_questions unavailable",
            },
          };
        }

        if (pendingOp === "insert" && insertPayload) {
          if (table === "clarification_questions") {
            const associated = Array.isArray(
              insertPayload.associated_requirement_ids,
            )
              ? (insertPayload.associated_requirement_ids as string[])
              : [];
            for (const reqId of associated) {
              const foundReq = store.requirements.find(
                (r) =>
                  r.id === reqId &&
                  r.project_id === insertPayload?.project_id &&
                  r.owner_id === authUserId,
              );
              if (!foundReq) {
                return {
                  data: null,
                  error: {
                    code: "P0001",
                    message:
                      "associated_requirement_ids must reference requirements in the same owned project.",
                  },
                };
              }
            }

            const now = `2026-12-08T10:0${nextIdCounter}:00.000Z`;
            const inserted: QuestionRow = {
              id: `eeeeeeee-eeee-4eee-8eee-${String(nextIdCounter++).padStart(12, "0")}`,
              project_id: insertPayload.project_id as string,
              owner_id: insertPayload.owner_id as string,
              missing_info_id:
                (insertPayload.missing_info_id as string | null) ?? null,
              requirement_id:
                (insertPayload.requirement_id as string | null) ?? null,
              associated_requirement_ids: associated,
              analysis_run_id: null,
              question: insertPayload.question as string,
              context: (insertPayload.context as string) ?? "",
              recipient_role:
                (insertPayload.recipient_role as string | null) ?? null,
              status:
                (insertPayload.status as QuestionRow["status"]) ?? "draft",
              created_at: now,
              updated_at: now,
            };
            store.questions.push(inserted);
            return { data: structuredClone(inserted), error: null };
          }

          if (table === "clarification_responses") {
            // Mirror enforce_clarification_response_lifecycle trigger
            if (
              insertPayload.review_status !== "pending_review" ||
              insertPayload.reviewed_by !== null ||
              insertPayload.reviewed_at !== null ||
              insertPayload.review_notes !== null ||
              (Array.isArray(insertPayload.evidence_target_requirement_ids) &&
                insertPayload.evidence_target_requirement_ids.length > 0)
            ) {
              return {
                data: null,
                error: {
                  code: "P0001",
                  message:
                    "New clarification responses must enter in pending_review state with empty evidence targets and no review metadata.",
                },
              };
            }

            const now = `2026-12-08T10:1${nextIdCounter}:00.000Z`;
            const inserted: ResponseRow = {
              id: `ffffffff-ffff-4fff-8fff-${String(nextIdCounter++).padStart(12, "0")}`,
              question_id: insertPayload.question_id as string,
              project_id: insertPayload.project_id as string,
              owner_id: insertPayload.owner_id as string,
              responder_name:
                (insertPayload.responder_name as string | null) ?? null,
              response_text: insertPayload.response_text as string,
              submitted_at: now,
              review_status: "pending_review",
              reviewed_by: null,
              reviewed_at: null,
              review_notes: null,
              evidence_target_requirement_ids: [],
            };
            store.responses.push(inserted);
            return { data: structuredClone(inserted), error: null };
          }
        }

        const baseRows = tableRows(table).filter(
          (row) =>
            row.owner_id === authUserId && filters.every((fn) => fn(row)),
        );

        if (pendingOp === "update" && updatePayload) {
          for (const target of baseRows) {
            if (table === "clarification_questions" && updatePayload.associated_requirement_ids) {
              const assoc =
                updatePayload.associated_requirement_ids as string[];
              for (const reqId of assoc) {
                const foundReq = store.requirements.find(
                  (r) =>
                    r.id === reqId &&
                    r.project_id === target.project_id &&
                    r.owner_id === authUserId,
                );
                if (!foundReq) {
                  return {
                    data: null,
                    error: {
                      code: "P0001",
                      message:
                        "associated_requirement_ids must reference requirements in the same owned project.",
                    },
                  };
                }
              }
            }
            Object.assign(target, updatePayload, {
              updated_at: "2026-12-08T10:30:00.000Z",
            });
          }
        }

        const sorted = [...baseRows];
        for (let i = orderings.length - 1; i >= 0; i--) {
          const { column, ascending } = orderings[i]!;
          sorted.sort((a, b) => {
            const av = String(a[column] ?? "");
            const bv = String(b[column] ?? "");
            return ascending ? av.localeCompare(bv) : bv.localeCompare(av);
          });
        }

        const cloned = structuredClone(sorted);
        if (mode === "list") return { data: cloned, error: null };
        if (mode === "maybeSingle") return { data: cloned[0] ?? null, error: null };
        if (!cloned[0]) {
          return { data: null, error: { code: "PGRST116", message: "No rows" } };
        }
        return { data: cloned[0], error: null };
      };

      const builder = {
        select() {
          return builder;
        },
        insert(values: Record<string, unknown>) {
          pendingOp = "insert";
          insertPayload = values;
          return builder;
        },
        update(values: Record<string, unknown>) {
          pendingOp = "update";
          updatePayload = values;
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
          error: { code: "08006", message: "connection failure" },
        };
      }

      if (fn !== "review_clarification_response_atomic") {
        throw new Error(`Unexpected RPC called: ${fn}`);
      }

      const responseId = params.p_response_id as string;
      const reviewStatus = params.p_review_status as
        | "approved"
        | "rejected"
        | "needs_followup";
      const reviewNotes =
        typeof params.p_review_notes === "string" && params.p_review_notes.trim()
          ? params.p_review_notes.trim()
          : null;
      const rawTargets = Array.isArray(params.p_evidence_target_requirement_ids)
        ? (params.p_evidence_target_requirement_ids as string[])
        : [];
      const sortedUniqueTargets = Array.from(new Set(rawTargets)).sort();

      if (reviewStatus !== "approved" && sortedUniqueTargets.length > 0) {
        return {
          data: null,
          error: {
            code: "P0001",
            message:
              "[VALIDATION_ERROR] Evidence target requirements may only be selected when reviewStatus is approved.",
          },
        };
      }

      const response = store.responses.find(
        (r) => r.id === responseId && r.owner_id === authUserId,
      );
      if (!response) {
        return {
          data: null,
          error: {
            code: "P0002",
            message: "[NOT_FOUND] Clarification response was not found.",
          },
        };
      }

      const question = store.questions.find(
        (q) =>
          q.id === response.question_id &&
          q.project_id === response.project_id &&
          q.owner_id === authUserId,
      );
      if (!question) {
        return {
          data: null,
          error: {
            code: "P0002",
            message: "[NOT_FOUND] Parent clarification question was not found.",
          },
        };
      }

      if (
        response.review_status === "approved" ||
        response.review_status === "rejected"
      ) {
        if (response.review_status !== reviewStatus) {
          return {
            data: null,
            error: {
              code: "P0001",
              message: `[CONFLICT] Clarification response ${response.id} already has terminal status "${response.review_status}" and cannot transition to "${reviewStatus}".`,
            },
          };
        }

        const existingSorted = Array.from(
          new Set(response.evidence_target_requirement_ids),
        ).sort();
        const sameTargets =
          existingSorted.length === sortedUniqueTargets.length &&
          existingSorted.every((id, idx) => id === sortedUniqueTargets[idx]);
        const sameNotes = (reviewNotes ?? null) === (response.review_notes ?? null);

        if (!sameTargets || !sameNotes) {
          return {
            data: null,
            error: {
              code: "P0001",
              message: `[CONFLICT] Clarification response ${response.id} has already been finalized and cannot be modified.`,
            },
          };
        }

        const existingEvIds = store.evidence
          .filter((e) => e.clarification_response_id === response.id)
          .map((e) => e.id);

        return {
          data: {
            replayed: true,
            responseId: response.id,
            questionId: response.question_id,
            reviewStatus: response.review_status,
            reviewedBy: response.reviewed_by,
            reviewedAt: response.reviewed_at,
            evidenceTargetRequirementIds: response.evidence_target_requirement_ids,
            attachedEvidenceIds: existingEvIds,
          },
          error: null,
        };
      }

      const now = "2026-12-08T11:00:00.000Z";
      const attachedEvidenceIds: string[] = [];

      if (reviewStatus === "approved") {
        // Validate every target BEFORE mutating state (transactional behavior)
        for (const targetId of sortedUniqueTargets) {
          const targetReq = store.requirements.find(
            (r) =>
              r.id === targetId &&
              r.project_id === response.project_id &&
              r.owner_id === authUserId,
          );
          if (!targetReq) {
            return {
              data: null,
              error: {
                code: "P0002",
                message: `[NOT_FOUND] Target requirement ${targetId} was not found in project.`,
              },
            };
          }
          if (
            targetReq.approval_status === "rejected" ||
            targetReq.approval_status === "superseded"
          ) {
            return {
              data: null,
              error: {
                code: "P0001",
                message: `[CONFLICT] Cannot attach clarification evidence to ${targetReq.approval_status} requirement ${targetId}.`,
              },
            };
          }
        }

        if (question.missing_info_id) {
          const missing = store.missingInfo.find(
            (m) =>
              m.id === question.missing_info_id &&
              m.project_id === response.project_id &&
              m.owner_id === authUserId,
          );
          if (missing) {
            missing.status = "resolved";
            missing.resolution_note =
              reviewNotes ?? response.response_text.trim().slice(0, 500);
            missing.resolved_at = now;
            missing.updated_at = now;
          }
        }

        const sourceLabel = response.responder_name?.trim()
          ? `Clarification from ${response.responder_name.trim()}`.slice(0, 160)
          : "Developer-Approved Clarification Response";

        for (const targetId of sortedUniqueTargets) {
          const evId = `00000000-0000-4000-8000-${String(store.evidence.length + 1).padStart(12, "0")}`;
          store.evidence.push({
            id: evId,
            requirement_id: targetId,
            project_id: response.project_id,
            owner_id: authUserId,
            source_type: "clarification",
            source_label: sourceLabel,
            excerpt: response.response_text.trim().slice(0, 2000),
            location_hint: null,
            confidence_note:
              reviewNotes ?? "Developer-approved stakeholder clarification response",
            project_source_id: null,
            analysis_run_id: null,
            analysis_run_source_id: null,
            source_temp_key: null,
            start_offset: null,
            end_offset: null,
            clarification_response_id: response.id,
            created_at: now,
          });
          attachedEvidenceIds.push(evId);
        }
      }

      response.review_status = reviewStatus;
      response.reviewed_by = authUserId;
      response.reviewed_at = now;
      response.review_notes = reviewNotes ?? response.review_notes;
      response.evidence_target_requirement_ids = sortedUniqueTargets;

      question.status =
        reviewStatus === "approved"
          ? "accepted"
          : reviewStatus === "rejected"
            ? "rejected"
            : "sent";
      question.updated_at = now;

      return {
        data: {
          replayed: false,
          responseId: response.id,
          questionId: response.question_id,
          reviewStatus: response.review_status,
          reviewedBy: response.reviewed_by,
          reviewedAt: response.reviewed_at,
          evidenceTargetRequirementIds: response.evidence_target_requirement_ids,
          attachedEvidenceIds,
        },
        error: null,
      };
    },
  };

  return client as unknown as AppSupabaseClient;
}

describe("P4.7 clarification validation contracts", () => {
  it("rejects forged reviewStatus or evidence targets on submit_response", () => {
    const forgedDirect = submitClarificationResponseInputSchema.safeParse({
      questionId: Q_1,
      responseText: "Use SAML 2.0",
      reviewStatus: "approved",
      evidenceTargetRequirementIds: [REQ_1],
    });
    expect(forgedDirect.success).toBe(false);

    const forgedPost = clarificationPostActionSchema.safeParse({
      action: "submit_response",
      questionId: Q_1,
      responseText: "Use SAML 2.0",
      reviewStatus: "approved",
    });
    expect(forgedPost.success).toBe(false);
  });

  it("validates question updates, missing-info updates, and backwards-compatible PATCH review path", () => {
    expect(
      updateClarificationQuestionInputSchema.safeParse({ questionId: Q_1 })
        .success,
    ).toBe(false);

    expect(
      updateClarificationQuestionInputSchema.safeParse({
        questionId: Q_1,
        associatedRequirementIds: [REQ_1, REQ_1],
      }).success,
    ).toBe(false);

    expect(
      updateClarificationQuestionInputSchema.safeParse({
        questionId: Q_1,
        question: "Confirm SAML 2.0 metadata timeline",
        status: "sent",
      }).success,
    ).toBe(true);

    expect(
      updateMissingInformationInputSchema.safeParse({ missingInfoId: MI_1 })
        .success,
    ).toBe(false);

    const legacyRejectedWithTargets = clarificationPatchActionSchema.safeParse({
      responseId: RESP_1,
      reviewStatus: "rejected",
      evidenceTargetRequirementIds: [REQ_1],
    });
    expect(legacyRejectedWithTargets.success).toBe(false);
    if (!legacyRejectedWithTargets.success) {
      expect(legacyRejectedWithTargets.error.issues[0]?.path).toEqual([
        "evidenceTargetRequirementIds",
      ]);
    }
  });
});

describe("SupabaseClarificationService (P4.7 developer clarification workflow)", () => {
  it("lists hydrated clarification threads with nested responses and blocks cross-user reads", async () => {
    const store = createClarificationStore();
    store.responses.push({
      id: RESP_1,
      question_id: Q_1,
      project_id: PROJ_A,
      owner_id: USER_A,
      responder_name: "Alice (CIO)",
      response_text: "Use SAML 2.0 via Okta.",
      submitted_at: "2026-12-08T10:05:00.000Z",
      review_status: "pending_review",
      reviewed_by: null,
      reviewed_at: null,
      review_notes: null,
      evidence_target_requirement_ids: [],
    });

    const service = new SupabaseClarificationService();
    const listA = await service.listByProject(
      { userId: USER_A, supabase: createClarificationMockSupabase(store, USER_A) },
      PROJ_A,
    );

    expect(listA).toHaveLength(1);
    expect(listA[0]?.id).toBe(Q_1);
    expect(listA[0]?.responses).toHaveLength(1);
    expect(listA[0]?.responses[0]?.reviewStatus).toBe("pending_review");

    await expect(
      service.listByProject(
        {
          userId: USER_B,
          supabase: createClarificationMockSupabase(store, USER_B),
        },
        PROJ_A,
      ),
    ).rejects.toThrowError(NotFoundAppError);
  });

  it("supports creating, editing, marking sent, requesting follow-up, and accepting responses with explicit-only evidence", async () => {
    const store = createClarificationStore();
    const service = new SupabaseClarificationService();
    const ctx = {
      userId: USER_A,
      supabase: createClarificationMockSupabase(store, USER_A),
    };

    // 1. Edit existing draft wording and mark sent externally
    const edited = await service.updateQuestion(ctx, {
      questionId: Q_1,
      question: "Confirm SAML 2.0 vs OIDC identity provider for Enterprise SSO?",
      status: "sent",
    });
    expect(edited.status).toBe("sent");
    expect(edited.question).toContain("SAML 2.0 vs OIDC");

    // 2. Record unclear stakeholder answer -> always enters pending_review
    const firstResponse = await service.submitResponse(ctx, {
      questionId: Q_1,
      responderName: "Bob",
      responseText: "We use Okta at HQ.",
    });
    expect(firstResponse.reviewStatus).toBe("pending_review");
    expect(firstResponse.evidenceTargetRequirementIds).toEqual([]);
    expect(
      store.questions.find((q) => q.id === Q_1)?.status,
    ).toBe("answered_pending_review");

    // 3. Cannot edit wording or dismiss missing decision while response awaits review
    await expect(
      service.updateQuestion(ctx, {
        questionId: Q_1,
        question: "Edited too late",
      }),
    ).rejects.toThrowError(ConflictAppError);

    await expect(
      service.updateMissingInformation(ctx, {
        missingInfoId: MI_1,
        status: "dismissed",
      }),
    ).rejects.toThrowError(ConflictAppError);

    // 4. Developer requests follow-up -> returns question to sent so follow-up edit/answer works
    const followUpReview = await service.reviewResponse(ctx, {
      responseId: firstResponse.id,
      reviewStatus: "needs_followup",
      reviewNotes: "Confirm SAML 2.0 vs OIDC specifically.",
    });
    expect(followUpReview.response.reviewStatus).toBe("needs_followup");
    expect(followUpReview.attachedEvidenceIds).toEqual([]);
    expect(store.questions.find((q) => q.id === Q_1)?.status).toBe("sent");
    expect(store.missingInfo.find((m) => m.id === MI_1)?.status).toBe("open");

    // 5. Submit follow-up client response
    const secondResponse = await service.submitResponse(ctx, {
      questionId: Q_1,
      responderName: "Alice (Security Lead)",
      responseText: "Standardize on SAML 2.0 with Okta Metadata XML.",
    });

    // 6. Reject attaching evidence to rejected or superseded requirements
    await expect(
      service.reviewResponse(ctx, {
        responseId: secondResponse.id,
        reviewStatus: "approved",
        evidenceTargetRequirementIds: [REQ_REJECTED],
      }),
    ).rejects.toThrowError(ConflictAppError);

    await expect(
      service.reviewResponse(ctx, {
        responseId: secondResponse.id,
        reviewStatus: "approved",
        evidenceTargetRequirementIds: [REQ_SUPERSEDED],
      }),
    ).rejects.toThrowError(ConflictAppError);

    // 7. Accept response linking ONLY explicit REQ_1 (never REQ_2 even though Q_1 associates [REQ_1, REQ_2])
    const approved = await service.reviewResponse(ctx, {
      responseId: secondResponse.id,
      reviewStatus: "approved",
      reviewNotes: "Confirmed SAML 2.0 scope.",
      evidenceTargetRequirementIds: [REQ_1],
    });
    expect(approved.replayed).toBe(false);
    expect(approved.response.reviewStatus).toBe("approved");
    expect(approved.response.evidenceTargetRequirementIds).toEqual([REQ_1]);
    expect(approved.attachedEvidenceIds).toHaveLength(1);
    expect(store.evidence).toHaveLength(1);
    expect(store.evidence[0]?.requirement_id).toBe(REQ_1);
    expect(store.evidence[0]?.source_type).toBe("clarification");
    expect(store.evidence[0]?.clarification_response_id).toBe(secondResponse.id);

    // Target requirement status & wording are NOT silently auto-approved or mutated
    const req1 = store.requirements.find((r) => r.id === REQ_1)!;
    expect(req1.approval_status).toBe("pending");
    expect(req1.title).toBe("Enterprise SSO Support");

    // Linked missing decision automatically marked resolved
    expect(store.questions.find((q) => q.id === Q_1)?.status).toBe("accepted");
    expect(store.missingInfo.find((m) => m.id === MI_1)?.status).toBe("resolved");

    // 8. Identical replay returns replayed: true; conflicting terminal transition -> 409 CONFLICT
    const replay = await service.reviewResponse(ctx, {
      responseId: secondResponse.id,
      reviewStatus: "approved",
      reviewNotes: "Confirmed SAML 2.0 scope.",
      evidenceTargetRequirementIds: [REQ_1],
    });
    expect(replay.replayed).toBe(true);

    await expect(
      service.reviewResponse(ctx, {
        responseId: secondResponse.id,
        reviewStatus: "rejected",
      }),
    ).rejects.toThrowError(ConflictAppError);

    // 9. Finalized question rejects additional responses or question edits
    await expect(
      service.submitResponse(ctx, {
        questionId: Q_1,
        responseText: "Late follow-up",
      }),
    ).rejects.toThrowError(ConflictAppError);
  });

  it("allows approving response without linking requirement evidence, plus rejecting cross-project associations", async () => {
    const store = createClarificationStore();
    const service = new SupabaseClarificationService();
    const ctx = {
      userId: USER_A,
      supabase: createClarificationMockSupabase(store, USER_A),
    };

    // Cross-project associated requirement rejected
    await expect(
      service.createQuestion(ctx, {
        projectId: PROJ_A,
        question: "Does Project A reuse Project B billing terms?",
        context: "",
        associatedRequirementIds: [REQ_OTHER_PROJ],
      }),
    ).rejects.toThrowError(NotFoundAppError);

    const standalone = await service.createQuestion(ctx, {
      projectId: PROJ_A,
      question: "What timezone should monthly invoices display?",
      context: "General UX decision",
      recipientRole: "Finance Lead",
    });
    expect(standalone.status).toBe("draft");

    const response = await service.submitResponse(ctx, {
      questionId: standalone.id,
      responseText: "Always render invoice dates in UTC.",
    });

    const approvedNoEvidence = await service.reviewResponse(ctx, {
      responseId: response.id,
      reviewStatus: "approved",
      evidenceTargetRequirementIds: [],
    });
    expect(approvedNoEvidence.response.reviewStatus).toBe("approved");
    expect(approvedNoEvidence.attachedEvidenceIds).toEqual([]);
    expect(store.evidence).toHaveLength(0);
  });

  it("supports manual missing-info dismissal/reopen and blocks mutations on archived projects or DB outages", async () => {
    const store = createClarificationStore();
    const service = new SupabaseClarificationService();
    const ctx = {
      userId: USER_A,
      supabase: createClarificationMockSupabase(store, USER_A),
    };

    const dismissed = await service.updateMissingInformation(ctx, {
      missingInfoId: MI_1,
      status: "dismissed",
      resolutionNote: "Deferred to Phase 2 roadmap.",
    });
    expect(dismissed.status).toBe("dismissed");
    expect(dismissed.resolvedAt).toBeTruthy();

    // Cannot attach new question to dismissed gap until reopened
    await expect(
      service.createQuestion(ctx, {
        projectId: PROJ_A,
        missingInfoId: MI_1,
        question: "Follow up on dismissed gap?",
        context: "",
      }),
    ).rejects.toThrowError(ConflictAppError);

    const reopened = await service.updateMissingInformation(ctx, {
      missingInfoId: MI_1,
      status: "open",
    });
    expect(reopened.status).toBe("open");
    expect(reopened.resolvedAt).toBeNull();

    // Archive project -> every write returns 409 CONFLICT
    store.projects[0]!.status = "archived";
    await expect(
      service.createQuestion(ctx, {
        projectId: PROJ_A,
        question: "Question in archived project?",
        context: "",
      }),
    ).rejects.toThrowError(ConflictAppError);

    // Simulate outage -> translated to sanitized 503 ServiceUnavailableAppError
    store.simulateOutage = true;
    const consoleSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      await expect(service.listByProject(ctx, PROJ_A)).rejects.toThrowError(
        ServiceUnavailableAppError,
      );
    } finally {
      consoleSpy.mockRestore();
    }
  });

  it("never uses service_role or admin clients in clarification service", () => {
    const source = fs.readFileSync(
      path.resolve(process.cwd(), "src/services/clarification.service.ts"),
      "utf8",
    );
    expect(source).not.toMatch(/service_role|createAdminClient|SUPABASE_SERVICE_ROLE/);
  });
});

describe("Clarification UI helpers & components", () => {
  const sampleReqs: Requirement[] = [
    {
      id: REQ_1,
      projectId: PROJ_A,
      code: "REQ-001",
      title: "Enterprise SSO Support",
      description: "Support SAML 2.0 SSO.",
      category: "technical",
      classification: "unclear",
      approvalStatus: "pending",
      importance: {
        factors: {
          scopeImpact: 8,
          timeCostImpact: 8,
          dependencyImpact: 9,
          urgency: 8,
        },
        weightedScore: 8.2,
        priorityBand: "high",
        rationale: "Core blocker.",
      },
      evidence: [],
      clarificationIds: [Q_1],
      reviewerNotes: null,
      approvedBy: null,
      approvedAt: null,
      createdAt: "2026-12-08T10:00:00.000Z",
      updatedAt: "2026-12-08T10:00:00.000Z",
    },
    {
      id: REQ_REJECTED,
      projectId: PROJ_A,
      code: "REQ-003",
      title: "Legacy CSV FTP Sync",
      description: "Out of scope.",
      category: "technical",
      classification: "confirmed",
      approvalStatus: "rejected",
      importance: {
        factors: {
          scopeImpact: 2,
          timeCostImpact: 2,
          dependencyImpact: 2,
          urgency: 2,
        },
        weightedScore: 2,
        priorityBand: "low",
        rationale: "Rejected.",
      },
      evidence: [],
      clarificationIds: [],
      reviewerNotes: null,
      approvedBy: null,
      approvedAt: null,
      createdAt: "2026-12-08T10:00:00.000Z",
      updatedAt: "2026-12-08T10:00:00.000Z",
    },
  ];

  const sampleMissing: MissingInformation = {
    id: MI_1,
    projectId: PROJ_A,
    title: "SSO Identity Provider Protocol",
    description: "Need protocol details.",
    impactSummary: "Impacts enterprise auth integration.",
    severity: "high",
    status: "open",
    relatedRequirementIds: [REQ_1],
    clarificationQuestionId: Q_1,
    suggestedQuestion: "Which SSO protocol (SAML 2.0 or OIDC) is required?",
    createdAt: "2026-12-08T10:00:00.000Z",
    updatedAt: "2026-12-08T10:00:00.000Z",
  };

  const pendingResp: ClarificationResponse = {
    id: RESP_1,
    questionId: Q_1,
    responderName: "Client Lead",
    responseText: "Use SAML 2.0.",
    submittedAt: "2026-12-08T10:05:00.000Z",
    reviewStatus: "pending_review",
    reviewedBy: null,
    reviewedAt: null,
    reviewNotes: null,
    evidenceTargetRequirementIds: [],
  };

  const sampleQuestions: ClarificationQuestion[] = [
    {
      id: Q_1,
      projectId: PROJ_A,
      missingInfoId: MI_1,
      requirementId: REQ_1,
      associatedRequirementIds: [REQ_1],
      question: "Which SSO protocol (SAML 2.0 or OIDC) is required?",
      context: "Blocks enterprise login build.",
      recipientRole: "IT Lead",
      status: "answered_pending_review",
      responses: [pendingResp],
      createdAt: "2026-12-08T10:00:00.000Z",
      updatedAt: "2026-12-08T10:05:00.000Z",
    },
    {
      id: Q_2,
      projectId: PROJ_A,
      missingInfoId: null,
      requirementId: null,
      associatedRequirementIds: [],
      question: "Confirm invoice timezone?",
      context: "Display consistency",
      recipientRole: null,
      status: "draft",
      responses: [],
      createdAt: "2026-12-08T10:01:00.000Z",
      updatedAt: "2026-12-08T10:01:00.000Z",
    },
  ];

  it("computes clarification summaries, status groups, and excludes rejected/superseded requirements as evidence targets", () => {
    const summary = buildClarificationSummary(sampleQuestions, [sampleMissing]);
    expect(summary.totalQuestions).toBe(2);
    expect(summary.answeredPendingReviewCount).toBe(1);
    expect(summary.draftCount).toBe(1);
    expect(summary.openMissingInfoCount).toBe(1);

    const groups = groupClarificationsByStatus(sampleQuestions);
    expect(groups.answeredPendingReview).toHaveLength(1);
    expect(groups.draft).toHaveLength(1);

    const eligible = resolveEligibleEvidenceTargetRequirements(sampleReqs);
    expect(eligible.map((r) => r.id)).toEqual([REQ_1]);

    expect(toggleEvidenceTargetSelection([], REQ_1)).toEqual([REQ_1]);
    expect(toggleEvidenceTargetSelection([REQ_1], REQ_1)).toEqual([]);

    const defaults = buildClarificationComposerDefaults(sampleMissing);
    expect(defaults.missingInfoId).toBe(MI_1);
    expect(defaults.question).toContain("SAML 2.0 or OIDC");
    expect(defaults.associatedRequirementIds).toEqual([REQ_1]);

    const editValidation = validateClarificationQuestionEditDraft({
      question: "Updated question",
      context: "Blocks enterprise login build.",
      recipientRole: "IT Lead",
      associatedRequirementIds: [REQ_1],
      current: sampleQuestions[0]!,
    });
    expect(editValidation.ok).toBe(true);
    if (editValidation.ok) {
      expect(editValidation.hasChanges).toBe(true);
    }

    const upsertedQ = upsertClarificationQuestion(sampleQuestions, {
      ...sampleQuestions[1]!,
      status: "sent",
    });
    expect(upsertedQ[1]?.status).toBe("sent");

    const upsertedMissing = upsertMissingInformationItem([sampleMissing], {
      ...sampleMissing,
      status: "dismissed",
    });
    expect(upsertedMissing[0]?.status).toBe("dismissed");
  });

  it("renders ClarificationCard and MissingInformationCard with explicit review controls and unchecked evidence selectors", () => {
    const pendingHtml = renderToStaticMarkup(
      React.createElement(ClarificationCard, {
        clarification: sampleQuestions[0]!,
        missingDecision: sampleMissing,
        requirements: sampleReqs,
        onUpdateQuestion: vi.fn(),
        onSubmitResponse: vi.fn(),
        onReviewResponse: vi.fn(),
      }),
    );

    expect(pendingHtml).toContain("Missing Decision: SSO Identity Provider Protocol");
    expect(pendingHtml).toContain("Accept Response");
    expect(pendingHtml).toContain("Needs Follow-up");
    expect(pendingHtml).toContain("Reject Response");
    expect(pendingHtml).toContain("REQ-001");
    expect(pendingHtml).not.toContain("REQ-003"); // rejected req excluded from evidence target selector
    expect(pendingHtml).not.toContain("checked=\"\"");

    const draftHtml = renderToStaticMarkup(
      React.createElement(ClarificationCard, {
        clarification: sampleQuestions[1]!,
        requirements: sampleReqs,
        onUpdateQuestion: vi.fn(),
        onSubmitResponse: vi.fn(),
      }),
    );
    expect(draftHtml).toContain("Edit Question");
    expect(draftHtml).toContain("Mark Sent Externally");
    expect(draftHtml).toContain("Record Client Response");

    const missingHtml = renderToStaticMarkup(
      React.createElement(MissingInformationCard, {
        item: sampleMissing,
        linkedQuestionStatus: "answered_pending_review",
        requirementLabels: { [REQ_1]: "REQ-001 (pending)" },
        onCreateClarification: vi.fn(),
        onUpdateStatus: vi.fn(),
      }),
    );
    expect(missingHtml).toContain("Ask Follow-up Question");
    expect(missingHtml).toContain("Dismiss Gap");
    expect(missingHtml).toContain("REQ-001 (pending)");
  });
});
