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
- `CONFLICT` (`409`) — Lifecycle conflict (e.g., archived project mutation), unique violation, or foreign-key conflict.
- `UNPROCESSABLE_ENTITY` (`422`) — Domain invariant violation (e.g., invalid status transition, source limits exceeded, creating checklist task from unapproved requirement).
- `NOT_IMPLEMENTED` (`501`) — Starter stub or capability blocked on reviewed DB migration.
- `CONFIGURATION_ERROR` (`503`) — Required server/Supabase environment variables missing.
- `INTERNAL_ERROR` (`500`) — Unexpected unhandled exception.

---

## Endpoint Summary

| Endpoint | Methods | Validation Schema(s) | Current Status |
| :--- | :--- | :--- | :--- |
| `/api/projects` | `GET`, `POST` | `projectQuerySchema`, `createProjectInputSchema` | Implemented (`P4.2`: paginated/filtered list without source text; project create) |
| `/api/projects/[projectId]` | `GET`, `PATCH` | `uuidSchema`, `updateProjectInputSchema` | Implemented (`P4.2`: detail + saved `project_sources` hydration; metadata update & archive-only lifecycle) |
| `/api/projects/[projectId]/sources` | `GET`, `POST`, `PATCH` | `uuidSchema`, `createProjectSourceInputSchema`, `updateProjectSourceInputSchema` | Implemented (`P4.2.7`: `GET` RLS `SELECT`; `POST` via `create_project_source` RPC returning `201` or `200` `meta.replayed: true`; `PATCH` via project-scoped `update_project_source` RPC) |
| `/api/analysis` | `POST` | `runAnalysisPayloadSchema`, `idempotencyKeySchema` | Implemented (`P4.3`: SSR `claim_analysis_run` lifecycle, idempotency replay/conflict, lease fencing; Gemini pipeline & requirement persistence pending `P4.4`–`P4.5`) |
| `/api/requirements` | `GET`, `PATCH` | `uuidSchema`, `requirementApprovalActionSchema` | Validates + authenticates -> `501 NOT_IMPLEMENTED` |
| `/api/clarifications` | `GET`, `POST`, `PATCH` | `createClarificationQuestionInputSchema`, `submitClarificationResponseInputSchema`, `reviewClarificationResponseInputSchema` | Validates + authenticates -> `501 NOT_IMPLEMENTED` |
| `/api/brief` | `GET`, `POST`, `PATCH` | `generateBriefInputSchema`, `updateBriefSectionInputSchema` | Validates + authenticates -> `501 NOT_IMPLEMENTED` |
| `/api/tasks` | `GET`, `POST`, `PATCH` | `createChecklistTaskInputSchema`, `updateChecklistTaskInputSchema` | Validates + authenticates -> `501 NOT_IMPLEMENTED` |
| `/api/readiness` | `GET`, `POST` | `uuidSchema`, `readinessRequestSchema` | Validates + authenticates -> `501 NOT_IMPLEMENTED` |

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

Implemented in `P4.3` (`src/services/analysis-run.service.ts` + `src/app/api/analysis/route.ts`) using SSR user JWT RPCs (`claim_analysis_run`, `renew_analysis_run_lease`, `complete_analysis_run_persistence`, `fail_analysis_run`). AI execution (`analyzeRequirements`) and requirement/evidence persistence remain deferred to `P4.4`–`P4.5`.

### Required Headers

- `Idempotency-Key` (required): `1..128` printable non-whitespace ASCII characters (`idempotencyKeySchema`). Missing or malformed keys return `400 VALIDATION_ERROR` with `issues[0].path = "headers.idempotency-key"`.
- `x-request-id` (optional): propagated in response header `x-request-id` and `meta.requestId`.

### Request Body (`runAnalysisPayloadSchema`, max 256 KiB JSON)

Three mutually exclusive `.strict()` request shapes are supported:

