# BriefReady Backend API Reference

All API endpoints live under `src/app/api/` and return uniform JSON envelopes built by `src/lib/api/response.ts`.

---

## Global Conventions

### Envelopes & Request IDs
- **Success (`2xx`):** `{ "ok": true, "data": { ... }, "meta": { "requestId": "<uuid>", "timestamp": "<iso8601>" } }`
- **Error (`4xx` / `5xx`):** `{ "ok": false, "error": { "code": "<ApiErrorCode>", "message": "<string>", "details": { ... } }, "meta": { "requestId": "<uuid>", "timestamp": "<iso8601>" } }`
- `x-request-id`: Valid UUID headers are echoed in both `meta.requestId` and the `x-request-id` HTTP response header; missing/invalid values are replaced with a newly generated UUID consistently across success and error responses (including `401`/`503` auth responses).
- **Request Body Limit:** JSON payloads exceeding `262,144` bytes (256 KB) are rejected with HTTP `413` (`VALIDATION_ERROR`). Malformed JSON returns `400` (`VALIDATION_ERROR`).

### Authentication & Ownership
- Every domain endpoint calls `requireAuthenticatedUser()`, authenticating via Supabase SSR session cookies and enforcing `owner_id = auth.uid()` in PostgreSQL RLS + application queries.
- Unauthenticated requests fail with `401 UNAUTHORIZED`.
- Cross-user or non-existent project/entity references return `404 NOT_FOUND` or `403 FORBIDDEN`.

### Pagination Defaults
- `page`: integer `>= 1` and `<= 10000` (default `1`).
- `limit`: integer `>= 1` and `<= 100` (default `20`).
- `pagination` object: `{ page, limit, total, totalPages, hasMore }`.

### Standard Error Codes
- `VALIDATION_ERROR` (`400` / `413`): Invalid JSON, payload size limit exceeded, invalid UUID/date/query param, or Zod validation failure (`error.details.issues`).
- `UNAUTHORIZED` (`401`): Missing or expired Supabase Auth session.
- `FORBIDDEN` (`403`): Authenticated caller rejected by RLS or privilege check.
- `NOT_FOUND` (`404`): Record missing or not owned by caller.
- `CONFLICT` (`409`): Unique conflict, duplicate pending clarification submission, or version conflict.
- `UNPROCESSABLE_ENTITY` (`422`): Domain invariant violation (e.g., task/brief from unapproved requirement, invalid missing-info transition, finalizing with open blockers).
- `CONFIGURATION_ERROR` (`503`): Server env configuration missing (message sanitized).
- `INTERNAL_ERROR` / upstream AI failure (`500`, `502`, `504`).

---

## Endpoint Inventory

### 1. Health Diagnostics

#### `GET /api/health`
- **Auth:** Public (minimal health in production; detailed diagnostics in `development` or when authenticated user has `app_metadata.role === "admin"`).
- **Query / Body:** None.
- **Success (`200`):** Minimal public health status, or detailed DB/env report probing all `10` expected schema tables (`projects`, `requirements`, `requirement_evidence`, `missing_information`, `analysis_runs`, `clarification_questions`, `clarification_responses`, `requirement_briefs`, `checklist_tasks`, `readiness_assessments`) when authorized.
- **Errors:** `500 INTERNAL_ERROR`.

---

### 2. Projects

#### `GET /api/projects`
- **Auth:** Required (`401` if absent).
- **Query:** `projectId` (optional UUID), `status` (optional: `draft` | `analyzing` | `awaiting_clarification` | `in_review` | `ready` | `archived`), `page`, `limit`.
- **Ownership:** Strictly returns rows where `owner_id = auth.uid()`.
- **Success (`200`):** `{ projects: Project[], pagination }`
- **Errors:** `400`, `401`, `500`.

#### `POST /api/projects`
- **Auth:** Required.
- **Body (`createProjectInputSchema`):**
  - `name` (required string, trimmed `1..140`)
  - `clientName` (optional nullable string, max `140`)
  - `summary` (optional string, max `2000`, default `""`)
  - `rawInputText` (optional string, max `50000`, default `""`)
- **Success (`201`):** `{ project: Project }`
- **Errors:** `400`, `401`, `413`, `500`.

