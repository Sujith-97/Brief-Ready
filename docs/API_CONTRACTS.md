# BriefReady API Contracts

All API endpoints under `src/app/api/` return a uniform JSON envelope constructed by `src/lib/api/response.ts`.

## Standard Response Envelopes

### Success (`2xx`)

```json
{
  "ok": true,
  "data": {},
  "meta": {
    "timestamp": "2026-12-05T10:00:00.000Z"
  }
}
```

### Error (`4xx` / `5xx`)

```json
{
  "ok": false,
  "error": {
    "code": "NOT_IMPLEMENTED",
    "message": "Project creation is scaffolded for team implementation and is not yet implemented.",
    "details": {
      "module": "projects",
      "todo": "Insert project row into public.projects with owner_id = ctx.userId."
    }
  },
  "meta": {
    "timestamp": "2026-12-05T10:00:00.000Z"
  }
}
```

### Standard Error Codes

- `VALIDATION_ERROR` (`400`) — Invalid JSON body, missing query parameter, or Zod schema failure.
- `UNAUTHORIZED` (`401`) — Missing or expired Supabase Auth session.
- `FORBIDDEN` (`403`) — Insufficient database privilege / RLS policy denial (`42501`).
- `NOT_FOUND` (`404`) — Resource does not exist or is not owned by the authenticated user.
- `CONFLICT` (`409`) — Lifecycle conflict (e.g., archived project mutation, finalized brief edit, source immutability after analysis), unique violation, or foreign-key conflict.
- `PAYLOAD_TOO_LARGE` (`413`) — Request body exceeds the `256 KiB` API route ceiling.
- `UNPROCESSABLE_ENTITY` (`422`) — Domain invariant violation (e.g., invalid status transition, promoting an unready project to `ready`, source limits exceeded, creating checklist task from unapproved requirement).
- `NOT_IMPLEMENTED` (`501`) — Legacy stub marker (no active endpoints return `501`).
- `UPSTREAM_ERROR` / `AI_INVALID_OUTPUT` / `GROUNDING_ERROR` (`502`) — Upstream AI provider failure, invalid structured JSON/schema output, or deterministic evidence-grounding failure.
- `CONFIGURATION_ERROR` / `SERVICE_UNAVAILABLE` (`503`) — Required server/Supabase environment variables missing or temporary upstream/database outage (`PGRST002`, network error).
- `GATEWAY_TIMEOUT` (`504`) — Upstream Gemini call or server-side analysis execution exceeded deadline.
- `INTERNAL_ERROR` (`500`) — Unexpected unhandled exception.

---

## Endpoint Summary

