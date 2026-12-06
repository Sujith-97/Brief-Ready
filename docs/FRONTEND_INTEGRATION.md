# BriefReady Frontend Integration Guide

This guide describes how frontend pages and hooks should integrate with the BriefReady backend APIs cleanly and safely. Full endpoint schemas are listed in [API.md](API.md) and [API_CONTRACTS.md](API_CONTRACTS.md).

---

## 1. Prerequisites & Authentication

- **Session Handling:** All `/api/*` endpoints (except minimal `/api/health`) authenticate via **Supabase SSR cookies** (`requireAuthenticatedUser()`). Never pass or trust client-supplied `ownerId` / `userId` values; ownership is derived strictly from the authenticated Supabase session and enforced in PostgreSQL RLS.
- **401 Handling:** If any endpoint returns `401 UNAUTHORIZED`, redirect or prompt the user to re-authenticate at `/login`.
- **Supabase Client Separation:** Frontend client components must only use the public anon Supabase client for Auth/UI session management. All domain mutations (`requirements`, `briefs`, `tasks`, `analysis`, `clarifications`, `readiness`) should go through the Next.js `/api/*` Route Handlers so Zod validation, scoring, AI orchestration, and RPC boundaries run server-side.
- **Request Tracing:** Optionally pass a valid UUID `x-request-id` header per user action; every success and error response echoes the ID in both `meta.requestId` and the `x-request-id` response header.

---

## 2. Recommended Frontend Integration Workflow

1. **Create or Select Project (`POST /api/projects`, `GET /api/projects/[projectId]`)**
   - Create the project container first. You may supply initial `rawInputText`, or pass `sourceText` during analysis.
2. **Ingest & Analyze Source Material (`POST /api/analysis`, `GET /api/analysis`)**
   - Submit client notes, meeting transcripts, or emails (`sourceText` 20..50,000 chars, `sourceLabel`, `sourceType`).
   - Save and render `persisted.requirements`, `persisted.missingInformation`, `persisted.clarificationQuestions`, plus `verification` findings (`missedRequirements`, `contradictions`, `unsupportedAssumptions`, `missingEvidence`, `importanceClassificationFlags`) and `grounding` warnings (`downgradedRequirementTempKeys`).
   - Subsequent analyses on new transcripts/emails preserve prior runs cleanly in `GET /api/analysis?projectId=...` (including `verificationReviews` audit history).
   - To review Pass 2 findings explicitly, call `PATCH /api/analysis` with `action: "accept_missed_requirement"` (promotes exact-grounded missed requirements as `approvalStatus: "pending"`) or `action: "dismiss_verification_finding"` (records an immutable dismissal reason).
3. **Human Requirement Review & Editing (`GET /api/requirements`, `PATCH /api/requirements`)**
   - Render `importance.weightedScore` (`0–10`), `importance.importancePercentage` (`0–100`), and `importance.priorityBand` (`low | medium | high | critical`).
   - **Rule:** AI `"confirmed"` does **not** mean approved. Explicitly gate brief finalization and checklist tasks behind developer `approvalStatus === "approved"`.
   - When a developer edits a requirement's `title`, `description`, `category`, or importance factors via `action: "update_details"`, expect `approvalStatus` to reset to `"pending"` automatically if a previously approved item had a material change. Re-confirm approval explicitly afterward.
   - Attach additional evidence via `action: "add_evidence"`.
4. **Missing Information & Clarifications (`PATCH /api/requirements`, `GET/POST/PATCH /api/clarifications`)**
   - Display missing decisions separately from requirements.
   - To resolve manually without clarification Q&A, call `PATCH /api/requirements` with `action: "update_missing_info_status"`, `status: "resolved"`, and a non-empty `resolutionNote`.
   - For client follow-ups: create a question (`action: "create_question"`), submit client response (`action: "submit_response"`), and explicitly review (`PATCH /api/clarifications` with `approved` / `rejected` / `needs_followup`).
5. **Readiness Preview & Snapshots (`GET /api/readiness`, `POST /api/readiness`)**
   - Poll or load `GET /api/readiness?projectId=...&page=1&limit=20` safely on view load—`GET` is strictly read-only and creates zero snapshots.
   - Trigger `POST /api/readiness` only on explicit user actions (e.g., "Record Readiness Snapshot" or after a major review milestone) to save a snapshot row and update `projects.readiness_score`.