#### `GET /api/projects/[projectId]`
- **Auth:** Required. Path `projectId` must be a valid UUID.
- **Ownership:** Owner-scoped; non-owned or absent project returns `404`.
- **Success (`200`):** `{ project: Project }`
- **Errors:** `400`, `401`, `404`.

#### `PATCH /api/projects/[projectId]`
- **Auth:** Required.
- **Body (`updateProjectInputSchema`):** Partial `{ name, clientName, summary, rawInputText, status }`.
- **Success (`200`):** `{ project: Project }`
- **Errors:** `400`, `401`, `404`, `413`.

#### `DELETE /api/projects/[projectId]`
- **Auth:** Required.
- **Success (`200`):** `{ deleted: true, projectId }`
- **Errors:** `400`, `401`, `404`.

---

### 3. AI Analysis & Source Run History

#### `GET /api/analysis`
- **Auth:** Required. Read-only (no mutations).
- **Query:** `projectId` (required UUID), `page`, `limit`.
- **Ownership:** Verifies caller owns `projectId`; returns `analysis_runs` ordered newest first with hydrated `verificationReviews` audit history.
- **Success (`200`):** `{ analysisRuns: AnalysisRunRecord[], pagination }`
- **Errors:** `400`, `401`, `404`.

#### `POST /api/analysis`
- **Auth:** Required.
- **Body (`runAnalysisRequestSchema`):**
  - `projectId` (required UUID)
  - `sourceText` (required string, trimmed `20..50000` — plain text only)
  - `sourceLabel` (optional string `1..140`, default `"Client Input"`)
  - `sourceType` (optional `"transcript" | "document" | "email" | "note" | "clarification"`, default `"document"`)
- **Behavior:**
  - Verifies project ownership; populates `projects.raw_input_text` only if empty (preserves prior source text).
  - Executes Gemini Pass 1 extraction + deterministic excerpt grounding + Pass 2 verification.
  - Computes weighted importance scores (`(scope × 0.40) + (timeCost × 0.25) + (dependency × 0.25) + (urgency × 0.10)`) and `importancePercentage` in TypeScript.
  - Atomically persists requirements (`REQ-00N` locked in PostgreSQL, always `approvalStatus: "pending"`), evidence, missing decisions, clarification questions, and project status via `persist_project_analysis` RPC.
  - Records a separate `analysis_runs` row storing `sourceType`, `sourceLabel`, `sourceText`, `verificationReport`, `groundingReport`, and `createdRequirementIds`.
- **Success (`200`):** `{ analysisRunId: string | null, analysis, verification, grounding, persisted: { requirements, missingInformation, clarificationQuestions }, triggeredBy }`
- **Errors:** `400`, `401`, `404`, `409`, `413`, `502`, `503`, `504`.

#### `PATCH /api/analysis`
- **Auth:** Required.
- **Actions (discriminated union on `action`):**
  1. **`"accept_missed_requirement"` (`acceptMissedRequirementInputSchema`):** `{ action: "accept_missed_requirement", analysisRunId, findingIndex, importanceFactors?, reason? }` -> independently verifies ownership, stored Pass 2 finding schema, exact case/whitespace/quote-sensitive substring match (`>= 8` trimmed chars) against `analysis_runs.source_text`, and duplicate promotion guards (`409`); promotes via `promote_verification_missed_requirement` RPC as `approvalStatus: "pending"` with exact trimmed evidence and audit review (`201`, `{ requirement, review }`).
  2. **`"dismiss_verification_finding"` (`dismissVerificationFindingInputSchema`):** `{ action: "dismiss_verification_finding", analysisRunId, findingKind, findingIndex, reason }` (`findingKind`: `"missed_requirement" | "contradiction" | "unsupported_assumption" | "incorrect_interpretation" | "missing_evidence" | "importance_classification_flag"`, `reason` `3..2000` chars) -> validates ownership, finding array/object existence (`404`/`422`), and duplicate review (`409`); inserts immutable dismissal audit record (`200`, `{ review }`).
- **Errors:** `400`, `401`, `403`, `404`, `409`, `413`, `422`.

---

### 4. Requirements, Evidence & Missing Information

