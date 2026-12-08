import "server-only";

import {
  AppError,
  ConflictAppError,
  NotFoundAppError,
} from "@/lib/api/errors";
import {
  canAttachClarificationEvidence,
  resolveClarificationEvidenceTargets,
} from "@/lib/domain-guards";
import {
  clarificationSourceEvidenceSchema,
  createClarificationQuestionInputSchema,
  reviewClarificationResponseInputSchema,
  submitClarificationResponseInputSchema,
  updateClarificationQuestionInputSchema,
  updateMissingInformationInputSchema,
  uuidSchema,
  type CreateClarificationQuestionInput,
  type ReviewClarificationResponseInput,
  type SubmitClarificationResponseInput,
  type UpdateClarificationQuestionInput,
  type UpdateMissingInformationInput,
} from "@/lib/validation";
import type { Database } from "@/types/database";
import type {
  ClarificationQuestion,
  ClarificationResponse,
  MissingInformation,
  SourceEvidence,
} from "@/types";
import {
  hydrateCompletedAnalysisEntities,
  mapClarificationResponseRow,
} from "./analysis-persistence";
import {
  SupabaseDomainService,
  type SupabaseServiceDependencies,
} from "./supabase-service";
import {
  DomainInvariantError,
  type ClarificationService,
  type ReviewClarificationResponseResult,
  type ServiceContext,
} from "./types";

/**
 * Enforces that only an explicitly developer-approved clarification response can
 * become requirement source evidence.
 */
export function assertClarificationResponseApprovedForEvidence(
  response: Pick<ClarificationResponse, "id" | "reviewStatus">,
): void {
  if (!canAttachClarificationEvidence(response)) {
    throw new DomainInvariantError(
      `Clarification response ${response.id} has reviewStatus "${response.reviewStatus}". Only developer-approved clarification responses can become requirement evidence.`,
    );
  }
}

export interface BuildClarificationEvidenceDraftInput {
  response: Pick<
    ClarificationResponse,
    "id" | "questionId" | "responderName" | "responseText" | "reviewStatus"
  >;
  evidenceTargetRequirementIds: readonly string[];
  sourceLabel?: string;
  confidenceNote?: string | null;
  generateEvidenceId?: () => string;
}

/**
 * Builds strict clarification-response evidence and returns ONLY the explicitly
 * developer-selected target requirement IDs. Never reads question associations
 * and never alters Requirement.approvalStatus.
 */
export function buildClarificationEvidenceDraft(
  input: BuildClarificationEvidenceDraftInput,
): { targetRequirementIds: string[]; evidence: SourceEvidence } {
  assertClarificationResponseApprovedForEvidence(input.response);

  const targetRequirementIds = resolveClarificationEvidenceTargets({
    reviewStatus: input.response.reviewStatus,
    evidenceTargetRequirementIds: input.evidenceTargetRequirementIds,
  });

  if (targetRequirementIds.length === 0) {
    throw new DomainInvariantError(
      `Clarification response ${input.response.id} has no explicitly selected target requirements for evidence attachment.`,
    );
  }

  const trimmedExcerpt = input.response.responseText.trim();
  if (!trimmedExcerpt) {
    throw new DomainInvariantError(
      `Clarification response ${input.response.id} cannot become evidence without non-empty response text.`,
    );
  }

  const fallbackLabel = input.response.responderName?.trim()
    ? `Clarification from ${input.response.responderName.trim()}`
    : "Developer-Approved Clarification Response";

  const evidenceDraft: SourceEvidence = {
    id: input.generateEvidenceId?.() ?? crypto.randomUUID(),
    sourceType: "clarification",
    sourceLabel: (input.sourceLabel?.trim() || fallbackLabel).slice(0, 160),
    excerpt: trimmedExcerpt.slice(0, 2000),
    locationHint: null,
    confidenceNote:
      input.confidenceNote ?? "Developer-approved stakeholder clarification response",
    clarificationResponseId: input.response.id,
    analysisRunId: null,
    analysisRunSourceId: null,
    sourceTempKey: null,
    projectSourceId: null,
  };

  return {
    targetRequirementIds,
    evidence: clarificationSourceEvidenceSchema.parse(evidenceDraft),
  };
}