1. **Single inline source (`runAnalysisRequestSchema`):** `{ projectId, sourceText, sourceLabel?, sourceType?, reanalysisMode? }`
2. **Multi-source inline (`multiSourceAnalysisRequestSchema`):** `{ projectId, sources: [{ sourceTempKey, sourceType, sourceLabel, sourceText }], reanalysisMode? }` (`1..10` sources, unique `sourceTempKey`, unique case-insensitive `(sourceType, sourceLabel)`, `20..50,000` trimmed chars each, `<= 180,000` aggregate)
3. **Saved source selection (`selectedSourcesAnalysisRequestSchema`):** `{ projectId, sourceIds: uuid[], reanalysisMode? }` (`1..10` unique source UUIDs belonging to `projectId` and owned by the caller; validated for ownership, bounds, and case-colliding `(sourceType, sourceLabel)` before RPC invocation)

All source labels and texts undergo canonical outer trimming (`source-normalization.ts`), omit caller `contentHash`, and feed deterministic SHA-256 `request_hash` calculation over `{ projectId, reanalysisMode, sources }`.

### Responses (`ApiSuccessResponse<AnalysisRunLifecycleResponseData>`)

Internal worker fencing tokens (`claimToken`) are retained server-side inside service handles and are **never** exposed in HTTP responses.

- **Newly Claimed Run (`201 Created`, `meta.replayed: false`):**
  - Fresh `(projectId, ownerId, Idempotency-Key)` claim or reclaim after expired lease / failed prior attempt (`attemptNumber` incremented):
  - `{ ok: true, data: { outcome: "claimed", run: { runId, projectId, status: "running", reanalysisMode, attemptNumber, leaseExpiresAt, projectName, projectSummary, sources } }, meta: { requestId, timestamp, replayed: false } }`
- **Already-Running Active Lease (`200 OK`, `meta.replayed: true`):**
  - Same `Idempotency-Key` + matching `request_hash` while `status = "running"` and `lease_expires_at > now()`:
  - Returns existing `{ outcome: "already_running", run: { ...status: "running", attemptNumber, leaseExpiresAt, sources } }` without starting a duplicate worker.
- **Completed Run Replay (`200 OK`, `meta.replayed: true`):**
  - Same `Idempotency-Key` + matching `request_hash` for a completed run:
  - Returns `{ outcome: "completed", run: { ...status: "completed", leaseExpiresAt: null, analysisSummary, resultSummary, sources } }`.

### Lease, Fencing & Recovery Semantics

- **Initial Lease & Bounds:** Claims default to `150s` (`MIN 30s`, `MAX 1800s` per PostgreSQL clamp); lease renewals extend by `120s` (proactively triggered via `createProcessingHeartbeat` whenever remaining lease drops `<= 45s`, including inside multi-source loops), bounded by a `270s` hard execution wall-clock limit (`504 GATEWAY_TIMEOUT`).
- **Stale Worker Fencing:** All renewals (`renew_analysis_run_lease`), completions (`complete_analysis_run_persistence`), and failures (`fail_analysis_run`) fence on `(runId, claimToken, attemptNumber)`. Stale attempts receive `409 CONFLICT` (or `markedFailed: false`) and cannot overwrite a newer attempt or completed run.
- **Sanitized Failure Compensation:** `fail_analysis_run` strips secrets, JWTs, DSNs, and raw brief fields (`<= 280` chars) and restores `projects.status` `'analyzing' -> 'draft'` when no completed run exists.

### Failure Statuses

- `400 VALIDATION_ERROR` — missing/invalid `Idempotency-Key`, invalid payload, duplicate keys/IDs, case-colliding source labels, or aggregate limit breach
- `401 UNAUTHORIZED` — missing or expired Supabase session
- `404 NOT_FOUND` — unowned/missing `projectId` or cross-project/unowned `sourceIds`
- `409 CONFLICT` — `Idempotency-Key` reused with different payload hash, archived project, or stale claim fence
- `413 PAYLOAD_TOO_LARGE` — JSON body > 256 KiB
- `503 SERVICE_UNAVAILABLE` — PostgreSQL/PostgREST outage or connection failure
- `504 GATEWAY_TIMEOUT` — hard execution time limit exceeded