#### `GET /api/requirements`
- **Auth:** Required. Read-only.
- **Query:** `projectId` (required UUID), `approvalStatus` (`pending | approved | rejected | needs_revision`), `classification` (`confirmed | unclear`), `page`, `limit`.
- **Success (`200`):** `{ requirements: Requirement[], missingInformation: MissingInformation[], pagination: { requirements, missingInformation } }`
  - Each requirement includes `importance: { factors, weightedScore, importancePercentage, priorityBand, rationale }`.
- **Errors:** `400`, `401`, `404`.

#### `PATCH /api/requirements`
- **Auth:** Required. Enforces database RPC mutation boundary (`SECURITY INVOKER`, no direct table `INSERT`/`UPDATE`).
- **Actions (union on `action`):**
  1. **Default / `"update_approval"`:** `{ requirementId, approvalStatus, reviewerNotes? }` -> calls `review_requirement_approval` RPC, setting server-side `approvedBy`/`approvedAt` cleanly.
  2. **`"update_details"`:** `{ action: "update_details", requirementId, title?, description?, category?, classification?, importanceFactors?, importanceRationale? }` -> recomputes `weightedImportanceScore` and calls `update_requirement_details` RPC. Material edits reset `approvalStatus` to `"pending"`.
  3. **`"add_evidence"`:** `{ action: "add_evidence", projectId, requirementId, evidence: [...] }` -> calls `add_requirement_evidence` RPC.
  4. **`"update_missing_info_status"`:** `{ action: "update_missing_info_status", missingInfoId, status: "open" | "resolved" | "dismissed", resolutionNote? }` -> enforces valid lifecycle transitions and requires non-empty `resolutionNote` when manually marking `"resolved"`. Does not auto-approve requirements.
- **Success (`200`):** `{ requirement }` (for approval/details), `{ evidence }` (for add_evidence), or `{ missingInformation }` (for missing-info update).
- **Errors:** `400`, `401`, `404`, `413`, `422`.

---

### 5. Clarifications

#### `GET /api/clarifications`
- **Auth:** Required. Read-only.
- **Query:** `projectId` (required UUID), `status` (`draft | sent | answered_pending_review | accepted | rejected`), `missingInfoId`, `requirementId`, `page`, `limit`.
- **Success (`200`):** `{ clarifications: ClarificationQuestion[], pagination }`
- **Errors:** `400`, `401`, `404`.

#### `POST /api/clarifications`
- **Auth:** Required.
- **Actions (discriminated union on `action`):**
  1. **`"create_question"`:** `{ action: "create_question", projectId, question, missingInfoId?, requirementId?, context?, recipientRole? }` -> creates question (`201`, `{ question }`) and moves open linked `missing_information` to `"clarification_requested"`.
  2. **`"submit_response"`:** `{ action: "submit_response", questionId, responseText, responderName? }` -> records stakeholder response (`reviewStatus: "pending_review"`, `201`, `{ response }`). Rejects submissions to `"accepted"`/`"rejected"` questions (`422`) and duplicate active pending responses (`409`).
- **Errors:** `400`, `401`, `404`, `409`, `413`, `422`.

#### `PATCH /api/clarifications`
- **Auth:** Required.
- **Body (`reviewClarificationResponseInputSchema`):** `{ responseId, reviewStatus: "approved" | "rejected" | "needs_followup", reviewNotes? }`.
- **Behavior:** Only reviews `"pending_review"` / `"needs_followup"` responses (`422` if already `"approved"` or `"rejected"`). On `"approved"`, updates question to `"accepted"`, resolves linked `missing_information` (recording `resolutionNote`), and attaches `clarification` evidence to linked requirement without altering requirement content or `approvalStatus`.
- **Success (`200`):** `{ response: ClarificationResponse }`
- **Errors:** `400`, `401`, `404`, `413`, `422`.

---

### 6. Project Briefs & Versioning

#### `GET /api/brief`
- **Auth:** Required. Read-only.
- **Query:** `projectId` (required UUID), `version` (optional integer `>= 1`), `briefId` (optional UUID), `page`, `limit`.
- **Behavior:** Returns `brief` matching `briefId`, `version`, or latest brief (`null` if project has no briefs yet), along with paginated `versions` and `pagination`. Requests for non-existent `version`/`briefId` or cross-project `briefId` return `404`.
- **Success (`200`):** `{ brief: RequirementBrief | null, versions: RequirementBrief[], pagination }`
- **Errors:** `400`, `401`, `404`.