type ProjectAccessRow = Pick<
  Database["public"]["Tables"]["projects"]["Row"],
  "id" | "owner_id" | "status"
>;
type QuestionRow =
  Database["public"]["Tables"]["clarification_questions"]["Row"];
type ResponseRow =
  Database["public"]["Tables"]["clarification_responses"]["Row"];
type MissingInfoRow =
  Database["public"]["Tables"]["missing_information"]["Row"];
type MissingInfoLinkRow =
  Database["public"]["Tables"]["missing_information_requirements"]["Row"];

const CLARIFICATION_QUESTION_COLUMNS =
  "id, project_id, owner_id, missing_info_id, requirement_id, associated_requirement_ids, analysis_run_id, question, context, recipient_role, status, created_at, updated_at" as const;

const CLARIFICATION_RESPONSE_COLUMNS =
  "id, question_id, project_id, owner_id, responder_name, response_text, submitted_at, review_status, reviewed_by, reviewed_at, review_notes, evidence_target_requirement_ids" as const;

const MISSING_INFO_COLUMNS =
  "id, project_id, owner_id, title, description, impact_summary, severity, status, related_requirement_ids, analysis_run_id, suggested_question, resolution_note, resolved_at, created_at, updated_at" as const;

function buildUnexpectedClarificationRpcError(
  operation: string,
  detail: string,
): AppError {
  return new AppError({
    code: "INTERNAL_ERROR",
    message: `${operation} returned an unexpected database payload: ${detail}`,
    status: 500,
    exposeMessage: false,
    exposeDetails: false,
  });
}

function parseReviewRpcResult(raw: unknown): {
  responseId: string;
  replayed: boolean;
  attachedEvidenceIds: string[];
} {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    throw buildUnexpectedClarificationRpcError(
      "review_clarification_response_atomic",
      "missing JSON object payload",
    );
  }

  const record = raw as Record<string, unknown>;
  if (typeof record.responseId !== "string") {
    throw buildUnexpectedClarificationRpcError(
      "review_clarification_response_atomic",
      "missing responseId",
    );
  }

  const attachedEvidenceIds = Array.isArray(record.attachedEvidenceIds)
    ? record.attachedEvidenceIds.filter(
        (id): id is string => typeof id === "string",
      )
    : [];

  return {
    responseId: record.responseId,
    replayed: record.replayed === true,
    attachedEvidenceIds,
  };
}

function dedupeUuidList(values: readonly string[]): string[] {
  return Array.from(new Set(values));
}