6. **Brief Authoring, Versioning & Finalization (`GET/POST/PATCH /api/brief`)**
   - Generate a versioned brief (`POST /api/brief`). Pass `includeUnresolvedBlockers: false` only if the user explicitly chooses to omit blocker details from the draft output.
   - Edit sections on non-finalized briefs (`PATCH /api/brief` with `sectionId`, `content`, optional `title`) or update `title`/`summary`/`status` (`action: "update_brief"`).
   - View previous versions with `GET /api/brief?projectId=...&version=1` or paginate `versions` via `page`/`limit`.
   - Attempting `status: "finalized"` returns `422 UNPROCESSABLE_ENTITY` while open missing decisions or pending clarification reviews exist; display the `error.message` directly to guide the user back to blockers.
7. **Checklist Tasks (`GET/POST/PATCH/DELETE /api/tasks`)**
   - Generate starter tasks (`POST /api/tasks` with `action: "generate_from_approved"`) or add individual tasks (`requirementId`, `title`, optional `YYYY-MM-DD` `dueDate`).
   - Only developer-approved requirements are accepted (`422` otherwise).

---

## 3. Request & Response Examples

### Create Project & Run Analysis

```http
POST /api/analysis
Content-Type: application/json

{
  "projectId": "11111111-1111-4111-8111-111111111111",
  "sourceType": "transcript",
  "sourceLabel": "Kickoff Call 2026-12-06",
  "sourceText": "Every client account needs Admin and Client Viewer permissions from day one. Audit logs must retain 90 days."
}
```

Response (`200`):

```json
{
  "ok": true,
  "data": {
    "analysisRunId": "99999999-9999-4999-8999-999999999999",
    "analysis": { "...": "..." },
    "verification": { "...": "..." },
    "grounding": {
      "downgradedRequirementTempKeys": [],
      "droppedInvalidLinksCount": 0,
      "ungroundedEvidenceItems": []
    },
    "persisted": {
      "requirements": [
        {
          "id": "22222222-2222-4222-8222-222222222222",
          "code": "REQ-001",
          "approvalStatus": "pending",
          "importance": {
            "weightedScore": 7.75,
            "importancePercentage": 78,
            "priorityBand": "high"
          }
        }
      ],
      "missingInformation": [],
      "clarificationQuestions": []
    },
    "triggeredBy": "user-uuid"
  },
  "meta": { "requestId": "...", "timestamp": "..." }
}
```

### Manually Resolve Missing Information

```http
PATCH /api/requirements
Content-Type: application/json

{
  "action": "update_missing_info_status",
  "missingInfoId": "33333333-3333-4333-8333-333333333333",
  "status": "resolved",
  "resolutionNote": "Confirmed SSO requirement via signed SOW addendum."
}
```

### Generate & Fetch Specific Brief Version

```http
POST /api/brief
Content-Type: application/json

{
  "projectId": "11111111-1111-4111-8111-111111111111",
  "title": "Customer Portal Scope v1",
  "includeUnresolvedBlockers": true
}
```

```http
GET /api/brief?projectId=11111111-1111-4111-8111-111111111111&version=1
```

---

## 4. Known Limitations & Operational Notes

- **Single-Owner Authorization Model:** All tables enforce strict `owner_id = auth.uid()` isolation. Multi-member team workspaces or distinct reviewer/stakeholder accounts on a single project are not part of this milestone.
- **Database Migration Prerequisite:** Before hitting live Supabase Cloud from the frontend, apply all nine SQL files under `supabase/migrations/` in exact chronological order:
  1. `20261205000001_initial_schema.sql`
  2. `20261206000001_fix_rls_outer_column_qualification.sql`
  3. `20261206000002_atomic_persistence_rpcs.sql`
  4. `20261206000003_requirements_security_boundary.sql`
  5. `20261206000004_brief_versioning_and_locks.sql`
  6. `20261206000005_source_analysis_runs_and_integrity.sql`
  7. `20261206000006_atomic_readiness_persistence.sql`
  8. `20261206000007_verification_finding_reviews.sql` (idempotent/self-repairing if a prior partial run exists)
  9. `20261206000008_final_backend_integrity_hardening.sql`
  *(Note: `docs/supabase-cloud-deployment.sql` only bundles files 1–6; files 7–9 must be applied separately in order.)*
- **AI Provider Availability:** `/api/analysis` requires `GEMINI_API_KEY` on the server; missing config yields `503 CONFIGURATION_ERROR` and provider failures/timeouts yield `502`/`504`.
- **Payload & Input Scope:** Request bodies over `256 KB` (`262,144` bytes) return `413`. Source submissions accept plain text only (`20..50,000` chars); PDF, DOCX, audio, and image parsing are not implemented. Split large client transcripts across multiple `/api/analysis` calls—`analysis_runs` preserves each batch separately.
- **Endpoint Scope Notes:** `GET /api/clarifications` requires `projectId` (no cross-project listing endpoint); individual requirement/evidence/missing-info/brief delete endpoints, custom brief section creation/reordering, brief PDF/Markdown export, and API rate limiting are not yet implemented.