#### `POST /api/brief`
- **Auth:** Required.
- **Body (`generateBriefInputSchema`):** `{ projectId, title?, includeUnresolvedBlockers? }` (`includeUnresolvedBlockers` defaults to `true`).
- **Behavior:** Requires `>= 1` developer-approved requirement (`422` otherwise). Includes `importancePercentage` in brief sections. Allocates `version` safely under project lock via `create_requirement_brief_version` RPC + `(project_id, version)` unique constraint.
- **Success (`201`):** `{ brief: RequirementBrief }`
- **Errors:** `400`, `401`, `404`, `409`, `413`, `422`.

#### `PATCH /api/brief`
- **Auth:** Required.
- **Actions:**
  1. **`"update_brief"`:** `{ action: "update_brief", briefId, title?, summary?, status? }` (at least one field required). Finalization (`status: "finalized"`) is blocked (`422`) unless developer-approved requirements exist AND zero open `missing_information` or pending clarification reviews remain. Finalized briefs block `title`/`summary` edits unless status is reopened first.
  2. **Default / `"update_section"`:** `{ briefId, sectionId, content, title?, action?: "update_section" }`. Finalized briefs reject section edits (`422`).
- **Success (`200`):** `{ brief: RequirementBrief }`
- **Errors:** `400`, `401`, `404`, `413`, `422`.

---

### 7. Implementation Checklist Tasks

#### `GET /api/tasks`
- **Auth:** Required. Read-only.
- **Query:** `projectId` (required UUID), `status` (`todo | in_progress | blocked | done`), `priority` (`low | medium | high | critical`), `requirementId` (UUID), `page`, `limit`.
- **Success (`200`):** `{ tasks: ChecklistTask[], pagination }`
- **Errors:** `400`, `401`, `404`.

#### `POST /api/tasks`
- **Auth:** Required.
- **Actions:**
  1. **`"generate_from_approved"`:** `{ action: "generate_from_approved", projectId }` -> atomically creates tasks only for developer-approved requirements lacking an existing task (`201`, `{ tasks }`).
  2. **Default / `"create_task"`:** `{ projectId, requirementId, title, description?, priority?, assigneeName?, dueDate? }` (`dueDate`: strict valid calendar `YYYY-MM-DD`, e.g. rejects `2026-02-30`). Requires target requirement `approvalStatus === "approved"` (`422` + DB trigger enforcement). Returns `201`, `{ task }`.
- **Errors:** `400`, `401`, `404`, `413`, `422`.

#### `PATCH /api/tasks`
- **Auth:** Required.
- **Body (`updateChecklistTaskInputSchema`):** `{ taskId, status?, title?, description?, priority?, assigneeName?, dueDate? }`.
- **Success (`200`):** `{ task: ChecklistTask }`
- **Errors:** `400`, `401`, `404`, `413`.

#### `DELETE /api/tasks`
- **Auth:** Required.
- **Query:** `taskId` (required UUID).
- **Success (`200`):** `{ deleted: true, taskId }`
- **Errors:** `400`, `401`, `404`.

---

### 8. Readiness Assessment

#### `GET /api/readiness`
- **Auth:** Required. **Strictly read-only (zero database writes, no duplicate snapshots).**
- **Query:** `projectId` (required UUID), `page`, `limit` (paginates `history`).
- **Success (`200`):** `{ assessment: ReadinessAssessment, history: ReadinessSnapshotRecord[], pagination }`
- **Errors:** `400`, `401`, `404`.

#### `POST /api/readiness`
- **Auth:** Required.
- **Body (`readinessRequestSchema`):** `{ projectId }`.
- **Behavior:** Evaluates deterministic readiness metrics (`approvedRequirements`, `openMissingInfoCount`, `pendingClarificationReviewCount`, `checklistTaskCount`) and atomically persists the `readiness_assessments` snapshot + synchronizes `projects.readiness_score` via `record_readiness_assessment` RPC.
- **Success (`200`):** `{ assessment: ReadinessAssessment }`
- **Errors:** `400`, `401`, `404`, `413`.
