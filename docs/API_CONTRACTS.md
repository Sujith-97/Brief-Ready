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
- `FORBIDDEN` (`403`) — Authenticated user does not own the target resource.
- `NOT_FOUND` (`404`) — Resource does not exist.
- `UNPROCESSABLE_ENTITY` (`422`) — Domain invariant violation (e.g., creating checklist task from unapproved requirement).
- `NOT_IMPLEMENTED` (`501`) — Starter stub awaiting feature-branch implementation.
- `CONFIGURATION_ERROR` (`503`) — Required server/Supabase environment variables missing.
- `INTERNAL_ERROR` (`500`) — Unexpected unhandled exception.

---

## Endpoint Summary

| Endpoint | Methods | Validation Schema(s) | Current Starter Status |
| :--- | :--- | :--- | :--- |
| `/api/projects` | `GET`, `POST` | `projectQuerySchema`, `createProjectInputSchema` | Validates + authenticates -> `501 NOT_IMPLEMENTED` |
| `/api/projects/[projectId]` | `GET`, `PATCH` | `uuidSchema`, `updateProjectInputSchema` | Validates + authenticates -> `501 NOT_IMPLEMENTED` |
| `/api/analysis` | `POST` | `runAnalysisRequestSchema` | Validates + authenticates -> `501 NOT_IMPLEMENTED` |
| `/api/requirements` | `GET`, `PATCH` | `uuidSchema`, `requirementApprovalActionSchema` | Validates + authenticates -> `501 NOT_IMPLEMENTED` |
| `/api/clarifications` | `GET`, `POST`, `PATCH` | `createClarificationQuestionInputSchema`, `submitClarificationResponseInputSchema`, `reviewClarificationResponseInputSchema` | Validates + authenticates -> `501 NOT_IMPLEMENTED` |
| `/api/brief` | `GET`, `POST`, `PATCH` | `generateBriefInputSchema`, `updateBriefSectionInputSchema` | Validates + authenticates -> `501 NOT_IMPLEMENTED` |
| `/api/tasks` | `GET`, `POST`, `PATCH` | `createChecklistTaskInputSchema`, `updateChecklistTaskInputSchema` | Validates + authenticates -> `501 NOT_IMPLEMENTED` |
| `/api/readiness` | `GET`, `POST` | `uuidSchema`, `readinessRequestSchema` | Validates + authenticates -> `501 NOT_IMPLEMENTED` |