| Endpoint | Methods | Validation Schema(s) | Current Status |
| :--- | :--- | :--- | :--- |
| `/api/projects` | `GET`, `POST` | `projectQuerySchema`, `createProjectInputSchema` | Implemented (`P4.2`: paginated/filtered list without source text; project create) |
| `/api/projects/[projectId]` | `GET`, `PATCH` | `uuidSchema`, `updateProjectInputSchema` | Implemented (`P4.2`, `P4.10`: detail + saved `project_sources` hydration; metadata update, readiness-gated `ready <-> in_review`, and `archived` transition) |
| `/api/projects/[projectId]/sources` | `GET`, `POST`, `PATCH` | `uuidSchema`, `createProjectSourceInputSchema`, `updateProjectSourceInputSchema` | Implemented (`P4.2.7`: `GET` RLS `SELECT`; `POST` via `create_project_source` RPC returning `201` or `200` `meta.replayed: true`; `PATCH` via project-scoped `update_project_source` RPC) |
| `/api/analysis` | `POST` | `runAnalysisPayloadSchema`, `idempotencyKeySchema` | Implemented (`P4.3` + Combined `P4.4 + P4.5`: SSR `claim_analysis_run`, snapshot `source_text`, serialized `renew_analysis_run_lease` heartbeat, `analyzeRequirements()`, atomic `complete_analysis_run_persistence`, `D01` completed replay hydration) |
| `/api/requirements` | `GET`, `PATCH` | `uuidSchema`, `requirementPatchActionSchema` (`review` \| `edit_details`) | Implemented (`P4.6`: SSR project-scoped `GET` with hydrated evidence/clarifications & missing info; discriminated `PATCH` via `review_requirement_approval` & `update_requirement_details`, `approved -> pending` material-edit reset, archived/superseded `409` guards) |
| `/api/clarifications` | `GET`, `POST`, `PATCH` | `uuidSchema`, `clarificationPostActionSchema`, `clarificationPatchActionSchema` | Implemented (`P4.7`: SSR project-scoped `GET` with hydrated questions/responses & missing info; strict `POST` draft question creation & `pending_review` response recording; discriminated `PATCH` for question editing/`draft -> sent`, missing-info status management, & atomic `review_clarification_response_atomic` review) |
| `/api/brief` | `GET`, `POST`, `PATCH` | `uuidSchema`, `generateBriefInputSchema`, `updateBriefSectionInputSchema` | Implemented (`P4.8`: SSR project-scoped `GET` with version history & scope-freshness status; deterministic `POST` via `create_requirement_brief_version` strictly filtered to approved requirements & accepted clarifications with explicit `confirmRegenerate` guard; `PATCH` via `update_requirement_brief_section` + `finalized` immutability) |
| `/api/tasks` | `GET`, `POST`, `PATCH`, `DELETE` | `uuidSchema`, `checklistPostActionSchema`, `createChecklistTaskInputSchema`, `generateChecklistTasksInputSchema`, `updateChecklistTaskInputSchema`, `deleteChecklistTaskInputSchema` | Implemented (`P4.9`: SSR project-scoped `GET` hydrated with requirement code/title/approval status; deterministic batch `POST` via `generate_checklist_tasks_from_approved` (`201`/`200` `meta.replayed`) + manual task creation strictly linked to approved requirements; `PATCH` status/content/assignee/dueDate updates; `DELETE` task removal) |
| `/api/readiness` | `GET`, `POST` | `uuidSchema`, `readinessRequestSchema` | Implemented (`P4.10`: non-mutating 5-dimension `GET` with snapshot staleness detection; `POST` persists via `record_readiness_assessment` & syncs `projects.readiness_score`; `PATCH /api/projects/[projectId]` validates transitions to `ready` against live readiness) |

---

## Project Workspace Contracts (`/api/projects`, `/api/projects/[projectId]`)

All requests require an authenticated Supabase SSR session (`401 UNAUTHORIZED` otherwise). User lookups are scoped strictly by `auth.uid()`, returning `404 NOT_FOUND` for non-existent or cross-user project IDs.

### `GET /api/projects`

- **Query Parameters (`projectQuerySchema`):** `projectId?`, `status?` (`draft | analyzing | awaiting_clarification | in_review | ready | archived`), `page?`, `pageSize?`.
- **Response (`200 OK`):** `{ ok: true, data: { projects: ProjectSummary[], pagination }, meta: { requestId, timestamp } }` (excludes raw source text payloads for fast workspace listing).

### `POST /api/projects`

- **Request Body (`createProjectInputSchema`):** `{ name, clientName?, summary?, rawInputText? }` (`name` required).
- **Response (`201 Created`):** `{ ok: true, data: { project: Project }, meta: { requestId, timestamp } }` (always initialized in `draft` lifecycle status; server-bound `owner_id`).

### `GET /api/projects/[projectId]`

- **Response (`200 OK`):** `{ ok: true, data: { project: Project, sources: ProjectSource[] }, meta: { requestId, timestamp } }`, or `404 NOT_FOUND` if missing/unowned.

### `PATCH /api/projects/[projectId]`

- **Request Body (`updateProjectInputSchema`):** Partial update of metadata (`name?`, `clientName?`, `summary?`, `rawInputText?`) and/or lifecycle `status?` (`archived` lock, readiness-validated `ready` promotion returning `422 UNPROCESSABLE_ENTITY` if blockers remain or `409 CONFLICT` if `analyzing` / `archived`, or `ready -> in_review` reopen).
- **Note:** `DELETE /api/projects/[projectId]` is intentionally absent under BriefReady's archive-only retention policy.
- **Response (`200 OK`):** `{ ok: true, data: { project: Project }, meta: { requestId, timestamp } }`.

---

## Project Source Contracts (`/api/projects/[projectId]/sources`)

All requests require an authenticated Supabase SSR session (`401 UNAUTHORIZED` otherwise) and valid UUID `projectId` route parameter (`400 VALIDATION_ERROR` otherwise). Cross-user or cross-project lookups return `404 NOT_FOUND`.

