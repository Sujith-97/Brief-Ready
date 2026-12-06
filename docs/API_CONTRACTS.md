# BriefReady API Contracts

All API endpoints under `src/app/api/` return a uniform JSON envelope constructed by `src/lib/api/response.ts`.

## Standard Response Envelopes

### Success (`2xx`)

```json
{
  "ok": true,
  "data": {},
  "meta": {
    "requestId": "11111111-1111-4111-8111-111111111111",
    "timestamp": "2026-12-06T10:00:00.000Z"
  }
}
```

### Error (`4xx` / `5xx`)

```json
{
  "ok": false,
  "error": {
    "code": "VALIDATION_ERROR",
    "message": "Request validation failed.",
    "details": {
      "issues": []
    }
  },
  "meta": {
    "requestId": "11111111-1111-4111-8111-111111111111",
    "timestamp": "2026-12-06T10:00:00.000Z"
  }
}
```

### Request ID Metadata (`meta.requestId`)

- Incoming `x-request-id` headers are validated as UUIDs; when missing or invalid, the server generates a fresh UUID and returns it consistently in both `meta.requestId` and the `x-request-id` HTTP response header across all success and error responses (including `401`/`503` auth errors).
- All API routes forward `requestId` into `requireAuthenticatedUser`, validation, success responses, and `handleRouteError`.

### Standard Error Codes

- `VALIDATION_ERROR` (`400`) — Invalid JSON body, missing query parameter, invalid date/UUID syntax, or Zod schema failure.
- `UNAUTHORIZED` (`401`) — Missing or expired Supabase Auth session.
- `FORBIDDEN` (`403`) — Authenticated user does not own the target resource or RLS rejected access.
- `NOT_FOUND` (`404`) — Resource does not exist or is not owned by the authenticated user.
- `CONFLICT` (`409`) — Conflicting record (e.g., duplicate requirement code within a project) or dependent-record delete constraint.
- `UNPROCESSABLE_ENTITY` (`422`) — Domain invariant violation (e.g., creating checklist task or brief from unapproved requirements, cross-project reference mismatch).
- `CONFIGURATION_ERROR` (`503`) — Required server Supabase or Gemini environment variables missing.
- `INTERNAL_ERROR` (`500` / `502` / `504`) — Unexpected server error or upstream AI failure/timeout.

---

## Endpoint Summary

| Endpoint | Methods | Validation Schema(s) | Behavior |
| :--- | :--- | :--- | :--- |
| `/api/health` | `GET` | — | Minimal public health in production; detailed DB/env diagnostics across all 10 tables in development or for admin role |
| `/api/projects` | `GET`, `POST` | `projectQuerySchema`, `paginationQuerySchema`, `createProjectInputSchema` | Paginated owner-scoped project listing (filtered by `projectId`/`status`) and project creation (`201`) |
| `/api/projects/[projectId]` | `GET`, `PATCH`, `DELETE` | `uuidSchema`, `updateProjectInputSchema` | Owner-scoped project fetch, partial update, and deletion |
| `/api/analysis` | `GET`, `POST`, `PATCH` | `uuidSchema`, `paginationQuerySchema`, `runAnalysisRequestSchema`, `acceptMissedRequirementInputSchema`, `dismissVerificationFindingInputSchema` | `GET` returns paginated `analysisRuns` with hydrated `verificationReviews`; `POST` runs Gemini Pass 1 extraction + grounding + Pass 2 verification, computes weighted importance scores, atomically persists requirements/evidence/gaps/clarifications, and records an `analysisRuns` entry; `PATCH` promotes exact-grounded missed requirements as `pending` (`201`) or dismisses verification findings with a recorded reason (`200`) |
| `/api/requirements` | `GET`, `PATCH` | `uuidSchema`, `paginationQuerySchema`, `requirementApprovalActionSchema`, `updateRequirementDetailsInputSchema`, `addRequirementEvidenceInputSchema`, `updateMissingInfoStatusInputSchema` | Paginated requirements (`importance.importancePercentage` included) + missing info listing; developer approval updates, requirement detail edits (recomputing importance score), evidence attachment, and missing-information lifecycle updates (`open` / `resolved` with `resolutionNote` / `dismissed`) |
| `/api/clarifications` | `GET`, `POST`, `PATCH` | `clarificationStatusSchema`, `createClarificationQuestionInputSchema`, `submitClarificationResponseInputSchema`, `reviewClarificationResponseInputSchema` | Paginated clarification listing; question creation, stakeholder response submission (`pending_review`), and developer review workflow (resolving linked gaps and attaching clarification evidence without auto-approving requirements) |
| `/api/brief` | `GET`, `POST`, `PATCH` | `uuidSchema`, `paginationQuerySchema`, `generateBriefInputSchema`, `updateBriefSectionInputSchema`, `updateBriefMetadataInputSchema` | Retrieve latest brief (or requested `version` / `briefId`) and paginated `versions` + `pagination`, generate concurrency-safe versioned brief from developer-approved requirements (optional `includeUnresolvedBlockers`), edit non-finalized brief sections, and update brief metadata/lifecycle status (`update_brief`) |
| `/api/tasks` | `GET`, `POST`, `PATCH`, `DELETE` | `createChecklistTaskInputSchema`, `generateChecklistFromApprovedInputSchema`, `updateChecklistTaskInputSchema`, `uuidSchema` | Paginated checklist listing, task creation/batch generation strictly from developer-approved requirements, task updates (`YYYY-MM-DD` due dates), and task deletion |
| `/api/readiness` | `GET`, `POST` | `uuidSchema`, `paginationQuerySchema`, `readinessRequestSchema` | `GET` performs a strictly read-only readiness evaluation (zero database writes) alongside paginated readiness history (`history`, `pagination`); `POST` computes deterministic readiness score & explainable reasons and atomically persists the snapshot + updates `projects.readiness_score` via `record_readiness_assessment` RPC |
