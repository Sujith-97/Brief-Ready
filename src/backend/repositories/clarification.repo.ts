import "server-only";

import {
  ConflictError,
  NotFoundError,
  UnprocessableEntityError,
} from "@/backend/errors";
import type {
  ClarificationQuestion,
  ClarificationResponse,
  ClarificationReviewStatus,
  ClarificationStatus,
  Database,
} from "@/types";
import { resolveServerDbClient } from "./db-client";
import { mapPostgresError } from "./db-errors";
import { assertProjectOwned } from "./guards";
import {
  buildPaginatedResult,
  normalizePagination,
  requireExactCount,
} from "./pagination";
import type {
  PaginatedResult,
  PaginationInput,
  RepositoryContext,
  ServerDatabaseClient,
} from "./types";

type QuestionRow = Database["public"]["Tables"]["clarification_questions"]["Row"];
type QuestionInsert =
  Database["public"]["Tables"]["clarification_questions"]["Insert"];
type ResponseRow = Database["public"]["Tables"]["clarification_responses"]["Row"];

const QUESTION_COLUMNS =
  "id, project_id, owner_id, missing_info_id, requirement_id, question, context, recipient_role, status, created_at, updated_at";

const RESPONSE_COLUMNS =
  "id, question_id, project_id, owner_id, responder_name, response_text, submitted_at, review_status, reviewed_by, reviewed_at, review_notes";

export interface ClarificationListFilters {
  status?: ClarificationStatus;
  missingInfoId?: string;
  requirementId?: string;
}

export interface CreateClarificationQuestionRecordInput {
  missingInfoId?: string | null;
  requirementId?: string | null;
  question: string;
  context?: string;
  recipientRole?: string | null;
  status?: ClarificationStatus;
}

export interface SubmitClarificationResponseRecordInput {
  questionId: string;
  responderName?: string | null;
  responseText: string;
}

export interface ReviewClarificationResponseRecordInput {
  responseId: string;
  reviewStatus: Exclude<ClarificationReviewStatus, "pending_review">;
  reviewNotes?: string | null;
}

export interface ReviewedClarificationResult {
  response: ClarificationResponse;
  questionId: string;
  projectId: string;
}

export interface ClarificationQuestionContext {
  id: string;
  projectId: string;
  missingInfoId: string | null;
  requirementId: string | null;
  question: string;
  status: ClarificationStatus;
}

export interface ClarificationRepository {
  listByProject(
    ctx: RepositoryContext,
    projectId: string,
    filters?: ClarificationListFilters,
    pagination?: PaginationInput,
  ): Promise<PaginatedResult<ClarificationQuestion>>;

  listAllByProject(
    ctx: RepositoryContext,
    projectId: string,
  ): Promise<ClarificationQuestion[]>;

  getQuestionById(
    ctx: RepositoryContext,
    questionId: string,
  ): Promise<ClarificationQuestion | null>;

  getQuestionContext(
    ctx: RepositoryContext,
    questionId: string,
  ): Promise<ClarificationQuestionContext | null>;

  createQuestions(
    ctx: RepositoryContext,
    projectId: string,
    items: CreateClarificationQuestionRecordInput[],
  ): Promise<ClarificationQuestion[]>;

  updateQuestionStatus(
    ctx: RepositoryContext,
    questionId: string,
    status: ClarificationStatus,
  ): Promise<ClarificationQuestion>;

  submitResponse(
    ctx: RepositoryContext,
    input: SubmitClarificationResponseRecordInput,
  ): Promise<ClarificationResponse>;

  reviewResponse(
    ctx: RepositoryContext,
    input: ReviewClarificationResponseRecordInput,
  ): Promise<ReviewedClarificationResult>;

  countPendingReviewByProject(
    ctx: RepositoryContext,
    projectId: string,
  ): Promise<number>;
}

function mapResponseRow(row: ResponseRow): ClarificationResponse {
  return {
    id: row.id,
    questionId: row.question_id,
    responderName: row.responder_name,
    responseText: row.response_text,
    submittedAt: row.submitted_at,
    reviewStatus: row.review_status,
    reviewedBy: row.reviewed_by,
    reviewedAt: row.reviewed_at,
    reviewNotes: row.review_notes,
  };
}