### `GET /api/projects/[projectId]/sources`

- **Response (`200 OK`):** `{ ok: true, data: { sources: ProjectSource[] }, meta: { requestId, timestamp } }`

### `POST /api/projects/[projectId]/sources`

- **Request Body:**
  - `sourceType`: `"transcript" | "document" | "email" | "note"`
  - `sourceLabel`: trimmed non-empty string (`1..140` chars)
  - `rawText`: outer-trimmed string (`20..50,000` chars; internal whitespace and line breaks preserved)
- **Responses:**
  - **Created (`201 Created`):** `{ ok: true, data: { source: ProjectSource }, meta: { requestId, timestamp, replayed: false } }`
  - **Idempotent Replay (`200 OK`):** `{ ok: true, data: { source: ProjectSource }, meta: { requestId, timestamp, replayed: true } }` (replays identically even when project capacity is full)
- **Failure Statuses:**
  - `400 VALIDATION_ERROR` — invalid `projectId`, `sourceType`, `sourceLabel`, or `rawText` bounds
  - `404 NOT_FOUND` — project does not exist or is not owned by the caller
  - `409 CONFLICT` — project is `archived`
  - `422 UNPROCESSABLE_ENTITY` — new distinct source exceeds `10`-source or `180,000`-character project limit

### `PATCH /api/projects/[projectId]/sources`

- **Request Body (partial update; at least one update field required):**
  - `sourceId`: UUID of target source belonging to `[projectId]`
  - `sourceType?`: `"transcript" | "document" | "email" | "note"`
  - `sourceLabel?`: trimmed non-empty string (`1..140` chars)
  - `rawText?`: outer-trimmed string (`20..50,000` chars; internal whitespace and line breaks preserved)
- **Response (`200 OK`):** `{ ok: true, data: { source: ProjectSource }, meta: { requestId, timestamp } }`
- **Failure Statuses:**
  - `400 VALIDATION_ERROR` — empty update (`no fields provided`) or field validation error
  - `404 NOT_FOUND` — source does not exist, is not owned by caller, or belongs to a different project than `[projectId]`
  - `409 CONFLICT` — project is `archived`, duplicate source tuple collides with another project source, or source is already referenced by `analysis_run_sources` / `requirement_evidence` (provenance immutable)
  - `422 UNPROCESSABLE_ENTITY` — updated `rawText` exceeds the `180,000`-character project aggregate limit

---

## Analysis Run Lifecycle Contract (`POST /api/analysis`)

Implemented across `P4.3` and combined `P4.4 + P4.5` ([`src/services/analysis-run.service.ts`](../src/services/analysis-run.service.ts), [`src/services/analysis-orchestration.service.ts`](../src/services/analysis-orchestration.service.ts), [`src/services/analysis-persistence.ts`](../src/services/analysis-persistence.ts), [`src/services/ai/*`](../src/services/ai/extraction.service.ts), [`src/app/api/analysis/route.ts`](../src/app/api/analysis/route.ts) with `export const maxDuration = 300`) using SSR user JWT RPCs (`claim_analysis_run`, `renew_analysis_run_lease`, `complete_analysis_run_persistence`, `fail_analysis_run`).

### Required Headers

- `Idempotency-Key` (required): `1..128` printable non-whitespace ASCII characters (`idempotencyKeySchema`). Missing or malformed keys return `400 VALIDATION_ERROR` with `issues[0].path = "headers.idempotency-key"`.
- `x-request-id` (optional): propagated in response header `x-request-id` and `meta.requestId`.

### Request Body (`runAnalysisPayloadSchema`, max 256 KiB JSON)

Three mutually exclusive `.strict()` request shapes are supported:

1. **Single inline source (`runAnalysisRequestSchema`):** `{ projectId, sourceText, sourceLabel?, sourceType?, reanalysisMode? }`
2. **Multi-source inline (`multiSourceAnalysisRequestSchema`):** `{ projectId, sources: [{ sourceTempKey, sourceType, sourceLabel, sourceText }], reanalysisMode? }` (`1..10` sources, unique `sourceTempKey`, unique case-insensitive `(sourceType, sourceLabel)`, `20..50,000` trimmed chars each, `<= 180,000` aggregate)
3. **Saved source selection (`selectedSourcesAnalysisRequestSchema`):** `{ projectId, sourceIds: uuid[], reanalysisMode? }` (`1..10` unique source UUIDs belonging to `projectId` and owned by the caller; validated for ownership, bounds, and case-colliding `(sourceType, sourceLabel)` before RPC invocation)