export class SupabaseClarificationService
  extends SupabaseDomainService
  implements ClarificationService
{
  constructor(dependencies?: SupabaseServiceDependencies) {
    super(dependencies);
  }

  private async verifyOwnedProject(
    ctx: ServiceContext,
    projectId: string,
  ): Promise<ProjectAccessRow> {
    const validProjectId = uuidSchema.parse(projectId);
    const { userId, supabase, requestId } = this.getAuthenticatedContext(ctx);

    const { data, error } = await supabase
      .from("projects")
      .select("id, owner_id, status")
      .eq("id", validProjectId)
      .eq("owner_id", userId)
      .maybeSingle();

    const project = this.unwrapNullableResult(
      { data: (data as ProjectAccessRow | null) ?? null, error },
      "verify clarification project ownership",
      requestId,
    );
    if (!project) {
      throw new NotFoundAppError("Project was not found.");
    }

    this.assertOwnership(project.owner_id, ctx);
    return project;
  }

  private async requireWritableProject(
    ctx: ServiceContext,
    projectId: string,
  ): Promise<ProjectAccessRow> {
    const project = await this.verifyOwnedProject(ctx, projectId);
    if (project.status === "archived") {
      throw new ConflictAppError(
        "Cannot modify clarifications for an archived project.",
      );
    }

    return project;
  }

  private async requireQuestion(
    ctx: ServiceContext,
    questionId: string,
  ): Promise<QuestionRow> {
    const validQuestionId = uuidSchema.parse(questionId);
    const { userId, supabase, requestId } = this.getAuthenticatedContext(ctx);

    const { data, error } = await supabase
      .from("clarification_questions")
      .select(CLARIFICATION_QUESTION_COLUMNS)
      .eq("id", validQuestionId)
      .eq("owner_id", userId)
      .maybeSingle();

    const question = this.unwrapNullableResult(
      { data: (data as QuestionRow | null) ?? null, error },
      "load clarification question",
      requestId,
    );
    if (!question) {
      throw new NotFoundAppError("Clarification question was not found.");
    }

    this.assertOwnership(question.owner_id, ctx);
    return question;
  }

  private async requireResponse(
    ctx: ServiceContext,
    responseId: string,
  ): Promise<ResponseRow> {
    const validResponseId = uuidSchema.parse(responseId);
    const { userId, supabase, requestId } = this.getAuthenticatedContext(ctx);

    const { data, error } = await supabase
      .from("clarification_responses")
      .select(CLARIFICATION_RESPONSE_COLUMNS)
      .eq("id", validResponseId)
      .eq("owner_id", userId)
      .maybeSingle();

    const response = this.unwrapNullableResult(
      { data: (data as ResponseRow | null) ?? null, error },
      "load clarification response",
      requestId,
    );
    if (!response) {
      throw new NotFoundAppError("Clarification response was not found.");
    }

    this.assertOwnership(response.owner_id, ctx);
    return response;
  }

  private async requireMissingInfo(
    ctx: ServiceContext,
    missingInfoId: string,
  ): Promise<MissingInfoRow> {
    const validMissingInfoId = uuidSchema.parse(missingInfoId);
    const { userId, supabase, requestId } = this.getAuthenticatedContext(ctx);

    const { data, error } = await supabase
      .from("missing_information")
      .select(MISSING_INFO_COLUMNS)
      .eq("id", validMissingInfoId)
      .eq("owner_id", userId)
      .maybeSingle();

    const missingInfo = this.unwrapNullableResult(
      { data: (data as MissingInfoRow | null) ?? null, error },
      "load missing information item",
      requestId,
    );
    if (!missingInfo) {
      throw new NotFoundAppError("Missing information item was not found.");
    }

    this.assertOwnership(missingInfo.owner_id, ctx);
    return missingInfo;
  }

  private async verifyProjectRequirementIds(
    ctx: ServiceContext,
    projectId: string,
    requirementIds: readonly string[],
  ): Promise<void> {
    const uniqueIds = dedupeUuidList(requirementIds);
    if (uniqueIds.length === 0) return;

    const { userId, supabase, requestId } = this.getAuthenticatedContext(ctx);
    const { data, error } = await supabase
      .from("requirements")
      .select("id, owner_id")
      .eq("project_id", projectId)
      .eq("owner_id", userId)
      .in("id", uniqueIds);

    const rows = this.unwrapListResult(
      {
        data: (data as Array<{ id: string; owner_id: string }> | null) ?? null,
        error,
      },
      "verify associated project requirements",
      requestId,
    );
    for (const row of rows) {
      this.assertOwnership(row.owner_id, ctx);
    }

    if (rows.length !== uniqueIds.length) {
      throw new NotFoundAppError(
        "One or more referenced requirements were not found in this project.",
      );
    }
  }

  private async hydrateQuestions(
    ctx: ServiceContext,
    projectId: string,
    questionRows: readonly QuestionRow[],
  ): Promise<ClarificationQuestion[]> {
    if (questionRows.length === 0) {
      return [];
    }

    const { userId, supabase, requestId } = this.getAuthenticatedContext(ctx);
    const questionIds = questionRows.map((row) => row.id);
    const { data, error } = await supabase
      .from("clarification_responses")
      .select(CLARIFICATION_RESPONSE_COLUMNS)
      .eq("project_id", projectId)
      .eq("owner_id", userId)
      .in("question_id", questionIds)
      .order("submitted_at", { ascending: true })
      .order("id", { ascending: true });

    const responseRows = this.unwrapListResult(
      { data: (data as ResponseRow[] | null) ?? null, error },
      "hydrate clarification responses",
      requestId,
    );
    for (const row of responseRows) {
      this.assertOwnership(row.owner_id, ctx);
    }

    return hydrateCompletedAnalysisEntities({
      requirementRows: [],
      evidenceRows: [],
      missingInfoRows: [],
      questionRows,
      responseRows,
    }).clarificationQuestions;
  }

  /**
   * Lists all clarification questions and nested stakeholder responses for an
   * owned project.
   */
  async listByProject(
    ctx: ServiceContext,
    projectId: string,
  ): Promise<ClarificationQuestion[]> {
    const project = await this.verifyOwnedProject(ctx, projectId);
    const { userId, supabase, requestId } = this.getAuthenticatedContext(ctx);

    const { data, error } = await supabase
      .from("clarification_questions")
      .select(CLARIFICATION_QUESTION_COLUMNS)
      .eq("project_id", project.id)
      .eq("owner_id", userId)
      .order("created_at", { ascending: true })
      .order("id", { ascending: true });

    const questionRows = this.unwrapListResult(
      { data: (data as QuestionRow[] | null) ?? null, error },
      "list clarification questions",
      requestId,
    );
    for (const row of questionRows) {
      this.assertOwnership(row.owner_id, ctx);
    }

    return this.hydrateQuestions(ctx, project.id, questionRows);
  }

  /**
   * Creates a new developer clarification question in `draft` state scoped to
   * an owned, non-archived project.
   */
  async createQuestion(
    ctx: ServiceContext,
    input: CreateClarificationQuestionInput,
  ): Promise<ClarificationQuestion> {
    const parsed = createClarificationQuestionInputSchema.parse(input);
    const project = await this.requireWritableProject(ctx, parsed.projectId);
    const { userId, supabase, requestId } = this.getAuthenticatedContext(ctx);

    if (parsed.missingInfoId) {
      const { data: missingData, error: missingError } = await supabase
        .from("missing_information")
        .select("id, owner_id, status")
        .eq("id", parsed.missingInfoId)
        .eq("project_id", project.id)
        .eq("owner_id", userId)
        .maybeSingle();

      const missingInfo = this.unwrapNullableResult(
        {
          data:
            (missingData as Pick<
              MissingInfoRow,
              "id" | "owner_id" | "status"
            > | null) ?? null,
          error: missingError,
        },
        "verify missing information parent",
        requestId,
      );
      if (!missingInfo) {
        throw new NotFoundAppError(
          "Referenced missing information decision was not found in this project.",
        );
      }
      this.assertOwnership(missingInfo.owner_id, ctx);

      if (
        missingInfo.status === "resolved" ||
        missingInfo.status === "dismissed"
      ) {
        throw new ConflictAppError(
          "Cannot create a clarification question for a resolved or dismissed missing decision.",
        );
      }
    }

    const associatedRequirementIds = dedupeUuidList([
      ...(parsed.associatedRequirementIds ?? []),
      ...(parsed.requirementId ? [parsed.requirementId] : []),
    ]);
    await this.verifyProjectRequirementIds(
      ctx,
      project.id,
      associatedRequirementIds,
    );

    const { data, error } = await supabase
      .from("clarification_questions")
      .insert({
        project_id: project.id,
        owner_id: userId,
        missing_info_id: parsed.missingInfoId ?? null,
        requirement_id: parsed.requirementId ?? null,
        associated_requirement_ids: associatedRequirementIds,
        question: parsed.question,
        context: parsed.context,
        recipient_role: parsed.recipientRole?.trim() || null,
        status: "draft",
      })
      .select(CLARIFICATION_QUESTION_COLUMNS)
      .single();

    const created = this.unwrapSingleResult(
      { data: (data as QuestionRow | null) ?? null, error },
      "create clarification question",
      requestId,
    );
    this.assertOwnership(created.owner_id, ctx);

    return hydrateCompletedAnalysisEntities({
      requirementRows: [],
      evidenceRows: [],
      missingInfoRows: [],
      questionRows: [created],
      responseRows: [],
    }).clarificationQuestions[0]!;
  }

  /**
   * Edits clarification question wording/metadata or marks a question as
   * externally `sent` before stakeholder responses await review.
   */
  async updateQuestion(
    ctx: ServiceContext,
    input: UpdateClarificationQuestionInput,
  ): Promise<ClarificationQuestion> {
    const parsed = updateClarificationQuestionInputSchema.parse(input);
    const existing = await this.requireQuestion(ctx, parsed.questionId);
    await this.requireWritableProject(ctx, existing.project_id);
    const { userId, supabase, requestId } = this.getAuthenticatedContext(ctx);

    if (existing.status === "accepted" || existing.status === "rejected") {
      throw new ConflictAppError(
        "Finalized clarification questions cannot be edited.",
      );
    }

    const { data: responseData, error: responseError } = await supabase
      .from("clarification_responses")
      .select("id, owner_id, review_status")
      .eq("question_id", existing.id)
      .eq("project_id", existing.project_id)
      .eq("owner_id", userId);

    const existingResponses = this.unwrapListResult(
      {
        data:
          (responseData as Array<
            Pick<ResponseRow, "id" | "owner_id" | "review_status">
          > | null) ?? null,
        error: responseError,
      },
      "check pending clarification responses",
      requestId,
    );
    for (const row of existingResponses) {
      this.assertOwnership(row.owner_id, ctx);
    }

    const hasPendingReview = existingResponses.some(
      (row) => row.review_status === "pending_review",
    );
    if (hasPendingReview || existing.status === "answered_pending_review") {
      throw new ConflictAppError(
        "Review pending stakeholder responses before editing or re-sending this clarification question.",
      );
    }

    const updateFields: Database["public"]["Tables"]["clarification_questions"]["Update"] =
      {};

    if (parsed.question !== undefined) {
      updateFields.question = parsed.question;
    }
    if (parsed.context !== undefined) {
      updateFields.context = parsed.context;
    }
    if (parsed.recipientRole !== undefined) {
      updateFields.recipient_role = parsed.recipientRole?.trim() || null;
    }
    if (parsed.status !== undefined) {
      updateFields.status = parsed.status;
    }
    if (parsed.associatedRequirementIds !== undefined) {
      const uniqueAssociations = dedupeUuidList(parsed.associatedRequirementIds);
      await this.verifyProjectRequirementIds(
        ctx,
        existing.project_id,
        uniqueAssociations,
      );
      updateFields.associated_requirement_ids = uniqueAssociations;
      if (
        existing.requirement_id &&
        !uniqueAssociations.includes(existing.requirement_id)
      ) {
        updateFields.requirement_id = uniqueAssociations[0] ?? null;
      }
    }

    const { data, error } = await supabase
      .from("clarification_questions")
      .update(updateFields)
      .eq("id", existing.id)
      .eq("project_id", existing.project_id)
      .eq("owner_id", userId)
      .select(CLARIFICATION_QUESTION_COLUMNS)
      .single();

    const updated = this.unwrapSingleResult(
      { data: (data as QuestionRow | null) ?? null, error },
      "update clarification question",
      requestId,
    );
    this.assertOwnership(updated.owner_id, ctx);

    const hydrated = await this.hydrateQuestions(
      ctx,
      existing.project_id,
      [updated],
    );
    return hydrated[0]!;
  }

  /**
   * Manually updates a missing information decision status (`open`,
   * `clarification_requested`, `resolved`, `dismissed`) and optional note.
   */
  async updateMissingInformation(
    ctx: ServiceContext,
    input: UpdateMissingInformationInput,
  ): Promise<MissingInformation> {
    const parsed = updateMissingInformationInputSchema.parse(input);
    const existing = await this.requireMissingInfo(ctx, parsed.missingInfoId);
    await this.requireWritableProject(ctx, existing.project_id);
    const { userId, supabase, requestId } = this.getAuthenticatedContext(ctx);

    const { data: questionsData, error: questionsError } = await supabase
      .from("clarification_questions")
      .select(CLARIFICATION_QUESTION_COLUMNS)
      .eq("missing_info_id", existing.id)
      .eq("project_id", existing.project_id)
      .eq("owner_id", userId)
      .order("created_at", { ascending: true })
      .order("id", { ascending: true });

    const linkedQuestions = this.unwrapListResult(
      { data: (questionsData as QuestionRow[] | null) ?? null, error: questionsError },
      "load linked clarification questions",
      requestId,
    );
    for (const q of linkedQuestions) {
      this.assertOwnership(q.owner_id, ctx);
    }

    if (
      (parsed.status === "dismissed" || parsed.status === "resolved") &&
      linkedQuestions.length > 0
    ) {
      const { data: pendingData, error: pendingError } = await supabase
        .from("clarification_responses")
        .select("id, owner_id")
        .eq("project_id", existing.project_id)
        .eq("owner_id", userId)
        .in(
          "question_id",
          linkedQuestions.map((q) => q.id),
        )
        .eq("review_status", "pending_review");

      const pendingRows = this.unwrapListResult(
        {
          data:
            (pendingData as Array<{ id: string; owner_id: string }> | null) ??
            null,
          error: pendingError,
        },
        "check pending clarification responses for missing decision",
        requestId,
      );
      for (const row of pendingRows) {
        this.assertOwnership(row.owner_id, ctx);
      }

      if (pendingRows.length > 0) {
        throw new ConflictAppError(
          "Review pending clarification responses before resolving or dismissing this missing decision.",
        );
      }
    }

    const nextStatus = parsed.status ?? existing.status;
    const nextResolutionNote =
      parsed.resolutionNote !== undefined
        ? parsed.resolutionNote?.trim() || null
        : existing.resolution_note;
    const nextResolvedAt =
      nextStatus === "resolved" || nextStatus === "dismissed"
        ? existing.resolved_at ?? new Date().toISOString()
        : null;

    const [{ data, error }, { data: linkData, error: linkError }] =
      await Promise.all([
        supabase
          .from("missing_information")
          .update({
            status: nextStatus,
            resolution_note: nextResolutionNote,
            resolved_at: nextResolvedAt,
          })
          .eq("id", existing.id)
          .eq("project_id", existing.project_id)
          .eq("owner_id", userId)
          .select(MISSING_INFO_COLUMNS)
          .single(),
        supabase
          .from("missing_information_requirements")
          .select("missing_info_id, requirement_id, project_id, owner_id, created_at")
          .eq("missing_info_id", existing.id)
          .eq("project_id", existing.project_id)
          .eq("owner_id", userId),
      ]);

    const updated = this.unwrapSingleResult(
      { data: (data as MissingInfoRow | null) ?? null, error },
      "update missing information",
      requestId,
    );
    this.assertOwnership(updated.owner_id, ctx);

    const linkRows = this.unwrapListResult(
      { data: (linkData as MissingInfoLinkRow[] | null) ?? null, error: linkError },
      "load missing information requirement links",
      requestId,
    );
    for (const link of linkRows) {
      this.assertOwnership(link.owner_id, ctx);
    }

    const enrichedRow: MissingInfoRow = {
      ...updated,
      related_requirement_ids: dedupeUuidList([
        ...(updated.related_requirement_ids ?? []),
        ...linkRows.map((link) => link.requirement_id),
      ]),
    };

    return hydrateCompletedAnalysisEntities({
      requirementRows: [],
      evidenceRows: [],
      missingInfoRows: [enrichedRow],
      questionRows: linkedQuestions,
      responseRows: [],
    }).missingInformation[0]!;
  }

  /**
   * Manually records a stakeholder response strictly in `pending_review` state
   * and marks the parent question `answered_pending_review`.
   */
  async submitResponse(
    ctx: ServiceContext,
    input: SubmitClarificationResponseInput,
  ): Promise<ClarificationResponse> {
    const parsed = submitClarificationResponseInputSchema.parse(input);
    const question = await this.requireQuestion(ctx, parsed.questionId);
    await this.requireWritableProject(ctx, question.project_id);
    const { userId, supabase, requestId } = this.getAuthenticatedContext(ctx);

    if (question.status === "accepted" || question.status === "rejected") {
      throw new ConflictAppError(
        "Cannot record a stakeholder response for a finalized clarification question.",
      );
    }

    const { data, error } = await supabase
      .from("clarification_responses")
      .insert({
        question_id: question.id,
        project_id: question.project_id,
        owner_id: userId,
        responder_name: parsed.responderName?.trim() || null,
        response_text: parsed.responseText,
        review_status: "pending_review",
        reviewed_by: null,
        reviewed_at: null,
        review_notes: null,
        evidence_target_requirement_ids: [],
      })
      .select(CLARIFICATION_RESPONSE_COLUMNS)
      .single();

    const inserted = this.unwrapSingleResult(
      { data: (data as ResponseRow | null) ?? null, error },
      "submit clarification response",
      requestId,
    );
    this.assertOwnership(inserted.owner_id, ctx);

    if (question.status !== "answered_pending_review") {
      const { data: qData, error: qError } = await supabase
        .from("clarification_questions")
        .update({ status: "answered_pending_review" })
        .eq("id", question.id)
        .eq("project_id", question.project_id)
        .eq("owner_id", userId)
        .select("id")
        .single();

      this.unwrapSingleResult(
        { data: (qData as { id: string } | null) ?? null, error: qError },
        "advance question status to answered_pending_review",
        requestId,
      );
    }

    return mapClarificationResponseRow(inserted);
  }

  /**
   * Executes atomic developer review (`approved`, `rejected`, or
   * `needs_followup`) via `review_clarification_response_atomic`.
   */
  async reviewResponse(
    ctx: ServiceContext,
    input: ReviewClarificationResponseInput,
  ): Promise<ReviewClarificationResponseResult> {
    const parsed = reviewClarificationResponseInputSchema.parse(input);
    const existingResponse = await this.requireResponse(ctx, parsed.responseId);
    await this.requireWritableProject(ctx, existingResponse.project_id);
    const { userId, supabase, requestId } = this.getAuthenticatedContext(ctx);

    const evidenceTargetRequirementIds = dedupeUuidList(
      parsed.evidenceTargetRequirementIds ?? [],
    );
    const normalizedNotes = parsed.reviewNotes?.trim()
      ? parsed.reviewNotes.trim()
      : null;

    const { data: rpcData, error: rpcError } = await supabase.rpc(
      "review_clarification_response_atomic",
      {
        p_response_id: parsed.responseId,
        p_review_status: parsed.reviewStatus,
        p_review_notes: normalizedNotes,
        p_evidence_target_requirement_ids: evidenceTargetRequirementIds,
      },
    );

    if (rpcError) {
      this.handleDatabaseError(
        rpcError,
        "review clarification response",
        requestId,
      );
    }

    const parsedRpc = parseReviewRpcResult(rpcData);

    const { data: updatedData, error: fetchError } = await supabase
      .from("clarification_responses")
      .select(CLARIFICATION_RESPONSE_COLUMNS)
      .eq("id", parsedRpc.responseId)
      .eq("owner_id", userId)
      .single();

    const updated = this.unwrapSingleResult(
      { data: (updatedData as ResponseRow | null) ?? null, error: fetchError },
      "reload reviewed clarification response",
      requestId,
    );
    this.assertOwnership(updated.owner_id, ctx);

    return {
      response: mapClarificationResponseRow(updated),
      replayed: parsedRpc.replayed,
      attachedEvidenceIds: parsedRpc.attachedEvidenceIds,
    };
  }
}

export const clarificationService: ClarificationService =
  new SupabaseClarificationService();