function mapQuestionRow(
  row: QuestionRow,
  responses: ClarificationResponse[],
): ClarificationQuestion {
  return {
    id: row.id,
    projectId: row.project_id,
    missingInfoId: row.missing_info_id,
    requirementId: row.requirement_id,
    question: row.question,
    context: row.context,
    recipientRole: row.recipient_role,
    status: row.status,
    responses,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

async function fetchResponsesByQuestionIds(
  client: ServerDatabaseClient,
  userId: string,
  projectId: string,
  questionIds: string[],
): Promise<Map<string, ClarificationResponse[]>> {
  const grouped = new Map<string, ClarificationResponse[]>();
  if (questionIds.length === 0) {
    return grouped;
  }

  const { data, error } = await client
    .from("clarification_responses")
    .select(RESPONSE_COLUMNS)
    .eq("project_id", projectId)
    .eq("owner_id", userId)
    .in("question_id", questionIds)
    .order("submitted_at", { ascending: true })
    .order("id", { ascending: true });

  if (error) {
    throw mapPostgresError(error, {
      operation: "select_many",
      resource: "clarification_response",
    });
  }

  for (const row of data ?? []) {
    const list = grouped.get(row.question_id) ?? [];
    list.push(mapResponseRow(row));
    grouped.set(row.question_id, list);
  }

  return grouped;
}

async function assertLinkedEntitiesBelongToProject(
  client: ServerDatabaseClient,
  userId: string,
  projectId: string,
  items: CreateClarificationQuestionRecordInput[],
): Promise<void> {
  const missingIds = Array.from(
    new Set(
      items
        .map((item) => item.missingInfoId)
        .filter((id): id is string => Boolean(id)),
    ),
  );
  const requirementIds = Array.from(
    new Set(
      items
        .map((item) => item.requirementId)
        .filter((id): id is string => Boolean(id)),
    ),
  );

  if (missingIds.length > 0) {
    const { data, error } = await client
      .from("missing_information")
      .select("id")
      .eq("project_id", projectId)
      .eq("owner_id", userId)
      .in("id", missingIds);

    if (error) {
      throw mapPostgresError(error, {
        operation: "select_many",
        resource: "missing_information",
      });
    }

    const found = new Set((data ?? []).map((r) => r.id));
    if (found.size !== missingIds.length) {
      throw new UnprocessableEntityError(
        "Referenced missing-information item does not belong to this project.",
      );
    }
  }

  if (requirementIds.length > 0) {
    const { data, error } = await client
      .from("requirements")
      .select("id")
      .eq("project_id", projectId)
      .eq("owner_id", userId)
      .in("id", requirementIds);

    if (error) {
      throw mapPostgresError(error, {
        operation: "select_many",
        resource: "requirement",
      });
    }

    const found = new Set((data ?? []).map((r) => r.id));
    if (found.size !== requirementIds.length) {
      throw new UnprocessableEntityError(
        "Referenced requirement does not belong to this project.",
      );
    }
  }
}

export class SupabaseClarificationRepository implements ClarificationRepository {
  async listByProject(
    ctx: RepositoryContext,
    projectId: string,
    filters?: ClarificationListFilters,
    pagination?: PaginationInput,
  ): Promise<PaginatedResult<ClarificationQuestion>> {
    const client = await resolveServerDbClient(ctx.client);
    const { page, limit, from, to } = normalizePagination(pagination);

    let query = client
      .from("clarification_questions")
      .select(QUESTION_COLUMNS, { count: "exact" })
      .eq("project_id", projectId)
      .eq("owner_id", ctx.userId);

    if (filters?.status) {
      query = query.eq("status", filters.status);
    }
    if (filters?.missingInfoId) {
      query = query.eq("missing_info_id", filters.missingInfoId);
    }
    if (filters?.requirementId) {
      query = query.eq("requirement_id", filters.requirementId);
    }

    const { data, count, error } = await query
      .order("created_at", { ascending: false })
      .order("id", { ascending: false })
      .range(from, to);

    if (error) {
      throw mapPostgresError(error, {
        operation: "select_many",
        resource: "clarification_question",
      });
    }

    const rows = data ?? [];
    const responsesByQuestion = await fetchResponsesByQuestionIds(
      client,
      ctx.userId,
      projectId,
      rows.map((r) => r.id),
    );

    const items = rows.map((row) =>
      mapQuestionRow(row, responsesByQuestion.get(row.id) ?? []),
    );

    return buildPaginatedResult(
      items,
      page,
      limit,
      requireExactCount(count, "clarification_question"),
    );
  }

  async listAllByProject(
    ctx: RepositoryContext,
    projectId: string,
  ): Promise<ClarificationQuestion[]> {
    const client = await resolveServerDbClient(ctx.client);

    const { data, error } = await client
      .from("clarification_questions")
      .select(QUESTION_COLUMNS)
      .eq("project_id", projectId)
      .eq("owner_id", ctx.userId)
      .order("created_at", { ascending: false })
      .order("id", { ascending: false });

    if (error) {
      throw mapPostgresError(error, {
        operation: "select_many",
        resource: "clarification_question",
      });
    }

    const rows = data ?? [];
    const responsesByQuestion = await fetchResponsesByQuestionIds(
      client,
      ctx.userId,
      projectId,
      rows.map((r) => r.id),
    );

    return rows.map((row) =>
      mapQuestionRow(row, responsesByQuestion.get(row.id) ?? []),
    );
  }

  async getQuestionById(
    ctx: RepositoryContext,
    questionId: string,
  ): Promise<ClarificationQuestion | null> {
    const client = await resolveServerDbClient(ctx.client);

    const { data, error } = await client
      .from("clarification_questions")
      .select(QUESTION_COLUMNS)
      .eq("id", questionId)
      .eq("owner_id", ctx.userId)
      .maybeSingle();

    if (error) {
      throw mapPostgresError(error, {
        operation: "select_single",
        resource: "clarification_question",
        notFoundMessage: "Clarification question not found.",
      });
    }

    if (!data) {
      return null;
    }

    const responsesByQuestion = await fetchResponsesByQuestionIds(
      client,
      ctx.userId,
      data.project_id,
      [data.id],
    );

    return mapQuestionRow(data, responsesByQuestion.get(data.id) ?? []);
  }

  async getQuestionContext(
    ctx: RepositoryContext,
    questionId: string,
  ): Promise<ClarificationQuestionContext | null> {
    const client = await resolveServerDbClient(ctx.client);

    const { data, error } = await client
      .from("clarification_questions")
      .select("id, project_id, missing_info_id, requirement_id, question, status")
      .eq("id", questionId)
      .eq("owner_id", ctx.userId)
      .maybeSingle();

    if (error) {
      throw mapPostgresError(error, {
        operation: "select_single",
        resource: "clarification_question",
        notFoundMessage: "Clarification question not found.",
      });
    }

    if (!data) {
      return null;
    }

    return {
      id: data.id,
      projectId: data.project_id,
      missingInfoId: data.missing_info_id,
      requirementId: data.requirement_id,
      question: data.question,
      status: data.status,
    };
  }

  async createQuestions(
    ctx: RepositoryContext,
    projectId: string,
    items: CreateClarificationQuestionRecordInput[],
  ): Promise<ClarificationQuestion[]> {
    const client = await resolveServerDbClient(ctx.client);
    await assertProjectOwned(client, ctx.userId, projectId);

    if (items.length === 0) {
      return [];
    }

    await assertLinkedEntitiesBelongToProject(client, ctx.userId, projectId, items);

    const rowsToInsert: QuestionInsert[] = items.map((item) => ({
      project_id: projectId,
      owner_id: ctx.userId,
      missing_info_id: item.missingInfoId ?? null,
      requirement_id: item.requirementId ?? null,
      question: item.question,
      context: item.context ?? "",
      recipient_role: item.recipientRole ?? null,
      status: item.status ?? "draft",
    }));

    const { data, error } = await client
      .from("clarification_questions")
      .insert(rowsToInsert)
      .select(QUESTION_COLUMNS);

    if (error) {
      throw mapPostgresError(error, {
        operation: "insert",
        resource: "clarification_question",
        missingReferenceAsNotFound: true,
        notFoundMessage: "Project not found.",
      });
    }

    return (data ?? []).map((row) => mapQuestionRow(row, []));
  }

  async updateQuestionStatus(
    ctx: RepositoryContext,
    questionId: string,
    status: ClarificationStatus,
  ): Promise<ClarificationQuestion> {
    const client = await resolveServerDbClient(ctx.client);

    const { data, error } = await client
      .from("clarification_questions")
      .update({ status })
      .eq("id", questionId)
      .eq("owner_id", ctx.userId)
      .select(QUESTION_COLUMNS)
      .maybeSingle();

    if (error) {
      throw mapPostgresError(error, {
        operation: "update",
        resource: "clarification_question",
        notFoundMessage: "Clarification question not found.",
      });
    }

    if (!data) {
      throw new NotFoundError("Clarification question not found.");
    }

    const responsesByQuestion = await fetchResponsesByQuestionIds(
      client,
      ctx.userId,
      data.project_id,
      [data.id],
    );

    return mapQuestionRow(data, responsesByQuestion.get(data.id) ?? []);
  }

  async submitResponse(
    ctx: RepositoryContext,
    input: SubmitClarificationResponseRecordInput,
  ): Promise<ClarificationResponse> {
    const client = await resolveServerDbClient(ctx.client);

    const { data: questionRow, error: qError } = await client
      .from("clarification_questions")
      .select("id, project_id, status")
      .eq("id", input.questionId)
      .eq("owner_id", ctx.userId)
      .maybeSingle();

    if (qError) {
      throw mapPostgresError(qError, {
        operation: "select_single",
        resource: "clarification_question",
        notFoundMessage: "Clarification question not found.",
      });
    }

    if (!questionRow) {
      throw new NotFoundError("Clarification question not found.");
    }

    if (questionRow.status === "accepted" || questionRow.status === "rejected") {
      throw new UnprocessableEntityError(
        `Clarification question is already ${questionRow.status} and cannot accept additional responses.`,
      );
    }

    const { data: pendingDuplicates, error: dupError } = await client
      .from("clarification_responses")
      .select("id, response_text")
      .eq("question_id", questionRow.id)
      .eq("owner_id", ctx.userId)
      .eq("review_status", "pending_review");

    if (dupError) {
      throw mapPostgresError(dupError, {
        operation: "select_many",
        resource: "clarification_response",
      });
    }

    const normalizedIncoming = input.responseText.trim();
    if (
      (pendingDuplicates ?? []).some(
        (existing) => existing.response_text.trim() === normalizedIncoming,
      )
    ) {
      throw new ConflictError(
        "An identical clarification response is already pending developer review.",
      );
    }

    const { data, error } = await client
      .from("clarification_responses")
      .insert({
        question_id: questionRow.id,
        project_id: questionRow.project_id,
        owner_id: ctx.userId,
        responder_name: input.responderName ?? null,
        response_text: input.responseText,
        review_status: "pending_review",
      })
      .select(RESPONSE_COLUMNS)
      .single();

    if (error) {
      throw mapPostgresError(error, {
        operation: "insert",
        resource: "clarification_response",
      });
    }

    const { error: statusError } = await client
      .from("clarification_questions")
      .update({ status: "answered_pending_review" })
      .eq("id", questionRow.id)
      .eq("owner_id", ctx.userId);

    if (statusError) {
      throw mapPostgresError(statusError, {
        operation: "update",
        resource: "clarification_question",
      });
    }

    return mapResponseRow(data);
  }

  async reviewResponse(
    ctx: RepositoryContext,
    input: ReviewClarificationResponseRecordInput,
  ): Promise<ReviewedClarificationResult> {
    const client = await resolveServerDbClient(ctx.client);

    const { data: existingRow, error: existingError } = await client
      .from("clarification_responses")
      .select("id, review_status")
      .eq("id", input.responseId)
      .eq("owner_id", ctx.userId)
      .maybeSingle();

    if (existingError) {
      throw mapPostgresError(existingError, {
        operation: "select_single",
        resource: "clarification_response",
        notFoundMessage: "Clarification response not found.",
      });
    }

    if (!existingRow) {
      throw new NotFoundError("Clarification response not found.");
    }

    if (
      existingRow.review_status !== "pending_review" &&
      existingRow.review_status !== "needs_followup"
    ) {
      throw new UnprocessableEntityError(
        `Clarification response has already been ${existingRow.review_status} and cannot be re-reviewed.`,
      );
    }

    const { data, error } = await client
      .from("clarification_responses")
      .update({
        review_status: input.reviewStatus,
        reviewed_by: ctx.userId,
        reviewed_at: new Date().toISOString(),
        review_notes: input.reviewNotes ?? null,
      })
      .eq("id", input.responseId)
      .eq("owner_id", ctx.userId)
      .select(RESPONSE_COLUMNS)
      .maybeSingle();

    if (error) {
      throw mapPostgresError(error, {
        operation: "update",
        resource: "clarification_response",
        notFoundMessage: "Clarification response not found.",
      });
    }

    if (!data) {
      throw new NotFoundError("Clarification response not found.");
    }

    return {
      response: mapResponseRow(data),
      questionId: data.question_id,
      projectId: data.project_id,
    };
  }

  async countPendingReviewByProject(
    ctx: RepositoryContext,
    projectId: string,
  ): Promise<number> {
    const client = await resolveServerDbClient(ctx.client);

    const { count, error } = await client
      .from("clarification_responses")
      .select("id", { count: "exact", head: true })
      .eq("project_id", projectId)
      .eq("owner_id", ctx.userId)
      .in("review_status", ["pending_review", "needs_followup"]);

    if (error) {
      throw mapPostgresError(error, {
        operation: "select_many",
        resource: "clarification_response",
      });
    }

    return requireExactCount(count, "clarification_response");
  }
}

export const clarificationRepository: ClarificationRepository =
  new SupabaseClarificationRepository();