All source labels and texts undergo canonical outer trimming (`source-normalization.ts`), omit caller `contentHash`, and feed deterministic SHA-256 `request_hash` calculation over `{ projectId, reanalysisMode, sources }`. Once claimed, Stage A/B/C AI execution reads `source_text` exclusively from the persisted `analysis_run_sources` snapshot.

### Responses (`ApiSuccessResponse<AnalysisRunLifecycleResponseData>`)

Internal worker fencing tokens (`claimToken`) remain server-side inside `ClaimedAnalysisRunHandle` and are **never** exposed in HTTP responses or error payloads.

- **Fresh Synchronous Completion (`200 OK`, `meta.replayed: false`):**
  - Executed `claim_analysis_run` -> snapshot `analysis_run_sources.source_text` -> `analyzeRequirements()` (Stages A–E under active serialized lease heartbeat) -> atomic `complete_analysis_run_persistence`:
  - `{ ok: true, data: { outcome: "completed", run: { runId, projectId, status: "completed", reanalysisMode, attemptNumber, leaseExpiresAt: null, completedAt, modelName, promptVersions, analysisSummary, resultSummary: { ...replayed: false }, projectName, projectSummary, sources }, analysisSummary, resultSummary, persisted: { requirementIds, missingInfoIds, clarificationQuestionIds, supersededRequirementIds }, requirements, missingInformation, clarificationQuestions, modelMetadata: { model, promptVersions } }, meta: { requestId, timestamp, replayed: false } }`
- **Already-Running Active Lease (`200 OK`, `meta.replayed: true`):**
  - Same `Idempotency-Key` + matching `request_hash` while `status = "running"` and `lease_expires_at > now()`:
  - Returns existing `{ outcome: "already_running", run: { ...status: "running", attemptNumber, leaseExpiresAt, sources } }` without starting a duplicate worker or invoking Gemini.
- **Completed Run Replay (`200 OK`, `meta.replayed: true`, Decision `D01`):**
  - Same `Idempotency-Key` + matching `request_hash` for a completed run:
  - Hydrates persisted RLS-scoped entities (`requirements` with `evidence[]` & `clarificationIds[]`, `missingInformation[]`, `clarificationQuestions[]`, `supersededRequirementIds`) and returns an equivalent `CompletedAnalysisRunResponseData` payload (`resultSummary.replayed: true`, `meta.replayed: true`) without invoking Gemini.

### Lease, Fencing & Recovery Semantics

- **Initial Lease & Serialized Heartbeat:** Claims default to `150s` (`MIN 30s`, `MAX 1800s` per PostgreSQL clamp) with active `model_name` and `prompt_versions` metadata recorded on claim/reclaim. While Gemini runs, `startSerializedLeaseHeartbeat` schedules non-overlapping `renew_analysis_run_lease` renewals (`+120s`, triggering when remaining lease drops `<= 45s`) under a hard `270s` execution `AbortController` (`maxDuration = 300` on route).
- **Stale Worker Fencing:** All renewals (`renew_analysis_run_lease`), completions (`complete_analysis_run_persistence`), and failures (`fail_analysis_run`) fence on `(runId, claimToken, attemptNumber)`. If a renewal or completion encounters `409 CONFLICT`, the stale execution aborts immediately without calling `fail_analysis_run` over the active attempt.
- **Atomic Persistence & `supersede_pending`:** `complete_analysis_run_persistence` persists `requirements` (all starting `'pending'`, server-allocated `REQ-###`, full `factorRationales` & `ambiguityNotes`), `requirement_evidence` (bound to `analysisRunSourceId` & `projectSourceId`), `missing_information`, `missing_information_requirements`, and `clarification_questions` in one transaction, running `supersede_pending_requirements` atomically when `reanalysisMode = "supersede_pending"` and transitioning non-archived `projects.status` to `'in_review'`.
- **Sanitized Failure Compensation:** Pre-persistence errors trigger `fail_analysis_run`, stripping secrets, JWTs, DSNs, `claimToken`, and raw `sourceText` (`<= 280` chars) and restoring `projects.status` `'analyzing' -> 'draft'` when no completed run exists.

### Failure Statuses

- `400 VALIDATION_ERROR` — missing/invalid `Idempotency-Key`, invalid payload, duplicate keys/IDs, case-colliding source labels, or aggregate limit breach
- `401 UNAUTHORIZED` — missing or expired Supabase session
- `404 NOT_FOUND` — unowned/missing `projectId` or cross-project/unowned `sourceIds`
- `409 CONFLICT` — `Idempotency-Key` reused with different payload hash, archived project, or stale claim fence
- `413 PAYLOAD_TOO_LARGE` — JSON body > 256 KiB
- `422 UNPROCESSABLE_ENTITY` — empty AI output or domain invariant breach
- `502 BAD_GATEWAY` — Gemini upstream API failure, invalid structured JSON, or strict Stage E verbatim grounding failure
- `503 SERVICE_UNAVAILABLE` — Gemini configuration missing (`GEMINI_API_KEY`) or PostgreSQL/PostgREST outage
- `504 GATEWAY_TIMEOUT` — Gemini request timeout or `270s` hard execution wall-clock limit exceeded

---

## Requirement Review & Edit Contract (`/api/requirements`)

Implemented in `P4.6` under the MVP-First Development Policy ([`src/services/requirement.service.ts`](../src/services/requirement.service.ts), [`src/app/api/requirements/route.ts`](../src/app/api/requirements/route.ts), [`src/lib/validation/requirement.ts`](../src/lib/validation/requirement.ts)) using authenticated SSR Supabase clients (`SELECT` on `requirements`, `requirement_evidence`, `missing_information`, `missing_information_requirements`, `clarification_questions`) and `SECURITY DEFINER` RPCs (`review_requirement_approval`, `update_requirement_details`).

### `GET /api/requirements?projectId=<uuid>`

- Requires authenticated session (`401`) and valid `projectId` UUID (`400`).
- Verifies project ownership (`404` if missing or unowned) and returns `{ requirements, missingInformation }` (`200 OK`) ordered by descending `weighted_importance_score`, ascending `code`, with complete hydrated `evidence[]`, `clarificationIds[]`, `importance`, `factorRationales`, and `ambiguityNotes`.

### `PATCH /api/requirements`

- **Importance Scoring (`0–100` scale):** `scopeImpact` (`40%`) + `timeCostImpact` (`25%`) + `dependencyImpact` (`25%`) + `urgency` (`10%`) computed deterministically in [`src/lib/scoring/importance.ts`](../src/lib/scoring/importance.ts) (`Critical` `80–100`, `High` `60–79`, `Medium` `40–59`, `Low` `0–39`).
- **Response (`200 OK`):** `{ ok: true, data: { requirement: Requirement }, meta: { requestId, timestamp } }` — see actions below.

Supports two `.strict()` actions (omitted `action` defaults to `"review"` for backwards compatibility):

1. **Developer Review Decision (`action: "review"` or omitted):**
   - Body: `{ requirementId, approvalStatus: "approved" | "rejected" | "needs_revision", reviewerNotes?: string | null, clearNotes?: boolean }`
   - Rejects `"pending"`, `"superseded"`, unknown fields (`ownerId`, `approvedBy`), and invalid UUIDs with `400 VALIDATION_ERROR`.
   - Calls `review_requirement_approval`, preserves existing `reviewerNotes` unless non-empty text or `clearNotes: true` is supplied, enforces `409 CONFLICT` on `'superseded'` rows or `'archived'` projects, and returns hydrated `{ requirement }` (`200 OK`).
2. **Requirement Detail Edit (`action: "edit_details"`):**
   - Body: `{ requirementId, action: "edit_details", title?, description?, category?, classification? }` (at least one field required; trimmed `title` `1..200`, `description` `1..4000`).
   - Calls `update_requirement_details`, preserves all `requirement_evidence` and provenance links untouched, triggers automatic `'approved' -> 'pending'` reset via `enforce_requirement_lifecycle_invariants` when material fields change, enforces `409 CONFLICT` on `'superseded'` rows or `'archived'` projects, and returns hydrated `{ requirement }` (`200 OK`).

---

## Clarification Workflow Contracts (`/api/clarifications`)

Implemented in `P4.7` under the MVP-First Development Policy ([`src/services/clarification.service.ts`](../src/services/clarification.service.ts), [`src/app/api/clarifications/route.ts`](../src/app/api/clarifications/route.ts), [`src/lib/validation/clarification.ts`](../src/lib/validation/clarification.ts)) using authenticated SSR Supabase clients (`SELECT`/`INSERT`/`UPDATE` on `clarification_questions` & `missing_information`, `SELECT`/`INSERT` on `clarification_responses`) and `review_clarification_response_atomic`.

### `GET /api/clarifications?projectId=<uuid>`

- Verifies project ownership (`404 NOT_FOUND` if missing or unowned) and returns `{ clarifications, missingInformation }` (`200 OK`) where each `ClarificationQuestion` includes hydrated `responses[]` ordered by `submitted_at ASC`, and `MissingInformation` includes `clarificationQuestionId` and `affectedRequirementIds` / `relatedRequirementIds`.

### `POST /api/clarifications`

Uses `.strict()` discriminated union `clarificationPostActionSchema` (rejects forged `reviewStatus`, `evidenceTargetRequirementIds`, or review metadata with `400 VALIDATION_ERROR`):

1. **`action: "create_question"`:**
   - Body: `{ action: "create_question", projectId, missingInfoId?, requirementId?, associatedRequirementIds?, question, context?, recipientRole? }`
   - Verifies non-archived project ownership (`409` if archived), optional `missingInfoId` belongs to project and is neither `'resolved'` nor `'dismissed'` (`409` otherwise), and all referenced requirement IDs belong to the owned project (`404` otherwise). Inserts into `clarification_questions` in `'draft'` state (`201 Created`).
2. **`action: "submit_response"`:**
   - Body: `{ action: "submit_response", questionId, responderName?, responseText }`
   - Verifies parent question ownership, non-archived project (`409`), and non-finalized question status (`409` if `'accepted'` or `'rejected'`). Inserts into `clarification_responses` strictly with `review_status = 'pending_review'`, empty `evidence_target_requirement_ids`, and null review metadata (`201 Created`), and transitions parent `clarification_questions.status` to `'answered_pending_review'`.

### `PATCH /api/clarifications`

Uses `.strict()` discriminated union `clarificationPatchActionSchema` (omitted `action` defaults to `"review_response"` for backwards compatibility):

1. **`action: "update_question"`:**
   - Body: `{ action: "update_question", questionId, question?, context?, recipientRole?, associatedRequirementIds?, status?: "draft" | "sent" }`
   - Allows editing wording/metadata and marking `'draft'` questions `'sent'` externally; blocks edits on `'accepted'`, `'rejected'`, or `'answered_pending_review'` questions / questions with `pending_review` responses (`409 CONFLICT`), and returns hydrated `{ question }` (`200 OK`).
2. **`action: "update_missing_info"`:**
   - Body: `{ action: "update_missing_info", missingInfoId, status?, resolutionNote? }`
   - Updates `missing_information.status` (`'open' | 'clarification_requested' | 'resolved' | 'dismissed'`) and optional `resolutionNote`; blocks manual `'resolved'` or `'dismissed'` transitions when linked questions have unreviewed `'pending_review'` responses (`409 CONFLICT`), and returns `{ missingInformation }` (`200 OK`).
3. **`action: "review_response"` (or omitted):**
   - Body: `{ responseId, reviewStatus: "approved" | "rejected" | "needs_followup", reviewNotes?: string | null, evidenceTargetRequirementIds?: uuid[] }`
   - Enforces non-archived project (`409`), calls `review_clarification_response_atomic`, resolves linked `missing_information` (`resolved` + `resolved_at`) when `'approved'`, attaches `clarification` evidence ONLY to explicitly selected active non-`rejected`/non-`superseded` target requirements without altering `Requirement.approvalStatus`, resets question status to `'sent'` on `'needs_followup'`, supports exact terminal idempotent replay (`meta.replayed: true`), and rejects conflicting terminal transitions or `'rejected'`/`'superseded'` targets (`409 CONFLICT`). Returns `{ response, attachedEvidenceIds }` (`200 OK`).

---

## Project Brief Contracts (`/api/brief`)

Implemented in `P4.8` under the MVP-First Development Policy ([`src/services/brief.service.ts`](../src/services/brief.service.ts), [`src/app/api/brief/route.ts`](../src/app/api/brief/route.ts), [`src/lib/validation/brief.ts`](../src/lib/validation/brief.ts)) using authenticated SSR Supabase clients (`SELECT`-only RLS on `requirement_briefs`) and `SECURITY DEFINER` RPCs (`create_requirement_brief_version`, `update_requirement_brief_section`).

### `GET /api/brief?projectId=<uuid>`

- Verifies project ownership (`404 NOT_FOUND` if missing or unowned) and returns `{ brief, versionCount, versions, freshness }` (`200 OK`).
- Read-only `freshness` flags when newly approved requirements, modified requirements, accepted clarifications, or unresolved missing decisions changed since `brief.generatedAt` without ever altering saved brief edits.

### `POST /api/brief`

- Body (`.strict()` `generateBriefInputSchema`): `{ projectId, title?, includeUnresolvedBlockers?: boolean (default true), confirmRegenerate?: boolean }`
- Verifies non-archived project ownership (`409` if archived) and checks whether a brief already exists (`409 CONFLICT` unless `confirmRegenerate: true`, protecting manual edits while preserving prior version history in `requirement_briefs`).
- Enforces `>= 1` developer-approved requirement (`422 UNPROCESSABLE_ENTITY` if none), fails closed (`422`) if `includeUnresolvedBlockers === false` while open `missing_information` or `pending_review` clarification responses exist, deterministically assembles the 11-topic brief without Gemini calls or pending/rejected/superseded requirement leakage, and inserts the next sequential brief version atomically via `create_requirement_brief_version` (`201 Created`).

### `PATCH /api/brief`

- Body (`.strict()` `updateBriefSectionInputSchema`): `{ briefId, sectionId, title?, content?, status?: "draft" | "ready_for_review" | "finalized" }` (at least one updatable field required).
- Enforces brief ownership (`404`), non-archived parent project (`409`), and `'finalized'` immutability (`409 CONFLICT`) in both `SupabaseBriefService.updateSection` and database migration `20261207000010` (`update_requirement_brief_section()` + `trg_requirement_briefs_finalized_immutable` `BEFORE UPDATE` trigger), then persists section edits or status transitions atomically and returns `{ brief }` (`200 OK`).

---

## Checklist & Task Management Contracts (`/api/tasks`)

All requests require an authenticated Supabase SSR session (`401 UNAUTHORIZED` otherwise) and project/task ownership (`404 NOT_FOUND` otherwise). Mutations on archived projects return `409 CONFLICT`.

### `GET /api/tasks?projectId=<uuid>`

- Validates `projectId` (`400 VALIDATION_ERROR` if missing/invalid), verifies project ownership (`404`), and returns `{ tasks: ChecklistTask[] }` ordered by `importanceScore DESC`, `createdAt ASC`, hydrated with `creationMode` (`"generated" | "manual"`), `requirementCode`, `requirementTitle`, and `requirementApprovalStatus`.

### `POST /api/tasks`

Supports two strictly validated developer actions (selected via optional `action`, defaulting to `"create_task"`):

1. **`action: "generate_from_approved"`** (`generateChecklistTasksInputSchema`):
   - **Body:** `{ action: "generate_from_approved", projectId }`
   - Calls `public.generate_checklist_tasks_from_approved(p_project_id)` atomically: requires at least one `'approved'` requirement (`422 UNPROCESSABLE_ENTITY` otherwise), creates at most one `'generated'` task per approved requirement (reusing `uq_checklist_tasks_generated_per_requirement` so retries never duplicate even after edits or completion), and returns `{ generation: { eligibleApprovedCount, createdCount, skippedExistingCount, createdTaskIds, tasks } }` with HTTP `201` when `createdCount > 0` or HTTP `200` (`meta.replayed: true`) when `createdCount === 0`.
2. **Manual creation (`action: "create_task"` or omitted)** (`createChecklistTaskInputSchema` `.strict()`):
   - **Body:** `{ projectId, requirementId, title, description?, priority?, importanceScore?, assigneeName?, dueDate? }` (`dueDate` strictly validated as `YYYY-MM-DD` calendar date; `importanceScore` and default `priority` derived from the linked requirement when omitted).
   - Rejects unapproved (`pending`, `needs_revision`, `rejected`, `superseded`) or non-project requirements (`422 UNPROCESSABLE_ENTITY`) in both application service and `trg_checklist_tasks_require_approved`, inserts with `creation_mode = 'manual'`, and returns `{ task }` (`201 Created`).

### `PATCH /api/tasks`

- **Body (`updateChecklistTaskInputSchema` `.strict()`):** `{ taskId, title?, description?, status?, priority?, importanceScore?, assigneeName?, dueDate? }` (`requirementId` and `creationMode` cannot be reassigned).
- Allows updating tasks even when their originating requirement subsequently became non-approved (`pending`, `needs_revision`, `rejected`, `superseded`), returns `{ task }` (`200 OK`), and never mutates requirement review state or content.

### `DELETE /api/tasks`

- **Input:** `?taskId=<uuid>` query parameter or `{ taskId }` JSON body (`deleteChecklistTaskInputSchema`).
- Verifies task ownership (`404`), blocks archived projects (`409`), deletes via RLS, and returns `{ deletedTaskId, projectId }` (`200 OK`).

---

## Explainable Readiness & Project Lifecycle Contracts (`/api/readiness`)

All requests require an authenticated Supabase SSR session (`401 UNAUTHORIZED`) and project ownership (`404 NOT_FOUND`).

### Readiness Dimensions & Persisted Status Enum

- Evaluates `5` deterministic dimensions from persisted database records under user RLS (never calling Gemini):
  1. `requirementApproval` (`45` pts): active denominator (`approval_status NOT IN ('rejected', 'superseded')`); rejected and superseded items are reported separately.
  2. `missingInformation` (`20` pts): distinguishes blocking missing decisions (`critical` / `high`, or `open` / active-linked `medium` gaps) from low/unlinked informational gaps (`ADVISORY_MISSING_INFORMATION` warning).
  3. `clarificationReview` (`15` pts): `pending_review` / `needs_followup` responses always block readiness and never act as accepted evidence; open questions without replies surface as warnings rather than blindly blocking unrelated work.
  4. `checklistCoverage` (`10` pts): checks approved requirements without linked `checklist_tasks`; reports task execution counts (`todo`, `in_progress`, `blocked`, `done`) and stale non-approved requirement links without equating task completion with scope approval.
  5. `projectBrief` (`10` pts): verifies brief existence, status (`draft | ready_for_review | finalized`), and shared `computeBriefFreshness()` freshness (`PROJECT_BRIEF_MISSING` and `PROJECT_BRIEF_STALE` block readiness; `draft` warns).
- Uses the persisted `readiness_assessments` status enum (`not_ready | needs_clarification | partially_ready | ready`). When any hard blocker exists, the weighted score is capped at `<= 69` (`<= 95` on warning-only partial states) so weighted points never conceal unresolved blockers.

### `GET /api/readiness?projectId=<uuid>`

- Strictly **non-mutating**: queries live workflow tables, invokes read-only `compute_project_readiness_metrics(p_project_id)`, reads the latest `readiness_assessments` row, and computes snapshot freshness (`snapshot: { hasPersistedAssessment, isStale, staleReasons, lastAssessedAt, lastRecordedStatus, lastRecordedScore, latestDataChangeAt }`).
- Allowed on both active and `archived` projects (returns `{ project, assessment, snapshot }`, `200 OK`).

### `POST /api/readiness`

- **Body (`readinessRequestSchema` `.strict()`):** `{ projectId }`.
- Rejects `archived` projects (`409 CONFLICT`), computes live 5-dimension readiness, persists an immutable snapshot and atomically updates `projects.readiness_score` + demotes `projects.status` `ready -> in_review` if readiness regressed (`!isBriefReady`) in a single transaction via `record_readiness_assessment()` (migration `20261208000001`), and never auto-promotes `in_review` projects to `ready`. Returns `{ project, assessment, snapshot }` (`200 OK`).

### Project Lifecycle Integration (`PATCH /api/projects/[projectId]`)

- AI runs, requirement approvals, task completions, and readiness assessments never auto-promote a project to `ready` and never unarchive an `archived` project.
- Explicit developer transitions to `status: "ready"` validate live readiness (rejecting `draft` or unready states with `422 UNPROCESSABLE_ENTITY` and `analyzing` / `archived` with `409 CONFLICT`), persist a fresh snapshot if unsaved/stale, and only then update `projects.status = 'ready'`. Developer reopening `ready -> in_review` is permitted.
